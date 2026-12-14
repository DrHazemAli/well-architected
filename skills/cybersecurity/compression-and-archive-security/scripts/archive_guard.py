#!/usr/bin/env python3
"""Inspect zip, tar and single gzip/bzip2/xz streams without extracting them.

Usage:
    python3 scripts/archive_guard.py ARCHIVE [--max-ratio R] [--max-total-mb MB]
        [--max-entries N] [--report] [--json]

    ARCHIVE is one zip, tar, tar.gz/tgz, tar.bz2/tbz2, tar.xz/txz, .gz, .bz2 or .xz file.
    --max-ratio R       fail when uncompressed / compressed exceeds R (default 100).
    --max-total-mb MB   fail when the declared or measured total exceeds MB (default 20).
    --max-entries N     fail when a regular-file entry count exceeds N (default 1000).
    --report            print RESULT instead of PASS/FAIL and exit 0 on policy findings.
    --json              print one JSON object with schema_version, tool and ok.

Rules:
    * Sniff the format from magic bytes, not from the file name.
    * Read names, sizes, modes and link types from headers; never call extract().
    * Reject absolute names, any ".." path component, symlinks, hardlinks,
      duplicate names, special files, encrypted ZIP entries and nested archives.
    * Gate on entry count, total uncompressed bytes and expansion ratio before
      any extractor is allowed to run.
    * No clock, network, randomness or third-party packages; output is deterministic.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one policy finding
    2  invalid input: missing path, unreadable file or unrecognised/corrupt archive
"""

from __future__ import annotations

import argparse
import bz2
import gzip
import json
import lzma
import os
import re
import stat
import sys
import tarfile
import zipfile
from dataclasses import dataclass, field

TOOL = "archive-guard"
SCHEMA_VERSION = 1
MB = 1024 * 1024

DEFAULT_MAX_RATIO = 100.0
DEFAULT_MAX_TOTAL_MB = 20.0
DEFAULT_MAX_ENTRIES = 1000

ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
GZIP_MAGIC = b"\x1f\x8b"
BZ2_MAGIC = b"BZh"
XZ_MAGIC = b"\xfd7zXZ\x00"
ARCHIVE_SUFFIXES = (".zip", ".tar", ".gz", ".tgz", ".bz2", ".tbz2", ".xz", ".txz")


class InputProblem(Exception):
    """The input cannot be read as a supported archive."""


@dataclass(frozen=True)
class Limits:
    max_ratio: float
    max_total_bytes: int
    max_entries: int


@dataclass
class Report:
    path: str
    fmt: str
    entries: int = 0
    total_uncompressed: int = 0
    compressed: int = 0
    findings: list[tuple[str, str]] = field(default_factory=list)

    @property
    def ratio(self) -> float:
        if self.total_uncompressed == 0:
            return 0.0
        return self.total_uncompressed / max(self.compressed, 1)


def normalized(name: str) -> str:
    return name.replace("\\", "/")


def is_absolute(name: str) -> bool:
    value = normalized(name)
    return (
        value.startswith("/")
        or value.startswith("//")
        or bool(re.match(r"^[A-Za-z]:", value))
    )


def escapes_root(name: str) -> bool:
    return ".." in [part for part in normalized(name).split("/") if part not in ("", ".")]


def add_name_findings(report: Report, name: str) -> None:
    if not name or name in (".", ".."):
        report.findings.append(("invalid-name", f"{name!r} is not a usable member name"))
    if is_absolute(name):
        report.findings.append(("absolute-path", f"{name} is absolute"))
    if escapes_root(name):
        report.findings.append(("traversal", f"{name} escapes the extraction root"))
    if "\x00" in name:
        report.findings.append(("invalid-name", f"{name!r} contains a NUL byte"))


def looks_like_archive(name: str, head: bytes) -> bool:
    if normalized(name).lower().endswith(ARCHIVE_SUFFIXES):
        return True
    if head[:4] in ZIP_MAGICS:
        return True
    if head[:2] == GZIP_MAGIC:
        return True
    if head[:3] == BZ2_MAGIC:
        return True
    if head[:6] == XZ_MAGIC:
        return True
    if len(head) >= 262 and head[257:262] == b"ustar":
        return True
    return False


def check_common(report: Report, limits: Limits) -> None:
    if report.entries > limits.max_entries:
        report.findings.append(
            ("entry-count", f"{report.entries} entries > {limits.max_entries}")
        )
    if report.total_uncompressed > limits.max_total_bytes:
        report.findings.append(
            (
                "total-size",
                f"{human(report.total_uncompressed)} > {human(limits.max_total_bytes)}",
            )
        )
    if report.ratio > limits.max_ratio:
        report.findings.append(
            (
                "expansion-ratio",
                f"{human(report.total_uncompressed)} / {human(report.compressed)} "
                f"= {report.ratio:.1f} > {limits.max_ratio:g}",
            )
        )


