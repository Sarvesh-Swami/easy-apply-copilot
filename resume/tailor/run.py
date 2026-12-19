"""Tailors your resume to saved jobs. No AI: every choice comes from your files in
resume/users/<user>/ (base.tex, library.json, layout.json) plus the shared data/layout.json.

  python resume/tailor/run.py --job 4493870705        one job
  python resume/tailor/run.py --jobs 4493870705,4498416514
  python resume/tailor/run.py --all                   every checked job in keywords/jobs
  python resume/tailor/run.py --all --redo            build again even when out/<user>/<job>/ exists
  --user <id>                                         whose resume (default: the active profile)

For each job it writes resume/out/<user>/<job id>/: resume.tex, resume.pdf and changes.json (what was added,
removed, reworded, how much of the job the resume now shows, and what did not fit).
"""
import argparse
import datetime
import glob
import json
import os

import fitter
import template
from common import JOBS, OUT, active_user, base_for, dictionary, latex_to_plain, load_json, skills_in
from userdata import layout_for, library_for
from planner import SkillPlan, plan_text
from score import coverage, found_in, job_keywords

VERSION = "0.1"


def base_text(base_tex):
    """What an ATS reads from your untouched resume (built once per version of the base file, then cached)."""
    import hashlib
    folder = os.path.join(OUT, "_base")
    cache = os.path.join(folder, hashlib.sha1(base_tex.encode("utf-8")).hexdigest()[:12] + ".txt")
    if os.path.exists(cache):
        with open(cache, encoding="utf-8") as f:
            return f.read()
    text = fitter.measure(fitter.compile_tex(base_tex, folder))["text"]
    with open(cache, "w", encoding="utf-8") as f:
        f.write(text)
    return text


