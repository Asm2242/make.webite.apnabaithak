package main

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/lxn/walk"
	d "github.com/lxn/walk/declarative"
	"github.com/lxn/win"
	"golang.org/x/sys/windows"
)

var (
	white    = walk.RGB(255, 255, 255)
	blue     = walk.RGB(91, 49, 185)
	paleBlue = walk.RGB(239, 231, 255)
	stroke   = walk.RGB(224, 215, 235)
	soft     = walk.RGB(248, 244, 252)
	sideText = walk.RGB(218, 207, 239)
	green    = walk.RGB(22, 96, 71)
	rust     = walk.RGB(139, 66, 14)
)

func uiFont(size int, bold bool) d.Font {
	return d.Font{Family: "Segoe UI", PointSize: size, Bold: bold}
}

func uiLabel(text string, size int, bold bool, color walk.Color) d.Label {
	return d.Label{Text: text, Font: uiFont(size, bold), TextColor: color}
}

func surface(weight int, children ...d.Widget) d.Composite {
	var panel *walk.Composite
	children = append(children, d.HSpacer{})
	return d.Composite{AssignTo: &panel, StretchFactor: weight, Background: d.SolidColorBrush{Color: white},
		OnSizeChanged: func() { roundPanel(panel) },
		Layout:        d.VBox{Margins: d.Margins{Left: 18, Top: 15, Right: 18, Bottom: 15}, Spacing: 7, Alignment: d.AlignHNearVNear}, Children: children}
}

func fixedRow(height int, children ...d.Widget) d.Composite {
	return d.Composite{MinSize: d.Size{Height: height}, MaxSize: d.Size{Height: height},
		Layout: d.HBox{MarginsZero: true, Spacing: 6, Alignment: d.AlignHNearVCenter}, Children: children}
}

var roundedRegion = windows.NewLazySystemDLL("gdi32.dll").NewProc("CreateRoundRectRgn")
var windowRegion = windows.NewLazySystemDLL("user32.dll").NewProc("SetWindowRgn")

func roundPanel(panel *walk.Composite) {
	if panel == nil {
		return
	}
	size := panel.ClientBoundsPixels()
	if size.Width < 10 || size.Height < 10 {
		return
	}
	radius := uintptr(panel.IntFrom96DPI(24))
	region, _, _ := roundedRegion.Call(0, 0, uintptr(size.Width), uintptr(size.Height), radius, radius)
	if region == 0 {
		return
	}
	if accepted, _, _ := windowRegion.Call(uintptr(panel.Handle()), region, 1); accepted == 0 {
		win.DeleteObject(win.HGDIOBJ(region))
	}
}

func billSurface(body, footer d.Widget) d.Composite {
	var panel *walk.Composite
	return d.Composite{AssignTo: &panel, StretchFactor: 1, MinSize: d.Size{Width: 332},
		MaxSize: d.Size{Width: 415}, OnSizeChanged: func() { roundPanel(panel) },
		Background: d.SolidColorBrush{Color: white},
		Layout:     d.VBox{MarginsZero: true, SpacingZero: true},
		Children:   []d.Widget{body, footer}}
}

func separator(color walk.Color) d.Composite {
	return d.Composite{MinSize: d.Size{Height: 1}, MaxSize: d.Size{Height: 1},
		Background: d.SolidColorBrush{Color: color}, Layout: d.HBox{MarginsZero: true},
		Children: []d.Widget{d.HSpacer{}}}
}

func sectionHeading(title string, count **walk.Label, size int) d.Composite {
	return fixedRow(30, uiLabel(title, size, true, ink), d.HSpacer{},
		d.Composite{Background: d.SolidColorBrush{Color: paleBlue}, Layout: d.HBox{Margins: d.Margins{Left: 9, Right: 9, Top: 4, Bottom: 4}},
			Children: []d.Widget{d.Label{AssignTo: count, Font: uiFont(9, true), TextColor: blue}}})
}

func uiField(label string, input d.Widget) d.Composite {
	return d.Composite{StretchFactor: 1, Layout: d.VBox{MarginsZero: true, Spacing: 4}, Children: []d.Widget{
		uiLabel(label, 9, true, ink), input,
	}}
}

type paintControl struct {
	d.CustomWidget
}

func (c paintControl) Create(builder *d.Builder) error {
	if err := c.CustomWidget.Create(builder); err != nil {
		return err
	}
	w := *c.AssignTo
	w.SetCursor(walk.CursorHand())
	w.FocusedChanged().Attach(func() { w.Invalidate() })
	return nil
}

type buttonStyle struct {
	background, fill, border, text walk.Color
	left                           bool
}

