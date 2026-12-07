package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const posURL = "https://pos.asmtechnologies.in/studio/pos/"

const association = `Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`

type browser struct {
	exe        string
	vendorPath string
}

var edge = browser{"msedge.exe", `Microsoft\Edge\Application`}
var chrome = browser{"chrome.exe", `Google\Chrome\Application`}

func readRegistryString(root syscall.Handle, key, name string, access uint32) string {
	keyPath, err := syscall.UTF16PtrFromString(key)
	if err != nil {
		return ""
	}
	var handle syscall.Handle
	if err := syscall.RegOpenKeyEx(root, keyPath, 0, syscall.KEY_QUERY_VALUE|access, &handle); err != nil {
		return ""
	}
	defer syscall.RegCloseKey(handle)

	var field *uint16
	if name != "" {
		field, err = syscall.UTF16PtrFromString(name)
		if err != nil {
			return ""
		}
	}
	var kind, size uint32
	if err := syscall.RegQueryValueEx(handle, field, nil, &kind, nil, &size); err != nil || kind != syscall.REG_SZ || size < 2 || size > 65536 {
		return ""
	}
	text := make([]uint16, (size+1)/2)
	if err := syscall.RegQueryValueEx(handle, field, nil, &kind, (*byte)(unsafe.Pointer(&text[0])), &size); err != nil || kind != syscall.REG_SZ {
		return ""
	}
	return syscall.UTF16ToString(text)
}

func installedPaths(b browser) []string {
	var paths []string
	key := `Software\Microsoft\Windows\CurrentVersion\App Paths\` + b.exe
	for _, root := range []syscall.Handle{syscall.HKEY_CURRENT_USER, syscall.HKEY_LOCAL_MACHINE} {
		for _, view := range []uint32{0, syscall.KEY_WOW64_64KEY, syscall.KEY_WOW64_32KEY} {
			path := strings.Trim(strings.TrimSpace(readRegistryString(root, key, "", view)), `"`)
			if filepath.IsAbs(path) && strings.EqualFold(filepath.Base(path), b.exe) {
				paths = append(paths, path)
			}
		}
	}
	for _, env := range []string{"ProgramW6432", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
		if dir := os.Getenv(env); filepath.IsAbs(dir) {
			paths = append(paths, filepath.Join(dir, b.vendorPath, b.exe))
		}
	}
	return paths
}

func launch(b browser) bool {
	seen := make(map[string]bool)
	for _, path := range installedPaths(b) {
		key := strings.ToLower(filepath.Clean(path))
		if seen[key] {
			continue
		}
		seen[key] = true
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		cmd := exec.Command(path, "--app="+posURL)
		if err := cmd.Start(); err == nil {
			_ = cmd.Process.Release()
			return true
		}
	}
	return false
}

func openDefaultBrowser() bool {
	open := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	verb, _ := syscall.UTF16PtrFromString("open")
	url, _ := syscall.UTF16PtrFromString(posURL)
	result, _, _ := open.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(url)), 0, 0, 1)
	return result > 32
}

func showStartError() {
	messageBox := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	message, _ := syscall.UTF16PtrFromString("ASM Counter could not open your browser. Open https://pos.asmtechnologies.in/ in Microsoft Edge or Google Chrome.")
	caption, _ := syscall.UTF16PtrFromString("ASM Counter")
	_, _, _ = messageBox.Call(0, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(caption)), 0x10)
}

func main() {
	browsers := []browser{edge, chrome}
	preferred := strings.ToLower(readRegistryString(syscall.HKEY_CURRENT_USER, association, "ProgId", 0))
	if strings.HasPrefix(preferred, "chromehtml") {
		browsers[0], browsers[1] = browsers[1], browsers[0]
	}
	for _, browser := range browsers {
		if launch(browser) {
			return
		}
	}
	if !openDefaultBrowser() {
		showStartError()
	}
}
