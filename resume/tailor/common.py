"""Shared paths and helpers for the resume tailoring service (no AI: every decision comes from data/*.json)."""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                                   # resume/
PROJECT = os.path.dirname(ROOT)                                # easy-apply-copilot/
USERS_DIR = os.path.join(ROOT, "users")


def active_user():
    """The user picked in the control panel (extension/profiles/index.json), or the only user with a resume."""
    try:
        with open(os.path.join(PROJECT, "extension", "profiles", "index.json"), encoding="utf-8") as f:
            active = json.load(f).get("active")
        if active and os.path.exists(os.path.join(USERS_DIR, active, "base.tex")):
            return active
    except (OSError, ValueError):
        pass
    have = [u for u in (os.listdir(USERS_DIR) if os.path.isdir(USERS_DIR) else []) if os.path.exists(os.path.join(USERS_DIR, u, "base.tex"))]
    return have[0] if len(have) == 1 else None


def base_for(user=None):
    """resume/users/<user id>/base.tex (the marked copy of that user's resume), or None."""
    user = user or active_user()
    if not user:
        return None
    p = os.path.join(USERS_DIR, user, "base.tex")
    return p if os.path.exists(p) else None


BASE_TEX = base_for()
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "out")
JOBS = os.path.join(PROJECT, "keywords", "jobs")

sys.path.insert(0, os.path.join(PROJECT, "keywords", "extractor"))
from dictionary import SkillDictionary  # noqa: E402

_dictionary = None


def dictionary():
    global _dictionary
    if _dictionary is None:
        _dictionary = SkillDictionary()
    return _dictionary


def load_json(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return json.load(f)


def latex_escape(text):
    """Plain text -> LaTeX (for skill names: "C#", "R&D", "100%")."""
    return re.sub(r"(?<!\\)([&%#_$])", r"\\\1", text)


def latex_to_plain(tex):
    """Bullet/summary LaTeX -> plain text, good enough for keyword matching."""
    t = tex.replace("$\\sim$", "~").replace("--", "-").replace("``", '"').replace("''", '"')
    t = re.sub(r"\\textbf\{([^}]*)\}|\\textit\{([^}]*)\}|\\emph\{([^}]*)\}", lambda m: next(g for g in m.groups() if g is not None), t)
    t = re.sub(r"\\([&%#_$])", r"\1", t)
    return re.sub(r"\s+", " ", t).strip()


def skills_in(text):
    """Dictionary skills mentioned in plain text."""
    return {h["name"] for h in dictionary().find(text)}