var primary = buttonStyle{white, blue, blue, white, false}
var secondary = buttonStyle{white, soft, stroke, ink, false}
var categoryButton = buttonStyle{white, white, stroke, muted, false}
var selectedCategory = buttonStyle{white, paleBlue, walk.RGB(206, 185, 244), blue, false}
var navButton = buttonStyle{navy, navy, navy, sideText, true}
var activeNav = buttonStyle{navy, walk.RGB(67, 46, 115), walk.RGB(107, 76, 165), white, true}

func fill(ob *walk.Canvas, r walk.Rectangle, color walk.Color, radius int) error {
	if r.Width < 1 || r.Height < 1 {
		return nil
	}
	brush, err := walk.NewSolidColorBrush(color)
	if err != nil {
		return err
	}
	defer brush.Dispose()
	if radius == 0 {
		return ob.FillRectangle(brush, r)
	}
	return ob.FillRoundedRectangle(brush, r, walk.Size{Width: radius, Height: radius})
}

func drawLabel(canvas *walk.Canvas, rect walk.Rectangle, value string, points int, color walk.Color, bold bool, format walk.DrawTextFormat) error {
	var style walk.FontStyle
	if bold {
		style = walk.FontBold
	}
	font, err := walk.NewFont("Segoe UI", points, style)
	if err != nil {
		return err
	}
	return canvas.DrawText(value, font, color, rect, format|walk.TextNoPrefix)
}

func paintButton(name string, minWidth, height int, action func(), draw func(*walk.Canvas, walk.Rectangle, bool) error) d.CustomWidget {
	var w *walk.CustomWidget
	var mousePressed, keyPressed bool
	return d.CustomWidget{AssignTo: &w, MinSize: d.Size{Width: minWidth, Height: height},
		MaxSize: d.Size{Height: height}, Style: win.WS_TABSTOP, InvalidatesOnResize: true, PaintMode: d.PaintBuffered,
		Accessibility: d.Accessibility{Name: name, Role: d.AccRolePushbutton, DefaultAction: "Press"},
		Paint: func(canvas *walk.Canvas, _ walk.Rectangle) error {
			return draw(canvas, w.ClientBounds(), w.Focused())
		},
		OnMouseDown: func(_, _ int, mouse walk.MouseButton) {
			if mouse == walk.LeftButton {
				mousePressed = true
				_ = w.SetFocus()
			}
		},
		OnMouseUp: func(x, y int, mouse walk.MouseButton) {
			bounds := w.ClientBoundsPixels()
			if mouse != walk.LeftButton {
				return
			}
			clicked := mousePressed && x >= 0 && y >= 0 && x < bounds.Width && y < bounds.Height
			mousePressed = false
			if clicked {
				action()
			}
		},
		OnKeyDown: func(key walk.Key) {
			if key == walk.KeyReturn || key == walk.KeySpace {
				keyPressed = true
			}
		},
		OnKeyUp: func(key walk.Key) {
			if keyPressed && (key == walk.KeyReturn || key == walk.KeySpace) {
				keyPressed = false
				action()
			}
		},
	}
}

func styledButton(name string, width, height int, style func() buttonStyle, action func()) paintControl {
	return paintControl{paintButton(name, width, height, action, func(c *walk.Canvas, b walk.Rectangle, focused bool) error {
		s := style()
		if err := fill(c, b, s.background, 0); err != nil {
			return err
		}
		border := s.border
		if focused {
			border = walk.RGB(143, 101, 235)
		}
		if err := fill(c, b, border, 12); err != nil {
			return err
		}
		if err := fill(c, walk.Rectangle{X: 1, Y: 1, Width: b.Width - 2, Height: b.Height - 2}, s.fill, 10); err != nil {
			return err
		}
		format := walk.TextVCenter | walk.TextSingleLine | walk.TextEndEllipsis
		if s.left {
			if s.fill != s.background {
				if err := fill(c, walk.Rectangle{X: 4, Y: 8, Width: 3, Height: b.Height - 16}, walk.RGB(205, 180, 255), 2); err != nil {
					return err
				}
			}
			b.X = 14
			b.Width -= 18
			if icon := desktopGlyphs[name]; icon != nil {
				if err := drawGlyph(c, icon, 14, b.Height/2-8, 16, s.text); err != nil {
					return err
				}
				b.X = 40
				b.Width -= 26
			}
		} else {
			format |= walk.TextCenter
		}
		return drawLabel(c, b, name, 10, s.text, true, format)
	})}
}

func fixedButton(name string, width int, style buttonStyle, action func()) paintControl {
	return styledButton(name, width, 40, func() buttonStyle { return style }, action)
}

func actionButton(name string, width int, style buttonStyle, action func()) paintControl {
	button := fixedButton(name, width, style, action)
	button.MaxSize.Width = width
	return button
}

func quantityButton(label, name string, width int, action func()) paintControl {
	button := styledButton(label, width, 32, func() buttonStyle { return secondary }, action)
	button.MaxSize.Width = width
	button.Accessibility.Name = name
	return button
}

