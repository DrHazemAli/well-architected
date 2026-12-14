#!/usr/bin/env python3
"""Composite availability calculator for mission-critical designs.

Usage examples (availability as percentages):

    # Serial chain: every component must work
    python3 composite_slo.py serial 99.99 99.95 99.9

    # Redundant, independent copies of the same unit (any one is enough)
    python3 composite_slo.py redundant 99.84 --copies 3

    # Full flow: global components in series with N redundant stamps
    python3 composite_slo.py flow --global 99.99 99.999 --stamp 99.95 99.9 99.99 --stamps 2

The redundant formula assumes independent failures and instant failover. Real stamps share
releases, configuration and dependencies, and failover takes time, so treat the result as an
upper bound. Use your own measured or contractual numbers; this script has no built-in SLAs.

No network access, no dependencies beyond the Python standard library.
"""

from __future__ import annotations

import argparse
import math
import sys

MINUTES_PER_30_DAYS = 30 * 24 * 60
MINUTES_PER_YEAR = 365 * 24 * 60


def to_fraction(percent: float) -> float:
    if not 0 < percent <= 100:
        raise ValueError(f"availability must be in (0, 100], got {percent}")
    return percent / 100.0


def serial(values: list[float]) -> float:
    """All components must be available."""
    return math.prod(values)


def redundant(value: float, copies: int) -> float:
    """At least one of `copies` independent, identical units must be available."""
    if copies < 1:
        raise ValueError("copies must be at least 1")
    return 1.0 - (1.0 - value) ** copies


def report(label: str, availability: float) -> None:
    down = 1.0 - availability
    print(
        f"{label}: {availability * 100:.7f}%  "
        f"(~{down * MINUTES_PER_30_DAYS:.1f} min per 30 days, "
        f"~{down * MINUTES_PER_YEAR:.0f} min per year)"
    )


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)

    p_serial = sub.add_parser("serial", help="multiply availabilities of serial dependencies")
    p_serial.add_argument("values", nargs="+", type=float)

    p_red = sub.add_parser("redundant", help="combine N independent copies of one unit")
    p_red.add_argument("value", type=float)
    p_red.add_argument("--copies", type=int, default=2)

    p_flow = sub.add_parser("flow", help="global components in series with N redundant stamps")
    p_flow.add_argument("--global", dest="global_values", nargs="*", type=float, default=[])
    p_flow.add_argument("--stamp", dest="stamp_values", nargs="+", type=float, required=True)
    p_flow.add_argument("--stamps", type=int, default=2)

    args = parser.parse_args(argv)

    try:
        if args.mode == "serial":
            report("serial", serial([to_fraction(v) for v in args.values]))
        elif args.mode == "redundant":
            report(f"{args.copies} copies", redundant(to_fraction(args.value), args.copies))
        else:
            stamp = serial([to_fraction(v) for v in args.stamp_values])
            stamps = redundant(stamp, args.stamps)
            flow = serial([to_fraction(v) for v in args.global_values] + [stamps])
            report("one stamp", stamp)
            report(f"{args.stamps} stamps", stamps)
            report("flow", flow)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
