package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/csv"
	"errors"
	"fmt"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/lxn/walk"
	d "github.com/lxn/walk/declarative"
)

var navy = walk.RGB(31, 23, 48)
var muted = walk.RGB(100, 85, 122)
var ink = walk.RGB(40, 29, 57)
var paper = walk.RGB(241, 235, 249)
var baseFont = d.Font{Family: "Segoe UI", PointSize: 10}
var panelMargins = d.Margins{Left: 22, Top: 17, Right: 22, Bottom: 18}
var categories = []string{"Restaurant", "Café", "Retail"}

//go:embed brand.png
var brandImage []byte

type field struct {
	Label, Value string
	Choices      []string
	Hidden       bool
	Limit        int
}

func textField(label, value string) field { return field{Label: label, Value: value, Limit: 120} }
func pinField(label string) field         { return field{Label: label, Hidden: true, Limit: 6} }
func choiceField(label string, choices []string, value string) field {
	return field{Label: label, Choices: choices, Value: value}
}

func failure(owner walk.Form, err error) {
	if err != nil {
		walk.MsgBox(owner, "ASMs POS Desktop", err.Error(), walk.MsgBoxIconError)
	}
}
func confirm(owner walk.Form, title, msg string) bool {
	return walk.MsgBox(owner, title, msg, walk.MsgBoxYesNo|walk.MsgBoxIconQuestion) == 6
}

func form(owner walk.Form, title, button string, fields []field, action func([]string) error) bool {
	var dialog *walk.Dialog
	var yes, no *walk.PushButton
	var errText *walk.Label
	edits := make([]*walk.LineEdit, len(fields))
	choices := make([]*walk.ComboBox, len(fields))
	children := []d.Widget{uiLabel(title, 18, true, ink)}
	for i, f := range fields {
		var control d.Widget
		if len(f.Choices) > 0 {
			index := 0
			for j, value := range f.Choices {
				if value == f.Value {
					index = j
				}
			}
			control = d.ComboBox{AssignTo: &choices[i], Model: f.Choices, CurrentIndex: index, MinSize: d.Size{Height: 33}}
		} else {
			control = d.LineEdit{AssignTo: &edits[i], Text: f.Value, PasswordMode: f.Hidden, MaxLength: f.Limit, MinSize: d.Size{Height: 34}}
		}
		children = append(children, d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 4}, Children: []d.Widget{
			uiLabel(f.Label, 9, true, ink), control}})
	}
	children = append(children, d.Label{AssignTo: &errText, TextColor: walk.RGB(150, 39, 45)})
	children = append(children, d.Composite{Layout: d.HBox{MarginsZero: true}, Children: []d.Widget{
		d.HSpacer{}, d.PushButton{AssignTo: &no, Text: "Cancel", MinSize: d.Size{Height: 34}, OnClicked: func() { dialog.Cancel() }},
		d.PushButton{AssignTo: &yes, Text: button, MinSize: d.Size{Width: 96, Height: 34}, OnClicked: func() {
			values := make([]string, len(fields))
			for i, f := range fields {
				if choices[i] != nil {
					if n := choices[i].CurrentIndex(); n >= 0 {
						values[i] = f.Choices[n]
					}
				} else {
					values[i] = edits[i].Text()
				}
			}
			if err := action(values); err != nil {
				errText.SetText(err.Error())
				return
			}
			dialog.Accept()
		}},
	}})
	def := d.Dialog{AssignTo: &dialog, DefaultButton: &yes, CancelButton: &no, Title: title, Font: baseFont, MinSize: d.Size{Width: 440}, Background: d.SolidColorBrush{Color: white}, Layout: d.VBox{Margins: panelMargins, Spacing: 9}, Children: children}
	result, err := def.Run(owner)
	if err != nil {
		failure(owner, err)
	}
	return result == walk.DlgCmdOK
}

