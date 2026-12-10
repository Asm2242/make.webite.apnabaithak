package main

import (
	"math"
	"sync"
	"time"
	"unsafe"

	"github.com/lxn/walk"
	"golang.org/x/sys/windows"
)

var motionEnabled = sync.OnceValue(func() bool {
	var enabled uint32 = 1
	spi := windows.NewLazySystemDLL("user32.dll").NewProc("SystemParametersInfoW")
	// SPI_GETCLIENTAREAANIMATION respects the Windows animations setting.
	if ok, _, _ := spi.Call(0x1042, 0, uintptr(unsafe.Pointer(&enabled)), 0); ok == 0 {
		return false
	}
	return enabled != 0
})

func paintProgress(canvas *walk.Canvas, b walk.Rectangle, started time.Time) error {
	if err := canvas.GradientFillRectangle(walk.RGB(21, 25, 56), walk.RGB(56, 45, 126), walk.Horizontal, b); err != nil {
		return err
	}
	progress := 0.29
	if motionEnabled() {
		progress = 0.5 + math.Sin(time.Since(started).Seconds()*3.4)*0.44
	}
	rail := walk.Rectangle{X: 22, Y: b.Height - 23, Width: b.Width - 44, Height: 5}
	if err := fill(canvas, rail, walk.RGB(82, 76, 144), 5); err != nil {
		return err
	}
	part := rail
	part.Width = rail.Width / 4
	part.X += int(float64(rail.Width-part.Width) * progress)
	if err := fill(canvas, part, walk.RGB(176, 152, 255), 5); err != nil {
		return err
	}
	return drawLabel(canvas, walk.Rectangle{X: 22, Y: 15, Width: b.Width - 40, Height: 45}, "ASMs POS", 25, white, true, walk.TextSingleLine|walk.TextVCenter)
}