func groupOf(item product) string {
	if item.Group == "" {
		return "Uncategorized"
	}
	return item.Group
}

func itemCard(item product, row, column int, action func()) paintControl {
	stock := fmt.Sprintf("%d in stock", item.Stock)
	stockColor := muted
	if item.Stock == 0 {
		stock, stockColor = "Out of stock", rust
	} else if item.Stock <= 5 {
		stockColor = rust
	}
	category := groupOf(item)
	badge, badgeText := categoryColors(category)
	card := paintButton(item.Name+", "+screenMoney(item.Price)+", "+stock, 141, 122, action, func(c *walk.Canvas, b walk.Rectangle, focused bool) error {
		if err := fill(c, b, white, 0); err != nil {
			return err
		}
		outline, inner := stroke, walk.RGB(253, 251, 255)
		if focused {
			outline, inner = walk.RGB(143, 101, 235), paleBlue
		}
		if err := fill(c, b, outline, 17); err != nil {
			return err
		}
		if err := fill(c, walk.Rectangle{X: 1, Y: 1, Width: b.Width - 2, Height: b.Height - 2}, inner, 16); err != nil {
			return err
		}
		if err := fill(c, walk.Rectangle{X: 10, Y: 9, Width: 25, Height: 25}, badge, 9); err != nil {
			return err
		}
		if err := drawGlyph(c, boxGlyph, 13, 12, 19, badgeText); err != nil {
			return err
		}
		if err := drawLabel(c, walk.Rectangle{X: 42, Y: 9, Width: b.Width - 51, Height: 25}, category, 8, badgeText, true, walk.TextSingleLine|walk.TextVCenter|walk.TextEndEllipsis); err != nil {
			return err
		}
		if err := drawLabel(c, walk.Rectangle{X: 11, Y: 39, Width: b.Width - 22, Height: 37}, item.Name, 11, ink, true, walk.TextWordEllipsis|walk.TextWordbreak); err != nil {
			return err
		}
		if err := drawLabel(c, walk.Rectangle{X: 11, Y: 77, Width: b.Width - 46, Height: 22}, screenMoney(item.Price), 12, blue, true, walk.TextSingleLine|walk.TextEndEllipsis); err != nil {
			return err
		}
		if err := drawLabel(c, walk.Rectangle{X: 11, Y: 100, Width: b.Width - 46, Height: 16}, stock, 8, stockColor, false, walk.TextSingleLine|walk.TextEndEllipsis); err != nil {
			return err
		}
		if item.Stock == 0 {
			return nil
		}
		plus := walk.Rectangle{X: b.Width - 39, Y: 83, Width: 29, Height: 29}
		if err := fill(c, plus, blue, 10); err != nil {
			return err
		}
		return drawLabel(c, plus, "+", 13, white, true, walk.TextSingleLine|walk.TextVCenter|walk.TextCenter)
	})
	card.Row, card.Column = row, column
	return paintControl{card}
}

func screenMoney(value int64) string {
	return "Rs " + amount(value)
}

func populate(parent *walk.Composite, children []d.Widget) error {
	parent.SetSuspended(true)
	defer parent.SetSuspended(false)
	for parent.Children().Len() > 0 {
		parent.Children().At(parent.Children().Len() - 1).Dispose()
	}
	builder := d.NewBuilder(parent)
	for _, child := range children {
		if err := child.Create(builder); err != nil {
			return err
		}
	}
	return nil
}

func (a *app) activeGroupOptions() {
	if a.categoryPicker == nil {
		return
	}
	seen := map[string]bool{}
	var groups []string
	for _, item := range a.business.Products {
		group := groupOf(item)
		if key := strings.ToLower(group); !seen[key] {
			seen[key] = true
			groups = append(groups, group)
		}
	}
	sort.Slice(groups, func(i, j int) bool { return strings.ToLower(groups[i]) < strings.ToLower(groups[j]) })
	if a.group != "" && !seen[strings.ToLower(a.group)] {
		a.group = ""
	}
	if len(groups) == len(a.groups) {
		same := true
		for i := range groups {
			same = same && groups[i] == a.groups[i]
		}
		if same && a.categoryPicker.Children().Len() > 0 {
			return
		}
	}
	a.groups = groups
	badges := make([]d.Widget, 0, len(groups)+1)
	for _, group := range append([]string{""}, groups...) {
		label := group
		if label == "" {
			label = "All"
		}
		width := max(47, min(160, 25+7*len([]rune(label))))
		button := styledButton(label, width, 32, func() buttonStyle {
			if a.group == group {
				return selectedCategory
			}
			return categoryButton
		}, func() {
			a.group = group
			for i := 0; i < a.categoryPicker.Children().Len(); i++ {
				a.categoryPicker.Children().At(i).Invalidate()
			}
			a.filterCatalog()
		})
		button.MaxSize.Width = width
		badges = append(badges, button)
	}
	failure(a.window, populate(a.categoryPicker, append(badges, d.HSpacer{GreedyLocallyOnly: true})))
}