func bootLogin(s *store) (person, bool) {
	c, err := s.settings()
	if err != nil {
		failure(nil, err)
		return person{}, false
	}
	if c.Business == "" {
		if !form(nil, "Set up your business", "Create owner", []field{
			textField("Business name", c.Shared.Business.Name), choiceField("Business type", categories, localCategory(c.Shared.Business.Category)), textField("Owner name", ""),
			pinField("Owner PIN (six digits)"), pinField("Confirm PIN"),
		}, func(v []string) error {
			if v[3] != v[4] {
				return errors.New("The PINs do not match")
			}
			return s.setup(v[0], v[1], v[2], v[3])
		}) {
			return person{}, false
		}
		c, err = s.settings()
		if err != nil {
			failure(nil, err)
			return person{}, false
		}
	}
	var profiles, profileIDs []string
	for _, p := range c.Staff {
		if p.Disabled {
			continue
		}
		profiles = append(profiles, p.Name+"  ·  "+p.Role)
		profileIDs = append(profileIDs, p.ID)
	}
	if len(profiles) == 0 {
		failure(nil, errors.New("This counter has no active owner"))
		return person{}, false
	}
	var actor person
	var dialog *walk.Dialog
	var profile *walk.ComboBox
	var pin *walk.LineEdit
	var status *walk.Label
	var cancel, submit *walk.PushButton
	unlock := func() {
		index := profile.CurrentIndex()
		if index < 0 || index >= len(profileIDs) {
			status.SetText("Select your staff profile.")
			return
		}
		signedIn, err := s.login(profileIDs[index], pin.Text())
		if err != nil {
			status.SetText(err.Error())
			status.SetTextColor(walk.RGB(174, 43, 62))
			_ = pin.SetFocus()
			pin.SetTextSelection(0, -1)
			return
		}
		actor = signedIn
		dialog.Accept()
	}
	title := uiLabel(c.Business, 20, true, white)
	title.EllipsisMode = d.EllipsisEnd
	title.NoPrefix = true
	def := d.Dialog{AssignTo: &dialog, DefaultButton: &submit, CancelButton: &cancel, Title: c.Business + " — Select a profile",
		FixedSize: true, MinSize: d.Size{Width: 456}, Font: baseFont, Background: d.SolidColorBrush{Color: white},
		Layout: d.VBox{MarginsZero: true, SpacingZero: true}, Children: []d.Widget{
			d.Composite{Background: d.SolidColorBrush{Color: navy},
				Layout:   d.VBox{Margins: d.Margins{Left: 25, Top: 20, Right: 25, Bottom: 20}, Spacing: 5},
				Children: []d.Widget{uiLabel("ASMs POS Desktop", 10, true, sideText), title, d.HSpacer{}}},
			d.Composite{Layout: d.VBox{Margins: d.Margins{Left: 25, Top: 19, Right: 25, Bottom: 22}, Spacing: 11},
				Children: []d.Widget{
					uiLabel("Unlock counter", 17, true, ink),
					uiField("Staff profile", d.ComboBox{AssignTo: &profile, Model: profiles, CurrentIndex: 0,
						Accessibility: d.Accessibility{Name: "Staff profile"}, MinSize: d.Size{Height: 35}}),
					uiField("6-digit PIN", d.LineEdit{AssignTo: &pin, PasswordMode: true, MaxLength: 6,
						Accessibility: d.Accessibility{Name: "6-digit PIN"}, MinSize: d.Size{Height: 39}, Font: uiFont(14, true)}),
					d.Label{AssignTo: &status, Text: "Each profile has its own PIN.", TextColor: muted, Font: uiFont(9, false)},
					fixedRow(41, d.HSpacer{},
						d.PushButton{AssignTo: &cancel, Text: "Cancel", MinSize: d.Size{Width: 85, Height: 34},
							OnClicked: func() { dialog.Cancel() }},
						d.PushButton{AssignTo: &submit, Text: "Unlock counter", MinSize: d.Size{Width: 143, Height: 38}, Font: uiFont(10, true), OnClicked: unlock}),
				}},
		}}
	if err := def.Create(nil); err != nil {
		failure(nil, err)
		return person{}, false
	}
	defer dialog.Dispose()
	dialog.Starting().Attach(func() { _ = pin.SetFocus() })
	ok := dialog.Run() == walk.DlgCmdOK
	return actor, ok
}

