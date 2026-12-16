"""How good is the extractor? Compares its keywords with the hand-verified ones.

A job counts once its review is done: "review": {"status": "verified", "final_keywords": [...]}.
For those jobs this prints, per job and overall:
  found     - verified keywords the extractor also found
  missed    - verified keywords it did not find      (recall    = found / verified)
  extra     - keywords it found that were removed    (precision = found / extracted)

  python keywords/tests/evaluate.py            (uses keywords/jobs)
"""
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "extractor"))
from normalize import key  # noqa: E402

JOBS = os.path.join(os.path.dirname(HERE), "jobs")


def main(jobs_dir=JOBS):
    tot_found = tot_ext = tot_ver = 0
    rows = 0
    for p in sorted(glob.glob(os.path.join(jobs_dir, "*.json"))):
        with open(p, encoding="utf-8") as f:
            job = json.load(f)
        rv, ex = job.get("review") or {}, job.get("extraction") or {}
        if rv.get("status") != "verified" or ex.get("status") != "done":
            continue
        verified = {key(k): k for k in rv.get("final_keywords", [])}
        extracted = {key(k["name"]): k["name"] for k in ex.get("keywords", [])}
        found = set(verified) & set(extracted)
        missed = [verified[k] for k in verified if k not in found]
        extra = [extracted[k] for k in extracted if k not in found]
        tot_found += len(found); tot_ext += len(extracted); tot_ver += len(verified); rows += 1
        print(f"{job.get('job_id')}  {job.get('title', '')[:40]:40}  found {len(found):3}/{len(verified):3}  extra {len(extra):3}")
        if missed:
            print("    missed:", ", ".join(missed))
        if extra:
            print("    extra: ", ", ".join(extra))
    if not rows:
        print("No verified jobs yet.")
        return
    precision = tot_found / tot_ext if tot_ext else 0
    recall = tot_found / tot_ver if tot_ver else 0
    print(f"\n{rows} verified jobs   precision {precision:.0%}   recall {recall:.0%}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else JOBS)