func (a *app) drawProducts() {
	if a.productCards == nil || a.catalogScroll == nil {
		return
	}
	width := a.catalogScroll.ClientBounds().Width
	if width <= 0 {
		width = 480
	}
	columns := catalogColumns(width)
	a.cardColumns = columns
	if len(a.products) == 0 {
		message := "No matching items."
		if len(a.business.Products) == 0 {
			message = "Add your first item in Inventory to start billing."
		}
		empty := uiLabel(message, 10, false, muted)
		failure(a.window, populate(a.productCards, []d.Widget{empty}))
		return
	}
	cards := make([]d.Widget, 0, max(len(a.products), columns))
	for i, item := range a.products {
		cards = append(cards, itemCard(item, i/columns, i%columns, func() { a.addProduct(item) }))
	}
	for i := len(cards); i < columns; i++ {
		cards = append(cards, d.HSpacer{Column: i, MinSize: d.Size{Width: 141}})
	}
	grid := d.Composite{Layout: d.Grid{Margins: d.Margins{Right: 17}, Spacing: 8}, Children: cards}
	failure(a.window, populate(a.productCards, []d.Widget{grid}))
}

func catalogColumns(width int) int {
	// Reserve space for the vertical scrollbar before choosing a column count.
	return max(1, (width-18+8)/151)
}

func (a *app) catalogResize() {
	if a.window == nil || a.catalogScroll == nil || a.productCards == nil {
		return
	}
	if catalogColumns(a.catalogScroll.ClientBounds().Width) == a.cardColumns {
		return
	}
	a.window.Synchronize(func() {
		if !a.window.IsDisposed() && catalogColumns(a.catalogScroll.ClientBounds().Width) != a.cardColumns {
			a.drawProducts()
		}
	})
}

func (a *app) updateCheckout() {
	if a.tender == nil || a.cashField == nil || a.cashLabel == nil {
		return
	}
	isSplit := a.tender.CurrentIndex() == 3
	a.cashField.SetVisible(a.tender.CurrentIndex() == 0 || isSplit)
	if isSplit {
		a.cashLabel.SetText("Cash amount (₹)")
	} else {
		a.cashLabel.SetText("Cash received (optional)")
	}
}

func (a *app) cartItems(items map[string]product) {
	if a.cartCards == nil {
		return
	}
	var children []d.Widget
	for i, entry := range a.cart.Lines {
		p := items[entry.Product]
		children = append(children,
			fixedRow(42,
				d.Composite{StretchFactor: 1, Layout: d.VBox{MarginsZero: true, Spacing: 1}, Children: []d.Widget{
					uiLabel(p.Name, 10, true, ink), uiLabel(screenMoney((p.Price*int64(entry.Qty)*(10000+p.GST)+5000)/10000), 9, false, muted),
					d.HSpacer{},
				}},
				quantityButton("−", "Decrease quantity of "+p.Name, 34, func() {
					if a.cart.Lines[i].Qty == 1 {
						a.cart.Lines = append(a.cart.Lines[:i], a.cart.Lines[i+1:]...)
					} else {
						a.cart.Lines[i].Qty--
					}
					a.renderCart()
				}),
				quantityButton(strconv.Itoa(entry.Qty), "Change quantity of "+p.Name, 37, func() { a.setQty(i) }),
				quantityButton("+", "Increase quantity of "+p.Name, 34, func() { a.addProduct(p) }),
			))
	}
	if len(children) == 0 {
		children = append(children, d.Composite{Background: d.SolidColorBrush{Color: soft}, Layout: d.VBox{Margins: d.Margins{Left: 12, Top: 13, Right: 12, Bottom: 13}, Spacing: 4},
			Children: []d.Widget{uiLabel("Bill is empty", 11, true, blue), uiLabel("Select an item from the catalog to add it.", 9, false, muted), d.HSpacer{}}})
	}
	failure(a.window, populate(a.cartCards, children))
	height := max(66, 45*len(a.cart.Lines))
	_ = a.cartCards.SetMinMaxSize(walk.Size{}, walk.Size{Height: height})
}

