"""Moves resume files from the old single-user layout to resume/users/<id>/ (run by setup.bat; safe to run again).

  resume/base/<id>.tex        -> resume/users/<id>/base.tex       (already marked, used as is)
  resume/base/resume.tex      -> the only user's base.tex, or removed when it is a copy of one
  resume/data/library.json    -> resume/users/<that user>/library.json
  resume/tracks/*.json        -> resume/users/<that user>/tracks/
  resume/out/<job id>/        old tailored copies (rebuilt any time in resume/out/<user>/) - removed
Nothing is overwritten: when the new place already has a different file, the old one stays and is reported.
"""
import filecmp
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
RESUME = os.path.dirname(HERE)
ROOT = os.path.dirname(RESUME)
USERS = os.path.join(RESUME, "users")
PROFILES = os.path.join(ROOT, "extension", "profiles")


def profile_ids():
    if not os.path.isdir(PROFILES):
        return []
    return sorted(n[:-5] for n in os.listdir(PROFILES) if n.endswith(".json") and n not in ("app.json", "index.json"))


def active():
    try:
        with open(os.path.join(PROFILES, "index.json"), encoding="utf-8-sig") as f:
            return json.load(f).get("active")
    except (OSError, ValueError):
        return None


def move(src, dst, log):
    """True when src is gone afterwards (moved, or an identical copy was already there)."""
    if os.path.exists(dst):
        if os.path.isfile(src) and filecmp.cmp(src, dst, shallow=False):
            os.remove(src)
            log.append("removed %s (same as %s)" % (rel(src), rel(dst)))
            return True
        log.append("kept %s - %s already exists and is different" % (rel(src), rel(dst)))
        return False
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.move(src, dst)
    log.append("moved %s -> %s" % (rel(src), rel(dst)))
    return True


def rel(p):
    return os.path.relpath(p, ROOT).replace("\\", "/")


def rmdir_if_empty(d):
    try:
        if os.path.isdir(d) and not os.listdir(d):
            os.rmdir(d)
    except OSError:
        pass


def main():
    log = []
    ids = profile_ids()
    owner = None
    base_dir = os.path.join(RESUME, "base")
    if os.path.isdir(base_dir):
        for n in sorted(os.listdir(base_dir)):
            if n.endswith(".tex") and n != "resume.tex" and n[:-4] in ids:
                if move(os.path.join(base_dir, n), os.path.join(USERS, n[:-4], "base.tex"), log):
                    owner = owner or n[:-4]
        old = os.path.join(base_dir, "resume.tex")
        if os.path.exists(old):
            twin = next((u for u in ids if os.path.exists(os.path.join(USERS, u, "base.tex"))
                         and filecmp.cmp(old, os.path.join(USERS, u, "base.tex"), shallow=False)), None)
            if twin:
                os.remove(old); log.append("removed resume/base/resume.tex (same as %s's resume)" % twin); owner = owner or twin
            else:
                target = (active() if active() in ids else None) or (ids[0] if len(ids) == 1 else None)
                if target and "%@skills-begin" in open(old, encoding="utf-8", errors="replace").read():
                    if move(old, os.path.join(USERS, target, "base.tex"), log):
                        owner = owner or target
                elif target:
                    log.append("kept resume/base/resume.tex - it has no markers; upload it on Users > Edit > Resume")
        rmdir_if_empty(base_dir)
    if not owner:
        a = active()
        owner = a if a and os.path.exists(os.path.join(USERS, a, "base.tex")) else None
    lib = os.path.join(RESUME, "data", "library.json")
    if os.path.exists(lib):
        if owner:
            move(lib, os.path.join(USERS, owner, "library.json"), log)
        else:
            log.append("kept resume/data/library.json - no user with a resume to give it to yet")
    tracks = os.path.join(RESUME, "tracks")
    if os.path.isdir(tracks):
        if owner:
            for n in sorted(os.listdir(tracks)):
                move(os.path.join(tracks, n), os.path.join(USERS, owner, "tracks", n), log)
            rmdir_if_empty(tracks)
        else:
            log.append("kept resume/tracks/ - no user with a resume to give it to yet")
    out = os.path.join(RESUME, "out")
    if os.path.isdir(out):
        old = [n for n in os.listdir(out) if re.fullmatch(r"\d{4,15}", n) and os.path.isdir(os.path.join(out, n))]
        for n in old:
            shutil.rmtree(os.path.join(out, n), ignore_errors=True)
        if old:
            log.append("removed %d old tailored copies from resume/out/ (new ones live in resume/out/<user>/)" % len(old))
    for line in log:
        print("     " + line)
    print("     resume files: " + ("updated to the per-user layout" if any(l.startswith(("moved", "removed")) for l in log) else "nothing to move"))


if __name__ == "__main__":
    main()
