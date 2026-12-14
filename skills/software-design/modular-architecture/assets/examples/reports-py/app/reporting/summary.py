from app.orders.queries import order_totals
from app.billing.ledger import balance


def monthly_summary() -> str:
    return f"{order_totals()} / {balance()}"
