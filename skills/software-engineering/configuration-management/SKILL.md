---
name: configuration-management
description: >-
  Designs and reviews application configuration across environments: a typed config schema as the
  single contract, strict separation of config from code, layered sources and precedence, startup
  validation that fails fast, secrets kept out of config files and logs, and control of drift and
  of differences between development, staging and production, with a deterministic checker that
  validates env and YAML files against the schema and masks secret values. Use when the user adds
  a setting, an environment variable, a .env or appsettings file, a feature flag default, asks why
  production behaves differently from staging, or finds a password in a config file.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "configuration, environment variables, twelve-factor, config schema, secrets, drift, dotenv, appsettings, validation, environments"
---

# Configuration Management

Configuration is everything that changes between deploys of the same build: database addresses,
credentials, ports, log levels, timeouts, feature flag defaults. Good configuration has one
written contract (a schema listing every key, its type, whether it is required, secret, and
allowed to differ per environment), values injected at deploy time rather than compiled in,
secrets held in a secret store and referenced rather than written down, and a service that
validates all of it at startup and refuses to run with a broken setting.

## When to use

- Adding, renaming or removing a setting, environment variable or config file.
- Reviewing `.env`, `appsettings.{Environment}.json`, Helm values, ConfigMaps or YAML config.
- Diagnosing "works in staging, fails in production" or a setting that drifted.
- Finding or preventing credentials in configuration files.

## When not to use

- Rotating, issuing and storing secrets, and identity for workloads: use `enterprise-identity-access`
  and `security-practices`.
- Runtime feature flags and progressive rollout of code paths: use `zero-downtime-deployment`.
- Infrastructure as code and pipeline variables: use `devops-cicd`.
- Kubernetes manifests themselves (resources, probes, security context): use `kubernetes-workloads`.

## Core principles

1. **Config is separate from code.** The Twelve-Factor App defines config as "everything that is
   likely to vary between deploys" and requires strict separation from code. Its litmus test:
   the codebase could be made open source at any moment without compromising any credentials.
2. **One schema is the contract.** Every key the service reads is declared once with type,
   default, required, secret and which environments may override it. Undeclared keys are drift.
3. **Validate at startup, all at once.** Parse every setting into typed values when the process
   starts, report every problem together, and exit non-zero. A bad timeout found at 03:00 on the
   first slow request is an outage; found at deploy time it is a failed rollout.
4. **Secrets are references, not values.** Config files hold a pointer (`${VAR}`, a vault path,
   a secret mount) and the platform injects the value. Microsoft's ASP.NET Core docs: never store
   passwords or other sensitive data in configuration provider code or in plain text
   configuration files.
5. **Differences between environments are deliberate.** Endpoints and credentials must differ;
   timeouts, limits and protocol settings usually must not. Mark which is which, and fail when an
   undeclared difference appears.
6. **Know the precedence.** Layered sources (defaults, file, environment-specific file,
   environment variables, command line) override each other in a fixed order. Write the order
   down and keep the layers few.
7. **Never log values of secret keys.** Mask them in `toString`/`repr`, error messages and config
   dumps; log key names and sources instead.

## Workflow

1. **Inventory the keys.** Search the code for every read of configuration (`os.environ`,
   `process.env`, `os.Getenv`, `IConfiguration`, `@Value`, `env()`/`config()`). List each key once.
2. **Write the schema** in the format of `assets/examples/config-schema.yaml`: type, default,
   `required`, `secret`, `varies`. A secret key never has a default.
3. **Point secrets at the store.** Replace literal secret values with references
   (`secret_reference_prefixes` in the schema says what counts as one).
4. **Run the checker** over every environment at once:
   `python3 scripts/config_check.py config-schema.yaml --env development=dev.env --env staging=staging.env --env production=production.yaml`
   (or `wa check run configuration-management config-check -- ...`). Fix every FAIL; each WARN
   needs a fix or a reason.
5. **Add startup validation** in the service that mirrors the schema (examples below), and a test
   that loads each environment's file through it.
6. **Gate CI** on the checker so a new key without a schema entry, or a secret pasted into a
   file, fails the pull request.
7. **Review differences** whenever `varies` changes: each new difference between environments is
   a decision, not an accident.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The value is a credential | Secret store reference, injected at runtime | Files are copied, committed and logged; references are not secrets |
