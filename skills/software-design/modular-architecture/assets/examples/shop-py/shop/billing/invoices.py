from shop.shared.money import Money
from shop.orders.history import order_count      # billing -> orders: closes a cycle
import shop.catalog.products                     # billing is not allowed to see catalog


def open_invoice(total: Money) -> None:
    order_count("c-1")
