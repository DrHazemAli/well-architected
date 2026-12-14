#!/usr/bin/env python3
"""Error-budget calculator: turn an SLO into numbers people can act on.

Subcommands:
    budget     SLO -> allowed downtime and allowed failed requests for a window
               python3 tools/slo_calculator.py budget 99.95 --days 30 --requests 120000000
    burn       current error rate -> burn rate and time until the budget is gone
               python3 tools/slo_calculator.py burn 99.9 --error-rate 0.4 --days 30
    remaining  observed totals -> share of the window's budget already used
               python3 tools/slo_calculator.py remaining 99.9 --total 5000000 --bad 3200
    alerts     multi-window burn-rate alert thresholds for an SLO
               python3 tools/slo_calculator.py alerts 99.9 --days 30

Definitions: error budget = 1 - SLO. Burn rate = observed error rate / error budget; a burn
rate of 1 uses exactly the whole budget over the SLO window. The `alerts` table uses the
budget-consumption targets from the Google SRE Workbook chapter "Alerting on SLOs"
(2% of the budget in 1 hour and 5% in 6 hours page someone; 10% in 3 days opens a ticket).

For composite availability of serial and redundant components, use
skills/mission-critical/mission-critical-architecture/scripts/composite_slo.py.
Standard library only, no network, same input gives the same output.
"""
from __future__ import annotations

import argparse
import sys


def fraction(slo: float) -> float:
    if not 0 < slo < 100:
        raise SystemExit(f"SLO must be a percentage between 0 and 100 (exclusive), got {slo}")
    return slo / 100.0


def human(minutes: float) -> str:
    if minutes < 1:
        return f"{minutes * 60:.1f} s"
    if minutes < 120:
        return f"{minutes:.1f} min"
    if minutes < 48 * 60:
        return f"{minutes / 60:.2f} h"
    return f"{minutes / 1440:.2f} days"


def cmd_budget(a: argparse.Namespace) -> None:
    budget = 1 - fraction(a.slo)
    window_min = a.days * 1440
    print(f"SLO {a.slo}% over {a.days:g} days -> error budget {budget * 100:.4f}%")
    print(f"  allowed full downtime: {human(budget * window_min)}")
    for label, days in (("per day", 1), ("per week", 7), ("per year", 365)):
        print(f"  equivalent {label}: {human(budget * days * 1440)}")
    if a.requests:
        print(f"  allowed failed requests of {a.requests:,}: {int(budget * a.requests):,}")


def cmd_burn(a: argparse.Namespace) -> None:
    budget = 1 - fraction(a.slo)
    rate = a.error_rate / 100.0
    burn = rate / budget
    print(f"Error rate {a.error_rate}% against a {budget * 100:.4f}% budget -> burn rate {burn:.2f}x")
    if burn <= 0:
        print("  no budget is being used")
    else:
        print(f"  a full budget lasts {human(a.days * 1440 / burn)} at this rate (window {a.days:g} days)")


def cmd_remaining(a: argparse.Namespace) -> None:
    if a.total <= 0 or not 0 <= a.bad <= a.total:
        raise SystemExit("need total > 0 and 0 <= bad <= total")
    budget = 1 - fraction(a.slo)
    allowed = budget * a.total
    used = a.bad / allowed if allowed else float("inf")
    print(f"{a.bad:,} bad of {a.total:,} -> availability {100 * (1 - a.bad / a.total):.4f}%")
    print(f"  budget used: {used * 100:.1f}%  remaining: {max(0.0, 1 - used) * 100:.1f}%")
    if used >= 1:
        print("  budget exhausted: SLO missed for this window")


def cmd_alerts(a: argparse.Namespace) -> None:
    budget = 1 - fraction(a.slo)
    window_h = a.days * 24
    rows = [("page", 0.02, 1, 5 / 60), ("page", 0.05, 6, 0.5), ("ticket", 0.10, 72, 6)]
    print(f"SLO {a.slo}% over {a.days:g} days (budget {budget * 100:.4f}%)")
    print(f"{'action':<8}{'budget used':>12}{'long window':>13}{'short window':>14}{'burn rate':>11}{'error rate >':>14}")
    for action, share, long_h, short_h in rows:
        burn = share * window_h / long_h
        print(f"{action:<8}{share * 100:>11.0f}%{long_h:>12g}h{short_h * 60:>12.0f}m{burn:>10.1f}x"
              f"{min(100.0, burn * budget * 100):>13.4f}%")
    print("Fire when both the long and the short window exceed the burn rate.")


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("budget"); b.add_argument("slo", type=float); b.add_argument("--days", type=float, default=30)
    b.add_argument("--requests", type=int, default=0); b.set_defaults(func=cmd_budget)
    r = sub.add_parser("burn"); r.add_argument("slo", type=float); r.add_argument("--error-rate", type=float, required=True)
    r.add_argument("--days", type=float, default=30); r.set_defaults(func=cmd_burn)
    m = sub.add_parser("remaining"); m.add_argument("slo", type=float); m.add_argument("--total", type=int, required=True)
    m.add_argument("--bad", type=int, required=True); m.set_defaults(func=cmd_remaining)
    al = sub.add_parser("alerts"); al.add_argument("slo", type=float); al.add_argument("--days", type=float, default=30)
    al.set_defaults(func=cmd_alerts)
    args = p.parse_args(argv)
    args.func(args)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