| The value differs per deploy (endpoint, account) | Environment variable or per-environment file, `varies: true` | It is config by definition |
| The value must be identical everywhere (timeout contract, schema version) | Schema default, `varies: false` | A silent difference is a staging/production mismatch |
| The value changes at runtime without a deploy | A feature flag or dynamic config service with audit | Restarting to change it is too slow; environment variables do not change in a running process |
| The setting is internal tuning nobody changes | A constant in code | Every extra key is surface area to drift |
| Nested settings must come through environment variables | A documented separator (ASP.NET Core uses `__` for `:`) | Some platforms do not accept `:` in variable names |
| Many services share a setting | One owner publishes it; consumers declare it in their own schema | Shared files couple deploys |

## Examples

### Fail-fast typed settings (Python)

```python
from dataclasses import dataclass


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    database_url: str
    http_port: int = 8080
    log_level: str = "info"

    def __repr__(self) -> str:  # never print the secret, even in a crash log
        return f"Settings(database_url=<masked>, http_port={self.http_port}, log_level={self.log_level!r})"


def load_settings(env: dict[str, str]) -> Settings:
    errors = []
    database_url = env.get("DATABASE_URL", "")
    if not database_url:
        errors.append("DATABASE_URL is required")
    try:
        port = int(env.get("HTTP_PORT", "8080"))
        if not 1 <= port <= 65535:
            errors.append("HTTP_PORT must be 1-65535")
    except ValueError:
        errors.append("HTTP_PORT must be an integer")
        port = 0
    level = env.get("LOG_LEVEL", "info")
    if level not in {"debug", "info", "warn", "error"}:
        errors.append("LOG_LEVEL must be debug, info, warn or error")
    if errors:  # report every problem at once, then refuse to start
        raise ConfigError("; ".join(errors))
    return Settings(database_url, port, level)
```

`load_settings(dict(os.environ))` at startup. With `HTTP_PORT=80800` and `LOG_LEVEL=verbose` it
raises `DATABASE_URL is required; HTTP_PORT must be 1-65535; LOG_LEVEL must be debug, info, warn or error`.

### Fail-fast config (Go 1.20+)

```go
type Config struct {
	DatabaseURL string
	HTTPPort    int
	LogLevel    string
}

// String keeps the secret out of logs and panics.
func (c Config) String() string {
	return fmt.Sprintf("Config{DatabaseURL:<masked> HTTPPort:%d LogLevel:%s}", c.HTTPPort, c.LogLevel)
}

func Load(getenv func(string) string) (Config, error) {
	var errs []error
	cfg := Config{DatabaseURL: getenv("DATABASE_URL"), HTTPPort: 8080, LogLevel: "info"}
	if cfg.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is required"))
	}
	if v := getenv("HTTP_PORT"); v != "" {
		port, err := strconv.Atoi(v)
		if err != nil || port < 1 || port > 65535 {
			errs = append(errs, fmt.Errorf("HTTP_PORT must be an integer 1-65535, got %q", v))
		}
		cfg.HTTPPort = port
	}
	if v := getenv("LOG_LEVEL"); v != "" {
		cfg.LogLevel = v
	}
	return cfg, errors.Join(errs...)
}
```

Call `Load(os.Getenv)` in `main` and exit on error. Passing `getenv` in keeps the loader testable.

### ASP.NET Core layering

Default sources, highest priority first: command-line arguments, environment variables (not
prefixed `ASPNETCORE_` or `DOTNET_`), user secrets in Development, `appsettings.{Environment}.json`,
`appsettings.json`. The key `ConnectionStrings:DefaultConnection` is set from the environment as
`ConnectionStrings__DefaultConnection`.

### Checking every environment against the schema

```text
$ python3 scripts/config_check.py assets/examples/config-schema.yaml \
    --env development=assets/examples/development.env --env staging=assets/examples/staging.env \
    --env production=assets/examples/production-drifted.yaml
FAIL: 3 environments, 7 schema keys: 6 fail, 1 warn
environments: development, production, staging
[FAIL] not-allowed-diff: *: LOG_LEVEL: may differ only in development, but production='debug', staging='info'
[FAIL] not-allowed-diff: *: REQUEST_TIMEOUT: must be equal in every environment, but development='2s', production='5s', staging='2s'
[FAIL] secret-in-file: production: DATABASE_URL: secret key has a literal value (<masked>); store a reference (${, vault:) and inject the value at runtime
[FAIL] secret-pattern: production: DATABASE_URL: value has the shape of a credential: URL with password (<masked>); move it to a secret store
[FAIL] type: production: HTTP_PORT: value '80800' is above the maximum 65535 (type int)
[FAIL] unknown-key: production: LEGACY_SMTP_PASSWORD: not in the schema; add it to the schema or remove it (drift)
[WARN] secret-name: production: LEGACY_SMTP_PASSWORD: name suggests a credential but is not marked secret in the schema (<masked>); declare it with secret: true or rename it
```

