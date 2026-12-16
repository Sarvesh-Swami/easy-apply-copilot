"""Reads the marked base resume and writes a tailored copy.

users/<user>/base.tex has three kinds of markers; nothing outside them is ever changed:
  %@summary-begin ... %@summary-end      the summary text
  %@skills-begin  ... %@skills-end       the Technical Skills rows
  \\resumeItem{...} %@b:<id>              one bullet (ids like acme.1, acme.2 - made on upload by mark.py)
"""
import re

from common import BASE_TEX

_BULLET = re.compile(r"\\resumeItem\{(.*)\} %@b:(\S+)")
_SUMMARY = re.compile(r"(%@summary-begin\n)(.*?)(%@summary-end)", re.S)
_SKILLS = re.compile(r"(%@skills-begin\n)(.*?)(%@skills-end)", re.S)


def read_base(path=None):
    path = path or BASE_TEX
    if not path:
        raise FileNotFoundError("no base resume: upload your .tex on the Users page (Resume step) - it is saved as resume/users/<user id>/base.tex")
    with open(path, encoding="utf-8") as f:
        return f.read()


def base_parts(tex):
    """The current summary, skills block and bullets of a marked resume."""
    return {
        "summary": " ".join(_SUMMARY.search(tex).group(2).split()) if _SUMMARY.search(tex) else "",   # a resume may have none
        "skills_block": _SKILLS.search(tex).group(2),
        "bullets": {m.group(2): m.group(1) for m in _BULLET.finditer(tex)},
        "order": [m.group(2) for m in _BULLET.finditer(tex)],
    }


def render(tex, summary=None, skill_rows=None, bullets=None):
    """skill_rows: [(label, [item, ...]), ...] already in LaTeX; bullets: {id: latex text}."""
    if summary:
        tex = _SUMMARY.sub(lambda m: m.group(1) + "    " + summary + "\n" + m.group(3), tex)
    if skill_rows is not None:
        lines = []
        for i, (label, items) in enumerate(skill_rows):
            end = " \\\\" if i < len(skill_rows) - 1 else ""
            lines.append("        \\textbf{%s:} %s%s" % (label, ", ".join(items), end))
        tex = _SKILLS.sub(lambda m: m.group(1) + "\n".join(lines) + "\n" + m.group(3), tex)
    if bullets:
        tex = _BULLET.sub(lambda m: "\\resumeItem{%s} %%@b:%s" % (bullets.get(m.group(2), m.group(1)), m.group(2)), tex)
    return tex
