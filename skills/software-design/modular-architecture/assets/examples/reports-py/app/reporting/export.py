from app.orders.queries import order_totals


def export_csv() -> str:
    return str(order_totals())