func (a *app) billingView() d.Composite {
	search := d.LineEdit{AssignTo: &a.search, Font: uiFont(11, false), MinSize: d.Size{Height: 37}, CueBanner: "Search name or scan barcode", OnTextChanged: a.filterCatalog,
		OnKeyDown: func(key walk.Key) {
			if key == walk.KeyReturn {
				a.addFirst(true)
			}
		}}
	find := fixedButton("Add match", 106, secondary, func() { a.addFirst(true) })
	find.MaxSize.Width = 116
	searchField := d.Composite{Layout: d.VBox{MarginsZero: true, SpacingZero: true}, Children: []d.Widget{search, d.HSpacer{}}}
	menu := []d.Widget{
		catalogBand(a.business.Category),
		sectionHeading("Search items or scan barcode", &a.catalogCount, 9),
		fixedRow(41, searchField, find),
		d.ScrollView{VerticalFixed: true, MinSize: d.Size{Height: 43}, MaxSize: d.Size{Height: 43},
			Layout: d.HBox{MarginsZero: true, Alignment: d.AlignHNearVNear}, Children: []d.Widget{
				d.Composite{AssignTo: &a.categoryPicker, Layout: d.HBox{MarginsZero: true, Spacing: 6, Alignment: d.AlignHNearVNear}},
			}},
	}
	orders := []string{"Takeaway", "Dine-in"}
	if a.business.Category == "Retail" {
		orders = []string{"Retail"}
	}
	cash := d.Composite{AssignTo: &a.cashField, StretchFactor: 1, Layout: d.VBox{MarginsZero: true, Spacing: 4}, Children: []d.Widget{
		d.Label{AssignTo: &a.cashLabel, Text: "Cash received (optional)", Font: uiFont(9, true), TextColor: ink},
		d.LineEdit{AssignTo: &a.cash, MinSize: d.Size{Height: 34}, CueBanner: "0.00", MaxLength: 16},
	}}
	customerDetails := d.Composite{AssignTo: &a.customerFields, Visible: false, Layout: d.HBox{MarginsZero: true, Spacing: 6}, Children: []d.Widget{
		uiField("Customer name", d.LineEdit{AssignTo: &a.customer, MinSize: d.Size{Height: 35}, MaxLength: 80}),
		uiField("Phone number", d.LineEdit{AssignTo: &a.phone, MinSize: d.Size{Height: 35}, MaxLength: 24}),
	}}
	payment := []d.Widget{fixedButton("Hold bill", 90, secondary, func() {
		if len(a.cart.Lines) > 0 {
			a.holdBill()
		}
	})}
	if a.business.Category != "Retail" {
		payment = append(payment, fixedButton("Print KOT", 90, secondary, func() {
			if len(a.cart.Lines) > 0 {
				a.kot()
			}
		}))
	}
	checkout := styledButton("Record payment", 151, 42, func() buttonStyle {
		if len(a.cart.Lines) == 0 {
			return selectedCategory
		}
		return primary
	}, func() {
		if len(a.cart.Lines) > 0 {
			a.payment()
		}
	})
	paymentButton := connectControl{Widget: checkout, after: func() { a.paymentButton = *checkout.AssignTo }}
	billBody := d.Composite{StretchFactor: 1,
		Layout: d.VBox{Margins: d.Margins{Left: 15, Top: 14, Right: 15, Bottom: 8}, Spacing: 8},
		Children: []d.Widget{
			sectionHeading("Current bill", &a.billCount, 17),
			d.ScrollView{MinSize: d.Size{Height: 126}, StretchFactor: 1,
				Layout: d.VBox{MarginsZero: true, Spacing: 8, Alignment: d.AlignHNearVNear},
				Children: []d.Widget{
					line(uiField("Order type", d.ComboBox{AssignTo: &a.orderType, Model: orders, CurrentIndex: 0, Font: uiFont(11, false), MinSize: d.Size{Height: 31}, OnCurrentIndexChanged: a.showTable}),
						d.Composite{AssignTo: &a.tableField, Visible: false, StretchFactor: 1, Layout: d.VBox{MarginsZero: true, Spacing: 4},
							Children: []d.Widget{uiLabel("Table", 9, true, ink), d.LineEdit{AssignTo: &a.tableNo, CueBanner: "e.g. 4", MaxLength: 25, MinSize: d.Size{Height: 31}}}}),
					d.Composite{AssignTo: &a.cartCards, Layout: d.VBox{MarginsZero: true, Spacing: 3}},
					fixedButton("Customer details (optional)", 152, secondary, func() { a.customerFields.SetVisible(!a.customerFields.Visible()) }),
					customerDetails, d.HSpacer{}, d.VSpacer{},
				}},
		}}
	footer := d.Composite{MaxSize: d.Size{Height: 246}, Background: d.SolidColorBrush{Color: soft}, Layout: d.VBox{MarginsZero: true, SpacingZero: true},
		Children: []d.Widget{separator(stroke),
			d.Composite{Layout: d.VBox{Margins: d.Margins{Left: 15, Top: 9, Right: 15, Bottom: 10}, Spacing: 5, Alignment: d.AlignHNearVNear},
				Children: []d.Widget{
					fixedRow(24, billTotal("Subtotal", &a.subtotal, false), d.HSpacer{}, billTotal("GST", &a.tax, false)),
					billTotal("Amount due", &a.total, true),
					line(uiField("Payment method", d.ComboBox{AssignTo: &a.tender, Model: []string{"Cash", "UPI", "Card", "Cash + UPI"}, CurrentIndex: 0, Font: uiFont(11, false), MinSize: d.Size{Height: 34}, OnCurrentIndexChanged: a.updateCheckout}), cash),
					paymentButton, fixedRow(40, payment...),
				}},
		}}
	var catalogPanel *walk.Composite
	menuPanel := d.Composite{AssignTo: &catalogPanel, StretchFactor: 3, Background: d.SolidColorBrush{Color: white},
		OnSizeChanged: func() { roundPanel(catalogPanel) },
		Layout:        d.Grid{Columns: 1, Margins: d.Margins{Left: 17, Top: 14, Right: 17, Bottom: 14}, Spacing: 8},
		Children: []d.Widget{
			d.Composite{Row: 0, MaxSize: d.Size{Height: 210},
				Layout: d.VBox{MarginsZero: true, Spacing: 7, Alignment: d.AlignHNearVNear}, Children: append(menu, d.HSpacer{})},
			d.ScrollView{Row: 1, AssignTo: &a.catalogScroll, MinSize: d.Size{Height: 142}, StretchFactor: 12, OnSizeChanged: a.catalogResize,
				Layout: d.VBox{MarginsZero: true, SpacingZero: true, Alignment: d.AlignHNearVNear}, Children: []d.Widget{
					d.Composite{AssignTo: &a.productCards, Layout: d.VBox{MarginsZero: true, SpacingZero: true, Alignment: d.AlignHNearVNear}}, d.HSpacer{}, d.VSpacer{},
				}},
		}}
	billPanel := billSurface(billBody, footer)
	return d.Composite{Layout: d.HBox{MarginsZero: true, Spacing: 13}, Children: []d.Widget{menuPanel, billPanel}}
}

