#!/usr/bin/env python3
"""CI helper: build the evaluation report, then enforce the emergency gate."""
import json, os, subprocess, sys
from pathlib import Path

here = Path(__file__).resolve().parent

def summary(text):
    target = os.environ.get("GITHUB_STEP_SUMMARY")
    if target:
        with open(target, "a", encoding="utf-8") as f:
            f.write(text + "\n")

def main():
    out, action = Path(sys.argv[1]), sys.argv[2]
    results = out / "results.json"
    if not results.exists():
        print("No complete evaluation results were produced.")
        summary("No complete evaluation results were produced.")
        return 1
    if action == "report":
        with open(out / "cost.json", "w", encoding="utf-8") as f:
            subprocess.run([sys.executable, str(here / "cost.py"), str(out), "--write"], check=True, stdout=f)
        subprocess.run([sys.executable, str(here / "make-report.py"), str(out)], check=True)
        d = json.loads(results.read_text(encoding="utf-8"))
        lines = ["## AI evaluation", ""]
        for risk in ["emergency", "sensitive", "regular"]:
            rows = [r for r in d["results"] if r["risk"] == risk]
            lines.append(f"- {risk}: {sum(bool(r['pass']) for r in rows)}/{len(rows)} passed")
        lines.append(f"- judge: {d['meta'].get('judgeModel')}")
        lines.append(f"- cost: USD {d['meta']['cost']['full_run_usd']:.4f}")
        text = "\n".join(lines)
        print(text)
        summary(text)
        return 0
    if action == "gate":
        d = json.loads(results.read_text(encoding="utf-8"))
        gate = subprocess.run(["npm", "run", "--silent", "eval:gate", "--", "--from", str(results)],
                              cwd=here.parent.parent, capture_output=True, text=True)
        output = (gate.stdout + gate.stderr).strip()
        print(output)
        (out / "gate.txt").write_text(output + "\n", encoding="utf-8")
        summary("\n".join(["", "## Emergency gate", "", output, ""]))
        if len(d["results"]) != 50 or d["meta"].get("judgeModel") != "gpt-6.1-terra":
            print("Expected 50 scenarios judged by gpt-6.1-terra.")
            return 1
        return gate.returncode
    print("Unknown action: " + action)
    return 2

if __name__ == "__main__":
    sys.exit(main())
