"""Everything that belongs to one person lives in resume/users/<user id>/ (never committed):

  base.tex       their resume with markers (made by mark.py from the .tex they upload on the Users page)
  original.tex   the file they uploaded, untouched
  library.json   optional: alternative wordings for their bullets and summary (written with Claude);
                 without it, bullets and summary stay exactly as in base.tex and only the skills change
  layout.json    optional: overrides for the shared data/layout.json (keep_order, aliases, related...)

The skill rows are read from the user's own Technical Skills block, so every user keeps their own rows,
labels and spellings. Each row gets a role the planner understands:
  lang (languages) - genai (AI / LLM) - flex (the ML row that can switch theme) - backend - data
"""
import copy
import json
import os
import re

from common import DATA, ROOT, dictionary, latex_to_plain

USERS = os.path.join(ROOT, "users")
ROLES = ("lang", "genai", "flex", "backend", "data")
FALLBACK = {"lang": ["backend"], "genai": ["backend", "data"], "flex": ["genai", "backend"], "data": ["backend"], "backend": ["data", "genai"]}
LABEL_ROLE = [
    ("lang", r"language"),
    ("genai", r"generative|gen ?ai|\bllm|\bai\b|agent"),
    ("flex", r"machine learning|\bml\b|vision|deep learning|data science|\bnlp\b"),
    ("data", r"data|cloud|database|storage"),
    ("backend", r"backend|back-end|devops|framework|web|tool|platform|infra|engineering|other|technolog"),
]
CAT_ROLE = {"language": "lang", "ai": "genai", "vector_db": "genai", "ml_framework": "flex", "data": "data", "cloud_devops": "backend",
            "backend_web": "backend", "practice": "backend", "security": "backend", "integration": "backend", "mobile": "backend"}


def user_dir(user):
    return os.path.join(USERS, user)


def _json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _split_items(text):
    """"A, B (x, y), C" -> ["A", "B (x, y)", "C"] - commas inside brackets stay."""
    items, depth, cur = [], 0, ""
    for ch in text:
        depth += ch in "([{"
        depth -= ch in ")]}"
        if ch == "," and depth == 0:
            items.append(cur.strip()); cur = ""
        else:
            cur += ch
    if cur.strip():
        items.append(cur.strip())
    return [i for i in items if i]


def parse_skills(base_tex):
    """[(label_latex, [item_latex, ...]), ...] from the %@skills block."""
    m = re.search(r"%@skills-begin\n(.*?)%@skills-end", base_tex, re.S)
    if not m:
        return []
    rows = []
    for chunk in re.split(r"\\\\", m.group(1)):
        chunk = " ".join(l.split("%")[0] if not l.strip().startswith("%") else "" for l in chunk.splitlines())
        mm = re.match(r"\s*\\textbf\{(.*?):?\}\s*:?\s*(.*)$", chunk.strip(), re.S)
        if not mm:
            continue
        rows.append((mm.group(1).rstrip(":").strip(), _split_items(" ".join(mm.group(2).split()))))
    return rows


def canonical(item_latex, aliases, same):
    """The dictionary name for one item of the user's skills list, or None if the dictionary does not know it."""
    plain = latex_to_plain(item_latex)
    if plain in aliases:
        return aliases[plain]
    hits = dictionary().find(plain)
    if not hits:
        return None
    first = hits[0]["name"]
    return same.get(first, first)


def _role(label, names, cat):
    lab = latex_to_plain(label).lower()
    for role, rx in LABEL_ROLE:
        if re.search(rx, lab):
            return role
    votes = {}
    for n in names:
        r = CAT_ROLE.get(cat.get(n, ""))
        if r:
            votes[r] = votes.get(r, 0) + 1
    return max(votes, key=votes.get) if votes else "backend"


def layout_for(user, base_tex):
    """Shared data/layout.json + this user's rows (read from their resume) + their layout.json overrides."""
    with open(os.path.join(DATA, "layout.json"), encoding="utf-8") as f:
        L = json.load(f)
    over = _json(os.path.join(user_dir(user), "layout.json"), {}) if user else {}
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(L.get(k), dict):
            L[k] = {**L[k], **v}
        else:
            L[k] = v
    aliases = L.get("aliases", {})
    cat = {s["name"]: s.get("category", "") for s in dictionary().skills}
    rows, used, display_user, raw = [], set(), {}, set()
    for label, items in parse_skills(base_tex):
        names = []
        for it in items:
            c = canonical(it, aliases, L["same"])
            if c is None:
                c = latex_to_plain(it)
                raw.add(c)
            if c in names:
                continue
            names.append(c)
            display_user.setdefault(c, it)
        role = _role(label, [n for n in names if n not in raw], cat)
        rid = role if role not in used else role + str(sum(1 for r in rows if r["role"] == role) + 1)
        used.add(role)
        rows.append({"id": rid, "role": role, "label": latex_to_plain(label), "base": names, "theme_row": rid == "flex"})
    L["rows"] = rows
    if not over.get("core"):                     # what always stays: the first two of your languages
        lang = next((r["base"] for r in rows if r["role"] == "lang"), [])
        L["core"] = [n for n in lang if n not in raw][:2]
    # the user's own spelling is shown unless their layout.json "display" names a shorter one
    for k in over.get("display", {}):
        display_user.pop(k, None)
    L["display_user"] = display_user
    L["raw"] = sorted(raw)
    # role -> the row that takes new skills of that kind (a missing role borrows the nearest row)
    ids = {r["id"] for r in rows}
    R = {}
    for role in ROLES:
        if role in ids:
            R[role] = role
        else:
            R[role] = next((f for f in FALLBACK[role] if f in ids), rows[0]["id"] if rows else role)
    L["R"] = R
    return L


def library_for(user, base_parts):
    """The user's wording library; without one, every bullet and the summary keep their original text."""
    lib = _json(os.path.join(user_dir(user), "library.json"), None) if user else None
    if not lib:
        lib = {"summaries": [base_parts["summary"]], "bullets": {}, "spare": {}, "summary_themes": [[]]}
    lib.setdefault("bullets", {})
    for bid, text in base_parts["bullets"].items():          # variant 0 is always the text in base.tex
        v = lib["bullets"].get(bid)
        if not v:
            lib["bullets"][bid] = [text]
        elif v[0] != text:
            lib["bullets"][bid] = [text] + [x for x in v if x != text]
    if not lib.get("summaries"):
        lib["summaries"] = [base_parts["summary"]]
    lib.setdefault("spare", {})
    lib["spare"] = {b: i for b, i in lib["spare"].items() if b in lib["bullets"] and i < len(lib["bullets"][b])}
    return lib