func billTotal(title string, value **walk.Label, grand bool) d.Composite {
	if !grand {
		return line(uiLabel(title, 9, false, muted),
			d.Label{AssignTo: value, Text: screenMoney(0), Font: uiFont(9, true), TextColor: ink})
	}
	var panel *walk.Composite
	return d.Composite{AssignTo: &panel, MinSize: d.Size{Height: 53}, MaxSize: d.Size{Height: 53},
		OnSizeChanged: func() { roundPanel(panel) }, Background: d.SolidColorBrush{Color: navy},
		Layout: d.HBox{Margins: d.Margins{Left: 12, Right: 12}, Alignment: d.AlignHNearVCenter},
		Children: []d.Widget{
			uiLabel(title, 10, true, sideText), d.HSpacer{},
			d.Label{AssignTo: value, Text: screenMoney(0), Font: uiFont(19, true), TextColor: white},
		}}
}

type workspacePage struct {
	title, heading, detail string
	content                d.Widget
}

func (a *app) buildWindow(icon walk.Image) error {
	owner := a.actor.Role == "Owner"
	pages := []workspacePage{
		{"Billing", "Billing counter", "", a.billingView()},
		{"Overview", "Overview", "Today's counter activity.", a.overview()},
		{"Held bills", "Held bills", "Resume an order when the customer is ready to pay.", surface(1,
			uiLabel("Parked orders", 18, true, ink),
			table(&a.heldView, &a.heldRows, col("Held at", 150), col("Order", 110), col("Table", 100), col("Customer", 160), col("Items", 70)),
			fixedRow(40, actionButton("Resume selected bill", 148, primary, a.resumeBill), d.HSpacer{}))},
	}
	if owner {
		pages = append(pages, workspacePage{"Inventory", "Inventory", "Manage categories, pricing and stock at this counter.", surface(1,
			fixedRow(40, uiLabel("Item catalog", 18, true, ink), d.HSpacer{}, actionButton("Add item", 96, primary, func() { a.editItem(false) })),
			table(&a.invView, &a.inventory, col("SKU", 106), col("Item", 185), col("Category", 135), col("Price", 100), col("GST", 65), col("Stock", 78)),
			fixedRow(40, actionButton("Edit selected item", 135, secondary, func() { a.editItem(true) }), d.HSpacer{}))})
	}
	saleActions := []d.Widget{actionButton("Open receipt", 104, secondary, a.viewReceipt)}
	if owner {
		saleActions = append(saleActions, actionButton("Export CSV", 96, secondary, a.export))
	}
	pages = append(pages, workspacePage{"Sales", "Sales history", "View receipts and payment totals.", surface(1,
		line(uiLabel("Recorded bills", 18, true, ink), d.HSpacer{}, d.Label{AssignTo: &a.salesTotal, Font: uiFont(11, true), TextColor: blue}),
		d.CheckBox{AssignTo: &a.historyToday, Text: "Today only", Checked: true, OnCheckedChanged: a.refreshSales},
		table(&a.salesView, &a.salesRows, col("Receipt", 130), col("Time", 130), col("Order", 120), col("Cashier", 155), col("Total", 100)),
		fixedRow(40, append(saleActions, d.HSpacer{})...))})
	if owner {
		pages = append(pages,
			workspacePage{"Team", "Counter team", "Manage cashier profiles and their individual PINs.", surface(1,
				fixedRow(40, uiLabel("Profiles", 18, true, ink), d.HSpacer{}, actionButton("Add employee", 115, primary, a.addStaff)),
				table(&a.staffView, &a.staffRows, col("Profile", 290), col("Role", 150)),
				fixedRow(40, actionButton("Remove employee", 130, secondary, a.removeStaff), d.HSpacer{}))},
			workspacePage{"Settings", "Settings", "Manage devices connected to your workspace.", surface(1,
				uiLabel("Linked devices", 18, true, ink),
				uiLabel("Generate a five-minute code to add another counter without Google sign-in.", 10, false, muted),
				fixedRow(40, actionButton("Open linked devices", 145, primary, a.openLinkedDevices), d.HSpacer{}), d.VSpacer{})},
			workspacePage{"Cloud", "Cloud backup", "Sales and stock sync automatically after you connect your ASM account.", surface(1,
				uiLabel("Cloud sync", 18, true, ink),
				d.Label{AssignTo: &a.cloudStatus, Text: "Checking cloud status…", Font: uiFont(10, false), TextColor: muted},
				fixedRow(40, actionButton("Sync now", 90, primary, a.kick), actionButton("Check desktop access", 151, secondary, func() {
					select {
					case a.verifySeat <- struct{}{}:
					default:
					}
				}), d.HSpacer{}),
				d.VSpacer{Size: 12},
				uiLabel("Desktop updates", 16, true, ink), uiLabel("Installed version "+version, 10, false, muted),
				fixedRow(40, actionButton("Check for updates", 136, secondary, func() {
					if showUpdate(a.window, a.dir, false) {
						a.window.Close()
					}
				}), d.HSpacer{}), d.VSpacer{})},
		)
	}
	var title, detail *walk.Label
	current := 0
	views := make([]*walk.Composite, len(pages))
	nav := make([]*walk.CustomWidget, len(pages))
	a.navigate = func(i int) {
		if i == current {
			return
		}
		from := current
		current = i
		views[from].SetVisible(false)
		views[i].SetVisible(true)
		nav[from].Invalidate()
		nav[i].Invalidate()
		title.SetText(pages[i].heading)
		detail.SetText(pages[i].detail)
		detail.SetVisible(pages[i].detail != "")
		if i == 0 {
			a.catalogResize()
		}
	}
	sidebar := []d.Widget{brandView(icon), d.VSpacer{Size: 10}, separator(walk.RGB(63, 51, 83)), d.VSpacer{Size: 6}}
	for i := range pages {
		button := styledButton(pages[i].title, 130, 35, func() buttonStyle {
			if current == i {
				return activeNav
			}
			return navButton
		}, func() { a.navigate(i) })
		built := button.AssignTo
		sidebar = append(sidebar, connectControl{Widget: button, after: func() { nav[i] = *built }})
	}
	sidebar = append(sidebar, d.VSpacer{}, separator(walk.RGB(63, 51, 83)))
	if trainingFolder() != "" {
		sidebar = append(sidebar, styledButton("Offline training", 130, 31, func() buttonStyle { return navButton }, a.openTraining))
	}
	sidebar = append(sidebar,
		styledButton("Toggle full screen", 130, 31, func() buttonStyle { return navButton }, func() {
			failure(a.window, a.window.SetFullscreen(!a.window.Fullscreen()))
		}),
		styledButton("Lock counter", 130, 35, func() buttonStyle { return activeNav }, func() {
			if len(a.cart.Lines) > 0 {
				if err := a.store.hold(a.actor.ID, a.readDraft()); err != nil {
					failure(a.window, err)
					return
				}
			}
			a.locked = true
			a.window.Close()
		}),
	)
	status := line(
		d.Label{AssignTo: &a.syncChip, Text: "Local counter", Font: uiFont(9, true), TextColor: muted},
		uiLabel("·", 10, true, muted),
		d.Label{AssignTo: &a.seatChip, Font: uiFont(9, true), TextColor: green},
	)
	header := d.Composite{Background: d.SolidColorBrush{Color: white},
		Layout: d.HBox{Margins: d.Margins{Left: 15, Top: 9, Right: 15, Bottom: 9}, Spacing: 10, Alignment: d.AlignHNearVCenter},
		Children: []d.Widget{
			d.Composite{StretchFactor: 1, Layout: d.VBox{MarginsZero: true, Spacing: 2}, Children: []d.Widget{
				uiLabel(a.business.Business, 9, true, blue),
				d.Label{AssignTo: &title, Text: pages[0].heading, Font: uiFont(22, true), TextColor: ink},
				d.Label{AssignTo: &detail, Text: pages[0].detail, Font: uiFont(9, false), TextColor: muted, Visible: false}, d.HSpacer{},
			}},
			d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 3, Alignment: d.AlignHFarVCenter}, Children: []d.Widget{
				uiLabel(a.actor.Name+"  ·  "+a.actor.Role, 10, true, ink), status,
			}},
		}}
	main := []d.Widget{header}

	for i, page := range pages {
		main = append(main, d.Composite{AssignTo: &views[i], Visible: i == current, StretchFactor: 1,
			Layout: d.VBox{MarginsZero: true, Alignment: d.AlignHNearVNear}, Children: []d.Widget{page.content}})
	}
	err := (d.MainWindow{AssignTo: &a.window, Title: a.business.Business + " — ASMs POS Desktop", Font: baseFont,
		MinSize: d.Size{Width: 855, Height: 612}, Size: d.Size{Width: 1240, Height: 800},
		Background: d.SolidColorBrush{Color: paper},
		Layout:     d.Grid{Columns: 2, MarginsZero: true, SpacingZero: true, Alignment: d.AlignHNearVNear},
		Children: []d.Widget{
			d.Composite{MinSize: d.Size{Width: 169}, MaxSize: d.Size{Width: 169}, Background: d.SolidColorBrush{Color: navy},
				Layout: d.VBox{Margins: d.Margins{Left: 12, Top: 16, Right: 12, Bottom: 12}, Spacing: 5, Alignment: d.AlignHNearVNear}, Children: sidebar},
			d.Composite{Column: 1, StretchFactor: 30, Layout: d.VBox{Margins: d.Margins{Left: 14, Top: 13, Right: 14, Bottom: 13}, Spacing: 11, Alignment: d.AlignHNearVNear}, Children: append(main, d.HSpacer{})},
		},
	}).Create()
	if err == nil {
		for _, edit := range []*walk.LineEdit{a.search, a.cash, a.tableNo, a.customer, a.phone} {
			padding := uintptr(edit.IntFrom96DPI(8))
			edit.SendMessage(win.EM_SETMARGINS, 3, padding|padding<<16)
		}
	}
	return err
}

