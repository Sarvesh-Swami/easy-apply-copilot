"""Builds the PDF with pdflatex and measures it: page count, free space at the bottom, how many lines the
summary, the skills block and every bullet take, and how full each line is.

Also measures wording that is not in a resume yet ("probe"), so the planner knows how many lines every
library sentence takes before it picks one.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess

from common import DATA

BOTTOM_MARGIN_PT = 0.4 * 72          # \textheight leaves ~0.4in at the bottom
LINE_PT = 11.0                       # one \small line


def _find_pdflatex():
    exe = shutil.which("pdflatex")
    if exe:
        return exe
    # Windows: MiKTeX installed after this window opened (PATH not refreshed yet)
    for base in (os.environ.get("LOCALAPPDATA"), os.environ.get("ProgramFiles")):
        for sub in (r"Programs\MiKTeX\miktex\bin\x64", r"MiKTeX\miktex\bin\x64"):
            if base and os.path.exists(os.path.join(base, sub, "pdflatex.exe")):
                return os.path.join(base, sub, "pdflatex.exe")
    return "pdflatex"


PDFLATEX = _find_pdflatex()


class BuildError(Exception):
    pass


def pdf_text(pdf):
    """The text an ATS reads. poppler's pdftotext keeps the spaces between words on tightly set lines,
    where pdfplumber's text reader glues them ("VoiceActivityDetection"); fall back to pdfplumber's
    words (spacing-safe) when pdftotext is not installed."""
    exe = shutil.which("pdftotext")
    if exe:
        r = subprocess.run([exe, "-enc", "UTF-8", pdf, "-"], capture_output=True, text=True, encoding="utf-8")
        if r.returncode == 0:
            return r.stdout
    import pdfplumber
    with pdfplumber.open(pdf) as doc:
        return "\n".join(" ".join(w["text"] for w in p.extract_words(x_tolerance=1.5)) for p in doc.pages)


def compile_tex(tex, folder, name="resume", timeout=90):
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name + ".tex")
    with open(path, "w", encoding="utf-8") as f:
        f.write(tex)
    try:
        cmd = [PDFLATEX, "-interaction=nonstopmode", "-halt-on-error"]
        if "miktex" in PDFLATEX.lower():
            cmd.append("--enable-installer")       # MiKTeX: fetch a missing package without a (hidden) "install?" dialog
        r = subprocess.run(cmd + [name + ".tex"], cwd=folder, capture_output=True, text=True, timeout=timeout,
                           stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        raise BuildError("pdflatex was not found. Install MiKTeX (https://miktex.org) or TeX Live and run again.")
    except subprocess.TimeoutExpired:
        raise BuildError("pdflatex did not finish in %d s - MiKTeX is probably installing packages or waiting on a "
                         "dialog. Run setup.bat once (it test-builds a page with time to spare), or set MiKTeX Console > "
                         "Settings > 'Always install missing packages'." % timeout)
    pdf = os.path.join(folder, name + ".pdf")
    if r.returncode != 0 or not os.path.exists(pdf):
        log = (r.stdout or "")[-1500:]
        raise BuildError(f"LaTeX build failed for {path}:\n{log}")
    for ext in (".aux", ".log", ".out"):
        try:
            os.remove(os.path.join(folder, name + ext))
        except OSError:
            pass
    return pdf


def _rows(page):
    words = page.extract_words(extra_attrs=["size", "fontname"])
    rows = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        if rows and abs(rows[-1]["top"] - w["top"]) < 3:
            rows[-1]["words"].append(w)
        else:
            rows.append({"top": w["top"], "words": [w]})
    for r in rows:
        r["words"].sort(key=lambda w: w["x0"])
        r["x0"] = r["words"][0]["x0"]
        r["x1"] = r["words"][-1]["x1"]
        r["bottom"] = max(w["bottom"] for w in r["words"])
        r["size"] = max(w["size"] for w in r["words"])
        r["text"] = " ".join(w["text"] for w in r["words"])
        r["bullet"] = r["words"][0]["text"] == "•" and r["words"][0]["size"] < 6
        r["bold_start"] = "CMBX" in r["words"][0].get("fontname", "")
    return rows


SKILLS_HEAD = r"(technical\s+)?skills|technolog|tech\s*stack|tools|.*skills"   # first heading that matches
SUMMARY_HEAD = r"summary|profile|objective|about"


def measure(pdf):
    import pdfplumber
    with pdfplumber.open(pdf) as doc:
        pages = len(doc.pages)
        page = doc.pages[0]
        rows = _rows(page)
        height = page.height
        text = pdf_text(pdf)
    left = min(r["x0"] for r in rows)
    right = max(r["x1"] for r in rows)
    width = right - left
    headings = [i for i, r in enumerate(rows) if r["size"] >= 11.5 and r["x0"] - left < 2 and i > 1]

    def section(pattern):
        for n, i in enumerate(headings):
            if re.match(pattern, rows[i]["text"], re.I):
                end = headings[n + 1] if n + 1 < len(headings) else len(rows)
                return rows[i + 1:end]
        return []

    bullets = []
    for i, r in enumerate(rows):
        if not r["bullet"]:
            continue
        lines = [r]
        for nxt in rows[i + 1:]:
            if nxt["bullet"] or nxt["size"] >= 9.5 or nxt["x0"] < r["x0"] + 4:
                break
            lines.append(nxt)
        bullets.append({"lines": len(lines), "last_fill": round((lines[-1]["x1"] - left) / width, 2)})
    skill_rows = []
    skills = section(SKILLS_HEAD)
    for r in skills:
        if r["bold_start"] or not skill_rows:
            skill_rows.append({"label": r["text"].split(":")[0], "lines": 1, "last_fill": 0})
        else:
            skill_rows[-1]["lines"] += 1
        skill_rows[-1]["last_fill"] = round((r["x1"] - left) / width, 2)
    bottom = max(r["bottom"] for r in rows)
    return {
        "pages": pages,
        "free_pt": round(height - bottom - BOTTOM_MARGIN_PT, 1),
        "summary_lines": len(section(SUMMARY_HEAD)),
        "skills_lines": len(skills),
        "skill_rows": skill_rows,
        "bullets": bullets,
        "text": text,
    }


# ---------- probe: how many lines does a sentence take? ----------

_CACHE = os.path.join(DATA, "measure_cache.json")


def _key(kind, text, pre=""):
    """Cache key: the sentence + the resume's preamble (another user's template has other margins and fonts)."""
    return kind + ":" + hashlib.sha1((pre + "\x00" + text).encode("utf-8")).hexdigest()[:16]


def line_counts(base_tex, bullets=(), summaries=(), folder=None):
    """{text: lines} for bullet and summary sentences, measured in the resume's real column width (cached)."""
    try:
        with open(_CACHE, encoding="utf-8") as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    pre = base_tex[:base_tex.index("\\begin{document}")]
    todo_b = [t for t in dict.fromkeys(bullets) if t.strip() and _key("b", t, pre) not in cache]
    todo_s = [t for t in dict.fromkeys(summaries) if t.strip() and _key("s", t, pre) not in cache]
    if todo_b or todo_s:
        body = ["\\begin{document}"]
        if todo_s:
            for t in todo_s:
                body.append("\\noindent PROBEMARK\\par\\begin{itemize}[leftmargin=0in, label={}, topsep=3pt]\\small{\\item{%s}}\\end{itemize}" % t)
            body.append("\\noindent PROBEMARK\\par")
        if todo_b:
            body.append("\\section{Experience}\\resumeSubHeadingListStart\\item\\resumeItemListStart")
            body += ["\\resumeItem{%s}" % t for t in todo_b]
            body.append("\\resumeItemListEnd\\resumeSubHeadingListEnd")
        body.append("\\end{document}")
        folder = folder or os.path.join(DATA, ".probe")
        pdf = compile_tex(pre + "\n".join(body), folder, "probe")
        import pdfplumber
        with pdfplumber.open(pdf) as doc:
            rows = [r for p in doc.pages for r in _rows(p)]
        i = 0
        if todo_s:
            marks = [k for k, r in enumerate(rows) if r["text"] == "PROBEMARK"]
            for t, (m1, m2) in zip(todo_s, zip(marks, marks[1:])):
                cache[_key("s", t, pre)] = m2 - m1 - 1
            i = marks[-1] + 1
        if todo_b:
            counts = []
            for r in rows[i:]:
                if r["bullet"]:
                    counts.append(1)
                elif counts and r["size"] < 9.5:
                    counts[-1] += 1
            for t, n in zip(todo_b, counts):
                cache[_key("b", t, pre)] = n
        with open(_CACHE, "w", encoding="utf-8") as f:
            json.dump(cache, f, indent=0)
    out = {}
    for t in bullets:
        out[t] = cache.get(_key("b", t, pre), 9)
    for t in summaries:
        out[t] = cache.get(_key("s", t, pre), 9) if t.strip() else 0
    return out
