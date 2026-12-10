package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	bolt "go.etcd.io/bbolt"
)

const cloudEndpoint = "https://www.asmtechnologies.in/api/pos-native-cloud"

var cloudClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: updateClient.CheckRedirect}

type pairing struct{ Device, Code, Token string }

func newPairing() pairing {
	var token [32]byte
	rand.Read(token[:])
	return pairing{Device: newID(), Code: newID(), Token: hex.EncodeToString(token[:])}
}

type cloudResult struct {
	OK, Linked bool
	Through    uint64
	Message    string
}

func cloudPost(ctx context.Context, body map[string]any) (cloudResult, error) {
	var result cloudResult
	raw, err := json.Marshal(body)
	if err != nil {
		return result, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cloudEndpoint, bytes.NewReader(raw))
	if err != nil {
		return result, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := cloudClient.Do(req)
	if err != nil {
		return result, err
	}
	defer resp.Body.Close()
	if err = json.NewDecoder(io.LimitReader(resp.Body, 16384)).Decode(&result); err != nil {
		return result, errors.New("Cloud sync is unavailable")
	}
	if !result.OK || resp.StatusCode != 200 {
		if result.Message != "" {
			return result, errors.New(result.Message)
		}
		return result, errors.New("Cloud sync is unavailable")
	}
	return result, nil
}

func (s *store) pair(owner string, link cloudLink) error {
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if _, err := activeRole(c, owner, true); err != nil {
			return err
		}
		c.Cloud = link
		return nil
	})
}

func (s *store) pullSync() (counter, []receipt, error) {
	var c counter
	var batch []receipt
	err := s.db.View(func(tx *bolt.Tx) error {
		var err error
		c, err = readCounter(tx)
		if err != nil || c.Cloud.Device == "" {
			return err
		}
		key := make([]byte, 8)
		binary.BigEndian.PutUint64(key, c.Cloud.LastSent+1)
		cursor := tx.Bucket(salesBucket).Cursor()
		for k, v := cursor.Seek(key); k != nil && len(batch) < 20; k, v = cursor.Next() {
			var row receipt
			if err = json.Unmarshal(v, &row); err != nil {
				return err
			}
			batch = append(batch, row)
		}
		return nil
	})
	return c, batch, err
}

func (s *store) syncOnce(ctx context.Context, unseal func([]byte) (string, error)) (string, error) {
	for {
		c, batch, err := s.pullSync()
		if err != nil {
			return "", err
		}
		link := c.Cloud
		if link.Device == "" {
			return "Cloud sync disconnected", nil
		}
		if len(batch) == 0 && c.Revision == link.LastRevision {
			return "All sales and stock synced", nil
		}
		token, err := unseal(link.ProtectedToken)
		if err != nil {
			return "", errors.New("Reconnect this PC from Cloud sync")
		}
		var rows = make([]receipt, len(batch))
		copy(rows, batch)
		items := make([]product, len(c.Products))
		copy(items, c.Products)
		result, err := cloudPost(ctx, map[string]any{"action": "sync", "device": link.Device, "token": token,
			"revision": c.Revision, "sales": rows,
			"catalog": map[string]any{"business": c.Business, "category": c.Category, "items": items}})
		if err != nil {
			return "", err
		}
		var expected uint64
		if len(batch) > 0 {
			expected = batch[len(batch)-1].Seq
		}
		if result.Through != expected {
			return "", errors.New("Cloud did not acknowledge the sales")
		}
		stillSame := true
		err = s.edit(func(next *counter, _ *bolt.Tx) error {
			if next.Cloud.Device != link.Device {
				stillSame = false
				return nil
			}
			if expected > next.Cloud.LastSent {
				next.Cloud.LastSent = expected
			}
			if c.Revision > next.Cloud.LastRevision {
				next.Cloud.LastRevision = c.Revision
			}
			return nil
		})
		if err != nil {
			return "", err
		}
		if !stillSame || len(batch) < 20 {
			return "All sales and stock synced", nil
		}
	}
}