func waitFor(owner walk.Form, title, message string, work func() error) error {
	var dialog *walk.Dialog
	err := (d.Dialog{AssignTo: &dialog, Title: title, Font: baseFont, MinSize: d.Size{Width: 405}, FixedSize: true,
		Background: d.SolidColorBrush{Color: white}, Layout: d.VBox{Margins: panelMargins, Spacing: 8},
		Children: []d.Widget{
			uiLabel(title, 17, true, ink), uiLabel(message, 10, false, muted),
		}}).Create(owner)
	if err != nil {
		return err
	}
	defer dialog.Dispose()
	result := make(chan error, 1)
	go func() {
		err := work()
		result <- err
		dialog.Synchronize(func() {
			if !dialog.IsDisposed() {
				dialog.Accept()
			}
		})
	}()
	dialog.Run()
	select {
	case err = <-result:
		return err
	default:
		return errors.New("Operation cancelled")
	}
}

func showUpdate(parent walk.Form, directory string, startup bool) bool {
	var available *release
	err := waitFor(parent, "Checking for updates", "Checking for a new ASMs POS Desktop version…", func() error {
		var findErr error
		available, findErr = checkUpdate()
		return findErr
	})
	if err != nil {
		if !startup {
			failure(parent, err)
		}
		return false
	}
	if available == nil {
		if !startup {
			walk.MsgBox(parent, "Desktop updates", "You're running the latest version ("+version+").", walk.MsgBoxIconInformation)
		}
		return false
	}
	var prompt *walk.Dialog
	var no *walk.PushButton
	result, err := (d.Dialog{AssignTo: &prompt, CancelButton: &no, Title: "An update is available", Font: baseFont,
		MinSize: d.Size{Width: 470, Height: 265}, Layout: d.VBox{Margins: panelMargins, Spacing: 10}, Children: []d.Widget{
			d.Label{Text: "ASMs POS Desktop " + available.Version, Font: d.Font{Family: "Segoe UI", PointSize: 16, Bold: true}},
			d.Label{Text: "Installed version " + version},
			d.TextEdit{Text: available.Notes, ReadOnly: true, VScroll: true, MinSize: d.Size{Height: 76}},
			d.Composite{Layout: d.HBox{MarginsZero: true}, Children: []d.Widget{d.HSpacer{},
				d.PushButton{AssignTo: &no, Text: "Later", OnClicked: func() { prompt.Cancel() }},
				d.PushButton{Text: "Update Now", OnClicked: func() { prompt.Accept() }},
			}},
		}}).Run(parent)
	if err != nil {
		failure(parent, err)
		return false
	}
	if result != walk.DlgCmdOK {
		return false
	}
	var installer string
	err = waitFor(parent, "Downloading update", "Downloading and verifying the signed installer…", func() error {
		var downloadErr error
		installer, downloadErr = fetchInstaller(*available, filepath.Join(directory, "Updates"))
		return downloadErr
	})
	if err != nil {
		failure(parent, err)
		return false
	}
	cmd := exec.Command(installer, "/UPDATE")
	if err = cmd.Start(); err != nil {
		failure(parent, err)
		return false
	}
	_ = cmd.Process.Release()
	return true
}

type grid struct {
	walk.TableModelBase
	rows [][]string
}

func (g *grid) RowCount() int { return len(g.rows) }
func (g *grid) Value(row, col int) interface{} {
	if row < 0 || row >= len(g.rows) || col < 0 || col >= len(g.rows[row]) {
		return ""
	}
	return g.rows[row][col]
}
func (g *grid) replace(rows [][]string) { g.rows = rows; g.PublishRowsReset() }

func table(view **walk.TableView, model *grid, columns ...d.TableViewColumn) d.TableView {
	return d.TableView{AssignTo: view, Model: model, Columns: columns,
		CustomHeaderHeight: 30, CustomRowHeight: 31, Font: uiFont(10, false),
		StyleCell: func(style *walk.CellStyle) {
			style.TextColor = ink
			if style.Row()%2 == 0 {
				style.BackgroundColor = soft
			}
		}}
}
func col(title string, width int) d.TableViewColumn {
	return d.TableViewColumn{Title: title, Width: width}
}
func btn(title string, fn func()) d.PushButton {
	return d.PushButton{Text: title, OnClicked: fn, MinSize: d.Size{Height: 30}}
}
func line(children ...d.Widget) d.Composite {
	return d.Composite{Layout: d.HBox{MarginsZero: true, Spacing: 6}, Children: children}
}

