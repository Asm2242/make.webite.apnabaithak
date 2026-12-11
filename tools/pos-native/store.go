package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

const maxAmount = int64(1_000_000_000)

var stateBucket = []byte("counter")
var salesBucket = []byte("sales")
var stateKey = []byte("settings")

type person struct {
	ID, Name, Role string
	Salt, Hash     []byte
	Failures       int
	BlockUntil     time.Time
	Disabled       bool
}

type product struct {
	ID, SKU, Name, Group string
	Price, GST           int64
	Stock                int
}

type draftLine struct {
	Product string
	Qty     int
}

type draft struct {
	ID, OrderType, Table, Customer, Phone string
	Lines                                 []draftLine
	HeldAt                                time.Time
}

type receiptLine struct {
	ProductID, SKU, Name string
	Qty                  int
	Unit, Net, Tax       int64
}

type payment struct {
	Method string
	Amount int64
}

type receipt struct {
	Seq                                      uint64
	SharedID, SharedNumber                   string
	Time                                     time.Time
	Business, Category, Operator, OperatorID string
	OrderType, Table, Customer, Phone        string
	Lines                                    []receiptLine
	Subtotal, Tax, Total                     int64
	Payments                                 []payment
	Tendered, Change                         *int64
}

type cloudLink struct {
	Device         string
	ProtectedToken []byte
	LastSent       uint64
	LastRevision   uint64
}

type counter struct {
	Business, Category string
	Staff              []person
	Products           []product
	Held               []draft
	Cloud              cloudLink
	Seat               []byte
	Revision           uint64
	Shared             sharedState
}

type store struct{ db *bolt.DB }

func openStore(path string) (*store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	db, err := bolt.Open(path, 0600, &bolt.Options{Timeout: 900 * time.Millisecond})
	if err != nil {
		return nil, err
	}
	err = db.Update(func(tx *bolt.Tx) error {
		for _, key := range [][]byte{stateBucket, salesBucket, sharedReceiptsBucket} {
			if _, err := tx.CreateBucketIfNotExists(key); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		db.Close()
		return nil, err
	}
	return &store{db}, nil
}

func readCounter(tx *bolt.Tx) (counter, error) {
	var c counter
	if b := tx.Bucket(stateBucket).Get(stateKey); b != nil {
		if err := json.Unmarshal(b, &c); err != nil {
			return c, err
		}
	}
	return c, nil
}

func (s *store) settings() (counter, error) {
	var c counter
	err := s.db.View(func(tx *bolt.Tx) error { var err error; c, err = readCounter(tx); return err })
	return c, err
}

func (s *store) attachSeatBackup(link cloudLink) error {
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if c.Cloud.Device != link.Device {
			c.Cloud = link
		}
		return nil
	})
}

func (s *store) saveSeat(seat []byte) error {
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		c.Seat = seat
		return nil
	})
}

func (s *store) edit(fn func(*counter, *bolt.Tx) error) error {
	return s.db.Update(func(tx *bolt.Tx) error {
		c, err := readCounter(tx)
		if err != nil {
			return err
		}
		if err = fn(&c, tx); err != nil {
			return err
		}
		b, err := json.Marshal(c)
		if err != nil {
			return err
		}
		return tx.Bucket(stateBucket).Put(stateKey, b)
	})
}

func newID() string {
	var value [16]byte
	rand.Read(value[:])
	return hex.EncodeToString(value[:])
}

func derive(pin string, salt []byte) []byte {
	hash, _ := pbkdf2.Key(sha256.New, pin, salt, 160000, 32)
	return hash
}

func validPIN(pin string) bool {
	return len(pin) == 6 && strings.IndexFunc(pin, func(r rune) bool { return r < '0' || r > '9' }) == -1
}

func makePerson(name, role, pin string) (person, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 50 {
		return person{}, errors.New("Enter a name of up to 50 characters")
	}
	if !validPIN(pin) {
		return person{}, errors.New("Enter a six-digit PIN")
	}
	salt := make([]byte, 32)
	rand.Read(salt)
	return person{ID: newID(), Name: name, Role: role, Salt: salt, Hash: derive(pin, salt)}, nil
}

