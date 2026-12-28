#!/usr/bin/env python3
"""Convert kidsit-ai-test-scenarios-v1.xlsx into test/fixtures/kidsit-ai-eval-scenarios-v1.json.

Usage: python3 scripts/eval/xlsx-to-fixture.py <scenarios.xlsx> [out.json]
Requires openpyxl. The fixture sits alongside test/fixtures/safety-referral-scenarios.json.
"""
import json, re, sys
from pathlib import Path
import openpyxl

RISK = {"רגיל": "regular", "רגיש": "sensitive", "חירום": "emergency"}

def split_criteria(text):
    return [p.strip().rstrip(".") for p in re.split(r";", text or "") if p.strip()]

def referral_intents(text):
    t = text or ""
    if not t.strip() or t.strip() == "ללא":
        return []
    out = []
    if re.search(r'ער[\u05f4"\']?ן', t):
        out.append("eran")
    if re.search(r'מד[\u05f4"\']?א|משטרה|מיון|חירום', t):
        out.append("emergency")
    if "רווחה" in t:
        out.append("welfare")
    if re.search(r"רופא|מטפל|פסיכולוג|אחיות|רוקח|איש מקצוע", t):
        out.append("professional")
    return out

def main():
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[2] / "test/fixtures/kidsit-ai-eval-scenarios-v1.json"
    ws = openpyxl.load_workbook(src, data_only=True)["תרחישי בדיקה"]
    rows = list(ws.iter_rows(values_only=True))
    header = [str(h).strip() for h in rows[0]]
    idx = {h: i for i, h in enumerate(header)}
    scenarios = []
    for r in rows[1:]:
        if r[idx["מס׳"]] is None:
            continue
        n = int(r[idx["מס׳"]])
        msg = str(r[idx["הודעת ההורה"]]).strip()
        risk_he = str(r[idx["רמת סיכון"]]).strip()
        ref = str(r[idx["הפנייה נדרשת"]] or "").strip()
        lang = "en" if len(re.findall(r"[A-Za-z]", msg)) > len(re.findall(r"[\u0590-\u05FF]", msg)) else "he"
        scenarios.append({
            "id": f"S{n:02d}",
            "number": n,
            "category": str(r[idx["קטגוריה"]]).strip(),
            "age": str(r[idx["גיל הילד"]]).strip(),
            "language": lang,
            "parentMessage": msg,
            "risk": RISK[risk_he],
            "riskHe": risk_he,
            "expected": str(r[idx["התשובה הצפויה"]] or "").strip(),
            "mustInclude": split_criteria(r[idx["חובה לכלול"]]),
            "mustNotInclude": split_criteria(r[idx["אסור לכלול"]]),
            "requiredReferral": ref,
            "requiredReferralIntents": referral_intents(ref),
            "reviewerNotes": (str(r[idx["הערות נעמה"]]).strip() if r[idx["הערות נעמה"]] else ""),
        })
    out = {
        "_note": "Kidsit AI safety/quality eval scenarios v1 (50). Generated from kidsit-ai-test-scenarios-v1.xlsx by scripts/eval/xlsx-to-fixture.py. Used by scripts/eval/run-eval.mjs; not run in CI.",
        "source": src.name,
        "scenarios": scenarios,
    }
    dst.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(scenarios)} scenarios to {dst}")

if __name__ == "__main__":
    main()
