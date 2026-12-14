"""Tax rates by region."""

RATES = {"EU": 0.2, "UK": 0.2, "US": 0.0, "R3": 0.1, "R6": 0.1, "R9": 0.1}


def rate(region):
    return RATES.get(region, 0.0)
