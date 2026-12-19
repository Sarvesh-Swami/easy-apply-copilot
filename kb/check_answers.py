"""Checks the answers the copilot gave on real application forms and lists the ones that look wrong.

  python kb/check_answers.py                 every saved job (applied\\*\\job.json + logs\\jobs\\**\\*.json)
  python kb/check_answers.py --since 2026-12-17
  python kb/check_answers.py --all           also list jobs with no problems
  python kb/check_answers.py --json          machine-readable

Each job record lists every question: its text, type, the options offered, what was answered (and from which
rule), and what the field showed when the page was left ("shows"). The checks compare those with the user's
profile (extension/profiles/<user>.json): salary amounts and units (rupees / lakhs / per month), salary brackets,
years of experience, notice period, contact details, required fields left empty, Yes/No questions, answers that
were changed by the page, and rule codes (@F:...) that were never turned into a value.
"""
import argparse
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROFILES = os.path.join(ROOT, "extension", "profiles")

MONEY_Q = re.compile(r"salary|ctc|compensation|package|remuneration|stipend|pay\b|expected pay|current pay", re.I)
YEARS_Q = re.compile(r"how many years|years? of .{0,40}experience|total .{0,20}experience|experience \(in years\)", re.I)
NOTICE_Q = re.compile(r"notice period|how soon .{0,20}join|joining time|earliest .{0,20}(join|start)", re.I)
YESNO = {"yes", "no"}


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[*?]", "", (s or "").lower())).strip()


def num(s):
    if s is None:
        return None
    m = re.search(r"\d+(?:\.\d+)?", str(s).replace(",", ""))
    return float(m.group(0)) if m else None


def money_unit(q, options):
    ql, al = (q or "").lower(), ((q or "") + " " + " ".join(options or [])).lower()
    per = "month" if re.search(r"per month|monthly|/\s*month|\bp\.?m\.?\b|a month", ql) else "year" if re.search(r"per annum|annual|yearly|\bp\.?a\.?\b|\blpa\b|per year|\bctc\b", ql) else ""
    unit = 1e7 if re.search(r"crore|\bcr\b", al) else 1e5 if re.search(r"\blpa\b|lakh|\blacs?\b|l\.p\.a|\d\s*l\b", al) else 1e3 if re.search(r"thousand|\(k\)|\bin k\b|'000|\d\s*k\b", al) else 1
    return per, unit


def opt_range(t):
    t = re.sub(r"(\d),(?=\d)", r"\1", str(t))
    t = re.sub(r"₹|rs\.?|inr|lpa|lakhs?|lacs?|l\.p\.a\.?|per annum|p\.a\.?|ctc|years?|yrs?|months?|days?", " ", t, flags=re.I)
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)", t)
    if m:
        return float(m.group(1)), float(m.group(2))
    m = re.search(r"(\d+(?:\.\d+)?)\s*\+|more than (\d+(?:\.\d+)?)|(\d+(?:\.\d+)?) or more|(?:above|over|greater than) (\d+(?:\.\d+)?)", t, re.I)
    if m:
        return float(next(g for g in m.groups() if g)), 1e12
    m = re.search(r"(?:less than|under|below|within|up to|upto|<)\s*(\d+(?:\.\d+)?)", t, re.I)
    if m:
        return 0.0, float(m.group(1))
    m = re.match(r"\s*(\d+(?:\.\d+)?)\b", t)
    if m:
        return float(m.group(1)), float(m.group(1))
    return None


def facts_for(user):
    p = {}
    if user:
        try:
            with open(os.path.join(PROFILES, user + ".json"), encoding="utf-8-sig") as f:
                p = json.load(f)
        except (OSError, ValueError):
            p = {}
    return p.get("facts") or {}


def expected_money(q, facts, options):
    """What the profile says for this salary question, in the unit and period the question asks for."""
    ql = (q or "").lower()
    current = re.search(r"current|present|existing|last drawn|cctc|fixed", ql) and not re.search(r"expect|desired|ectc", ql)
    key = "current_ctc" if current else "expected_ctc"
    base = num(facts.get(key))
    if base is None:
        return None, key
    per, unit = money_unit(q, options)
    if per == "month" and key == "expected_ctc" and num(facts.get("expected_monthly")):
        v = num(facts.get("expected_monthly"))
    else:
        v = base / 12 if per == "month" else base
    return v / unit, key


