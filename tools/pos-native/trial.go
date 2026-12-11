package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const seatEndpoint = "https://pos.asmtechnologies.in/api/pos-trials"
const linkedDeviceEndpoint = "https://pos.asmtechnologies.in/api/pos-device-link"

var seatClient = &http.Client{Timeout: 7 * time.Second, CheckRedirect: updateClient.CheckRedirect}

type seatLease struct {
	State                              string
	CheckedAt, ExpiresAt, OfflineUntil time.Time
}

type seatRecord struct {
	Device, Proof, CloudDevice, CloudProof string
	Lease                                  seatLease
	LocalCheck                             time.Time
}

type seatManager struct {
	mu, requests sync.Mutex
	record       seatRecord
	store        *store
	seal         func(string) ([]byte, error)
	unseal       func([]byte) (string, error)
}

func newSeatManager(s *store, seal func(string) ([]byte, error), unseal func([]byte) (string, error)) (*seatManager, error) {
	m := &seatManager{store: s, seal: seal, unseal: unseal}
	c, err := s.settings()
	if err != nil || len(c.Seat) == 0 {
		return m, err
	}
	plain, err := m.unseal(c.Seat)
	if err != nil {
		return nil, errors.New("This Windows profile cannot open the saved activation. Contact ASM Technologies.")
	}
	if err = json.Unmarshal([]byte(plain), &m.record); err != nil {
		return nil, errors.New("The activation record is unreadable. Contact ASM Technologies.")
	}
	return m, nil
}

func (m *seatManager) commit(next seatRecord) error {
	raw, err := json.Marshal(next)
	if err != nil {
		return err
	}
	protected, err := m.seal(string(raw))
	if err != nil {
		return err
	}
	err = m.store.saveSeat(protected)
	if err == nil {
		m.mu.Lock()
		m.record = next
		m.mu.Unlock()
	}
	return err
}

func (m *seatManager) connectBackup() error {
	m.mu.Lock()
	record := m.record
	m.mu.Unlock()
	if record.CloudDevice == "" || record.CloudProof == "" || record.Lease.CheckedAt.IsZero() {
		return nil
	}
	token, err := m.seal(record.CloudProof)
	if err != nil {
		return err
	}
	return m.store.attachSeatBackup(cloudLink{Device: record.CloudDevice, ProtectedToken: token})
}

func seatStatus(r seatRecord, now time.Time) string {
	if r.Lease.CheckedAt.IsZero() {
		return "activation"
	}
	if r.Lease.State != "active" {
		return r.Lease.State
	}
	elapsed := now.Sub(r.LocalCheck)
	if elapsed < -2*time.Minute {
		return "reconnect"
	}
	serverNow := r.Lease.CheckedAt.Add(max(0, elapsed))
	if !r.Lease.ExpiresAt.IsZero() && !serverNow.Before(r.Lease.ExpiresAt) {
		return "expired"
	}
	if !serverNow.Before(r.Lease.OfflineUntil) {
		return "reconnect"
	}
	return "active"
}

func (m *seatManager) status() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return seatStatus(m.record, time.Now())
}

func (m *seatManager) hasActivation() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return !m.record.Lease.CheckedAt.IsZero()
}

func (m *seatManager) hasDevice() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.record.Device != ""
}

func (m *seatManager) request(ctx context.Context, action, code string, link pairing) error {
	m.requests.Lock()
	defer m.requests.Unlock()
	m.mu.Lock()
	current := m.record
	m.mu.Unlock()
	if current.Device == "" {
		if action != "activate" {
			return nil
		}
		var proof [32]byte
		rand.Read(proof[:])
		current.Device, current.Proof = newID(), hex.EncodeToString(proof[:])
	}
	if action == "activate" {
		current.CloudDevice, current.CloudProof = link.Device, link.Token
		// Preserve the installation and linked account if a successful activation reply is lost.
		if err := m.commit(current); err != nil {
			return err
		}
	}
	lease, status, err := requestSeat(ctx, action, code, current)
	if err != nil {
		if action == "check" && status == http.StatusUnauthorized && !current.Lease.CheckedAt.IsZero() {
			// An explicit server rejection takes effect even if the network goes away next.
			current.Lease.State = "revoked"
			return m.commit(current)
		}
		return err
	}
	current.Lease, current.LocalCheck = lease, time.Now()
	return m.commit(current)
}

