"""Split a job description into labelled sections.

LinkedIn's "About the job" text is free-form, and LinkedIn removes bullet symbols, so a heading is
recognised by how it looks and what it says:
  - short (at most 8 words), no sentence-ending full stop or comma,
  - ends with ":" or "?", or is Title Case / ALL CAPS, or is at most 3 words starting with a capital,
  - and says something a heading says ("Responsibilities", "What You'll Bring", "Nice to Have", "About Us"...).
A line like "Experience: 4-6 Years" or "1-5 years of experience" is content, not a heading.

Keywords are only taken from the sections about the role (intro, responsibilities, requirements,
preferred); company, benefits, equal-opportunity and boilerplate text is kept out.

split(text, company) -> list of {label, heading, start, end}  (start/end are character offsets into text)
"""
import re

# label -> what a heading of that kind says (checked on a cleaned, lower-cased heading)
LABELS = [
    ("responsibilities", r"^about (the|this) (role|job|position|opportunity)|^your (mission|impact|day)"),
    ("requirements", r"^about you"),
    ("eeo", r"equal (opportunity|employment)|commitment to (applicants|diversity)|\beeo\b|diversity|inclusion statement|accommodation"),
    ("boilerplate", r"privacy|disclaimer|how .{0,30} works|why apply|apply now|how to apply|application process|our hiring process|background (check|screening)"),
    ("benefits", r"benefit|perks|what we offer|why (join|work|this role)|compensation|salary|we offer|what('s| is) in it for you|rewards|package|life at|culture"),
    ("company", r"^about (us|the company|our company|the team|the client|[a-z0-9&.,' -]{2,40})$|^who we are|\bour (mission|story|vision|values|brands?)|\bvalues$|company (overview|profile|description)|the company"),
    ("preferred", r"even better|(would be|is) a plus|nice[\s-]to[\s-]have|good[\s-]to[\s-]have|preferred|bonus|plus points?|desirable|added advantage|extra credit|it would be great"),
    ("requirements", r"requirement|qualification|must[\s-]haves?|what you('ll| will)? ?(bring|need|have)|who you are|what we('re| are) looking for|"
                     r"skills|experience( required| needed)?$|eligibility|technical (skills|expertise)|your profile|about you|"
                     r"you (have|bring|should have)|ideal candidate|competenc|tech(nology)? stack|key skills|tags|attributes|what you need"),
    ("responsibilities", r"responsibilit|what you('ll| will) do|what you('ll| will) work on|(the|your|this) role|role (overview|summary|description)|"
                         r"job (description|summary|overview|purpose)|duties|day[\s-]to[\s-]day|key (tasks|deliverables|accountabilities|result areas)|"
                         r"in this role|position (summary|overview)|mission of the role|scope|what success looks like|success in this role"),
]
KEEP = {"intro", "responsibilities", "requirements", "preferred", "other"}      # where keywords are taken from
REQUIRED_RANK = {"requirements": "required", "preferred": "preferred", "responsibilities": "responsibility", "intro": "mentioned", "other": "mentioned"}

_quotes = str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-"})
# LinkedIn sometimes drops the apostrophe and capitalises what is left: "What You Ll Do", "Who We Re Looking For"
_lost_apostrophe = re.compile(r"\b(you|we|they|it|what|that|there|who|don|won|can|isn) (ll|re|ve|d|s|t)\b", re.I)
_bullet = re.compile(r"^[\s\-*•●▪‣⁃·➢✓✔>]+")
_small = {"a", "an", "and", "or", "the", "of", "to", "in", "on", "for", "with", "at", "by", "you", "we", "our", "your", "&", "/", "-"}


def _looks_like_heading(raw, words):
    if raw.endswith((":", "?")):
        return True
    if raw.isupper() and len(raw) > 3:
        return True
    big = [w for w in words if w.lower() not in _small and re.match(r"[A-Za-z]", w)]
    if big and sum(1 for w in big if w[0].isupper()) / len(big) >= 0.75:
        return True                                     # Title Case
    return len(words) <= 3 and raw[:1].isupper()


