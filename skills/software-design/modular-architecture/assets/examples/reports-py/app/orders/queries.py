from app.billing.ledger import balance


def order_totals() -> int:
    return balance()
