package main

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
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

var navy = walk.RGB(18, 28, 57)
var muted = walk.RGB(83, 99, 128)
var ink = walk.RGB(25, 38, 68)
var paper = walk.RGB(241, 245, 252)
var baseFont = d.Font{Family: "Segoe UI", PointSize: 10}
var panelMargins = d.Margins{Left: 14, Top: 12, Right: 14, Bottom: 12}
var categories = []string{"Restaurant", "Café", "Retail"}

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
	var children []d.Widget
	for i, f := range fields {
		var control d.Widget
		if len(f.Choices) > 0 {
			index := 0
			for j, value := range f.Choices {
				if value == f.Value {
					index = j
				}
			}
			control = d.ComboBox{AssignTo: &choices[i], Model: f.Choices, CurrentIndex: index}
		} else {
			control = d.LineEdit{AssignTo: &edits[i], Text: f.Value, PasswordMode: f.Hidden, MaxLength: f.Limit}
		}
		children = append(children, d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 4}, Children: []d.Widget{
			d.Label{Text: f.Label, TextColor: ink}, control}})
	}
	children = append(children, d.Label{AssignTo: &errText, TextColor: walk.RGB(150, 39, 45)})
	children = append(children, d.Composite{Layout: d.HBox{MarginsZero: true}, Children: []d.Widget{
		d.HSpacer{}, d.PushButton{AssignTo: &no, Text: "Cancel", OnClicked: func() { dialog.Cancel() }},
		d.PushButton{AssignTo: &yes, Text: button, OnClicked: func() {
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
	def := d.Dialog{AssignTo: &dialog, DefaultButton: &yes, CancelButton: &no, Title: title, Font: baseFont, MinSize: d.Size{Width: 430}, Layout: d.VBox{Margins: panelMargins, Spacing: 9}, Children: children}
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
			textField("Business name", ""), choiceField("Business type", categories, "Restaurant"), textField("Owner name", ""),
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
	var profiles []string
	people := make(map[string]string)
	for _, p := range c.Staff {
		if p.Disabled {
			continue
		}
		label := p.Name + "  ·  " + p.Role
		people[label] = p.ID
		profiles = append(profiles, label)
	}
	if len(profiles) == 0 {
		failure(nil, errors.New("This counter has no active owner"))
		return person{}, false
	}
	var actor person
	ok := form(nil, c.Business+" — Select a profile", "Unlock", []field{
		choiceField("Owner or employee profile", profiles, profiles[0]), pinField("Six-digit PIN"),
	}, func(v []string) error { var err error; actor, err = s.login(people[v[0]], v[1]); return err })
	return actor, ok
}

func waitFor(owner walk.Form, title, message string, work func() error) error {
	var dialog *walk.Dialog
	var bar *walk.ProgressBar
	err := (d.Dialog{AssignTo: &dialog, Title: title, Font: baseFont, MinSize: d.Size{Width: 420}, FixedSize: true,
		Layout:   d.VBox{Margins: panelMargins, Spacing: 11},
		Children: []d.Widget{d.Label{Text: message}, d.ProgressBar{AssignTo: &bar, MarqueeMode: true}},
	}).Create(owner)
	if err != nil {
		return err
	}
	result := make(chan error, 1)
	go func() {
		result <- work()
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
	return d.TableView{AssignTo: view, Model: model, Columns: columns, LastColumnStretched: true, AlternatingRowBG: true}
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
	store                                                          *store
	dir                                                            string
	actor                                                          person
	window                                                         *walk.MainWindow
	tabs                                                           *walk.TabWidget
	business                                                       counter
	cart                                                           draft
	catalog, cartRows, inventory, salesRows, heldRows, staffRows   grid
	catalogView, cartView, invView, salesView, heldView, staffView *walk.TableView
	search, tableNo, customer, phone                               *walk.LineEdit
	orderType                                                      *walk.ComboBox
	total, salesTotal, cloudStatus                                 *walk.Label
	historyToday                                                   *walk.CheckBox
	products                                                       []product
	sales                                                          []receipt
	activeStaff                                                    []person
	wake                                                           chan struct{}
	locked                                                         bool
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
	a.tableNo.SetText(a.cart.Table)
	a.customer.SetText(a.cart.Customer)
	a.phone.SetText(a.cart.Phone)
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
	a.filterCatalog()
	a.renderCart()
	if a.invView != nil {
		rows := make([][]string, 0, len(c.Products))
		for _, p := range c.Products {
			rows = append(rows, []string{p.SKU, p.Name, money(p.Price), amount(p.GST) + "%", strconv.Itoa(p.Stock)})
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
}
func (a *app) filterCatalog() {
	if a.search == nil {
		return
	}
	query := strings.ToLower(strings.TrimSpace(a.search.Text()))
	rows := [][]string{}
	a.products = nil
	for _, p := range a.business.Products {
		if strings.Contains(strings.ToLower(p.Name), query) || strings.Contains(strings.ToLower(p.SKU), query) {
			a.products = append(a.products, p)
			rows = append(rows, []string{p.SKU, p.Name, money(p.Price), strconv.Itoa(p.Stock)})
		}
	}
	a.catalog.replace(rows)
	if len(rows) > 0 && a.catalogView != nil {
		a.catalogView.SetCurrentIndex(0)
	}
}
func (a *app) renderCart() {
	if a.total == nil {
		return
	}
	items := make(map[string]product)
	for _, p := range a.business.Products {
		items[p.ID] = p
	}
	var rows [][]string
	var total int64
	for _, l := range a.cart.Lines {
		p := items[l.Product]
		net := p.Price * int64(l.Qty)
		tax := (net*p.GST + 5000) / 10000
		total += net + tax
		rows = append(rows, []string{p.Name, strconv.Itoa(l.Qty), money(net + tax)})
	}
	a.cartRows.replace(rows)
	a.total.SetText("Total  " + money(total))
}

func (a *app) addSelected(scan bool) {
	i := a.catalogView.CurrentIndex()
	if scan {
		query := strings.TrimSpace(a.search.Text())
		for row, p := range a.products {
			if strings.EqualFold(query, p.SKU) {
				i = row
				break
			}
		}
	}
	if i < 0 || i >= len(a.products) {
		return
	}
	p := a.products[i]
	if p.Stock == 0 {
		failure(a.window, errors.New("This item is out of stock"))
		return
	}
	for j := range a.cart.Lines {
		entry := &a.cart.Lines[j]
		if entry.Product == p.ID {
			if entry.Qty >= min(p.Stock, 10000) {
				failure(a.window, errors.New("No further stock is available"))
				return
			}
			entry.Qty++
			a.renderCart()
			if scan {
				a.search.SetText("")
			}
			return
		}
	}
	a.cart.Lines = append(a.cart.Lines, draftLine{Product: p.ID, Qty: 1})
	a.renderCart()
	if scan {
		a.search.SetText("")
	}
}

func (a *app) setQty(remove bool) {
	i := a.cartView.CurrentIndex()
	if i < 0 || i >= len(a.cart.Lines) {
		return
	}
	if remove {
		a.cart.Lines = append(a.cart.Lines[:i], a.cart.Lines[i+1:]...)
		a.renderCart()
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
		model = append(model, []string{receiptID(r), r.Time.Format("02 Jan 15:04"), r.OrderType, r.Operator, money(r.Total)})
	}
	a.salesRows.replace(model)
	a.salesTotal.SetText(fmt.Sprintf("%d receipts   ·   %s", len(rows), money(total)))
}

func (a *app) receipt(r receipt, kitchen bool) {
	var dialog *walk.Dialog
	title := "Receipt"
	if kitchen {
		title = "Kitchen order ticket"
	}
	body := receiptText(r, kitchen)
	_, err := (d.Dialog{AssignTo: &dialog, Title: title, Font: baseFont, MinSize: d.Size{Width: 440, Height: 525}, Layout: d.VBox{Margins: panelMargins, Spacing: 8},
		Children: []d.Widget{d.Label{Text: r.Business, TextColor: ink, Font: d.Font{Family: "Segoe UI", PointSize: 16, Bold: true}},
			d.TextEdit{ReadOnly: true, VScroll: true, Text: strings.ReplaceAll(body, "\n", "\r\n"), Font: d.Font{Family: "Consolas", PointSize: 11}},
			line(d.HSpacer{}, btn("Print…", func() { failure(dialog, printReceipt(dialog, title, body)) }), btn("Close", func() { dialog.Cancel() })),
		}}).Run(a.window)
	failure(a.window, err)
}

func (a *app) payment() {
	bill := a.readDraft()
	c, err := a.store.settings()
	if err != nil {
		failure(a.window, err)
		return
	}
	preview, err := buildReceipt(&c, bill)
	if err != nil {
		failure(a.window, err)
		return
	}
	var sale receipt
	if form(a.window, "Record payment — "+money(preview.Total), "Save bill", []field{
		choiceField("Payment method", []string{"Cash", "UPI", "Card", "Cash + UPI"}, "Cash"),
		textField("Cash received (optional for Cash, required for split)", ""),
	}, func(v []string) error {
		var cash *int64
		if strings.TrimSpace(v[1]) != "" {
			n, err := parseMoney(v[1])
			if err != nil {
				return err
			}
			cash = &n
		}
		var err error
		sale, err = a.store.pay(a.actor.ID, bill, v[0], cash)
		return err
	}) {
		a.newDraft()
		a.pull()
		a.kick()
		a.receipt(sale, false)
	}
}

func (a *app) holdBill() {
	if err := a.store.hold(a.actor.ID, a.readDraft()); err != nil {
		failure(a.window, err)
		return
	}
	a.newDraft()
	a.pull()
}
func (a *app) resumeBill() {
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
	a.tabs.SetCurrentIndex(0)
}
func (a *app) kot() {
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
	var p product
	if edit {
		i := a.invView.CurrentIndex()
		if i < 0 || i >= len(a.business.Products) {
			return
		}
		p = a.business.Products[i]
	}
	if form(a.window, "Stock item", "Save item", []field{
		textField("SKU or barcode", p.SKU), textField("Item name", p.Name), textField("Price before GST (₹)", amount(p.Price)),
		textField("GST rate (%)", amount(p.GST)), textField("Units in stock", strconv.Itoa(p.Stock)),
	}, func(v []string) error {
		price, err := parseMoney(v[2])
		if err != nil {
			return err
		}
		gst, err := parseMoney(v[3])
		if err != nil {
			return err
		}
		units, err := strconv.Atoi(strings.TrimSpace(v[4]))
		if err != nil {
			return errors.New("Enter the stock count in whole units")
		}
		return a.store.saveProduct(a.actor.ID, product{ID: p.ID, SKU: v[0], Name: v[1], Price: price, GST: gst, Stock: units})
	}) {
		a.pull()
		a.kick()
	}
}

func (a *app) addStaff() {
	if form(a.window, "Add employee", "Save employee", []field{
		textField("Employee name", ""), pinField("New six-digit PIN"), pinField("Confirm PIN"),
	}, func(v []string) error {
		if v[1] != v[2] {
			return errors.New("The PINs do not match")
		}
		return a.store.addStaff(a.actor.ID, v[0], v[1])
	}) {
		a.pull()
	}
}
func (a *app) removeStaff() {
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
		msg, err := a.store.syncOnce(ctx, unsealToken)
		if err != nil {
			msg = "Sync pending · " + err.Error()
		}
		a.window.Synchronize(func() {
			if a.cloudStatus != nil && !a.cloudStatus.IsDisposed() {
				a.cloudStatus.SetText(msg)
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
	isOwner := a.actor.Role == "Owner"
	orderTypes := []string{"Takeaway", "Dine-in"}
	if config.Category == "Retail" {
		orderTypes = []string{"Retail"}
	}
	billControls := []d.Widget{d.Label{Text: "Current bill", Font: d.Font{Family: "Segoe UI", PointSize: 15, Bold: true}},
		line(d.ComboBox{AssignTo: &a.orderType, Model: orderTypes, CurrentIndex: 0}, d.LineEdit{AssignTo: &a.tableNo, CueBanner: "Table number", MaxLength: 25, Visible: config.Category != "Retail"}),
		table(&a.cartView, &a.cartRows, col("Item", 160), col("Qty", 55), col("Amount", 90)),
		line(btn("Quantity…", func() { a.setQty(false) }), btn("Remove", func() { a.setQty(true) })),
		d.LineEdit{AssignTo: &a.customer, CueBanner: "Customer name (optional)", MaxLength: 80},
		d.LineEdit{AssignTo: &a.phone, CueBanner: "Phone number (optional)", MaxLength: 24},
		d.Label{AssignTo: &a.total, Text: "Total  ₹0.00", Font: d.Font{Family: "Segoe UI", PointSize: 17, Bold: true}, TextColor: ink},
		line(btn("Hold bill", a.holdBill), d.PushButton{Text: "KOT preview", OnClicked: a.kot, Visible: config.Category != "Retail"}, btn("Record payment…", a.payment)),
	}
	pages := []d.TabPage{
		{Title: "Billing", Layout: d.HBox{Margins: panelMargins, Spacing: 12}, Children: []d.Widget{
			d.Composite{StretchFactor: 3, Layout: d.VBox{MarginsZero: true}, Children: []d.Widget{
				d.Label{Text: "Item catalogue", Font: d.Font{Family: "Segoe UI", PointSize: 15, Bold: true}},
				line(d.LineEdit{AssignTo: &a.search, CueBanner: "Search items or scan SKU", OnTextChanged: a.filterCatalog,
					OnKeyDown: func(key walk.Key) {
						if key == walk.KeyReturn {
							a.addSelected(true)
						}
					}},
					btn("Add to bill", func() { a.addSelected(false) })),
				table(&a.catalogView, &a.catalog, col("SKU", 115), col("Item", 220), col("Price", 95), col("Available", 85)),
			}},
			d.Composite{StretchFactor: 2, Layout: d.VBox{MarginsZero: true}, Children: billControls},
		}},
		{Title: "Held bills", Layout: d.VBox{Margins: panelMargins}, Children: []d.Widget{
			table(&a.heldView, &a.heldRows, col("Held at", 150), col("Order", 110), col("Table", 100), col("Customer", 160), col("Items", 70)),
			line(btn("Resume selected bill", a.resumeBill), d.HSpacer{}),
		}},
		{Title: "Sales", Layout: d.VBox{Margins: panelMargins}, Children: []d.Widget{
			line(d.CheckBox{AssignTo: &a.historyToday, Text: "Today only", Checked: true, OnCheckedChanged: a.refreshSales}, d.HSpacer{},
				d.Label{AssignTo: &a.salesTotal, TextColor: ink, Font: d.Font{Family: "Segoe UI", PointSize: 12, Bold: true}}),
			table(&a.salesView, &a.salesRows, col("Receipt", 130), col("Time", 130), col("Order", 120), col("Cashier", 160), col("Total", 100)),
			line(btn("Open receipt", a.viewReceipt), d.PushButton{Text: "Export CSV", OnClicked: a.export, Visible: isOwner}, d.HSpacer{}),
		}},
	}
	if isOwner {
		pages = append(pages,
			d.TabPage{Title: "Inventory", Layout: d.VBox{Margins: panelMargins}, Children: []d.Widget{
				table(&a.invView, &a.inventory, col("SKU", 130), col("Item", 230), col("Price", 110), col("GST", 75), col("Stock", 80)),
				line(btn("Add item…", func() { a.editItem(false) }), btn("Edit selected…", func() { a.editItem(true) }), d.HSpacer{}),
			}},
			d.TabPage{Title: "Team", Layout: d.VBox{Margins: panelMargins}, Children: []d.Widget{
				table(&a.staffView, &a.staffRows, col("Profile", 250), col("Role", 140)),
				line(btn("Add employee…", a.addStaff), btn("Remove employee…", a.removeStaff), d.HSpacer{}),
			}},
			d.TabPage{Title: "Cloud and Updates", Layout: d.VBox{Margins: panelMargins, Spacing: 12}, Children: []d.Widget{
				d.Label{Text: "Cloud sync", Font: d.Font{Family: "Segoe UI", PointSize: 16, Bold: true}, TextColor: ink},
				d.Label{AssignTo: &a.cloudStatus, Text: "Checking cloud status…", TextColor: muted},
				line(btn("Link ASM account…", a.linkCloud), btn("Sync now", a.kick), d.HSpacer{}),
				d.Label{Text: "Desktop updates", Font: d.Font{Family: "Segoe UI", PointSize: 16, Bold: true}, TextColor: ink},
				d.Label{Text: "Installed version " + version, TextColor: muted},
				line(btn("Check for updates…", func() {
					if showUpdate(a.window, a.dir, false) {
						a.window.Close()
					}
				}), d.HSpacer{}),
				d.VSpacer{},
			}},
		)
	}
	var screenButton *walk.PushButton
	setFullscreen := func(fullscreen bool) {
		if err := a.window.SetFullscreen(fullscreen); err != nil {
			failure(a.window, err)
			return
		}
		if fullscreen {
			screenButton.SetText("Exit full screen")
		} else {
			screenButton.SetText("Full screen")
		}
	}
	err = (d.MainWindow{AssignTo: &a.window, Title: config.Business + " — ASMs POS Desktop", Font: baseFont,
		MinSize: d.Size{Width: 860, Height: 570}, Size: d.Size{Width: 1140, Height: 740}, Background: d.SolidColorBrush{Color: paper},
		Layout: d.VBox{MarginsZero: true, Spacing: 0}, Children: []d.Widget{
			d.Composite{Layout: d.HBox{Margins: d.Margins{Left: 20, Top: 14, Right: 20, Bottom: 14}}, Background: d.SolidColorBrush{Color: navy}, Children: []d.Widget{
				d.Composite{Layout: d.VBox{MarginsZero: true, Spacing: 2}, Background: d.SolidColorBrush{Color: navy}, Children: []d.Widget{
					d.Label{Text: config.Business, TextColor: walk.RGB(255, 255, 255), Font: d.Font{Family: "Segoe UI", PointSize: 18, Bold: true}},
					d.Label{Text: "ASMs POS Desktop  ·  " + config.Category + "  ·  " + a.actor.Name, TextColor: walk.RGB(209, 221, 245)},
				}}, d.HSpacer{}, d.PushButton{AssignTo: &screenButton, Text: "Full screen",
					OnClicked: func() { setFullscreen(!a.window.Fullscreen()) }},
				btn("Lock counter", func() {
					if len(a.cart.Lines) > 0 {
						if err := a.store.hold(a.actor.ID, a.readDraft()); err != nil {
							failure(a.window, err)
							return
						}
					}
					a.locked = true
					a.window.Close()
				}),
			}},
			d.TabWidget{AssignTo: &a.tabs, Pages: pages},
		}}).Create()
	if err != nil {
		return err
	}
	a.fillDraft()
	a.pull()
	a.wake = make(chan struct{}, 1)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go a.syncWorker(ctx, done)
	a.kick()
	a.window.Show()
	setFullscreen(true)
	a.window.Run()
	cancel()
	<-done
	return nil
}

func main() {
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
	for {
		actor, ok := bootLogin(s)
		if !ok {
			return
		}
		a := app{store: s, actor: actor, dir: dir}
		if err = a.run(); err != nil {
			failure(nil, err)
			return
		}
		if !a.locked {
			return
		}
	}
}
