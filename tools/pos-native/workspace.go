package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

const workspaceEndpoint = "https://www.asmtechnologies.in/api/pos-workspace"

var sharedReceiptsBucket = []byte("shared-receipts")

type workspaceEvent struct {
	ID       string          `json:"id"`
	Kind     string          `json:"kind"`
	Value    json.RawMessage `json:"value"`
	Origin   string          `json:"origin,omitempty"`
	Position uint64          `json:"position,omitempty"`
}

type sharedBusiness struct {
	Name     string
	Category string
}
type sharedProduct struct {
	ID    string `json:"id"`
	SKU   string `json:"sku"`
	Name  string `json:"name"`
	Group string `json:"group"`
	Price int64  `json:"price"`
	GST   int64  `json:"gst"`
	Delta int    `json:"delta"`
	Mode  string `json:"mode"`
}

type sharedLine struct {
	ID    string  `json:"id"`
	SKU   string  `json:"sku"`
	Name  string  `json:"name"`
	Qty   int     `json:"qty"`
	Price int64   `json:"price"`
	Tax   float64 `json:"tax"`
}

type sharedSale struct {
	ID            string           `json:"id"`
	Number        string           `json:"number"`
	Time          int64            `json:"time"`
	Mode          string           `json:"mode"`
	Fulfillment   string           `json:"fulfillment"`
	Table         string           `json:"table,omitempty"`
	CustomerName  string           `json:"customerName,omitempty"`
	CustomerPhone string           `json:"customerPhone,omitempty"`
	OperatorName  string           `json:"operatorName,omitempty"`
	OperatorID    string           `json:"operatorId,omitempty"`
	BusinessName  string           `json:"businessName,omitempty"`
	Lines         []sharedLine     `json:"lines"`
	Subtotal      int64            `json:"subtotal"`
	Tax           int64            `json:"tax"`
	Total         int64            `json:"total"`
	Payments      []map[string]any `json:"payments"`
	CashReceived  *int64           `json:"cashReceived,omitempty"`
	ChangeDue     *int64           `json:"changeDue,omitempty"`
	WorkSale      bool             `json:"workSale"`
	Legacy        bool             `json:"legacy,omitempty"`
}

type sharedState struct {
	Workspace string
	Cursor    uint64
	Business  sharedBusiness
	Catalog   map[string]product
	Pending   []workspaceEvent
}

type workspaceResponse struct {
	OK, More bool
	Message  string
	Access   struct{ Workspace, State string }
	Cursor   uint64
	Events   []workspaceEvent
}

func sharedCategory(label string) string {
	switch label {
	case "Retail":
		return "retail"
	case "Café":
		return "cafe"
	default:
		return "restaurant"
	}
}
func localCategory(category string) string {
	switch category {
	case "retail":
		return "Retail"
	case "cafe":
		return "Café"
	default:
		return "Restaurant"
	}
}
func sharedMode(category string) string {
	if category == "Retail" {
		return "retail"
	}
	return "restaurant"
}

func eventWith(id, kind string, value any) workspaceEvent {
	raw, _ := json.Marshal(value)
	return workspaceEvent{ID: id, Kind: kind, Value: raw}
}
func (c *counter) queueBusiness() {
	if c.Shared.Workspace == "" || c.Shared.Business.Name != "" {
		return
	}
	c.Shared.Pending = append(c.Shared.Pending, eventWith("business", "business", map[string]string{"name": c.Business, "category": sharedCategory(c.Category)}))
}
func (c *counter) queueProduct(p product, delta int) {
	if c.Shared.Workspace == "" {
		return
	}
	c.Shared.Pending = append(c.Shared.Pending, eventWith(newID(), "item", sharedProduct{
		ID: p.ID, SKU: p.SKU, Name: p.Name, Group: p.Group, Price: p.Price, GST: p.GST, Delta: delta, Mode: sharedMode(c.Category),
	}))
}
func (c *counter) queueReceipt(r receipt, legacy bool) {
	if c.Shared.Workspace == "" {
		return
	}
	id := r.SharedID
	if id == "" {
		id = newID()
	}
	order := "takeaway"
	if r.OrderType == "Dine-in" {
		order = "dine-in"
	}
	lines := make([]sharedLine, 0, len(r.Lines))
	for _, line := range r.Lines {
		itemID := line.ProductID
		if itemID == "" {
			itemID = line.SKU
			for _, item := range c.Products {
				if item.SKU == line.SKU {
					itemID = item.ID
					break
				}
			}
		}
		var rate float64
		if line.Net > 0 {
			rate = float64(line.Tax) * 100 / float64(line.Net)
		}
		lines = append(lines, sharedLine{ID: itemID, SKU: line.SKU, Name: line.Name, Qty: line.Qty, Price: line.Unit, Tax: rate})
	}
	payments := make([]map[string]any, 0, len(r.Payments))
	for _, p := range r.Payments {
		payments = append(payments, map[string]any{"method": p.Method, "amount": p.Amount})
	}
	c.Shared.Pending = append(c.Shared.Pending, eventWith(id, "sale", sharedSale{
		ID: id, Number: receiptID(r), Time: r.Time.UnixMilli(), Mode: sharedMode(r.Category), Fulfillment: order, Table: r.Table,
		CustomerName: r.Customer, CustomerPhone: r.Phone, OperatorName: r.Operator, OperatorID: r.OperatorID, BusinessName: r.Business,
		Lines: lines, Subtotal: r.Subtotal, Tax: r.Tax, Total: r.Total, Payments: payments, CashReceived: r.Tendered, ChangeDue: r.Change,
		WorkSale: true, Legacy: legacy,
	}))
}