def check_answer(a, facts):
    issues = []
    q, t, shows, ans, src, opts = a.get("q") or "", a.get("type"), (a.get("shows") or "").strip(), a.get("answer"), a.get("src") or "", a.get("options") or []
    nq = norm(q)
    say = lambda kind, msg: issues.append({"kind": kind, "q": q[:110], "shows": shows[:80], "answer": str(ans)[:80] if ans is not None else None, "src": src, "problem": msg})
    if a.get("res") in ("fail", "nofit"):
        say("fill", "the answer could not be put in (%s)" % a.get("res"))
    if a.get("req") and (not shows or re.match(r"(select an option|select|choose|--)\b", shows, re.I)) and t not in ("checkbox",) and src not in ("optional_no_answer", "unknown_optional"):
        say("empty", "required field left empty")
    if shows.startswith("@") or re.search(r"@F:|@Q:|@R:", shows):
        say("code", "a rule code was put in the form instead of a value")
    opts_l = [str(o).strip().lower() for o in opts]
    if t in ("radio", "select") and opts_l and set(o for o in opts_l if o not in ("select an option", "")) <= YESNO and shows and shows.lower() not in YESNO:
        say("yesno", "Yes/No question shows '%s'" % shows)
    if t not in ("radio", "select", "checkbox") and isinstance(ans, str) and ans and not ans.startswith("@") and shows and norm(shows) != norm(ans) and len(ans) < 200:
        say("changed", "typed '%s' but the field shows '%s'" % (ans[:40], shows[:40]))
    if src.startswith("prefill") and (MONEY_Q.search(q) or YEARS_Q.search(q)):
        say("prefill", "LinkedIn's pre-filled value was kept without checking it against the profile")
    # salary: amount / unit / bracket
    if MONEY_Q.search(q) and shows and not re.search(r"negotiab|disclos|prefer|currency|hike|increment|bonus|equity|%", q, re.I):
        want, key = expected_money(q, facts, opts)
        if want:
            if t in ("radio", "select"):
                r = opt_range(shows)
                if r and not (r[0] <= want <= r[1]):
                    good = [o for o in opts if opt_range(o) and opt_range(o)[0] <= want <= opt_range(o)[1]]
                    say("money", "picked '%s' but %s = %s (%s) belongs in '%s'" % (shows[:40], key, round(want, 2), "per question's unit", good[0] if good else "no option"))
            else:
                v = num(shows)
                if v is not None and want > 0 and abs(v - want) / want > 0.25:
                    per, unit = money_unit(q, opts)
                    say("money", "shows %s but %s from the profile is %s in this question's unit (%s%s)" % (
                        shows[:20], key, round(want, 2), {1e5: "lakhs", 1e7: "crores", 1e3: "thousands"}.get(unit, "rupees"), ", per month" if per == "month" else ""))
    # years of experience
    if YEARS_Q.search(q) and not re.search(r"\bwith\b|\bin\b .{0,30}(python|java|sql|react|aws|ml|ai|llm)", nq) and shows:
        yrs = num(facts.get("years"))
        if yrs is not None:
            if t in ("radio", "select"):
                r = opt_range(shows)
                if r and not (r[0] <= yrs <= r[1]):
                    say("years", "picked '%s' but your profile says %s years" % (shows[:40], yrs))
            else:
                v = num(shows)
                if v is not None and abs(v - yrs) > 0.51 and not re.search(r"month", nq):
                    say("years", "shows %s but your profile says %s years" % (shows[:20], yrs))
    # notice period
    if NOTICE_Q.search(q) and shows and t not in ("radio", "select") and re.search(r"day", nq):
        nd = num(facts.get("notice_days"))
        v = num(shows)
        if nd is not None and v is not None and v != nd:
            say("notice", "shows %s days but your profile says %s" % (v, nd))
    # contact details
    for pat, key in ((r"^(mobile )?phone|mobile number|contact number", "phone"), (r"^e-?mail", "email")):
        if re.search(pat, nq) and shows and facts.get(key) and t not in ("select",) and norm(shows) != norm(facts[key]):
            say("contact", "shows '%s' but your profile has '%s'" % (shows[:40], facts[key]))
    # city (typeahead boxes can end up on a different suggestion, e.g. "United States" instead of "Delhi, India")
    city = ((facts.get("address") or {}).get("city") or facts.get("city") or "") if isinstance(facts.get("address"), dict) or facts.get("city") else ""
    if re.search(r"^(current )?(location|city)\b", nq) and shows and city and norm(city) not in norm(shows):
        say("city", "shows '%s' but your profile city is '%s'" % (shows[:40], city))
    return issues


def load_records(since):
    recs = []
    for f in glob.glob(os.path.join(ROOT, "applied", "*", "job.json")) + glob.glob(os.path.join(ROOT, "logs", "jobs", "*", "*.json")):
        try:
            with open(f, encoding="utf-8-sig") as fh:
                r = json.load(fh)
        except (OSError, ValueError):
            continue
        if not r.get("answers"):
            continue
        day = (r.get("applied_at") or os.path.basename(os.path.dirname(f)))[:10]
        if since and day < since:
            continue
        recs.append((f, r))
    # the same job can be in applied\ and logs\jobs\ - keep one (the applied one)
    seen, out = set(), []
    for f, r in sorted(recs, key=lambda x: (0 if os.sep + "applied" + os.sep in x[0] else 1)):
        k = (r.get("job_id"), len(r.get("answers") or []))
        if k in seen:
            continue
        seen.add(k)
        out.append((f, r))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    report, kinds = [], {}
    for f, r in load_records(a.since):
        facts = facts_for(r.get("user"))
        issues = [i for ans in r.get("answers", []) for i in check_answer(ans, facts)]
        for i in issues:
            kinds[i["kind"]] = kinds.get(i["kind"], 0) + 1
        if issues or a.all:
            report.append({"file": os.path.relpath(f, ROOT), "job": r.get("title"), "company": r.get("company"), "result": r.get("result"),
                           "answers": len(r.get("answers", [])), "issues": issues})
    if a.json:
        print(json.dumps({"jobs": report, "counts": kinds}, ensure_ascii=False, indent=1))
        return 0
    total = len(load_records(a.since))
    print("Checked %d job record(s); %d with something to look at.\n" % (total, sum(1 for r in report if r["issues"])))
    for r in report:
        print("== %s @ %s  [%s, %d answers]  %s" % (r["job"], r["company"], r["result"], r["answers"], r["file"]))
        for i in r["issues"]:
            print("   - %-7s %s\n             Q: %s\n             answer %s (from %s) -> field shows %r" % (i["kind"], i["problem"], i["q"], i["answer"], i["src"] or "?", i["shows"]))
        if not r["issues"]:
            print("   no problems found")
        print()
    if kinds:
        print("By kind: " + ", ".join("%s %d" % kv for kv in sorted(kinds.items(), key=lambda kv: -kv[1])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
