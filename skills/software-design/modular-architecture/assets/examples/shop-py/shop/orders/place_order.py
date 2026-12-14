from shop.catalog.products import price_of
from shop.billing.invoices import open_invoice   # orders -> billing
from ..shared.money import Money


def place_order(sku: str) -> Money:
    total = price_of(sku)
    open_invoice(total)
    return total
