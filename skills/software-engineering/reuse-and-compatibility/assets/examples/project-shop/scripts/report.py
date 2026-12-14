"""Nightly sales report (example input for reuse_scan.py; read as text, never imported)."""
from decimal import Decimal


def format_currency(amount: Decimal, currency: str) -> str:
    return f"{amount:,.2f} {currency}"


class ReportBuilder:
    def __init__(self) -> None:
        self.rows: list[tuple[str, Decimal]] = []

    def add_row(self, label: str, amount: Decimal) -> None:
        self.rows.append((label, amount))

    def total(self) -> Decimal:
        return sum((amount for _, amount in self.rows), Decimal("0"))