def scan_zip(path: str, limits: Limits) -> Report:
    report = Report(path=path, fmt="zip")
    try:
        with zipfile.ZipFile(path) as archive:
            seen: set[str] = set()
            for info in archive.infolist():
                add_name_findings(report, info.filename)
                if info.is_dir():
                    continue
                report.entries += 1
                key = normalized(info.filename).rstrip("/")
                if key in seen:
                    report.findings.append(("duplicate", f"{info.filename} appears more than once"))
                seen.add(key)
                if info.flag_bits & 0x1:
                    report.findings.append(("encrypted", f"{info.filename} is encrypted"))
                    report.total_uncompressed += info.file_size
                    report.compressed += info.compress_size
                    continue
                report.total_uncompressed += info.file_size
                report.compressed += info.compress_size
                mode = (info.external_attr >> 16) & 0xFFFF
                if stat.S_ISLNK(mode):
                    report.findings.append(("symlink", f"{info.filename} is a symlink"))
                if stat.S_ISCHR(mode) or stat.S_ISBLK(mode) or stat.S_ISFIFO(mode):
                    report.findings.append(("special-file", f"{info.filename} is a special file"))
                try:
                    with archive.open(info) as member:
                        head = member.read(512)
                except (RuntimeError, NotImplementedError, zipfile.BadZipFile) as exc:
                    report.findings.append(
                        ("unreadable-entry", f"{info.filename}: {exc}")
                    )
                    continue
                if looks_like_archive(info.filename, head):
                    report.findings.append(
                        ("nested-archive", f"{info.filename} is an archive inside the archive")
                    )
    except zipfile.BadZipFile as exc:
        raise InputProblem(f"{path}: not a valid zip archive ({exc})") from exc
    except OSError as exc:
        raise InputProblem(f"{path}: cannot read ({exc})") from exc
    check_common(report, limits)
    return report


def scan_tar(path: str, limits: Limits) -> Report:
    report = Report(path=path, fmt="tar")
    try:
        report.compressed = os.path.getsize(path)
        with tarfile.open(path, mode="r:*") as archive:
            seen: set[str] = set()
            for member in archive.getmembers():
                add_name_findings(report, member.name)
                if member.issym():
                    report.findings.append(("symlink", f"{member.name} is a symlink"))
                if member.islnk():
                    report.findings.append(("hardlink", f"{member.name} is a hardlink"))
                if member.ischr() or member.isblk() or member.isfifo():
                    report.findings.append(("special-file", f"{member.name} is a special file"))
                if member.isdir():
                    continue
                report.entries += 1
                key = normalized(member.name).rstrip("/")
                if key in seen:
                    report.findings.append(("duplicate", f"{member.name} appears more than once"))
                seen.add(key)
                if member.isfile():
                    report.total_uncompressed += member.size
                    try:
                        handle = archive.extractfile(member)
                        head = handle.read(512) if handle else b""
                    except (OSError, tarfile.TarError) as exc:
                        report.findings.append(
                            ("unreadable-entry", f"{member.name}: {exc}")
                        )
                        continue
                    if looks_like_archive(member.name, head):
                        report.findings.append(
                            ("nested-archive", f"{member.name} is an archive inside the archive")
                        )
    except tarfile.ReadError as exc:
        raise InputProblem(f"{path}: not a valid tar archive ({exc})") from exc
    except OSError as exc:
        raise InputProblem(f"{path}: cannot read ({exc})") from exc
    check_common(report, limits)
    return report


def gzip_original_name(path: str) -> str | None:
    """Read the optional RFC 1952 FNAME field without decompressing the payload."""
    try:
        with open(path, "rb") as stream:
            header = stream.read(10)
            if len(header) < 10 or header[:3] != b"\x1f\x8b\x08":
                return None
            flags = header[3]
            if flags & 0x04:
                extra_length = int.from_bytes(stream.read(2), "little")
                stream.read(extra_length)
            if flags & 0x08:
                name = bytearray()
                while True:
                    byte = stream.read(1)
                    if not byte or byte == b"\x00":
                        break
                    name.extend(byte)
                return name.decode("latin-1")
    except OSError:
        return None
    return None