type app struct {
	seat                                                                                        *seatManager
	seatChip                                                                                    *walk.Label
	verifySeat                                                                                  chan struct{}
	store                                                                                       *store
	dir                                                                                         string
	actor                                                                                       person
	window                                                                                      *walk.MainWindow
	business                                                                                    counter
	cart                                                                                        draft
	inventory, salesRows, heldRows, staffRows                                                   grid
	invView, salesView, heldView, staffView                                                     *walk.TableView
	catalogScroll                                                                               *walk.ScrollView
	categoryPicker, productCards, cartCards                                                     *walk.Composite
	customerFields, tableField, cashField                                                       *walk.Composite
	search, tableNo, customer, phone, cash                                                      *walk.LineEdit
	orderType, tender                                                                           *walk.ComboBox
	cashLabel, catalogCount, billCount, subtotal, tax, total, salesTotal, cloudStatus, syncChip *walk.Label
	todayRevenue, todayBills, stockAlert, recentBills                                           *walk.Label
	historyToday                                                                                *walk.CheckBox
	products                                                                                    []product
	sales                                                                                       []receipt
	activeStaff                                                                                 []person
	group                                                                                       string
	groups                                                                                      []string
	cardColumns                                                                                 int
	wake                                                                                        chan struct{}
	locked                                                                                      bool
	navigate                                                                                    func(int)
	paymentButton                                                                               *walk.CustomWidget
}

func (a *app) newDraft() {
	kind := "Takeaway"
	if a.business.Category == "Retail" {
		kind = "Retail"
	}
	a.cart = draft{OrderType: kind}
	if a.orderType != nil {
		a.fillDraft()
	}
}

func (a *app) fillDraft() {
	kind := 0
	if a.cart.OrderType == "Dine-in" {
		kind = 1
	}
	a.orderType.SetCurrentIndex(kind)
	a.showTable()
	a.tableNo.SetText(a.cart.Table)
	a.customer.SetText(a.cart.Customer)
	a.phone.SetText(a.cart.Phone)
	a.customerFields.SetVisible(a.cart.Customer != "" || a.cart.Phone != "")
	a.renderCart()
}

func (a *app) readDraft() draft {
	bill := a.cart
	if a.business.Category == "Retail" {
		bill.OrderType = "Retail"
	} else if a.orderType.CurrentIndex() == 1 {
		bill.OrderType = "Dine-in"
	} else {
		bill.OrderType = "Takeaway"
	}
	if bill.OrderType == "Dine-in" {
		bill.Table = a.tableNo.Text()
	} else {
		bill.Table = ""
	}
	bill.Customer, bill.Phone = a.customer.Text(), a.phone.Text()
	return bill
}

func (a *app) pull() {
	c, err := a.store.settings()
	if err != nil {
		failure(a.window, err)
		return
	}
	a.business = c
	a.activeGroupOptions()
	a.filterCatalog()
	a.renderCart()
	if a.invView != nil {
		rows := make([][]string, 0, len(c.Products))
		for _, p := range c.Products {
			rows = append(rows, []string{p.SKU, p.Name, groupOf(p), screenMoney(p.Price), amount(p.GST) + "%", strconv.Itoa(p.Stock)})
		}
		a.inventory.replace(rows)
	}
	held := make([][]string, 0, len(c.Held))
	for _, h := range c.Held {
		held = append(held, []string{h.HeldAt.Format("02 Jan 15:04"), h.OrderType, h.Table, h.Customer, strconv.Itoa(len(h.Lines))})
	}
	a.heldRows.replace(held)
	if a.staffView != nil {
		rows := [][]string{}
		a.activeStaff = nil
		for _, p := range c.Staff {
			if !p.Disabled {
				a.activeStaff = append(a.activeStaff, p)
				rows = append(rows, []string{p.Name, p.Role})
			}
		}
		a.staffRows.replace(rows)
	}
	a.refreshSales()
	a.refreshOverview()
}

func (a *app) filterCatalog() {
	if a.search == nil || a.catalogCount == nil {
		return
	}
	query := strings.ToLower(strings.TrimSpace(a.search.Text()))
	a.products = a.products[:0]
	for _, item := range a.business.Products {
		matches := strings.Contains(strings.ToLower(item.Name), query) || strings.Contains(strings.ToLower(item.SKU), query)
		inGroup := a.group == "" || strings.EqualFold(a.group, groupOf(item))
		if matches && inGroup {
			a.products = append(a.products, item)
		}
	}
	a.catalogCount.SetText(itemCount(len(a.products)))
	a.drawProducts()
}

