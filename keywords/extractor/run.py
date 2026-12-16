"""Keyword extraction for the saved job descriptions in keywords/jobs/.

  python keywords/extractor/run.py                  every job not extracted yet
  python keywords/extractor/run.py --all            re-run every job (verified jobs are left alone)
  python keywords/extractor/run.py --job 4490576649 one job
  python keywords/extractor/run.py --no-model       dictionary only (fast, no graphics card needed)
  python keywords/extractor/run.py --skills         also run the "skill" model (soft skills / activities)
  python keywords/extractor/run.py --cpu            force the processor instead of the graphics card
  python keywords/extractor/run.py --download       only download the models (about 900 MB, once)

For each job file it writes the "extraction" part: the sections it found, the keywords (skills from our
dictionary), and candidates (model finds that are not in the dictionary yet). The description and the
"review" part are never changed here.
"""
import argparse
import datetime
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import sections as sections_mod          # noqa: E402
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "collector"))
from store import clean_location         # noqa: E402
from dictionary import SkillDictionary   # noqa: E402
from merge import merge                  # noqa: E402

EXTRACTOR_VERSION = "0.4"
JOBS = os.path.join(os.path.dirname(HERE), "jobs")


def english_enough(text):
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and sum(1 for c in letters if c.isascii()) / len(letters) > 0.85


def mask_company(text, company):
    """Blank out the company's own name (same length, so offsets stay valid)."""
    import re
    name = sections_mod.company_name(company)
    if len(name) < 3:
        return text
    return re.sub(re.escape(name), lambda m: " " * len(m.group(0)), text, flags=re.I)


def word_set(text):
    import re
    return set(re.findall(r"[a-z0-9+#]+", text.lower()))


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save(path, job):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(job, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def extract_one(job, dictionary, model):
    text = (job.get("about") or {}).get("text", "")
    now = datetime.datetime.now().isoformat(timespec="seconds")
    if len(text) < 80:
        return {"status": "skipped", "reason": "description too short", "at": now}
    if not english_enough(text):
        return {"status": "skipped", "reason": "description is not in English", "at": now}
    secs = sections_mod.split(text, job.get("company", ""))
    masked = mask_company(text, job.get("company", ""))     # "Spark Eighteen" must not count as Apache Spark
    dict_hits = dictionary.find(masked)
    spans = [sp for sp in (model.extract(text) if model else []) if masked[sp["start"]:sp["end"]].strip() == text[sp["start"]:sp["end"]].strip()]
    keywords, candidates = merge(text, secs, dict_hits, spans, dictionary)
    return {
        "status": "done", "at": now,
        "versions": {"extractor": EXTRACTOR_VERSION, "dictionary": dictionary.version,
                     "model": model.names if model else None, "device": model.device if model else None},
        "sections": [{"label": s["label"], "heading": s["heading"], "start": s["start"], "end": s["end"]} for s in secs],
        "stats": {"dictionary_hits": len(dict_hits), "model_spans": len(spans), "keywords": len(keywords), "candidates": len(candidates)},
        "keywords": keywords,
        "candidates": candidates,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="re-extract jobs that were already done")
    ap.add_argument("--job", help="only this job id")
    ap.add_argument("--no-model", action="store_true", help="dictionary only")
    ap.add_argument("--cpu", action="store_true", help="run the model on the processor")
    ap.add_argument("--skills", action="store_true", help="also run the 'skill' (abilities) model - mostly soft skills, off by default")
    ap.add_argument("--jobs-dir", default=JOBS)
    ap.add_argument("--download", action="store_true", help="only download / load the JobBERT models and stop")
    a = ap.parse_args()

    if a.download:
        from model import JobBert
        m = JobBert(kinds=("knowledge", "skill"), device="cpu" if a.cpu else None)
        print(f"JobBERT models ready on {m.device}: {', '.join(m.names.values())}")
        return

    paths = sorted(glob.glob(os.path.join(a.jobs_dir, "*.json")))
    if a.job:
        paths = [p for p in paths if os.path.basename(p) == a.job + ".json"]
    todo = []
    for p in paths:
        job = load(p)
        if (job.get("review") or {}).get("status") == "verified":
            continue                                             # never overwrite a reviewed job
        if not a.all and not a.job and (job.get("extraction") or {}).get("status") in ("done", "duplicate"):
            continue                                             # already extracted, or the same posting as another job
        todo.append((p, job))
    if not todo:
        print("Nothing to do - no new job descriptions in", a.jobs_dir)
        return

    dictionary = SkillDictionary()
    model = None
    if not a.no_model:
        from model import JobBert
        kinds = ("knowledge", "skill") if a.skills else ("knowledge",)
        model = JobBert(kinds=kinds, device="cpu" if a.cpu else None)
        print(f"JobBERT loaded on {model.device}")
    print(f"dictionary {dictionary.version}: {len(dictionary.skills)} skills")

    # the same posting saved twice (different job id, same or nearly the same text): extract it once
    everyone = sorted(((load(p2)) for p2 in paths), key=lambda j: (j.get("captured_at") or "", j.get("job_id") or ""))
    words_of = {j.get("job_id"): word_set((j.get("about") or {}).get("text", "")) for j in everyone}
    order = [j.get("job_id") for j in everyone]

    def duplicate_of(job_id):
        mine = words_of.get(job_id) or set()
        for other in order:
            if other == job_id:
                return None
            theirs = words_of.get(other) or set()
            if mine and theirs and len(mine & theirs) / len(mine | theirs) >= 0.95:
                return other
        return None

    for p, job in todo:
        job["location"] = clean_location(job.get("location", ""), job.get("company", ""), job.get("title", ""))   # older files
        first = duplicate_of(job.get("job_id"))
        if first:
            job["extraction"] = {"status": "duplicate", "duplicate_of": first, "at": datetime.datetime.now().isoformat(timespec="seconds")}
            save(p, job)
            print(f"{job.get('job_id')}  same description as {first} - skipped")
            continue
        ex = extract_one(job, dictionary, model)
        job["extraction"] = ex
        save(p, job)
        if ex["status"] == "done":
            top = ", ".join(k["name"] for k in ex["keywords"][:12])
            print(f"{job.get('job_id')}  {job.get('title', '')[:45]:45}  {len(ex['keywords']):3} keywords  {len(ex['candidates']):3} candidates  | {top}")
        else:
            print(f"{job.get('job_id')}  skipped: {ex['reason']}")


if __name__ == "__main__":
    main()