type connectControl struct {
	d.Widget
	after func()
}

func (c connectControl) Create(builder *d.Builder) error {
	if err := c.Widget.Create(builder); err != nil {
		return err
	}
	c.after()
	return nil
}

func brandView(icon walk.Image) d.Composite {
	var children []d.Widget
	if icon != nil {
		children = append(children, d.ImageView{Image: icon, Mode: d.ImageViewModeZoom, MinSize: d.Size{Width: 34, Height: 34}, MaxSize: d.Size{Width: 34, Height: 34}})
	}
	children = append(children, d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 1}, Children: []d.Widget{
		uiLabel("ASMs POS", 13, true, white), uiLabel("Desktop "+version, 8, false, sideText),
	}})
	return fixedRow(43, children...)
}

func (a *app) overview() d.Composite {
	metric := func(label string, result **walk.Label) d.Composite {
		return surface(1, uiLabel(label, 10, true, muted), d.Label{AssignTo: result, Font: uiFont(21, true), TextColor: blue})
	}
	return d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 12}, Children: []d.Widget{
		line(metric("Today's sales", &a.todayRevenue), metric("Recorded bills", &a.todayBills), metric("Low-stock items", &a.stockAlert)),
		surface(1, uiLabel("Recent bills", 18, true, ink), d.Label{AssignTo: &a.recentBills, TextColor: muted, Font: uiFont(10, false)}, d.VSpacer{}),
	}}
}

func (a *app) refreshOverview() {
	if a.todayRevenue == nil {
		return
	}
	sales, err := a.store.sales(a.actor.ID, true)
	if err != nil {
		return
	}
	var total int64
	var recent []string
	for i, sale := range sales {
		total += sale.Total
		if i < 6 {
			recent = append(recent, fmt.Sprintf("%s   ·   %s   ·   %s", receiptID(sale), sale.Time.Format("15:04"), screenMoney(sale.Total)))
		}
	}
	if len(recent) == 0 {
		recent = append(recent, "No bills recorded today.")
	}
	low := 0
	for _, item := range a.business.Products {
		if item.Stock <= 5 {
			low++
		}
	}
	a.todayRevenue.SetText(screenMoney(total))
	a.todayBills.SetText(strconv.Itoa(len(sales)))
	a.stockAlert.SetText(strconv.Itoa(low))
	a.recentBills.SetText(strings.Join(recent, "\r\n"))
}
