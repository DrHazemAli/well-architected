# Security policy

## What is in scope

- **Hooks** in `hooks/` and `skills/**/hooks/`, which run on users' machines.
- **Tools and scripts** in `tools/`, `skills/**/tools/` and `skills/**/scripts/`.
- **Guidance in skills** that would lead Claude to produce insecure code or configuration.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability
reporting for this repository (Security tab, "Report a vulnerability"). Include what you found,
how to reproduce it and the impact you expect. We aim to acknowledge reports within a week.

## What we do for users

- Hooks and skill checks use the Python standard library (plus PyYAML) and make no network calls.
  The repository source-link verifier is the one tool that uses the network. Tests are in `tests/`.
- Hooks fail open on unexpected input, so they cannot break a session, and block only actions that
  are hard to undo.
- Read any hook before you install the plugin that contains it. They are short on purpose.