def tailor(job, base_tex, library, layout, out_dir, base_text_cache={}):
    parts = template.base_parts(base_tex)
    wanted = job_keywords(job, layout)
    if layout.get("own_skills_only"):        # only skills you already list (or name in also_have / related) may be added
        have = {n for r in layout["rows"] for n in r["base"]} | set(layout.get("also_have", []))
        for extra in (layout.get("related") or {}).values():
            have |= set(extra)
        wanted = {n: w for n, w in wanted.items() if n in have}
    wanted_raw = set((job.get("review") or {}).get("final_keywords") or [])
    texts = [t for v in library["bullets"].values() for t in v]
    lines = fitter.line_counts(base_tex, texts, library["summaries"])

    sp = SkillPlan(layout, dictionary(), wanted, wanted_raw)
    sp.build()
    tp = plan_text(library, parts, wanted, lines, layout, sp.theme_key())
    steps = sp.fit_estimate()
    filled = list(getattr(sp, "rescued", []))
    bullets = dict(tp["bullets"])
    used_spare = []

    for attempt in range(10):
        tex = template.render(base_tex, tp["summary"], sp.latex_rows(), bullets)
        pdf = fitter.compile_tex(tex, out_dir)
        m = fitter.measure(pdf)
        if m["skills_lines"] > layout["max_skill_lines"]:
            order = sp.order()
            over = {}
            for rid, row in zip(order, m["skill_rows"]):
                if row["lines"] >= 2:
                    over[rid] = int(row["last_fill"] * layout["chars_per_line"]) + 1
            s = sp.cut_one_line(over)
            if not s:
                break
            steps.append(s)
            continue
        if m["pages"] > layout.get("max_pages", 1) or m["free_pt"] < layout["min_free_pt"]:
            spare = [b for b in library.get("spare", {}) if b not in used_spare]
            if spare:
                b = spare[0]
                bullets[b] = library["bullets"][b][library["spare"][b]]
                used_spare.append(b)
                steps.append(("short bullet", b))
                continue
            s = sp.cut_one_line()
            if not s:
                break
            steps.append(s)
            continue
        break

    if "base" not in base_text_cache:
        base_text_cache["base"] = base_text(base_tex)
    before = coverage(base_text_cache["base"], wanted, layout)
    after = coverage(m["text"], wanted, layout)
    prose = " ".join([tp["summary"]] + list(bullets.values()))
    in_prose = found_in(prose, layout)
    only_skills = sorted((k for k, w in wanted.items() if w >= layout["weights"]["required"] and k not in in_prose and k not in after["missing"]))
    base_skills = {n for r in layout["rows"] for n in r["base"]}
    shown = sp.shown()
    ok = m["pages"] <= layout.get("max_pages", 1) and m["skills_lines"] <= layout["max_skill_lines"] and m["free_pt"] >= layout["min_free_pt"] - 0.5
    changes = {
        "job_id": job.get("job_id"), "title": job.get("title"), "company": job.get("company"), "url": job.get("url"),
        "made_at": datetime.datetime.now().isoformat(timespec="seconds"), "tailor_version": VERSION,
        "check": {"one_page": m["pages"] <= layout.get("max_pages", 1), "skills_lines": m["skills_lines"], "free_space_pt": m["free_pt"], "ok": ok,
                  "tidy": len(sp.shown()) <= 1.15 * sum(len(r["base"]) for r in layout["rows"])},
        "coverage": {"before": before["weighted"], "after": after["weighted"], "count_before": before["count"],
                     "count_after": after["count"], "missing": after["missing"],
                     "required_only_in_skills": only_skills},
        "summary": {"pick": tp["summary_pick"], "text": latex_to_plain(tp["summary"]) if tp["summary_pick"] else "unchanged"},
        "bullets": {b: {"pick": i, "text": latex_to_plain(bullets[b])} for b, i in tp["bullet_picks"].items() if i or b in used_spare},
        "skills": {"theme_row": sp.theme_label(), "count": len(shown), "base_count": len(base_skills),
                   "rescued_with_related": [n for n in filled if n in shown],
                   "added": sorted(shown - base_skills),
                   "removed": sorted(n for n in base_skills - shown if n not in found_in(m["text"], layout)),
                   "rows": [[lab, items] for lab, items in sp.latex_rows()]},
        "fit_steps": [list(s) for s in steps],
    }
    with open(os.path.join(out_dir, "changes.json"), "w", encoding="utf-8") as f:
        json.dump(changes, f, indent=1, ensure_ascii=False)
    return changes


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--job")
    ap.add_argument("--jobs", help="comma-separated job ids")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--redo", action="store_true")
    ap.add_argument("--jobs-dir", default=JOBS)
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--user", help="user id (default: the active user) - uses resume/users/<id>/")
    a = ap.parse_args()

    ids = [a.job] if a.job else (a.jobs.split(",") if a.jobs else None)
    paths = sorted(glob.glob(os.path.join(a.jobs_dir, "*.json")))
    if ids:
        paths = [p for p in paths if os.path.basename(p)[:-5] in ids]
    elif not a.all:
        ap.error("say which jobs: --job, --jobs or --all")
    user = a.user or active_user()
    if not base_for(user):
        who = f"user '{user}'" if user else "any user yet"
        ap.error(f"no resume for {who}: upload your .tex on the Users page (Resume step), then run this again")
    base_tex = template.read_base(base_for(user))
    library, layout = library_for(user, template.base_parts(base_tex)), layout_for(user, base_tex)
    if a.out == OUT:
        a.out = os.path.join(OUT, user)
    done = 0
    for p in paths:
        job = json.load(open(p, encoding="utf-8"))
        if (job.get("extraction") or {}).get("status") != "done" and (job.get("review") or {}).get("status") != "verified":
            continue                                    # duplicates / skipped descriptions
        out_dir = os.path.join(a.out, job["job_id"])
        if os.path.exists(os.path.join(out_dir, "resume.pdf")) and not a.redo and not ids:
            continue
        c = tailor(job, base_tex, library, layout, out_dir)
        done += 1
        print(f"{job['job_id']}  {(job.get('title') or '')[:40]:40}  {c['coverage']['before']:5.1f}% -> {c['coverage']['after']:5.1f}%"
              f"  ({c['coverage']['count_after']})  {c['skills']['theme_row']:17} {'OK' if c['check']['ok'] else 'CHECK'}")
    print(f"{done} resume(s) written to {a.out}")


if __name__ == "__main__":
    main()
