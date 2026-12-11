package main

import (
	"strings"

	"github.com/lxn/walk"
	d "github.com/lxn/walk/declarative"
)

// Strokes use a 16-by-16 grid so the glyphs scale with the counter's DPI.
type glyph [][]walk.Point

var counterGlyph = glyph{
	{{X: 2, Y: 3}, {X: 14, Y: 3}, {X: 14, Y: 13}, {X: 2, Y: 13}, {X: 2, Y: 3}},
	{{X: 2, Y: 6}, {X: 14, Y: 6}}, {{X: 6, Y: 6}, {X: 6, Y: 13}},
}
var boxGlyph = glyph{
	{{X: 2, Y: 5}, {X: 8, Y: 2}, {X: 14, Y: 5}, {X: 14, Y: 11}, {X: 8, Y: 14}, {X: 2, Y: 11}, {X: 2, Y: 5}, {X: 8, Y: 8}, {X: 14, Y: 5}},
	{{X: 8, Y: 8}, {X: 8, Y: 14}},
}
var receiptGlyph = glyph{
	{{X: 4, Y: 14}, {X: 4, Y: 2}, {X: 12, Y: 2}, {X: 12, Y: 14}, {X: 10, Y: 12}, {X: 8, Y: 14}, {X: 6, Y: 12}, {X: 4, Y: 14}},
	{{X: 6, Y: 6}, {X: 10, Y: 6}}, {{X: 6, Y: 9}, {X: 10, Y: 9}},
}
var desktopGlyphs = map[string]glyph{
	"Billing": counterGlyph,
	"Overview": {
		{{X: 3, Y: 13}, {X: 3, Y: 8}}, {{X: 8, Y: 13}, {X: 8, Y: 3}}, {{X: 13, Y: 13}, {X: 13, Y: 6}},
	},
	"Held bills": {
		{{X: 5, Y: 3}, {X: 5, Y: 13}}, {{X: 11, Y: 3}, {X: 11, Y: 13}},
	},
	"Inventory": boxGlyph, "Sales": receiptGlyph,
	"Team": {
		{{X: 6, Y: 3}, {X: 9, Y: 3}, {X: 10, Y: 5}, {X: 9, Y: 7}, {X: 6, Y: 7}, {X: 5, Y: 5}, {X: 6, Y: 3}},
		{{X: 2, Y: 13}, {X: 3, Y: 11}, {X: 5, Y: 10}, {X: 10, Y: 10}, {X: 12, Y: 11}, {X: 13, Y: 13}},
	},
	"Settings": {
		{{X: 3, Y: 3}, {X: 3, Y: 13}}, {{X: 8, Y: 3}, {X: 8, Y: 13}}, {{X: 13, Y: 3}, {X: 13, Y: 13}},
		{{X: 1, Y: 6}, {X: 5, Y: 6}}, {{X: 6, Y: 10}, {X: 10, Y: 10}}, {{X: 11, Y: 6}, {X: 15, Y: 6}},
	},
	"Cloud": {
		{{X: 4, Y: 12}, {X: 2, Y: 10}, {X: 3, Y: 7}, {X: 5, Y: 7}, {X: 6, Y: 4}, {X: 9, Y: 3}, {X: 12, Y: 5}, {X: 12, Y: 7}, {X: 14, Y: 8}, {X: 14, Y: 11}, {X: 12, Y: 12}, {X: 4, Y: 12}},
	},
	"Lock counter": {
		{{X: 4, Y: 7}, {X: 12, Y: 7}, {X: 12, Y: 14}, {X: 4, Y: 14}, {X: 4, Y: 7}},
		{{X: 6, Y: 7}, {X: 6, Y: 4}, {X: 8, Y: 2}, {X: 10, Y: 4}, {X: 10, Y: 7}},
	},
}

func drawGlyph(c *walk.Canvas, icon glyph, x, y, size int, color walk.Color) error {
	pen, err := walk.NewCosmeticPen(walk.PenSolid, color)
	if err != nil {
		return err
	}
	defer pen.Dispose()
	for _, stroke := range icon {
		var points [16]walk.Point
		for i, p := range stroke {
			points[i] = walk.Point{X: x + p.X*size/16, Y: y + p.Y*size/16}
		}
		if err := c.DrawPolyline(pen, points[:len(stroke)]); err != nil {
			return err
		}
	}
	return nil
}

func catalogBand(category string) d.Composite {
	var panel *walk.Composite
	var banner *walk.CustomWidget
	const height = 74
	return d.Composite{AssignTo: &panel, MinSize: d.Size{Height: height}, MaxSize: d.Size{Height: height},
		Layout: d.VBox{MarginsZero: true, SpacingZero: true}, OnSizeChanged: func() { roundPanel(panel) },
		Children: []d.Widget{d.CustomWidget{AssignTo: &banner, PaintMode: d.PaintBuffered, InvalidatesOnResize: true,
			Paint: func(c *walk.Canvas, _ walk.Rectangle) error {
				b := banner.ClientBounds()
				if err := c.GradientFillRectangle(walk.RGB(42, 28, 77), walk.RGB(103, 65, 187), walk.Horizontal, b); err != nil {
					return err
				}
				if b.Width > 220 {
					for i := range 3 {
						size := 54 + i*24
						if err := fill(c, walk.Rectangle{X: b.Width - 40 - size/2, Y: b.Height/2 - size/2, Width: size, Height: size},
							walk.RGB(byte(112-i*7), byte(78-i*6), byte(194-i*3)), size); err != nil {
							return err
						}
					}
					if err := drawGlyph(c, counterGlyph, b.Width-53, b.Height/2-13, 26, white); err != nil {
						return err
					}
				}
				if err := drawLabel(c, walk.Rectangle{X: 15, Y: 10, Width: b.Width - 68, Height: 18}, category,
					9, sideText, true, walk.TextSingleLine|walk.TextEndEllipsis); err != nil {
					return err
				}
				return drawLabel(c, walk.Rectangle{X: 15, Y: 28, Width: b.Width - 68, Height: 34}, "Item catalog",
					20, white, true, walk.TextSingleLine|walk.TextEndEllipsis)
			}}}}
}

func categoryColors(name string) (walk.Color, walk.Color) {
	category := strings.ToLower(name)
	switch {
	case strings.Contains(category, "drink"), strings.Contains(category, "coffee"), strings.Contains(category, "tea"):
		return walk.RGB(223, 238, 255), walk.RGB(40, 87, 144)
	case strings.Contains(category, "main"), strings.Contains(category, "meal"):
		return walk.RGB(223, 244, 232), green
	case strings.Contains(category, "bread"), strings.Contains(category, "snack"):
		return walk.RGB(255, 236, 214), rust
	default:
		return paleBlue, blue
	}
}