def scan_stream(path: str, fmt: str, limits: Limits) -> Report:
    report = Report(path=path, fmt=fmt)
    report.compressed = os.path.getsize(path)
    if report.compressed == 0:
        raise InputProblem(f"{path}: empty {fmt} stream")
    if fmt == "gzip":
        original = gzip_original_name(path)
        if original:
            add_name_findings(report, original)
    opener = {"gzip": gzip.open, "bzip2": bz2.open, "xz": lzma.open}[fmt]
    head = bytearray()
    try:
        with opener(path, "rb") as stream:
            while True:
                chunk = stream.read(1 << 20)
                if not chunk:
                    break
                if len(head) < 512:
                    head.extend(chunk[: 512 - len(head)])
                report.total_uncompressed += len(chunk)
                if report.total_uncompressed > limits.max_total_bytes:
                    break
    except (OSError, EOFError, lzma.LZMAError) as exc:
        raise InputProblem(f"{path}: not a valid {fmt} stream ({exc})") from exc
    report.entries = 1
    if looks_like_archive("", bytes(head)):
        report.findings.append(
            ("nested-archive", "decompressed stream starts with an archive header")
        )
    check_common(report, limits)
    return report


def sniff(path: str) -> str:
    with open(path, "rb") as stream:
        head = stream.read(8)
    if head[:4] in ZIP_MAGICS:
        return "zip"
    if head[:2] == GZIP_MAGIC:
        return "gzip"
    if head[:3] == BZ2_MAGIC:
        return "bzip2"
    if head[:6] == XZ_MAGIC:
        return "xz"
    try:
        if tarfile.is_tarfile(path):
            return "tar"
    except OSError:
        pass
    raise InputProblem(
        f"{path}: not a valid zip, tar, gzip, bzip2 or xz archive"
    )


def inspect(path: str, limits: Limits) -> Report:
    if not os.path.exists(path):
        raise InputProblem(f"{path} does not exist")
    if not os.path.isfile(path):
        raise InputProblem(f"{path} is not a regular file")
    fmt = sniff(path)
    if fmt == "zip":
        report = scan_zip(path, limits)
    elif fmt in ("gzip", "bzip2", "xz"):
        try:
            report = scan_tar(path, limits)
            report.fmt = "tar." + ("gz" if fmt == "gzip" else "bz2" if fmt == "bzip2" else "xz")
        except InputProblem:
            report = scan_stream(path, fmt, limits)
    else:
        report = scan_tar(path, limits)
    return report


def human(size: int) -> str:
    if size >= MB:
        return f"{size / MB:.2f} MB"
    if size >= 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size} B"


def render(report: Report, status: str) -> str:
    name = os.path.basename(report.path)
    if status == "PASS":
        return (
            f"PASS: {name}: {report.fmt}, {report.entries} entries, "
            f"total {human(report.total_uncompressed)}, ratio {report.ratio:.1f}"
        )
    if status == "RESULT":
        first = (
            f"RESULT: {name}: {report.fmt}, {report.entries} entries, "
            f"total {human(report.total_uncompressed)}, ratio {report.ratio:.1f}, "
            f"{len(report.findings)} finding(s)"
        )
    else:
        first = (
            f"FAIL: {name}: {report.fmt}, {report.entries} entries, "
            f"{len(report.findings)} problem(s)"
        )
    lines = [first]
    lines.extend(f"  [{code}] {detail}" for code, detail in report.findings)
    return "\n".join(lines)


def payload(report: Report, status: str, limits: Limits) -> dict:
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": report.path,
        "format": report.fmt,
        "entries": report.entries,
        "total_uncompressed_bytes": report.total_uncompressed,
        "compressed_bytes": report.compressed,
        "ratio": round(report.ratio, 3),
        "problems": [{"code": code, "detail": detail} for code, detail in report.findings],
        "limits": {
            "max_ratio": limits.max_ratio,
            "max_total_mb": limits.max_total_bytes / MB,
            "max_entries": limits.max_entries,
        },
    }


def nonnegative_float(raw: str) -> float:
    value = float(raw)
    if value < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def nonnegative_int(raw: str) -> int:
    value = int(raw)
    if value < 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("archive", help="zip, tar, tar.* or single gzip/bzip2/xz file")
    parser.add_argument("--max-ratio", type=nonnegative_float, default=DEFAULT_MAX_RATIO)
    parser.add_argument("--max-total-mb", type=nonnegative_float, default=DEFAULT_MAX_TOTAL_MB)
    parser.add_argument("--max-entries", type=nonnegative_int, default=DEFAULT_MAX_ENTRIES)
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    limits = Limits(
        max_ratio=args.max_ratio,
        max_total_bytes=int(args.max_total_mb * MB),
        max_entries=args.max_entries,
    )
    try:
        report = inspect(args.archive, limits)
    except InputProblem as exc:
        if args.json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "tool": TOOL,
                        "ok": False,
                        "status": "ERROR",
                        "error": str(exc),
                    },
                    indent=2,
                )
            )
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    status = "RESULT" if args.report else ("FAIL" if report.findings else "PASS")
    if args.json:
        print(json.dumps(payload(report, status, limits), indent=2))
    else:
        print(render(report, status))
    if status == "FAIL":
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