func itemCount(units int) string {
	if units == 1 {
		return "1 item"
	}
	return fmt.Sprintf("%d items", units)
}

func (a *app) showTable() {
	if a.orderType != nil && a.tableField != nil {
		a.tableField.SetVisible(a.business.Category != "Retail" && a.orderType.CurrentIndex() == 1)
	}
}

func (a *app) renderCart() {
	if a.total == nil {
		return
	}
	items := make(map[string]product, len(a.business.Products))
	for _, p := range a.business.Products {
		items[p.ID] = p
	}
	var subtotal, tax int64
	var units int
	for _, entry := range a.cart.Lines {
		p := items[entry.Product]
		net := p.Price * int64(entry.Qty)
		subtotal += net
		tax += (net*p.GST + 5000) / 10000
		units += entry.Qty
	}
	a.cartItems(items)
	a.billCount.SetText(itemCount(units))
	a.subtotal.SetText(screenMoney(subtotal))
	a.tax.SetText(screenMoney(tax))
	a.total.SetText(screenMoney(subtotal + tax))
	if a.paymentButton != nil {
		a.paymentButton.Invalidate()
	}
}

func (a *app) addFirst(clearSearch bool) {
	query := strings.TrimSpace(a.search.Text())
	if query != "" {
		for _, item := range a.business.Products {
			if strings.EqualFold(query, item.SKU) {
				a.addProduct(item)
				if clearSearch && item.Stock > 0 {
					a.search.SetText("")
				}
				return
			}
		}
	}
	if len(a.products) == 1 {
		a.addProduct(a.products[0])
		if clearSearch && a.products[0].Stock > 0 {
			a.search.SetText("")
		}
	}
}

func (a *app) addProduct(p product) {
	if !a.allowBilling() {
		return
	}
	if p.Stock == 0 {
		failure(a.window, errors.New("This item is out of stock"))
		return
	}
	for i := range a.cart.Lines {
		entry := &a.cart.Lines[i]
		if entry.Product == p.ID {
			if entry.Qty >= min(p.Stock, 10000) {
				failure(a.window, errors.New("No further stock is available"))
				return
			}
			entry.Qty++
			a.renderCart()
			return
		}
	}
	a.cart.Lines = append(a.cart.Lines, draftLine{Product: p.ID, Qty: 1})
	a.renderCart()
}

func (a *app) setQty(i int) {
	if !a.allowBilling() {
		return
	}
	entry := a.cart.Lines[i]
	form(a.window, "Change quantity", "Apply", []field{textField("Units", strconv.Itoa(entry.Qty))}, func(v []string) error {
		n, err := strconv.Atoi(strings.TrimSpace(v[0]))
		if err != nil || n < 1 || n > 10000 {
			return errors.New("Enter a quantity between 1 and 10000")
		}
		for _, p := range a.business.Products {
			if p.ID == entry.Product && n > p.Stock {
				return errors.New("This quantity exceeds the available stock")
			}
		}
		a.cart.Lines[i].Qty = n
		a.renderCart()
		return nil
	})
}

func (a *app) refreshSales() {
	if a.salesTotal == nil {
		return
	}
	rows, err := a.store.sales(a.actor.ID, a.historyToday.Checked())
	if err != nil {
		failure(a.window, err)
		return
	}
	a.sales = rows
	model := make([][]string, 0, len(rows))
	var total int64
	for _, r := range rows {
		total += r.Total
		model = append(model, []string{receiptID(r), r.Time.Format("02 Jan 15:04"), r.OrderType, r.Operator, screenMoney(r.Total)})
	}
	a.salesRows.replace(model)
	a.salesTotal.SetText(fmt.Sprintf("%d receipts   ·   %s", len(rows), screenMoney(total)))
}

