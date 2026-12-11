package main

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

//go:embed update.pub
var signingKey string

var version = "1.5.0"

const downloadOrigin = "https://pos.asmtechnologies.in"
const downloadPath = "/studio/pos/downloads/"

var installerName = regexp.MustCompile(`^ASMs-POS-Desktop-[0-9]+\.[0-9]+\.[0-9]+-Setup\.exe$`)

type release struct {
	Version string `json:"version"`
	File    string `json:"file"`
	Bytes   int64  `json:"bytes"`
	SHA256  string `json:"sha256"`
	Notes   string `json:"notes"`
	Arch    string `json:"arch"`
}

func versionParts(s string) ([3]int, bool) {
	var values [3]int
	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return values, false
	}
	for i, p := range parts {
		v, err := strconv.Atoi(p)
		if err != nil || v < 0 || strconv.Itoa(v) != p {
			return values, false
		}
		values[i] = v
	}
	return values, true
}

func newer(target, current string) bool {
	a, ok := versionParts(target)
	b, ok2 := versionParts(current)
	if !ok || !ok2 {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return false
}

func parseRelease(body []byte, current, arch string) (*release, error) {
	var envelope struct{ Payload, Signature string }
	if err := json.Unmarshal(body, &envelope); err != nil {
		return nil, errors.New("Update announcement is invalid")
	}
	payload, err := base64.StdEncoding.DecodeString(envelope.Payload)
	sig, sigErr := base64.StdEncoding.DecodeString(envelope.Signature)
	pub, keyErr := base64.StdEncoding.DecodeString(strings.TrimSpace(signingKey))
	if err != nil || sigErr != nil || keyErr != nil || len(pub) != ed25519.PublicKeySize || !ed25519.Verify(ed25519.PublicKey(pub), payload, sig) {
		return nil, errors.New("Update signature could not be verified")
	}
	var r release
	if err = json.Unmarshal(payload, &r); err != nil {
		return nil, errors.New("Update announcement is invalid")
	}
	if _, ok := versionParts(r.Version); !ok || r.Arch != arch || !installerName.MatchString(r.File) || r.File != fmt.Sprintf("ASMs-POS-Desktop-%s-Setup.exe", r.Version) || r.Bytes < 50000 || r.Bytes > 80<<20 {
		return nil, errors.New("This update does not match ASMs POS Desktop")
	}
	hash, err := hex.DecodeString(r.SHA256)
	if err != nil || len(hash) != sha256.Size {
		return nil, errors.New("Update checksum is invalid")
	}
	if !newer(r.Version, current) {
		return nil, nil
	}
	return &r, nil
}

var updateClient = &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

func checkUpdate() (*release, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadOrigin+downloadPath+"desktop-"+runtime.GOARCH+"-release.json", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cache-Control", "no-cache")
	resp, err := updateClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, errors.New("Update service is unavailable")
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 32769))
	if err != nil || len(b) > 32768 {
		return nil, errors.New("Update announcement is unavailable")
	}
	return parseRelease(b, version, runtime.GOARCH)
}

func fetchInstaller(r release, dir string) (string, error) {
	if !installerName.MatchString(r.File) {
		return "", errors.New("Invalid installer name")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadOrigin+downloadPath+url.PathEscape(r.File), nil)
	if err != nil {
		return "", err
	}
	resp, err := updateClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", errors.New("The installer could not be downloaded")
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(dir, "pos-update-*.exe")
	if err != nil {
		return "", err
	}
	path := tmp.Name()
	valid := false
	defer func() {
		tmp.Close()
		if !valid {
			os.Remove(path)
		}
	}()
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(resp.Body, r.Bytes+1))
	if err != nil || n != r.Bytes || hex.EncodeToString(hash.Sum(nil)) != strings.ToLower(r.SHA256) {
		return "", errors.New("The installer failed its size or checksum check")
	}
	if err = tmp.Close(); err != nil {
		return "", err
	}
	valid = true
	return filepath.Clean(path), nil
}
