"""One job, start to finish - called by the app (hands/server.ps1) while the copilot is applying.

  python resume/tailor/for_job.py --in <request.json>

request.json is what the LinkedIn tab read from the job page:
  { job_id, url, title, company, location, workplace, employment_type, posted, applicants, user,
    about: { text, chars, truncated } }

It (1) saves the job to keywords/jobs/<job id>.json if it is new, (2) finds its keywords with the
dictionary (fast, no model; a job you already checked by hand keeps its checked keywords), and (3) builds
resume/out/<job id>/resume.pdf with the tailoring service. The last line printed is one JSON object:
  { ok, job_id, pdf, filename, coverage_before, coverage_after, missing, error }
The user needs a resume added on the Users page (saved as resume/users/<user id>/base.tex).
"""
import argparse
import datetime
import json
import os
import sys
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import template                                  # noqa: E402
from common import JOBS, OUT, PROJECT, base_for, dictionary, load_json  # noqa: E402
from userdata import layout_for, library_for  # noqa: E402

import importlib.util                            # noqa: E402


def _load(name, path):                           # both services have a run.py - load each under its own name
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


extractor = _load("keywords_run", os.path.join(PROJECT, "keywords", "extractor", "run.py"))
tailor_run = _load("tailor_run", os.path.join(HERE, "run.py"))

JOB_FIELDS = ("job_id", "url", "title", "company", "location", "workplace", "employment_type", "posted",
              "applicants", "easy_apply", "applied", "captured_at", "user", "search")


def file_name(user_name, company):
    """What the recruiter sees: "Jane_Doe_Resume_Acme.pdf"."""
    clean = lambda s: "_".join("".join(ch if ch.isalnum() else " " for ch in (s or "")).split())[:40]
    parts = [clean(user_name) or "Resume", "Resume"] if user_name else ["Resume"]
    if company:
        parts.append(clean(company))
    return "_".join(p for p in parts if p) + ".pdf"


def save_job(req, jobs_dir):
    """keywords/jobs/<id>.json - written once; a job seen again keeps its file (and any review in it)."""
    os.makedirs(jobs_dir, exist_ok=True)
    path = os.path.join(jobs_dir, req["job_id"] + ".json")
    if os.path.exists(path):
        job = extractor.load(path)
        if not (job.get("about") or {}).get("text") and (req.get("about") or {}).get("text"):
            job["about"] = req["about"]
        return path, job
    job = {"schema": 1, "source": "linkedin"}
    for k in JOB_FIELDS:
        job[k] = req.get(k, "")
    job["captured_at"] = job.get("captured_at") or datetime.datetime.now().isoformat(timespec="seconds")
    job["about"] = req.get("about") or {}
    job["extraction"] = {"status": "pending"}
    job["review"] = {"status": "draft", "notes": ""}
    return path, job


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--jobs-dir", default=JOBS)
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--redo", action="store_true", help="build again even if resume/out/<id>/resume.pdf exists")
    a = ap.parse_args()
    result = {"ok": False}
    try:
        with open(a.inp, encoding="utf-8") as f:
            req = json.load(f)
        jid = str(req.get("job_id") or "")
        if not jid.isdigit():
            raise ValueError("no LinkedIn job id in the request")
        result["job_id"] = jid
        user = req.get("user") or ""
        base_path = base_for(user) if user else None
        if not base_path:
            raise FileNotFoundError(f"no resume for user '{user}' - add it on the Users page (Resume step)")
        result["filename"] = file_name(req.get("user_name", ""), req.get("company", ""))

        path, job = save_job(req, a.jobs_dir)
        if (job.get("extraction") or {}).get("status") != "done" and (job.get("review") or {}).get("status") != "verified":
            job["extraction"] = extractor.extract_one(job, dictionary(), None)       # dictionary only: ~1 s, no model
        extractor.save(path, job)
        if job["extraction"].get("status") not in ("done", None) and (job.get("review") or {}).get("status") != "verified":
            raise ValueError("keywords not found: " + str(job["extraction"].get("reason", job["extraction"].get("status"))))

        out_dir = os.path.join(a.out, user, jid)                  # resume/out/<user>/<job id>/ - users never share a PDF
        pdf = os.path.join(out_dir, "resume.pdf")
        changes_path = os.path.join(out_dir, "changes.json")
        if a.redo or not (os.path.exists(pdf) and os.path.exists(changes_path)):
            base_tex = template.read_base(base_path)
            changes = tailor_run.tailor(job, base_tex, library_for(user, template.base_parts(base_tex)), layout_for(user, base_tex), out_dir)
        else:
            with open(changes_path, encoding="utf-8") as f:
                changes = json.load(f)
        if not changes["check"]["one_page"]:
            raise ValueError("tailored resume is longer than one page")
        result.update({
            "ok": True, "pdf": pdf,
            "coverage_before": changes["coverage"]["before"], "coverage_after": changes["coverage"]["after"],
            "missing": changes["coverage"]["missing"][:10], "theme": changes["skills"]["theme_row"],
        })
    except Exception as e:                                # the app falls back to your usual resume
        result["error"] = f"{type(e).__name__}: {e}"
        result["trace"] = traceback.format_exc()[-800:]
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
