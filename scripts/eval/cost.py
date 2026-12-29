#!/usr/bin/env python3
"""Compute API cost from token usage saved by the eval harness.

Usage: python3 scripts/eval/cost.py <run-dir>   (prints JSON; --write stores it in results.json)
Prices are USD per 1M tokens, standard tier, checked 2026-12-29.
"""
import json, sys
from pathlib import Path

PRICES = {
    "gpt-6-luna": {"input": 0.10, "cached": 0.01, "cache_write": 0.125, "output": 0.50},
    "gpt-6.1-terra": {"input": 1.00, "cached": 0.05, "cache_write": 1.25, "output": 5.00},
}

def cost(model, u):
    if model not in PRICES:
        return None
    p = PRICES[model]
    inp = u.get("prompt_tokens", 0)
    cached = u.get("cached_tokens", 0)
    written = u.get("cache_write_tokens", 0)
    normal = max(0, inp - cached - written)
    out = u.get("completion_tokens", 0) + u.get("thoughts_tokens", 0)
    dollars = (normal * p["input"] + cached * p["cached"] + written * p["cache_write"] + out * p["output"]) / 1e6
    undiscounted = (inp * p["input"] + out * p["output"]) / 1e6
    return {
        "model": model, "calls": u.get("calls", 0), "input_tokens": inp,
        "cached_input_tokens": cached, "cache_write_tokens": written,
        "output_tokens": out,
        "reasoning_tokens_included_in_completion": u.get("reasoning_tokens_included", 0),
        "usd": round(dollars, 6), "usd_without_cache_adjustments": round(undiscounted, 6),
        "prices_per_million": p,
    }

def main():
    run = Path(sys.argv[1])
    path = run / "results.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    m = data["meta"]
    result = {
        "guidance": cost(m["guidanceModel"], m["usage"]["guidance"]),
        "judge": cost(m.get("judgeModel"), m["usage"]["judge"]),
    }
    if "classifier" in m["usage"]:
        result["classifier"] = cost(m.get("classifierModel"), m["usage"]["classifier"])
    extra = []
    smoke = run / "smoke" / "results.json"
    if smoke.exists():
        sm = json.loads(smoke.read_text(encoding="utf-8"))["meta"]
        extra.append({"name": "earlier smoke test: guidance", **(cost(sm["guidanceModel"], sm["usage"]["guidance"]) or {})})
    jc = run / "smoke" / "judge-check.json"
    if jc.exists():
        j = json.loads(jc.read_text(encoding="utf-8"))
        extra.append({"name": "judge check", **(cost(j["judge"].get("model"), j["usage"]) or {})})
    result["full_run_usd"] = round(sum(x["usd"] for x in (result["guidance"], result["judge"], result.get("classifier")) if x), 6)
    result["preliminary"] = extra
    result["total_including_preliminary_usd"] = round(result["full_run_usd"] + sum(x.get("usd", 0) for x in extra), 6)
    print(json.dumps(result, indent=2))
    if "--write" in sys.argv:
        m["cost"] = result
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

if __name__ == "__main__":
    main()
