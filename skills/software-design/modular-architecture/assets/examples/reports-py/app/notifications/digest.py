# A notifications module that leans on reporting, a module that changes often.
from app.reporting.summary import monthly_summary


def send_digest() -> str:
    return monthly_summary()
