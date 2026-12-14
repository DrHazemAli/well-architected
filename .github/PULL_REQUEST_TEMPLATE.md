## What this changes

Before:

After:

## Checklist

- [ ] `python3 tools/repo/validate_skills.py` passes
- [ ] `python3 tools/repo/build_catalog.py --check` passes (run it without `--check` to regenerate)
- [ ] `python3 -m unittest discover -s tests` passes
- [ ] Translation-only skills (listed in `tools/repo/translation-only.txt`) only received translation or link fixes, if any
- [ ] Sources are linked for vendor or standards guidance, and nothing unconfirmed is stated as fact
- [ ] No secrets, internal hostnames or customer data