def _heading_label(line):
    """Return a section label if this line is a heading, else None."""
    raw = line.strip().translate(_quotes)
    if not raw or len(raw) > 70 or _bullet.match(raw):
        return None
    words = raw.rstrip(":?").split()
    if not words or len(words) > 8 or raw.endswith((".", ",", ";")):
        return None
    if ":" in raw[:-1]:
        return None                                     # "Experience: 4-6 Years" is content
    if not _looks_like_heading(raw, words):
        return None
    t = re.sub(r"[()\[\]]", " ", raw.rstrip(":?")).strip().lower()
    t = _lost_apostrophe.sub(r"\1'\2", t)
    for label, rx in LABELS:
        if re.search(rx, t):
            return label
    big = [w for w in words if w.lower() not in _small]
    if raw[:1].isalnum() and len(words) >= 2 and big and all(w[:1].isupper() for w in big if w[:1].isalpha()):
        return "?"                                      # looks like a heading, but says nothing we know
    return None


_JOB_WORDS = re.compile(r"\b(you|your|build|design|develop|implement|responsib\w*|requirements?|skills?|proficien\w*)\b", re.I)
_ROLE_WORDS = re.compile(r"\b(you|your|you'll|you're|role|position|hiring|looking for|join|engineers?|developers?|candidates?|responsib|experience)\b", re.I)


def _split_intro(sec, text, company):
    """The text before the first heading often starts with a company blurb ("Acme leads the way in...", awards,
    customer names). A paragraph there that names the company and says nothing about the role or "you" is company text."""
    name = company_name(company)
    if sec["label"] != "intro" or sec["heading"] or len(name) < 3:
        return [sec]
    out, pos = [], sec["start"]
    for para in re.split(r"(\n\s*\n)", text[sec["start"]:sec["end"]]):
        if para.strip():
            is_company = re.search(re.escape(name), para, re.I) and not _ROLE_WORDS.search(para)
            label = "company" if is_company else "intro"
            if out and out[-1]["label"] == label:
                out[-1]["end"] = pos + len(para)
            else:
                out.append({"label": label, "heading": "", "start": pos, "end": pos + len(para)})
        elif out:
            out[-1]["end"] = pos + len(para)
        pos += len(para)
    return out or [sec]


def company_name(company):
    """"Durapid Technologies Private Limited" -> "Durapid"; "SAP Fioneer" stays."""
    return re.sub(r"\s*\b(pvt\.?|private|ltd\.?|limited|inc\.?|llc|llp|technologies|solutions|labs?)\b.*$", "", company or "", flags=re.I).strip()


def split(text, company=""):
    name = company_name(company)
    sections, pos, cur = [], 0, {"label": "intro", "heading": "", "start": 0}
    for line in text.splitlines(keepends=True):
        label = _heading_label(line)
        if label == "?":
            # an unknown heading after the company blurb starts the job content: "About Onit" ... "Agentic AI Feature &
            # Workflow Development"; anywhere else an unknown heading just continues the section it is in
            h = line.strip().lower()
            about_company = h.startswith(("our ", "why ")) or (len(name) >= 3 and name.lower() in h)
            label = "other" if cur["label"] == "company" and not about_company else None
        if label:
            cur["end"] = pos
            if cur["end"] > cur["start"] or cur["heading"]:
                sections.append(cur)
            cur = {"label": label, "heading": line.strip(), "start": pos + len(line), "unknown": label == "other"}
        pos += len(line)
    cur["end"] = len(text)
    sections.append(cur)
    for sec in sections:
        # ...but only when what follows reads like the job, not a list of the company's services or brands
        if sec.pop("unknown", False) and not _JOB_WORDS.search(text[sec["start"]:min(sec["end"], sec["start"] + 800)]):
            sec["label"] = "company"
    out = []
    for sec in sections:
        if sec["end"] > sec["start"]:
            out.extend(_split_intro(sec, text, company) if not out else [sec])
    return out


def label_at(sections, offset):
    for s in sections:
        if s["start"] <= offset < s["end"]:
            return s["label"]
    return "other"
