"""Gap analysis: the service's resume vs Claude's hand-tailored resume for the same job.

  python resume/tests/compare.py round1 --service out/<user>

<tracks> is a file in resume/users/<user>/tracks/ (name or path).

Per job: coverage of both, which bullets/summary the service picked differently, and which skills only one
of them shows. Run tests/render_tracks.py first so out/hand/<job>/ exists.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tailor"))

import fitter                      # noqa: E402
import template                    # noqa: E402
from common import OUT, ROOT, USERS_DIR, active_user, base_for  # noqa: E402
from userdata import layout_for, library_for  # noqa: E402
from score import found_in         # noqa: E402


def tracks_path(user, name):
    if os.path.isfile(name):
        return name
    name = name if name.endswith(".json") else name + ".json"
    return os.path.join(USERS_DIR, user, "tracks", os.path.basename(name))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tracks")
    ap.add_argument("--service", default=None)
    ap.add_argument("--user", default=None, help="user id (folder in resume/users); default: the active profile")
    a = ap.parse_args()
    user = a.user or active_user()
    base = template.read_base(base_for(user))
    base_parts = template.base_parts(base)
    layout, library = layout_for(user, base), library_for(user, base_parts)
    tracks = json.load(open(tracks_path(user, a.tracks), encoding="utf-8"))
    a.service = a.service or os.path.join(OUT, user)
    tot = {"same_bullets": 0, "bullets": 0, "same_summary": 0, "jaccard": 0, "hand": 0, "service": 0}
    for jid, t in tracks["jobs"].items():
        hand = fitter.measure(os.path.join(OUT, "hand", user, jid, "resume.pdf"))
        svc_dir = os.path.join(a.service if os.path.isabs(a.service) else os.path.join(ROOT, a.service), jid)
        svc = fitter.measure(os.path.join(svc_dir, "resume.pdf"))
        ch = json.load(open(os.path.join(svc_dir, "changes.json"), encoding="utf-8"))
        hs, ss = found_in(hand["text"], layout), found_in(svc["text"], layout)
        jac = len(hs & ss) / max(1, len(hs | ss))
        diff_b = []
        for bid in base_parts["order"]:
            want = t["bullets"].get(bid, base_parts["bullets"][bid])
            hand_i = library["bullets"][bid].index(want) if want in library["bullets"][bid] else -1
            svc_i = ch["bullets"].get(bid, {}).get("pick", 0)
            tot["bullets"] += 1
            if hand_i == svc_i:
                tot["same_bullets"] += 1
            else:
                diff_b.append(f"{bid} hand {hand_i} / service {svc_i}")
        same_sum = library["summaries"].index(t["summary"]) == ch["summary"]["pick"] if t["summary"] in library["summaries"] else False
        tot["same_summary"] += same_sum
        tot["jaccard"] += jac
        tot["hand"] += 0
        print(f"\n## {jid}  {t['kind']}")
        print(f"   coverage service {ch['coverage']['after']}%  |  skills overlap with hand {jac:.0%}  |  summary {'same' if same_sum else 'different'}")
        if diff_b:
            print("   bullets differ:", "; ".join(diff_b))
        print("   only hand:   ", ", ".join(sorted(hs - ss)))
        print("   only service:", ", ".join(sorted(ss - hs)))
    n = len(tracks["jobs"])
    print(f"\nbullets same as hand {tot['same_bullets']}/{tot['bullets']}, summaries same {tot['same_summary']}/{n}, "
          f"average skills overlap {tot['jaccard'] / n:.0%}")


if __name__ == "__main__":
    main()