func (a *app) receipt(r receipt, kitchen bool) {
	var dialog *walk.Dialog
	var closeButton *walk.PushButton
	title := "Receipt"
	summaryLabel, summaryValue := "Total paid", "INR "+amount(r.Total)
	detail := r.Time.Format("02 Jan 2006  ·  15:04")
	if kitchen {
		title = "Kitchen order ticket"
		quantity := 0
		for _, line := range r.Lines {
			quantity += line.Qty
		}
		summaryLabel, summaryValue = "Order", itemCount(quantity)
	} else {
		detail = receiptID(r) + "  ·  " + detail
	}
	body := receiptText(r, kitchen)
	heading := uiLabel(title, 17, true, white)
	heading.EllipsisMode = d.EllipsisEnd
	_, err := (d.Dialog{AssignTo: &dialog, CancelButton: &closeButton, Title: title, Font: baseFont,
		MinSize: d.Size{Width: 500, Height: 485}, Background: d.SolidColorBrush{Color: white},
		Layout: d.VBox{MarginsZero: true, SpacingZero: true}, Children: []d.Widget{
			d.Composite{Background: d.SolidColorBrush{Color: navy},
				Layout:   d.VBox{Margins: d.Margins{Left: 22, Top: 17, Right: 22, Bottom: 17}, Spacing: 6},
				Children: []d.Widget{heading, uiLabel(detail, 9, false, sideText), d.HSpacer{}}},
			d.Composite{StretchFactor: 1,
				Layout: d.VBox{Margins: panelMargins, Spacing: 10}, Children: []d.Widget{
					d.Composite{Background: d.SolidColorBrush{Color: paleBlue},
						Layout:   d.HBox{Margins: d.Margins{Left: 13, Top: 10, Right: 13, Bottom: 10}, Spacing: 8, Alignment: d.AlignHNearVCenter},
						Children: []d.Widget{uiLabel(summaryLabel, 10, true, blue), d.HSpacer{}, uiLabel(summaryValue, 17, true, ink)}},
					d.TextEdit{ReadOnly: true, VScroll: true, Text: strings.ReplaceAll(body, "\n", "\r\n"),
						Accessibility: d.Accessibility{Name: "Print preview"}, StretchFactor: 1, MinSize: d.Size{Height: 178},
						Background: d.SolidColorBrush{Color: soft}, Font: d.Font{Family: "Consolas", PointSize: 11}, TextColor: ink},
					fixedRow(41, d.HSpacer{},
						d.PushButton{AssignTo: &closeButton, Text: "Close", MinSize: d.Size{Width: 82, Height: 34},
							OnClicked: func() { dialog.Cancel() }},
						actionButton("Print…", 112, primary, func() { failure(dialog, printReceipt(dialog, title, body)) })),
				}},
		}}).Run(a.window)
	failure(a.window, err)
}

func (a *app) payment() {
	if !a.allowBilling() {
		return
	}
	methods := []string{"Cash", "UPI", "Card", "Cash + UPI"}
	index := a.tender.CurrentIndex()
	if index < 0 || index >= len(methods) {
		return
	}
	var cash *int64
	if index == 0 || index == 3 {
		if value := strings.TrimSpace(a.cash.Text()); value != "" {
			amount, err := parseMoney(value)
			if err != nil {
				failure(a.window, err)
				return
			}
			cash = &amount
		}
	}
	sale, err := a.store.pay(a.actor.ID, a.readDraft(), methods[index], cash)
	if err != nil {
		failure(a.window, err)
		return
	}
	a.cash.SetText("")
	a.newDraft()
	a.pull()
	a.kick()
	a.receipt(sale, false)
}

func (a *app) holdBill() {
	if !a.allowBilling() {
		return
	}
	if err := a.store.hold(a.actor.ID, a.readDraft()); err != nil {
		failure(a.window, err)
		return
	}
	a.newDraft()
	a.pull()
}
func (a *app) resumeBill() {
	if !a.allowBilling() {
		return
	}
	i := a.heldView.CurrentIndex()
	if i < 0 || i >= len(a.business.Held) {
		return
	}
	if len(a.cart.Lines) > 0 {
		failure(a.window, errors.New("Hold or finish the current bill before resuming another"))
		return
	}
	a.cart = a.business.Held[i]
	a.fillDraft()
	a.navigate(0)
}
func (a *app) kot() {
	if !a.allowBilling() {
		return
	}
	c, err := a.store.settings()
	if err != nil {
		failure(a.window, err)
		return
	}
	r, err := buildReceipt(&c, a.readDraft())
	if err != nil {
		failure(a.window, err)
		return
	}
	a.receipt(r, true)
}

