package orders

import (
	"fmt"

	"example.com/shop/ledger"
)

func Place(id string) string { return fmt.Sprint(ledger.Post(id)) }
