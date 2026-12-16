"""Saving collected jobs: one file per LinkedIn job in keywords/jobs/<job id>.json.

A job that is already saved is never written again (its first copy, and any extraction / review in it,
stays as it is).
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
JOBS = os.path.join(os.path.dirname(HERE), "jobs")


def clean_location(location, company="", title=""):
    """LinkedIn's top line can run company, title and place together:
    "Arcana Forward Deployed Software Engineer Bengaluru, Karnataka, India" -> "Bengaluru, Karnataka, India"."""
    loc = re.sub(r"\s+", " ", location or "").strip()
    for part in (company, title):
        part = re.sub(r"\s+", " ", part or "").strip()
        if part and loc.lower().startswith(part.lower()):
            loc = loc[len(part):].strip(" ·|-")
    return loc


class JobStore:
    def __init__(self, folder=JOBS):
        self.folder = folder
        os.makedirs(folder, exist_ok=True)

    def path(self, job_id):
        return os.path.join(self.folder, f"{job_id}.json")

    def has(self, job_id):
        return os.path.exists(self.path(job_id))

    @staticmethod
    def _words(text):
        import re
        return set(re.findall(r"[a-z0-9+#]+", (text or "").lower()))

    def same_as(self, text, threshold=0.95):
        """Job id of an already saved job with the same (or nearly the same) description, else None."""
        if not hasattr(self, "_known"):
            self._known = {}
            for f in os.listdir(self.folder):
                if f.endswith(".json"):
                    try:
                        with open(os.path.join(self.folder, f), encoding="utf-8") as fh:
                            self._known[f[:-5]] = self._words((json.load(fh).get("about") or {}).get("text", ""))
                    except Exception:
                        pass
        mine = self._words(text)
        for jid, theirs in self._known.items():
            if mine and theirs and len(mine & theirs) / len(mine | theirs) >= threshold:
                return jid
        return None

    def ids(self):
        return {f[:-5] for f in os.listdir(self.folder) if f.endswith(".json")}

    def save(self, meta, about, extra=None):
        """Write a new job file. Returns False when the job was already saved."""
        job_id = str(meta.get("job_id", ""))
        if not job_id.isdigit():
            raise ValueError(f"not a LinkedIn job id: {job_id!r}")
        if self.has(job_id):
            return False
        job = {"schema": 1, "source": "linkedin"}
        for k in ("job_id", "url", "title", "company", "location", "workplace", "employment_type",
                  "posted", "applicants", "easy_apply", "applied"):
            job[k] = meta.get(k, "")
        job["location"] = clean_location(job["location"], job["company"], job["title"])
        job.update(extra or {})
        job["about"] = about
        job["extraction"] = {"status": "pending"}
        job["review"] = {"status": "draft", "notes": ""}
        tmp = self.path(job_id) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(job, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path(job_id))
        if hasattr(self, "_known"):
            self._known[job_id] = self._words(about.get("text", ""))
        return True
