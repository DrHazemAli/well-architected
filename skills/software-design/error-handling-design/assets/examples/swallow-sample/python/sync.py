import json


def load_settings(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        pass                      # swallowed: a corrupt file looks like "no settings"
    return {}


def warm_cache(cache, keys) -> None:
    for key in keys:
        try:
            cache.load(key)
        except KeyError:  # allow-swallow: warm-up is best effort; misses are loaded on demand
            pass


def shutdown(worker) -> None:
    try:
        worker.stop()
    except:
        worker.log("stop failed")   # bare except: also catches KeyboardInterrupt and SystemExit


def parse_port(text: str) -> int:
    try:
        return int(text)
    except ValueError as exc:
        raise ValueError(f"invalid port {text!r}") from exc
