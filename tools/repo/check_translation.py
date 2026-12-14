#!/usr/bin/env python3
"""Check that a translated original skill changed nothing but its Chinese text.

Usage:
    python3 tools/repo/check_translation.py ORIGINAL_FILE TRANSLATED_FILE

The original skills in this repository are translation-only (see tools/repo/translation-only.txt).
This check passes when both files have the same number of lines and every line of the original
that contains no Chinese characters is unchanged. It also lists translated lines that still
contain Chinese characters, which is expected where Chinese is sample data (for example in the
internationalization skill). Exit 0 when the check passes, 1 when it fails.
"""
import re
import sys

CJK = re.compile("[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]")


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__)
        return 2
    original = open(argv[0], encoding="utf-8").read().split("\n")
    translated = open(argv[1], encoding="utf-8").read().split("\n")
    ok = True
    if len(original) != len(translated):
        print(f"LINE COUNT {len(original)} -> {len(translated)}")
        ok = False
    for no, (before, after) in enumerate(zip(original, translated), 1):
        if not CJK.search(before) and before != after:
            print(f"CHANGED NON-CHINESE LINE {no}:\n  - {before}\n  + {after}")
            ok = False
    for no, line in enumerate(translated, 1):
        if CJK.search(line):
            print(f"STILL CHINESE line {no}: {line}")
    print("OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
