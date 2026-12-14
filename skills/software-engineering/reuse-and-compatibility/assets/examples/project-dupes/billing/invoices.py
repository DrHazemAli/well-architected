"""Invoice totals (example input for reuse_scan.py dupes; read as text, never imported)."""
from decimal import Decimal, ROUND_HALF_UP


def invoice_total(lines, tax_rate):
    subtotal = Decimal("0")
    for line in lines:
        # quantity times unit price, rounded per line
        amount = Decimal(line["quantity"]) * Decimal(line["unit_price"])
        subtotal += amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    tax = (subtotal * Decimal(tax_rate)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return {"subtotal": subtotal, "tax": tax, "total": subtotal + tax}


def invoice_number(sequence):
    return f"INV-{sequence:06d}"
