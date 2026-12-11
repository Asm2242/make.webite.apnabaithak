package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/lxn/walk"
	d "github.com/lxn/walk/declarative"
)

func setupSeat(manager *seatManager) bool {
	if manager.hasDevice() {
		_ = waitFor(nil, "Checking desktop access", "Connecting to ASM Technologies…", func() error {
			return manager.request(context.Background(), "check", "", pairing{})
		})
	}
	if manager.hasActivation() {
		if err := manager.connectBackup(); err != nil {
			failure(nil, err)
			return false
		}
		return true
	}

	var dialog *walk.Dialog
	var code *walk.LineEdit
	var message *walk.Label
	var link pairing
	success := false
	update := func(text string) { message.SetText(text) }
	start := func() {
		link = newPairing()
		err := waitFor(dialog, "Opening Google sign-in", "Connecting to ASM Technologies…", func() error {
			_, err := cloudPost(context.Background(), map[string]any{"action": "start", "device": link.Device, "token": link.Token, "code": link.Code, "googleOnly": true})
			return err
		})
		if err == nil {
			err = openSite("https://www.asmtechnologies.in/?signin=pos&provider=google#" + link.Code)
		}
		if err != nil {
			link = pairing{}
			update(err.Error())
			return
		}
		update("Finish Google sign-in in your browser, then return here.")
	}
	activate := func() {
		if link.Device == "" {
			update("Sign in with Google first.")
			return
		}
		value := code.Text()
		err := waitFor(dialog, "Activating your counter", "Verifying desktop access…", func() error {
			return manager.request(context.Background(), "activate", value, link)
		})
		if err == nil && manager.status() != "active" {
			err = errors.New("This activation is paused or expired.")
		}
		if err == nil {
			err = manager.connectBackup()
		}
		if err != nil {
			update(err.Error())
			return
		}
		success = true
		dialog.Accept()
	}
	linkFromDevice := func() {
		if form(dialog, "Link from another device", "Link device", []field{textField("Device code (for example EV2-U8I)", "")}, func(values []string) error {
			return waitFor(dialog, "Linking your counter", "Checking device code…", func() error {
				return manager.redeemDeviceCode(context.Background(), values[0])
			})
		}) {
			success = true
			dialog.Accept()
		}
	}
	_, err := (d.Dialog{AssignTo: &dialog, Title: "Activate ASMs POS Desktop", Font: baseFont, MinSize: d.Size{Width: 535},
		Background: d.SolidColorBrush{Color: white}, Layout: d.VBox{Margins: d.Margins{Left: 24, Top: 20, Right: 24, Bottom: 22}, Spacing: 11},
		Children: []d.Widget{
			uiLabel("Activate your counter", 22, true, ink),
			uiLabel("Sign in on ASM Technologies to verify your Google account.", 10, false, muted),
			fixedButton("Sign in with Google", 155, primary, start),
			fixedButton("Use device code", 155, secondary, linkFromDevice),
			uiField("Activation code (optional for an approved email)", d.LineEdit{AssignTo: &code, MaxLength: 44, MinSize: d.Size{Height: 34}, OnKeyDown: func(key walk.Key) {
				if key == walk.KeyReturn {
					activate()
				}
			}}),
			d.Label{AssignTo: &message, Text: "Use the same approved Google email on your other devices.", Font: uiFont(10, false), TextColor: violet},
			fixedButton("Activate desktop", 148, primary, activate),
			fixedButton("Close setup", 124, secondary, func() { dialog.Cancel() }),
		}}).Run(nil)
	if err != nil {
		failure(nil, err)
	}
	return success
}

func trialLabel(status string) string {
	switch status {
	case "active":
		return "Desktop access active"
	case "paused":
		return "Billing paused by ASM Technologies"
	case "expired":
		return "Trial expired"
	case "reconnect":
		return "Connect to the internet to verify access"
	case "revoked":
		return "Desktop access removed"
	default:
		return "Desktop activation required"
	}
}

func (a *app) allowBilling() bool {
	status := a.seat.status()
	if status == "active" {
		return true
	}
	failure(a.window, errors.New(trialLabel(status)+". Saved receipts remain available in Sales."))
	return false
}

func (a *app) displaySeat() {
	if a.seatChip == nil || a.seatChip.IsDisposed() {
		return
	}
	state := a.seat.status()
	a.seatChip.SetText(trialLabel(state))
	if state == "active" {
		a.seatChip.SetTextColor(green)
	} else {
		a.seatChip.SetTextColor(rust)
	}
}

func (a *app) pollSeat(ctx context.Context, done chan struct{}) {
	defer close(done)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-a.verifySeat:
		}
		_ = a.seat.request(ctx, "check", "", pairing{})
		if ctx.Err() == nil {
			a.window.Synchronize(a.displaySeat)
		}
	}
}

func (a *app) openTraining() {
	folder := trainingFolder()
	names := []string{"01-getting-started.mp4", "02-first-bill.mp4", "03-manage-the-counter.mp4"}
	lessons := []string{"Getting started", "First bill", "Manage the counter"}
	if folder == "" {
		return
	}
	form(a.window, "Offline training", "Play lesson", []field{choiceField("Lesson", lessons, lessons[0])}, func(v []string) error {
		for i, name := range lessons {
			if name == v[0] {
				return openLocation(filepath.Join(folder, names[i]))
			}
		}
		return errors.New("Choose a lesson.")
	})
}

func trainingFolder() string {
	binary, err := os.Executable()
	if err != nil {
		return ""
	}
	folder := filepath.Join(filepath.Dir(binary), "Training")
	if check, err := os.Stat(filepath.Join(folder, "01-getting-started.mp4")); err != nil || !check.Mode().IsRegular() {
		return ""
	}
	return folder
}