func (s *store) setup(business, category, name, pin string) error {
	business = strings.TrimSpace(business)
	if business == "" || len([]rune(business)) > 80 {
		return errors.New("Enter a business name of up to 80 characters")
	}
	if category != "Restaurant" && category != "Café" && category != "Retail" {
		return errors.New("Choose a business category")
	}
	owner, err := makePerson(name, "Owner", pin)
	if err != nil {
		return err
	}
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if c.Business != "" {
			return errors.New("The counter is already set up")
		}
		if c.Shared.Business.Name != "" {
			business, category = c.Shared.Business.Name, localCategory(c.Shared.Business.Category)
		}
		c.Business, c.Category, c.Staff = business, category, []person{owner}
		c.queueBusiness()
		c.Revision++
		return nil
	})
}

func staffByID(c *counter, id string) *person {
	for i := range c.Staff {
		if c.Staff[i].ID == id && !c.Staff[i].Disabled {
			return &c.Staff[i]
		}
	}
	return nil
}

func activeRole(c *counter, id string, ownerOnly bool) (*person, error) {
	p := staffByID(c, id)
	if p == nil || (ownerOnly && p.Role != "Owner") {
		return nil, errors.New("Unlock an authorised profile to continue")
	}
	return p, nil
}

func (s *store) login(id, pin string) (person, error) {
	if !validPIN(pin) {
		return person{}, errors.New("Enter a six-digit PIN")
	}
	var p person
	var pinErr error
	err := s.edit(func(c *counter, _ *bolt.Tx) error {
		record, err := activeRole(c, id, false)
		if err != nil {
			return err
		}
		if time.Now().Before(record.BlockUntil) {
			return errors.New("Wait 30 seconds before trying again")
		}
		if subtle.ConstantTimeCompare(derive(pin, record.Salt), record.Hash) != 1 {
			record.Failures++
			if record.Failures >= 5 {
				record.Failures = 0
				record.BlockUntil = time.Now().Add(30 * time.Second)
			}
			pinErr = errors.New("PIN did not match")
			return nil
		}
		record.Failures = 0
		record.BlockUntil = time.Time{}
		p = *record
		return nil
	})
	if err != nil {
		return person{}, err
	}
	return p, pinErr
}

func (s *store) addStaff(owner, name, pin string) error {
	p, err := makePerson(name, "Employee", pin)
	if err != nil {
		return err
	}
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if _, err := activeRole(c, owner, true); err != nil {
			return err
		}
		for _, other := range c.Staff {
			if other.Disabled {
				continue
			}
			if strings.EqualFold(other.Name, p.Name) {
				return errors.New("A profile with that name already exists")
			}
			if subtle.ConstantTimeCompare(derive(pin, other.Salt), other.Hash) == 1 {
				return errors.New("Choose a PIN different from the existing profiles")
			}
		}
		c.Staff = append(c.Staff, p)
		return nil
	})
}

func (s *store) removeStaff(owner, id string) error {
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if _, err := activeRole(c, owner, true); err != nil {
			return err
		}
		p := staffByID(c, id)
		if p == nil || p.Role == "Owner" {
			return errors.New("Select an employee profile")
		}
		p.Disabled = true
		p.Salt, p.Hash = nil, nil
		return nil
	})
}

func (s *store) saveProduct(owner string, p product) error {
	return s.saveProductFrom(owner, p, nil)
}

func (s *store) saveProductFrom(owner string, p product, originalStock *int) error {
	p.Name, p.SKU = strings.TrimSpace(p.Name), strings.TrimSpace(p.SKU)
	p.Group = strings.TrimSpace(p.Group)
	if len([]rune(p.Group)) > 40 {
		return errors.New("Enter a category of up to 40 characters")
	}
	if p.Name == "" || p.SKU == "" || len([]rune(p.Name)) > 100 || len([]rune(p.SKU)) > 50 {
		return errors.New("Enter an item name and SKU")
	}
	if p.Price < 0 || p.Price > maxAmount || p.GST < 0 || p.GST > 10000 || p.Stock < 0 || p.Stock > 1_000_000 {
		return errors.New("Check the price, GST and stock values")
	}
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if _, err := activeRole(c, owner, true); err != nil {
			return err
		}
		edit := -1
		for i, other := range c.Products {
			if other.ID == p.ID {
				edit = i
				continue
			}
			if strings.EqualFold(other.SKU, p.SKU) {
				return errors.New("That SKU is already in use")
			}
		}
		if p.ID == "" {
			p.ID = newID()
			c.Products = append(c.Products, p)
			c.queueProduct(p, p.Stock)
			c.Revision++
			return nil
		}
		if edit < 0 {
			return errors.New("This item no longer exists")
		}
		if originalStock != nil {
			p.Stock = c.Products[edit].Stock + p.Stock - *originalStock
		}
		c.queueProduct(p, p.Stock-c.Products[edit].Stock)
		c.Products[edit] = p
		c.Revision++
		return nil
	})
}

