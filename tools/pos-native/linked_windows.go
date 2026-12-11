package main

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/lxn/walk"
	d "github.com/lxn/walk/declarative"
)

func (a *app) openLinkedDevices() {
	if a.actor.Role != "Owner" {
		return
	}
	var dialog *walk.Dialog
	var heading, countdown *walk.Label
	var listing, codeBox *walk.LineEdit
	var code string
	var ends time.Time
	var loading bool

	refresh := func() {
		if loading {
			return
		}
		loading = true
		defer func() { loading = false }()
		var reply seatReply
		err := waitFor(dialog, "Checking linked devices", "Loading your workspace devices…", func() error {
			var err error
			reply, err = linkedDeviceRequest(context.Background(), "list", "", a.seat.workspaceIdentity())
			return err
		})
		if err != nil {
			heading.SetText(err.Error())
			return
		}
		heading.SetText(fmt.Sprintf("%d of %d device slots in use", len(reply.Devices), reply.Limit))
		labels := make([]string, 0, len(reply.Devices))
		for _, device := range reply.Devices {
			label := "Mobile or browser"
			if device.Platform == "windows" {
				label = "Windows"
			}
			if device.Current {
				label += " (this device)"
			}
			labels = append(labels, label)
		}
		listing.SetText(strings.Join(labels, "    •    "))
	}
	generate := func() {
		if loading {
			return
		}
		loading = true
		defer func() { loading = false }()
		code = ""
		codeBox.SetText("")
		countdown.SetText("Getting a new code…")
		var reply seatReply
		err := waitFor(dialog, "Generating device code", "Connecting to your workspace…", func() error {
			var err error
			reply, err = linkedDeviceRequest(context.Background(), "issue", "", a.seat.workspaceIdentity())
			return err
		})
		if err != nil {
			countdown.SetText(err.Error())
			return
		}
		if len(reply.Code) != 7 || reply.ValidFor < 1 || reply.ValidFor > 300 {
			countdown.SetText("Could not verify the device code.")
			return
		}
		code = reply.Code
		ends = time.Now().Add(time.Duration(reply.ValidFor) * time.Second)
		codeBox.SetText(code)
		countdown.SetText("New code in 5:00")
	}
	copyCode := func() {
		if code == "" || !time.Now().Before(ends) {
			return
		}
		if err := walk.Clipboard().SetText(code); err != nil {
			failure(dialog, err)
		}
	}
	err := (d.Dialog{AssignTo: &dialog, Title: "Linked devices", Font: baseFont, MinSize: d.Size{Width: 515},
		Layout: d.VBox{Margins: d.Margins{Left: 24, Top: 17, Right: 24, Bottom: 20}, Spacing: 10}, Children: []d.Widget{
			d.Label{AssignTo: &heading, Text: "Workspace devices", Font: uiFont(15, true), TextColor: ink},
			d.LineEdit{AssignTo: &listing, ReadOnly: true},
			line(fixedButton("Generate new code", 165, primary, generate), fixedButton("Refresh devices", 125, secondary, refresh)),
			uiLabel("Enter this code on the device you want to link.", 10, false, muted),
			d.LineEdit{AssignTo: &codeBox, ReadOnly: true, Font: uiFont(19, true), MinSize: d.Size{Height: 40}},
			d.Label{AssignTo: &countdown, Text: "Codes work once and expire after five minutes.", Font: uiFont(10, false), TextColor: violet},
			line(fixedButton("Copy code", 108, secondary, copyCode), d.HSpacer{}, fixedButton("Close", 85, secondary, func() { dialog.Cancel() })),
		}}).Create(a.window)
	if err != nil {
		failure(a.window, err)
		return
	}
	defer dialog.Dispose()
	done := make(chan struct{})
	defer close(done)
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				dialog.Synchronize(func() {
					if dialog.IsDisposed() || code == "" || loading {
						return
					}
					seconds := int((time.Until(ends) + time.Second - 1) / time.Second)
					if seconds <= 0 {
						generate()
						return
					}
					countdown.SetText(fmt.Sprintf("New code in %d:%02d", seconds/60, seconds%60))
				})
			}
		}
	}()
	dialog.Synchronize(refresh)
	dialog.Run()
}