The same command with `production.yaml` instead passes: secrets are references, production
falls back to schema defaults, and only the keys allowed to vary differ.

## Patterns and anti-patterns

```text
✅ Do: DATABASE_URL=vault:orders/production/database-url, resolved by the platform at deploy time.
❌ Don't: DATABASE_URL=postgres://orders:<password>@db/orders in a committed file, even a "private" repo.

✅ Do: one schema that lists every key, its type and whether it may differ per environment.
❌ Don't: config/production.json, config/staging.json and config/dev.json that drift apart unnoticed.

✅ Do: validate all settings at startup and exit with every error listed.
❌ Don't: read os.environ["TIMEOUT"] deep in a request handler and crash on the first request.

✅ Do: mask secrets in __repr__/String() and in config dumps.
❌ Don't: log the whole settings object at startup "for debugging".

✅ Do: keep environment-specific values to endpoints, credentials and capacity.
❌ Don't: give staging a different timeout or retry policy and call it a production rehearsal.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `config-check` | `python3 scripts/config_check.py SCHEMA.yaml --env NAME=FILE ... [--json]` | Every environment file has the required keys with values of the declared type and range; secret keys hold references, not literals; no value has a common credential shape (PEM key, AWS key id, GitHub token, URL with password, JWT); no undeclared keys; only allowed differences between environments; secret values never printed | That the files are the ones deployed; values injected by the platform at runtime (environment, secret store); that a reference resolves; credentials whose shape the heuristics do not know |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input (schema or file malformed). Run it in CI
next to the service, and keep a startup-validation test in the service itself.

## Checklist

- [ ] Every key the code reads is in the schema with a type; `config_check.py` passes for every environment.
- [ ] No secret key has a literal value or a default; secrets are references resolved at runtime.
- [ ] Each key's `varies` setting is deliberate; differences outside it fail CI.
- [ ] The service validates all settings at startup and exits non-zero on any error.
- [ ] Secret values are masked in string conversions, logs and error messages.
- [ ] The source precedence is documented in the service's README.

## Sharp edges

- **Empty versus missing** — symptom: the service starts with an empty password. Cause: `KEY=`
  counts as set in many loaders. Fix: treat empty as missing for required keys (the checker does).
- **Booleans as strings** — symptom: `FEATURE=false` turns the feature on. Cause: any non-empty
  string is truthy in several languages. Fix: parse booleans explicitly and reject anything else.
- **Secrets that are only encoded** — symptom: "the secret is in a Kubernetes Secret, so it is
  safe". Cause: Secret values are base64 strings, stored unencrypted in etcd by default. Fix:
  enable encryption at rest, restrict `list`/`watch`, or use an external secret store.
- **Unknown precedence** — symptom: a value changed in the file has no effect. Cause: an
  environment variable or command-line argument with higher priority overrides it. Fix: print
  each key's source (not its value) at startup.
- **Process environment leaks** — symptom: secrets appear in crash reports or child processes.
  Cause: the whole environment is dumped or inherited. Fix: pass only what a child needs and scrub
  environment dumps.

## Related skills

- `security-practices` — secret handling and scanning in the pipeline.
- `enterprise-identity-access` — workload identity instead of stored credentials.
- `devops-cicd` — where the checker runs and how values reach each environment.
- `kubernetes-workloads` — ConfigMaps, Secrets and how pods consume them.
- `observability-engineering` — logging without leaking configuration values.

## Reference files

| File | Read it when |
|---|---|
| [assets/examples/config-schema.yaml](assets/examples/config-schema.yaml) | You write a schema for the checker |
| [assets/examples/production.yaml](assets/examples/production.yaml) | You want a passing environment file with secret references |

## Sources

- [The Twelve-Factor App, III. Config](https://12factor.net/config) — the definition of config, strict separation from code, the open-source litmus test, config in environment variables, and why named environment groups do not scale.
- [Microsoft Learn, Configuration in ASP.NET Core](https://learn.microsoft.com/aspnet/core/fundamentals/configuration) — never store passwords in plain text configuration files, the default source order and priority, `appsettings.{Environment}.json`, and `__` as the hierarchy separator in environment variables.
- [Kubernetes, Good practices for Kubernetes Secrets](https://www.kubernetes.io/docs/concepts/security/secrets-good-practices/) — Secrets are unencrypted in etcd by default, base64 is not encryption, `list` access exposes contents, and external secret stores.