func (a *app) editItem(edit bool) {
	if !a.allowBilling() {
		return
	}
	var p product
	if edit {
		i := a.invView.CurrentIndex()
		if i < 0 || i >= len(a.business.Products) {
			return
		}
		p = a.business.Products[i]
	}
	if form(a.window, "Stock item", "Save item", []field{
		textField("SKU or barcode", p.SKU), textField("Item name", p.Name), textField("Category", p.Group),
		textField("Price before GST (₹)", amount(p.Price)),
		textField("GST rate (%)", amount(p.GST)), textField("Units in stock", strconv.Itoa(p.Stock)),
	}, func(v []string) error {
		if state := a.seat.status(); state != "active" {
			return errors.New(trialLabel(state))
		}
		price, err := parseMoney(v[3])
		if err != nil {
			return err
		}
		gst, err := parseMoney(v[4])
		if err != nil {
			return err
		}
		units, err := strconv.Atoi(strings.TrimSpace(v[5]))
		if err != nil {
			return errors.New("Enter the stock count in whole units")
		}
		return a.store.saveProductFrom(a.actor.ID, product{ID: p.ID, SKU: v[0], Name: v[1], Group: v[2], Price: price, GST: gst, Stock: units}, &p.Stock)
	}) {
		a.pull()
		a.kick()
	}
}

func (a *app) addStaff() {
	if !a.allowBilling() {
		return
	}
	if form(a.window, "Add employee", "Save employee", []field{
		textField("Employee name", ""), pinField("New six-digit PIN"), pinField("Confirm PIN"),
	}, func(v []string) error {
		if v[1] != v[2] {
			return errors.New("The PINs do not match")
		}
		if state := a.seat.status(); state != "active" {
			return errors.New(trialLabel(state))
		}
		return a.store.addStaff(a.actor.ID, v[0], v[1])
	}) {
		a.pull()
	}
}
func (a *app) removeStaff() {
	if !a.allowBilling() {
		return
	}
	i := a.staffView.CurrentIndex()
	if i < 0 || i >= len(a.activeStaff) {
		return
	}
	p := a.activeStaff[i]
	if p.Role != "Employee" {
		failure(a.window, errors.New("The owner profile cannot be removed"))
		return
	}
	if confirm(a.window, "Remove employee", "Remove "+p.Name+" from this PC? Their existing bills stay in sales history.") {
		failure(a.window, a.store.removeStaff(a.actor.ID, p.ID))
		a.pull()
	}
}

func (a *app) viewReceipt() {
	i := a.salesView.CurrentIndex()
	if i >= 0 && i < len(a.sales) {
		a.receipt(a.sales[i], false)
	}
}
func (a *app) export() {
	if a.actor.Role != "Owner" {
		return
	}
	dlg := walk.FileDialog{Title: "Save sales report", FilePath: "ASMs-POS-sales.csv", Filter: "CSV files (*.csv)|*.csv"}
	ok, err := dlg.ShowSave(a.window)
	if err != nil || !ok {
		failure(a.window, err)
		return
	}
	if filepath.Ext(dlg.FilePath) == "" {
		dlg.FilePath += ".csv"
	}
	file, err := os.Create(dlg.FilePath)
	if err != nil {
		failure(a.window, err)
		return
	}
	w := csv.NewWriter(file)
	_ = w.Write([]string{"Receipt", "Time", "Type", "Cashier", "Subtotal (INR)", "GST (INR)", "Total (INR)"})
	for _, r := range a.sales {
		_ = w.Write([]string{receiptID(r), r.Time.Format(time.RFC3339), r.OrderType, csvText(r.Operator), amount(r.Subtotal), amount(r.Tax), amount(r.Total)})
	}
	w.Flush()
	err = errors.Join(w.Error(), file.Close())
	failure(a.window, err)
}
func csvText(s string) string {
	clean := strings.TrimSpace(s)
	if clean != "" && strings.ContainsRune("=+@-", rune(clean[0])) {
		return "'" + s
	}
	return s
}

func (a *app) kick() {
	select {
	case a.wake <- struct{}{}:
	default:
	}
}
func (a *app) syncWorker(ctx context.Context, done chan struct{}) {
	defer close(done)
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.wake:
		case <-ticker.C:
		}
		changed, err := a.store.syncWorkspace(ctx, a.seat.workspaceIdentity())
		msg := "All sales and stock synced"
		if err != nil {
			msg = "Sync pending · " + err.Error()
		}
		a.window.Synchronize(func() {
			if changed && !a.window.IsDisposed() {
				a.pull()
			}
			if a.cloudStatus != nil && !a.cloudStatus.IsDisposed() {
				a.cloudStatus.SetText(msg)
			}
			if a.syncChip != nil && !a.syncChip.IsDisposed() {
				switch {
				case err != nil:
					a.syncChip.SetText("Sync pending")
					a.syncChip.SetTextColor(rust)
				case msg == "All sales and stock synced":
					a.syncChip.SetText("Cloud synced")
					a.syncChip.SetTextColor(green)
				default:
					a.syncChip.SetText("Local counter")
					a.syncChip.SetTextColor(muted)
				}
			}
		})
	}
}

