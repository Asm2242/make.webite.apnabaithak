package main

import (
	"fmt"
	"strings"
)

func receiptText(r receipt, kitchen bool) string {
	var out strings.Builder
	fmt.Fprintln(&out, r.Business)
	title := "SALES RECEIPT"
	if kitchen {
		title = "KITCHEN ORDER TICKET"
	}
	fmt.Fprintln(&out, title)
	if r.Seq != 0 {
		fmt.Fprintln(&out, receiptID(r))
	}
	fmt.Fprintln(&out, r.Time.Format("02 Jan 2006   15:04"))
	fmt.Fprint(&out, r.OrderType)
	if r.Table != "" {
		fmt.Fprint(&out, " · Table ", r.Table)
	}
	fmt.Fprintln(&out)
	if !kitchen {
		if r.Operator != "" {
			fmt.Fprintln(&out, "Cashier: "+r.Operator)
		}
		if r.Customer != "" {
			fmt.Fprintln(&out, "Customer: "+r.Customer)
		}
		if r.Phone != "" {
			fmt.Fprintln(&out, "Phone: "+r.Phone)
		}
	}
	fmt.Fprintln(&out, strings.Repeat("-", 28))
	for _, line := range r.Lines {
		fmt.Fprintf(&out, "%d × %s\n", line.Qty, line.Name)
		if !kitchen {
			fmt.Fprintf(&out, "    %s each  %s\n", money(line.Unit), money(line.Net))
		}
	}
	if !kitchen {
		fmt.Fprintln(&out, strings.Repeat("-", 28))
		fmt.Fprintln(&out, "Subtotal "+money(r.Subtotal))
		fmt.Fprintln(&out, "GST      "+money(r.Tax))
		fmt.Fprintln(&out, "TOTAL    "+money(r.Total))
		for _, p := range r.Payments {
			fmt.Fprintln(&out, p.Method+" "+money(p.Amount))
		}
		if r.Tendered != nil {
			fmt.Fprintln(&out, "Received "+money(*r.Tendered))
			fmt.Fprintln(&out, "Change   "+money(*r.Change))
		}
	}
	return out.String()
}
