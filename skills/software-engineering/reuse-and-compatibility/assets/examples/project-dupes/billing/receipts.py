"""Receipt totals: a copy of invoice_total pasted under a new name (the duplication to find)."""
from decimal import Decimal, ROUND_HALF_UP


def receipt_total(lines, tax_rate):
    subtotal = Decimal("0")
    for line in lines:
        amount = Decimal(line["quantity"]) * Decimal(line["unit_price"])
        subtotal += amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    tax = (subtotal * Decimal(tax_rate)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return {"subtotal": subtotal, "tax": tax, "total": subtotal + tax}


def receipt_number(sequence):
    return f"RCP-{sequence:06d}"
