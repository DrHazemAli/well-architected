// Package ledger records postings (example input for reuse_scan.py; read as text).
package ledger

import "fmt"

// Ledger keeps balances in minor units per account.
type Ledger struct {
	balances map[string]int64
}

// FormatAmount renders minor units as a decimal string.
func FormatAmount(cents int64) string {
	return fmt.Sprintf("%d.%02d", cents/100, cents%100)
}

// Post adds an amount to an account.
func (l *Ledger) Post(account string, cents int64) {
	if l.balances == nil {
		l.balances = map[string]int64{}
	}
	l.balances[account] += cents
}
