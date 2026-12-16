"""Renders Claude's hand-tailored resumes (resume/users/<user>/tracks/roundN.json) so they can be checked and compared with the service.

  python resume/tests/render_tracks.py round1 --jobs-dir keywords/jobs
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tailor"))

import fitter                     # noqa: E402
import template                   # noqa: E402
from common import JOBS, OUT, active_user, base_for  # noqa: E402
from compare import tracks_path                 # noqa: E402
from userdata import layout_for                 # noqa: E402
from score import coverage, job_keywords        # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tracks")
    ap.add_argument("--jobs-dir", default=JOBS)
    ap.add_argument("--user", default=None, help="user id (folder in resume/users); default: the active profile")
    a = ap.parse_args()
    user = a.user or active_user()
    base = template.read_base(base_for(user))
    layout = layout_for(user, base)
    tracks = json.load(open(tracks_path(user, a.tracks), encoding="utf-8"))
    for jid, t in tracks["jobs"].items():
        job = json.load(open(os.path.join(a.jobs_dir, jid + ".json"), encoding="utf-8"))
        tex = template.render(base, t["summary"], [(label, items) for label, items in t["skills"]], t["bullets"])
        folder = os.path.join(OUT, "hand", user, jid)
        m = fitter.measure(fitter.compile_tex(tex, folder))
        wanted = job_keywords(job, layout)
        cov = coverage(m["text"], wanted, layout)
        base_cov = coverage(fitter.measure(fitter.compile_tex(base, os.path.join(OUT, "hand", user, "_base")))["text"], wanted, layout)
        ok = m["pages"] == 1 and m["skills_lines"] <= layout["max_skill_lines"] and m["free_pt"] >= 8
        print(f"{jid}  pages {m['pages']}  skills {m['skills_lines']} lines  free {m['free_pt']:5.1f}pt  "
              f"coverage {base_cov['weighted']:5.1f}% -> {cov['weighted']:5.1f}% ({cov['count']})  {'OK' if ok else 'FAIL'}")
        print("      missing:", ", ".join(cov["missing"][:12]))


if __name__ == "__main__":
    main()