func buildReceipt(c *counter, d draft) (receipt, error) {
	r := receipt{Business: c.Business, Category: c.Category, OrderType: d.OrderType, Table: strings.TrimSpace(d.Table), Customer: strings.TrimSpace(d.Customer), Phone: strings.TrimSpace(d.Phone), Time: time.Now()}
	if len(d.Lines) == 0 {
		return r, errors.New("Add an item to the bill")
	}
	if r.OrderType != "Dine-in" && r.OrderType != "Takeaway" && r.OrderType != "Retail" {
		return r, errors.New("Choose an order type")
	}
	if r.OrderType == "Dine-in" && r.Table == "" {
		return r, errors.New("Enter a table number")
	}
	if len([]rune(r.Customer)) > 80 || len([]rune(r.Table)) > 25 || !validPhone(r.Phone) {
		return r, errors.New("Check the optional customer details or table number")
	}
	items := make(map[string]product, len(c.Products))
	for _, p := range c.Products {
		items[p.ID] = p
	}
	used := make(map[string]int)
	for _, line := range d.Lines {
		p, ok := items[line.Product]
		if !ok || line.Qty < 1 || line.Qty > 10000 {
			return r, errors.New("Check the bill items and quantities")
		}
		used[line.Product] += line.Qty
		if used[line.Product] > p.Stock {
			return r, fmt.Errorf("There are only %d units of %s in stock", p.Stock, p.Name)
		}
		net := p.Price * int64(line.Qty)
		tax := (net*p.GST + 5000) / 10000
		r.Lines = append(r.Lines, receiptLine{ProductID: p.ID, SKU: p.SKU, Name: p.Name, Qty: line.Qty, Unit: p.Price, Net: net, Tax: tax})
		r.Subtotal += net
		r.Tax += tax
	}
	r.Total = r.Subtotal + r.Tax
	return r, nil
}

func validPhone(phone string) bool {
	if phone == "" {
		return true
	}
	digits := 0
	for i, r := range phone {
		switch {
		case r >= '0' && r <= '9':
			digits++
		case r == '+' && i == 0:
		case strings.ContainsRune(" ().-", r):
		default:
			return false
		}
	}
	return digits >= 7 && digits <= 15 && len(phone) <= 24
}

func (s *store) hold(actor string, d draft) error {
	return s.edit(func(c *counter, _ *bolt.Tx) error {
		if _, err := activeRole(c, actor, false); err != nil {
			return err
		}
		if _, err := buildReceipt(c, d); err != nil {
			return err
		}
		if d.ID == "" {
			d.ID = newID()
		}
		d.HeldAt = time.Now()
		for i, existing := range c.Held {
			if existing.ID == d.ID {
				c.Held[i] = d
				return nil
			}
		}
		c.Held = append(c.Held, d)
		return nil
	})
}

