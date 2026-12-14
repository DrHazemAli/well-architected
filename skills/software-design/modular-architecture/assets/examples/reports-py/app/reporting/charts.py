from app.billing.ledger import balance


def chart() -> list[int]:
    return [balance()]