func requestWorkspace(ctx context.Context, seat seatRecord, cursor uint64, events []workspaceEvent) (workspaceResponse, error) {
	var reply workspaceResponse
	raw, err := json.Marshal(map[string]any{"device": seat.Device, "proof": seat.Proof, "cursor": cursor, "events": append([]workspaceEvent{}, events...)})
	if err != nil {
		return reply, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, workspaceEndpoint, bytes.NewReader(raw))
	if err != nil {
		return reply, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := seatClient.Do(req)
	if err != nil {
		return reply, err
	}
	defer res.Body.Close()
	if err = json.NewDecoder(io.LimitReader(res.Body, 6<<20)).Decode(&reply); err != nil {
		return reply, errors.New("Workspace sync is unavailable")
	}
	if res.StatusCode != http.StatusOK || !reply.OK || reply.Access.Workspace == "" {
		if reply.Message == "" {
			reply.Message = "Workspace sync is unavailable"
		}
		return reply, errors.New(reply.Message)
	}
	return reply, nil
}

func (m *seatManager) workspaceIdentity() seatRecord {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.record
}

func (s *store) startWorkspace(ctx context.Context, seat seatRecord) error {
	c, err := s.settings()
	if err != nil || c.Shared.Workspace != "" {
		return err
	}
	reply, err := requestWorkspace(ctx, seat, 0, nil)
	if err != nil {
		return err
	}
	return s.edit(func(next *counter, tx *bolt.Tx) error {
		if next.Shared.Workspace != "" {
			return nil
		}
		history := tx.Bucket(salesBucket)
		if len(reply.Events) > 0 && (len(next.Products) > 0 || history.Stats().KeyN > 0) {
			return errors.New("This PC has existing stock or sales. Contact ASM Technologies before merging it into a populated workspace.")
		}
		next.Shared.Workspace = reply.Access.Workspace
		next.Shared.Catalog = map[string]product{}
		if len(reply.Events) == 0 && next.Business != "" {
			next.queueBusiness()
			for _, p := range next.Products {
				next.queueProduct(p, p.Stock)
			}
			if err := history.ForEach(func(_, raw []byte) error {
				var r receipt
				if err := json.Unmarshal(raw, &r); err != nil {
					return err
				}
				next.queueReceipt(r, true)
				return nil
			}); err != nil {
				return err
			}
		}
		_, err := acceptWorkspace(next, tx, reply, seat.Device)
		return err
	})
}

func (s *store) syncWorkspace(ctx context.Context, seat seatRecord) (bool, error) {
	changed := false
	for {
		c, err := s.settings()
		if err != nil {
			return changed, err
		}
		size := min(10, len(c.Shared.Pending))
		reply, err := requestWorkspace(ctx, seat, c.Shared.Cursor, c.Shared.Pending[:size])
		if err != nil {
			return changed, err
		}
		if len(reply.Events) > 0 {
			err = s.edit(func(next *counter, tx *bolt.Tx) error {
				applied, err := acceptWorkspace(next, tx, reply, seat.Device)
				changed = changed || applied
				return err
			})
			if err != nil {
				return changed, err
			}
		}
		if reply.Access.State != "active" {
			return changed, errors.New("Workspace " + reply.Access.State)
		}
		if !reply.More && (len(reply.Events) == 0 || len(c.Shared.Pending) <= size) {
			return changed, nil
		}
	}
}

func applyWorkspaceStock(catalog map[string]product, event workspaceEvent) error {
	switch event.Kind {
	case "item":
		var p sharedProduct
		if err := json.Unmarshal(event.Value, &p); err != nil {
			return err
		}
		catalog[p.ID] = product{ID: p.ID, SKU: p.SKU, Name: p.Name, Group: p.Group, Price: p.Price, GST: p.GST, Stock: catalog[p.ID].Stock + p.Delta}
	case "sale":
		var sale sharedSale
		if err := json.Unmarshal(event.Value, &sale); err != nil {
			return err
		}
		if sale.Legacy {
			return nil
		}
		for _, line := range sale.Lines {
			if p, ok := catalog[line.ID]; ok {
				p.Stock -= line.Qty
				catalog[line.ID] = p
			}
		}
	}
	return nil
}

func acceptWorkspace(next *counter, tx *bolt.Tx, reply workspaceResponse, device string) (bool, error) {
	shared := &next.Shared
	if shared.Workspace != reply.Access.Workspace {
		return false, errors.New("This PC is connected to another workspace")
	}
	if reply.Cursor < shared.Cursor {
		return false, nil
	}
	if shared.Catalog == nil {
		shared.Catalog = map[string]product{}
	}
	echoed := map[string]bool{}
	for _, event := range reply.Events {
		echoed[event.ID] = true
		if event.Position <= shared.Cursor {
			continue
		}
		if event.Kind == "business" {
			if err := json.Unmarshal(event.Value, &shared.Business); err != nil {
				return false, err
			}
			if len(next.Staff) > 0 {
				next.Business = shared.Business.Name
				next.Category = localCategory(shared.Business.Category)
			}
		}
		if event.Kind == "sale" && event.Origin != device {
			var sale sharedSale
			if err := json.Unmarshal(event.Value, &sale); err != nil {
				return false, err
			}
			if err := storeWorkspaceReceipt(tx, sale); err != nil {
				return false, err
			}
		}
		if err := applyWorkspaceStock(shared.Catalog, event); err != nil {
			return false, err
		}
	}
	shared.Cursor = reply.Cursor
	pending := shared.Pending[:0]
	view := make(map[string]product, len(shared.Catalog))
	for id, p := range shared.Catalog {
		view[id] = p
	}
	for _, event := range shared.Pending {
		if echoed[event.ID] {
			continue
		}
		pending = append(pending, event)
		if err := applyWorkspaceStock(view, event); err != nil {
			return false, err
		}
	}
	shared.Pending = pending
	next.Products = next.Products[:0]
	for _, p := range view {
		next.Products = append(next.Products, p)
	}
	sortProducts(next.Products)
	return len(reply.Events) > 0, nil
}

func storeWorkspaceReceipt(tx *bolt.Tx, sale sharedSale) error {
	order := "Takeaway"
	if sale.Mode == "retail" {
		order = "Retail"
	} else if sale.Fulfillment == "dine-in" {
		order = "Dine-in"
	}
	r := receipt{SharedID: sale.ID, SharedNumber: sale.Number, Time: time.UnixMilli(sale.Time), Business: sale.BusinessName,
		OrderType: order, Category: localCategory(sale.Mode), Table: sale.Table, Customer: sale.CustomerName, Phone: sale.CustomerPhone,
		Operator: sale.OperatorName, OperatorID: sale.OperatorID, Subtotal: sale.Subtotal, Tax: sale.Tax, Total: sale.Total,
		Tendered: sale.CashReceived, Change: sale.ChangeDue}
	for _, line := range sale.Lines {
		sku := line.SKU
		if sku == "" {
			sku = line.ID
		}
		net := line.Price * int64(line.Qty)
		r.Lines = append(r.Lines, receiptLine{ProductID: line.ID, SKU: sku, Name: line.Name, Qty: line.Qty, Unit: line.Price, Net: net, Tax: int64(float64(net)*line.Tax/100 + 0.5)})
	}
	for _, p := range sale.Payments {
		method, _ := p["method"].(string)
		amount, _ := p["amount"].(float64)
		r.Payments = append(r.Payments, payment{Method: method, Amount: int64(amount)})
	}
	raw, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return tx.Bucket(sharedReceiptsBucket).Put([]byte(strings.TrimSpace(sale.ID)), raw)
}