type seatReply struct {
	OK                     bool
	Service, Message, Code string
	Limit, ValidFor        int
	Devices                []struct {
		Platform string
		Current  bool
		LastSeen time.Time `json:"last_seen"`
	}
	seatLease
}

func seatHTTP(ctx context.Context, method, url string, body []byte) (seatReply, int, error) {
	var result seatReply
	req, err := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(body))
	if err != nil {
		return result, 0, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := seatClient.Do(req)
	if err != nil {
		return result, 0, errors.New("Connect this PC to the internet and try again.")
	}
	defer res.Body.Close()
	if err = json.NewDecoder(io.LimitReader(res.Body, 8192)).Decode(&result); err != nil {
		return result, res.StatusCode, errors.New("The activation service is unavailable. Try again shortly.")
	}
	if !result.OK || res.StatusCode != http.StatusOK {
		if result.Message == "" {
			result.Message = "The activation service is unavailable. Try again shortly."
		}
		return result, res.StatusCode, errors.New(result.Message)
	}
	return result, res.StatusCode, nil
}

func requestSeat(ctx context.Context, action, code string, record seatRecord) (seatLease, int, error) {
	body, err := json.Marshal(map[string]string{"action": action, "device": record.Device, "proof": record.Proof, "code": strings.TrimSpace(code), "cloudDevice": record.CloudDevice, "cloudProof": record.CloudProof})
	if err != nil {
		return seatLease{}, 0, err
	}
	result, status, err := seatHTTP(ctx, http.MethodPost, seatEndpoint, body)
	if err != nil {
		return seatLease{}, status, err
	}
	if result.CheckedAt.IsZero() || result.OfflineUntil.IsZero() ||
		(result.State != "active" && result.State != "expired" && result.State != "paused") ||
		result.OfflineUntil.After(result.CheckedAt.Add(24*time.Hour)) {
		return seatLease{}, status, errors.New("The activation response is invalid.")
	}
	return result.seatLease, status, nil
}

func linkedDeviceRequest(ctx context.Context, action, code string, record seatRecord) (seatReply, error) {
	body, err := json.Marshal(map[string]string{"action": action, "platform": "windows", "device": record.Device, "proof": record.Proof, "code": code})
	if err != nil {
		return seatReply{}, err
	}
	result, _, err := seatHTTP(ctx, http.MethodPost, linkedDeviceEndpoint, body)
	return result, err
}

func (m *seatManager) redeemDeviceCode(ctx context.Context, code string) error {
	m.requests.Lock()
	defer m.requests.Unlock()
	record := m.workspaceIdentity()
	if !record.Lease.CheckedAt.IsZero() {
		return errors.New("This device is already activated")
	}
	if record.Device == "" {
		identity := newPairing()
		record.Device, record.Proof = identity.Device, identity.Token
		if err := m.commit(record); err != nil {
			return err
		}
	}
	result, err := linkedDeviceRequest(ctx, "redeem", strings.TrimSpace(code), record)
	if err != nil {
		return err
	}
	if result.State != "active" || result.CheckedAt.IsZero() || !result.OfflineUntil.After(result.CheckedAt) ||
		result.OfflineUntil.After(result.CheckedAt.Add(24*time.Hour)) {
		return errors.New("Invalid device activation response")
	}
	record.Lease, record.LocalCheck = result.seatLease, time.Now()
	return m.commit(record)
}

func checkInstallerConnectivity() bool {
	result, _, err := seatHTTP(context.Background(), http.MethodGet, seatEndpoint+"?action=probe", nil)
	return err == nil && result.Service == "asm-pos-activation"
}