func (s *store) pay(actor string, d draft, method string, cash *int64) (receipt, error) {
	var result receipt
	err := s.edit(func(c *counter, tx *bolt.Tx) error {
		operator, err := activeRole(c, actor, false)
		if err != nil {
			return err
		}
		r, err := buildReceipt(c, d)
		if err != nil {
			return err
		}
		r.Operator, r.OperatorID = operator.Name, operator.ID
		switch method {
		case "Cash":
			if cash != nil {
				if *cash < r.Total {
					return errors.New("Cash received is below the total")
				}
				change := *cash - r.Total
				r.Tendered, r.Change = cash, &change
			}
			r.Payments = []payment{{"Cash", r.Total}}
		case "UPI", "Card":
			r.Payments = []payment{{method, r.Total}}
		case "Cash + UPI":
			if cash == nil || *cash <= 0 || *cash >= r.Total {
				return errors.New("Enter a cash share between zero and the bill total")
			}
			r.Payments = []payment{{"Cash", *cash}, {"UPI", r.Total - *cash}}
		default:
			return errors.New("Choose a payment method")
		}
		if c.Shared.Workspace != "" {
			r.SharedID = newID()
			r.SharedNumber = "ASM-" + strings.ToUpper(r.SharedID[:8])
		}
		b := tx.Bucket(salesBucket)
		r.Seq, err = b.NextSequence()
		if err != nil {
			return err
		}
		key := make([]byte, 8)
		binary.BigEndian.PutUint64(key, r.Seq)
		data, err := json.Marshal(r)
		if err != nil {
			return err
		}
		if err = b.Put(key, data); err != nil {
			return err
		}
		for _, line := range d.Lines {
			for i := range c.Products {
				if c.Products[i].ID == line.Product {
					c.Products[i].Stock -= line.Qty
					break
				}
			}
		}
		if d.ID != "" {
			for i, h := range c.Held {
				if h.ID == d.ID {
					c.Held = append(c.Held[:i], c.Held[i+1:]...)
					break
				}
			}
		}
		c.queueReceipt(r, false)
		result = r
		c.Revision++
		return nil
	})
	return result, err
}

func (s *store) sales(actor string, today bool) ([]receipt, error) {
	var result []receipt
	err := s.db.View(func(tx *bolt.Tx) error {
		c, err := readCounter(tx)
		if err != nil {
			return err
		}
		p, err := activeRole(&c, actor, false)
		if err != nil {
			return err
		}
		now := time.Now()
		date := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		cur := tx.Bucket(salesBucket).Cursor()
		for key, data := cur.Last(); key != nil; key, data = cur.Prev() {
			var r receipt
			if err = json.Unmarshal(data, &r); err != nil {
				return err
			}
			if (!today || !r.Time.Before(date)) && (p.Role == "Owner" || p.ID == r.OperatorID) {
				result = append(result, r)
			}
		}
		if err := tx.Bucket(sharedReceiptsBucket).ForEach(func(_, data []byte) error {
			var r receipt
			if err := json.Unmarshal(data, &r); err != nil {
				return err
			}
			if (!today || !r.Time.Before(date)) && (p.Role == "Owner" || p.ID == r.OperatorID) {
				result = append(result, r)
			}
			return nil
		}); err != nil {
			return err
		}
		sort.SliceStable(result, func(i, j int) bool { return result[i].Time.After(result[j].Time) })
		return nil
	})
	return result, err
}

func sortProducts(products []product) {
	sort.Slice(products, func(i, j int) bool {
		return products[i].Name < products[j].Name || (products[i].Name == products[j].Name && products[i].ID < products[j].ID)
	})
}

func parseMoney(text string) (int64, error) {
	text = strings.TrimSpace(text)
	parts := strings.Split(text, ".")
	if text == "" || len(parts) > 2 || parts[0] == "" || (len(parts) == 2 && (len(parts[1]) == 0 || len(parts[1]) > 2)) {
		return 0, errors.New("Enter an amount with up to two decimal places")
	}
	for _, part := range parts {
		for _, r := range part {
			if r < '0' || r > '9' {
				return 0, errors.New("Use digits and a decimal point for amounts")
			}
		}
	}
	whole, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || whole > maxAmount/100 {
		return 0, errors.New("Amount is too large")
	}
	var fraction int64
	if len(parts) == 2 {
		fraction, _ = strconv.ParseInt((parts[1] + "00")[:2], 10, 64)
	}
	result := whole*100 + fraction
	if result > maxAmount {
		return 0, errors.New("Amount is too large")
	}
	return result, nil
}

func amount(n int64) string { return fmt.Sprintf("%d.%02d", n/100, n%100) }
func money(n int64) string  { return "₹" + amount(n) }
func receiptID(r receipt) string {
	if r.SharedNumber != "" {
		return r.SharedNumber
	}
	return fmt.Sprintf("POS-%06d", r.Seq)
}
