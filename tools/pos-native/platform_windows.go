package main

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
	"unsafe"

	"github.com/lxn/walk"
	"golang.org/x/sys/windows"
)

func sealToken(token string) ([]byte, error) {
	data := []byte(token)
	src := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	if err := windows.CryptProtectData(&src, nil, nil, 0, nil, 1, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(out.Data))))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}

func unsealToken(data []byte) (string, error) {
	if len(data) == 0 {
		return "", errors.New("Missing cloud credential")
	}
	src := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(&src, nil, nil, 0, nil, 1, &out); err != nil {
		return "", err
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(out.Data))))
	return string(unsafe.Slice(out.Data, out.Size)), nil
}

func openSite(site string) error {
	if err := openLocation(site); err != nil {
		return errors.New("Windows could not open the ASM account link")
	}
	return nil
}

func openLocation(path string) error {
	proc := windows.NewLazySystemDLL("shell32.dll").NewProc("ShellExecuteW")
	action, _ := windows.UTF16PtrFromString("open")
	location, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	result, _, _ := proc.Call(0, uintptr(unsafe.Pointer(action)), uintptr(unsafe.Pointer(location)), 0, 0, 1)
	if result <= 32 {
		return errors.New("Windows could not open this file or address")
	}
	return nil
}

type printerDialog struct {
	Size                                                                                     uint32
	Owner, DevMode, DevNames, DC                                                             uintptr
	Flags                                                                                    uint32
	From, To, Min, Max, Copies                                                               uint16
	Instance, Data, PrintHook, SetupHook, PrintName, SetupName, PrintTemplate, SetupTemplate uintptr
}

type printDoc struct {
	Size                   int32
	Name, Output, DataType *uint16
	Type                   uint32
}

func printReceipt(owner walk.Form, title, body string) error {
	comdlg := windows.NewLazySystemDLL("comdlg32.dll")
	gdi := windows.NewLazySystemDLL("gdi32.dll")
	kernel := windows.NewLazySystemDLL("kernel32.dll")
	dialog := printerDialog{Owner: uintptr(owner.Handle()), Flags: 0x100 | 0x4 | 0x8 | 0x40000, Copies: 1}
	dialog.Size = uint32(unsafe.Sizeof(dialog))
	ok, _, _ := comdlg.NewProc("PrintDlgW").Call(uintptr(unsafe.Pointer(&dialog)))
	for _, h := range []uintptr{dialog.DevMode, dialog.DevNames} {
		if h != 0 {
			defer kernel.NewProc("GlobalFree").Call(h)
		}
	}
	if ok == 0 {
		code, _, _ := comdlg.NewProc("CommDlgExtendedError").Call()
		if code != 0 {
			return fmt.Errorf("Windows print dialog could not open (0x%x)", code)
		}
		return nil
	}
	if dialog.DC == 0 {
		return errors.New("Windows did not return a printer")
	}
	defer gdi.NewProc("DeleteDC").Call(dialog.DC)
	dc := dialog.DC
	device := gdi.NewProc("GetDeviceCaps")
	width, _, _ := device.Call(dc, 8)
	height, _, _ := device.Call(dc, 10)
	dpi, _, _ := device.Call(dc, 90)
	if dpi == 0 || width == 0 || height == 0 {
		return errors.New("The printer page size could not be read")
	}
	lineHeight := int(dpi) * 17 / 96
	if lineHeight < 10 {
		lineHeight = 10
	}
	maxRows := int(height)/lineHeight - 2
	maxChars := int(width)/(lineHeight*6/10) - 2
	if maxChars < 15 || maxRows < 3 {
		return errors.New("Choose a paper size with room for the receipt")
	}
	fontName, _ := windows.UTF16PtrFromString("Consolas")
	font, _, _ := gdi.NewProc("CreateFontW").Call(uintptr(-int(dpi)*10/72), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, uintptr(unsafe.Pointer(fontName)))
	if font != 0 {
		selectObj := gdi.NewProc("SelectObject")
		previous, _, _ := selectObj.Call(dc, font)
		defer gdi.NewProc("DeleteObject").Call(font)
		defer selectObj.Call(dc, previous)
	}
	name, _ := windows.UTF16PtrFromString(title)
	doc := printDoc{Name: name}
	doc.Size = int32(unsafe.Sizeof(doc))
	job, _, _ := gdi.NewProc("StartDocW").Call(dc, uintptr(unsafe.Pointer(&doc)))
	if int32(job) <= 0 {
		return errors.New("The printer did not start the print job")
	}
	done := false
	defer func() {
		if !done {
			gdi.NewProc("AbortDoc").Call(dc)
		}
	}()
	startPage, endPage, out := gdi.NewProc("StartPage"), gdi.NewProc("EndPage"), gdi.NewProc("TextOutW")
	rows := 0
	for _, line := range strings.Split(body, "\n") {
		chars := []rune(strings.TrimSuffix(line, "\r"))
		for first := true; first || len(chars) > 0; first = false {
			if rows == 0 {
				if p, _, _ := startPage.Call(dc); int32(p) <= 0 {
					return errors.New("Could not open a printer page")
				}
			}
			count := min(len(chars), maxChars)
			encoded := utf16.Encode(chars[:count])
			if len(encoded) > 0 {
				if p, _, _ := out.Call(dc, uintptr(lineHeight/2), uintptr((rows+1)*lineHeight), uintptr(unsafe.Pointer(&encoded[0])), uintptr(len(encoded))); p == 0 {
					return errors.New("Could not write the receipt to the printer")
				}
			}
			chars = chars[count:]
			rows++
			if rows >= maxRows {
				if p, _, _ := endPage.Call(dc); int32(p) <= 0 {
					return errors.New("Could not finish the printer page")
				}
				rows = 0
			}
		}
	}
	if rows > 0 {
		if p, _, _ := endPage.Call(dc); int32(p) <= 0 {
			return errors.New("Could not finish the printer page")
		}
	}
	if p, _, _ := gdi.NewProc("EndDoc").Call(dc); int32(p) <= 0 {
		return errors.New("The printer did not complete the job")
	}
	done = true
	return nil
}
