"""What a job wants (from its checked keyword file) and how much of it a resume shows."""
from common import dictionary, latex_to_plain


def job_keywords(job, layout):
    """{skill: weight} from the job's checked keywords (review.final_keywords), weighted by where the job said it."""
    weights = layout["weights"]
    review = job.get("review") or {}
    names = review.get("final_keywords") if review.get("status") == "verified" else None
    found = {k["name"]: k for k in (job.get("extraction") or {}).get("keywords", [])}
    if names is None:
        names = list(found)
    skip = set(layout.get("skip_generic", []))
    out = {}
    for n in names:
        if n in skip or (found.get(n) or {}).get("generic"):
            continue
        n = layout["same"].get(n, n)
        w = weights.get((found.get(n) or {}).get("importance", "mentioned"), 1)
        out[n] = max(out.get(n, 0), w)
    return out


def found_in(text, layout):
    """Skills an ATS would find in the resume text (same dictionary as the extractor)."""
    names = {h["name"] for h in dictionary().find(latex_to_plain(text))}
    return {layout["same"].get(n, n) for n in names}


def coverage(text, wanted, layout):
    have = found_in(text, layout)
    got = {k: w for k, w in wanted.items() if k in have}
    total = sum(wanted.values()) or 1
    return {
        "weighted": round(100 * sum(got.values()) / total, 1),
        "count": f"{len(got)}/{len(wanted)}",
        "missing": sorted((k for k in wanted if k not in have), key=lambda k: -wanted[k]),
    }