func (a *app) linkCloud() {
	if a.actor.Role != "Owner" {
		return
	}
	p := newPairing()
	err := waitFor(a.window, "Connect cloud sync", "Preparing your secure device link…", func() error {
		_, err := cloudPost(context.Background(), map[string]any{"action": "start", "device": p.Device, "token": p.Token, "code": p.Code})
		return err
	})
	if err != nil {
		failure(a.window, err)
		return
	}
	if err = openSite("https://www.asmtechnologies.in/pos-native-link.html#" + p.Code); err != nil {
		failure(a.window, err)
		return
	}
	form(a.window, "Approve the device link in your browser", "Complete link", nil, func(_ []string) error {
		result, err := cloudPost(context.Background(), map[string]any{"action": "status", "device": p.Device, "token": p.Token})
		if err != nil {
			return err
		}
		if !result.Linked {
			return errors.New("Approve the PC link on the ASM page, then click Complete link")
		}
		token, err := sealToken(p.Token)
		if err != nil {
			return err
		}
		if err = a.store.pair(a.actor.ID, cloudLink{Device: p.Device, ProtectedToken: token}); err != nil {
			return err
		}
		a.kick()
		return nil
	})
}

func (a *app) run() error {
	config, err := a.store.settings()
	if err != nil {
		return err
	}
	a.business = config
	a.newDraft()
	var logo walk.Image
	if image, decodeErr := png.Decode(bytes.NewReader(brandImage)); decodeErr == nil {
		if bitmap, bitmapErr := walk.NewBitmapFromImage(image); bitmapErr == nil {
			logo = bitmap
			defer bitmap.Dispose()
		}
	}
	if err := a.buildWindow(logo); err != nil {
		return err
	}
	a.fillDraft()
	a.updateCheckout()
	a.pull()
	a.wake = make(chan struct{}, 1)
	a.verifySeat = make(chan struct{}, 1)
	a.displaySeat()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	seatDone := make(chan struct{})
	go a.syncWorker(ctx, done)
	go a.pollSeat(ctx, seatDone)
	a.verifySeat <- struct{}{}
	a.kick()
	a.window.Show()
	if err := a.window.SetFullscreen(true); err != nil {
		failure(a.window, err)
	}
	_ = a.search.SetFocus()
	a.window.Run()
	cancel()
	<-done
	<-seatDone
	return nil
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--check-install-connectivity" {
		if checkInstallerConnectivity() {
			os.Exit(0)
		}
		os.Exit(1)
	}
	runtime.LockOSThread()
	local, err := os.UserCacheDir()
	if err != nil {
		failure(nil, err)
		return
	}
	dir := filepath.Join(local, "ASM Technologies", "ASMs POS Desktop")
	if showUpdate(nil, dir, true) {
		return
	}
	s, err := openStore(filepath.Join(dir, "counter.db"))
	if err != nil {
		failure(nil, errors.New("Could not open the local counter database. Close any other ASMs POS Desktop window and try again.\n"+err.Error()))
		return
	}
	defer s.db.Close()
	seat, err := newSeatManager(s, sealToken, unsealToken)
	if err != nil {
		failure(nil, err)
		return
	}
	if !setupSeat(seat) {
		return
	}
	config, err := s.settings()
	if err == nil && config.Shared.Workspace == "" {
		err = waitFor(nil, "Connecting your workspace", "Checking for shared sales and stock…", func() error {
			return s.startWorkspace(context.Background(), seat.workspaceIdentity())
		})
	}
	if err != nil {
		failure(nil, err)
		return
	}
	for {
		actor, ok := bootLogin(s)
		if !ok {
			return
		}
		a := app{store: s, actor: actor, dir: dir, seat: seat}
		if err = a.run(); err != nil {
			failure(nil, err)
			return
		}
		if !a.locked {
			return
		}
	}
}
