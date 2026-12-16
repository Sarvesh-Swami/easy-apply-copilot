"""Turns a user's LaTeX resume into a marked base.tex the tailoring service can work with.

  python resume/tailor/mark.py --user <id> --in my_resume.tex       (the Users page calls this on upload)
  python resume/tailor/mark.py --user <id>                          re-mark users/<id>/original.tex

Writes resume/users/<id>/:
  original.tex   the file exactly as uploaded
  base.tex       the same resume with markers (nothing visible changes):
                   %@summary-begin/end around the summary text (if there is a Summary/Profile section)
                   %@skills-begin/end  around the skill rows, one "\\textbf{Label:} a, b, c \\\\" per row
                   %@b:<id> after every \\resumeItem{...}
  marks.json     what was found + warnings; the app shows it
  layout.json    fit limits measured from the resume (pages, skill lines, free space) are merged in

Works with Jake's resume template and its many variants. Prints one JSON line (same as marks.json).
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from common import DATA, USERS_DIR, latex_to_plain  # noqa: E402

SKILLS_TITLE = re.compile(r"skill|technolog|tech stack|tools", re.I)
SUMMARY_TITLE = re.compile(r"summary|profile|objective|about", re.I)


# ---------------- small LaTeX helpers ----------------

def match_brace(s, i):
    """s[i] == '{' -> index of the matching '}' (escaped braces ignored), or -1."""
    depth = 0
    j = i
    while j < len(s):
        c = s[j]
        if c == "\\":
            j += 2
            continue
        if c == "%":                         # a comment runs to the end of the line
            nl = s.find("\n", j)
            j = len(s) if nl < 0 else nl
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return j
        j += 1
    return -1


def sections(tex, start):
    """[(title, begin, end)] for every \\section{...} after `start` (end = next section or \\end{document})."""
    found = []
    for m in re.finditer(r"\\section\*?\{", tex[start:]):
        b = start + m.end() - 1
        e = match_brace(tex, b)
        if e > 0:
            found.append((latex_to_plain(tex[b + 1:e]).strip(), start + m.start(), e + 1))
    stop = tex.find("\\end{document}")
    stop = len(tex) if stop < 0 else stop
    return [(t, body, found[n + 1][1] if n + 1 < len(found) else stop) for n, (t, _, body) in enumerate(found)]


def strip_comments(line):
    return re.sub(r"(?<!\\)%.*", "", line)


def split_top(s, sep=","):
    out, depth, cur = [], 0, ""
    for c in s:
        if c in "{(":
            depth += 1
        elif c in "})":
            depth -= 1
        if c == sep and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += c
    out.append(cur)
    return [x.strip() for x in out if x.strip()]


def slug(s, n=10):
    s = re.sub(r"[^a-z0-9]+", "", latex_to_plain(s).lower())
    return s[:n] or "item"


# ---------------- the three markers ----------------

def mark_skills(tex, sec, warn):
    """Rewrites the skills rows as \\textbf{Label:} items \\\\ between %@skills markers."""
    title, b, e = sec
    body = tex[b:e]
    rows = []
    first = last = None
    for m in re.finditer(r"\\textbf\{", body):
        tb = m.end() - 1
        te = match_brace(body, tb)
        if te < 0:
            continue
        label = body[tb + 1:te].strip()
        rest_start = te + 1
        # Jake's original: \textbf{Languages}{: Java, Python} ; common variant: \textbf{Languages:} Java, Python
        k = rest_start
        while k < len(body) and body[k] in " \t":
            k += 1
        if k < len(body) and body[k] == "{":
            ie = match_brace(body, k)
            items = body[k + 1:ie]
            end = ie + 1
        else:
            nxt = re.search(r"\\\\|\\textbf\{|\\item\b|\}\s*\}|\\end\{", body[rest_start:])
            end = rest_start + (nxt.start() if nxt else len(body) - rest_start)
            items = body[rest_start:end]
        items = " ".join(strip_comments(x) for x in items.split("\n"))
        label = label.rstrip().rstrip(":").strip()
        items = items.strip().lstrip(":").strip().lstrip("&").strip()     # "&" = a table column
        if items.endswith("\\\\"):
            items = items[:-2].strip()
        parts = split_top(items)
        if not label or not parts:
            continue
        if first is None:
            first = m.start()
        # swallow a trailing row break
        tail = re.match(r"\s*\\\\", body[end:])
        last = end + (tail.end() if tail else 0)
        rows.append((label, parts))
    if not rows:
        raise ValueError("could not find skill rows in the '%s' section - each row should look like "
                         "\\textbf{Languages:} Python, SQL \\\\ (or Jake's \\textbf{Languages}{: Python, SQL} \\\\)" % title)
    table = re.search(r"\\begin\{tabular[x*]?\}", body[:first])
    tend = re.search(r"\\end\{tabular[x*]?\}", body[last:]) if table else None
    if table:
        warn.append("the skills section was a table; it is now a plain list of rows (same text)")
    if re.search(r"\\item\b", body[first:last]):
        warn.append("each skill row was its own \\item; the rows are now one item with line breaks")
    if len(rows) < 2:
        warn.append("only one skill row was found; tailoring works best with 3-6 rows (Languages, Frameworks, Cloud ...)")
    # start of the first row's line and end of the last row's line
    ls = body.rfind("\n", 0, first) + 1
    le = body.find("\n", last)
    le = len(body) if le < 0 else le
    before, after = body[ls:first], body[last:le]
    lines = []
    for i, (label, parts) in enumerate(rows):
        end = " \\\\" if i < len(rows) - 1 else ""
        lines.append("        \\textbf{%s:} %s%s" % (label, ", ".join(parts), end))
    block = ""
    if before.strip():                              # e.g. "\small{\item{" on the same line as the first row
        block += before.rstrip() + "\n"
    block += "%@skills-begin\n" + "\n".join(lines) + "\n%@skills-end\n"
    if after.strip():                               # e.g. "}}" closing on the last row's line
        block += "    " + after.strip()
    else:
        block = block.rstrip("\n")
    if table and tend:                              # replace the whole table with the usual row list
        ts = body.rfind("\n", 0, table.start()) + 1
        te = body.find("\n", last + tend.end())
        te = len(body) if te < 0 else te
        block = ("\\begin{itemize}[leftmargin=0in, label={}]\n    \\small{\\item{\n%@skills-begin\n" + "\n".join(lines)
                 + "\n%@skills-end\n    }}\n\\end{itemize}")
        ls, le = ts, te
    new_body = body[:ls] + block + body[le:]
    return tex[:b] + new_body + tex[e:], [(l, p) for l, p in rows]


def mark_summary(tex, sec, warn):
    title, b, e = sec
    body = tex[b:e]
    # one-line form:  \small{\item{ Text ... }}   or   \item{Text}
    m = re.search(r"\\item\s*\{", body)
    if m:
        ib = m.end() - 1
        ie = match_brace(body, ib)
        inner = body[ib + 1:ie]
        sm = re.match(r"(\s*)(.*?)(\s*)$", inner, re.S)
        text = sm.group(2)
        if text and not text.lstrip().startswith("\\begin"):
            new = "{\n%@summary-begin\n    " + " ".join(text.split()) + "\n%@summary-end\n    }"
            body = body[:ib] + new + body[ie + 1:]
            return tex[:b] + body + tex[e:], " ".join(text.split())
    # plain paragraph: the prose lines between the heading and the next block
    lines = body.split("\n")
    idx = [i for i, l in enumerate(lines) if strip_comments(l).strip() and not re.match(r"\s*(\\(begin|end|vspace|small|item|resume)|\}|\{)", l)]
    if not idx:
        warn.append("the '%s' section has no plain text to tailor; the summary will stay as is" % title)
        return tex, None
    i0, i1 = idx[0], idx[0]
    while i1 + 1 < len(lines) and i1 + 1 in idx:
        i1 += 1
    text = " ".join(strip_comments(l).strip() for l in lines[i0:i1 + 1])
    lines[i0:i1 + 1] = ["%@summary-begin", "    " + text, "%@summary-end"]
    return tex[:b] + "\n".join(lines) + tex[e:], text


def mark_bullets(tex, start, warn):
    """Puts every \\resumeItem{...} on its own line followed by %@b:<group>.<n>."""
    heads = []
    for m in re.finditer(r"\\resume(Subheading|ProjectHeading|SubHeading)\s*\{", tex[start:]):
        b = start + m.end() - 1
        e = match_brace(tex, b)
        heads.append((start + m.start(), slug(tex[b + 1:e]) if e > 0 else "item"))
    out, pos, used, n_in = [], 0, set(), {}
    count = 0
    for m in list(re.finditer(r"\\resumeItem\s*\{", tex[start:])):
        s = start + m.start()
        b = start + m.end() - 1
        e = match_brace(tex, b)
        if e < 0 or s < pos:
            continue
        group = "item"
        for hs, g in heads:
            if hs < s:
                group = g
        n_in[group] = n_in.get(group, 0) + 1
        bid = "%s.%d" % (group, n_in[group])
        while bid in used:
            n_in[group] += 1
            bid = "%s.%d" % (group, n_in[group])
        used.add(bid)
        content = " ".join(tex[b + 1:e].split())
        line_start = tex.rfind("\n", 0, s) + 1
        indent = re.match(r"[ \t]*", tex[line_start:s]).group(0) if not tex[line_start:s].strip() else "        "
        out.append(tex[pos:s])
        # drop an old marker right after the item, then make sure nothing else stays on this line
        rest = e + 1
        old = re.match(r"[ \t]*%@b:\S+", tex[rest:])
        if old:
            rest += old.end()
        nl = tex.find("\n", rest)
        tail = tex[rest:nl if nl >= 0 else len(tex)]
        out.append("\\resumeItem{%s} %%@b:%s" % (content, bid))
        if tail.strip():
            out.append("\n" + indent)
            rest += len(tail) - len(tail.lstrip())
        pos = rest
        count += 1
    out.append(tex[pos:])
    if not count:
        warn.append("no \\resumeItem bullets found; bullets will stay exactly as written (skills are still tailored)")
    return "".join(out), count


def mark(tex):
    """original LaTeX -> (marked LaTeX, info)."""
    tex = tex.replace("\r\n", "\n").replace("\r", "\n")
    warn = []
    start = tex.find("\\begin{document}")
    if start < 0:
        raise ValueError("this is not a full LaTeX resume (no \\begin{document})")
    # forget old markers; they are re-made from scratch
    tex = re.sub(r"\n?%@(summary|skills)-(begin|end)[^\n]*", "", tex)
    secs = sections(tex, start)
    if not secs:
        raise ValueError("no \\section{...} headings found")
    sk = next((s for s in secs if SKILLS_TITLE.search(s[0])), None)
    if not sk:
        raise ValueError("no skills section found (looked for a \\section whose title has 'Skills', 'Technologies' or 'Tools'); found: "
                         + ", ".join(s[0] for s in secs))
    tex, rows = mark_skills(tex, sk, warn)
    secs = sections(tex, start)
    su = next((s for s in secs if SUMMARY_TITLE.search(s[0])), None)
    summary = None
    if su:
        tex, summary = mark_summary(tex, su, warn)
    else:
        warn.append("no Summary/Profile section; only skills (and bullets, with a library) are tailored")
    tex, nb = mark_bullets(tex, tex.find("\\begin{document}"), warn)
    return tex, {"skills_section": sk[0], "skills_rows": [{"label": latex_to_plain(l), "items": len(p)} for l, p in rows],
                 "summary": bool(summary), "bullets": nb, "warnings": warn}


# ---------------- check + measure ----------------

def validate(base_tex, user):
    import template
    from userdata import layout_for, parse_skills
    parts = template.base_parts(base_tex)
    rows = parse_skills(base_tex)
    if not rows:
        raise ValueError("the marked skills block could not be read back")
    if template.render(base_tex, parts["summary"] or None, [(l, i) for l, i in rows], parts["bullets"]) .count("%@skills-begin") != 1:
        raise ValueError("render check failed")
    L = layout_for(user, base_tex)
    return {"roles": {r["id"]: r["label"] for r in L["rows"]}, "unknown_skills": L["raw"]}


def measure_limits(base_tex, defaults):
    """Builds the untouched resume once and turns what it measures into this user's fit limits."""
    import fitter
    folder = tempfile.mkdtemp(prefix="mark_")
    try:
        m = fitter.measure(fitter.compile_tex(base_tex, folder))
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    lim = {"max_pages": m["pages"]}
    if m["skills_lines"]:
        lim["max_skill_lines"] = max(defaults["max_skill_lines"], m["skills_lines"])
    lim["min_free_pt"] = round(min(defaults["min_free_pt"], max(0.0, m["free_pt"] - 1)), 1)
    return lim, m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--user", required=True)
    ap.add_argument("--in", dest="src", help="the .tex to use (copied to users/<id>/original.tex)")
    ap.add_argument("--no-build", action="store_true", help="skip the test build (no pdflatex needed)")
    a = ap.parse_args()
    user = re.sub(r"[^a-z0-9_-]", "", a.user.lower())
    folder = os.path.join(USERS_DIR, user)
    res = {"ok": False, "user": user}
    try:
        if not user:
            raise ValueError("bad user id")
        os.makedirs(folder, exist_ok=True)
        orig = os.path.join(folder, "original.tex")
        if a.src:
            with open(a.src, encoding="utf-8-sig") as f:
                text = f.read()
            with open(orig, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
        elif os.path.exists(orig):
            with open(orig, encoding="utf-8") as f:
                text = f.read()
        else:
            raise FileNotFoundError("no resume uploaded yet for '%s'" % user)
        marked, info = mark(text)
        res.update(info)
        tmp = os.path.join(folder, "base.tex.new")
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(marked)
        res.update(validate(marked, user))
        if not a.no_build:
            with open(os.path.join(DATA, "layout.json"), encoding="utf-8") as f:
                defaults = json.load(f)
            try:
                lim, m = measure_limits(marked, defaults)
                res["measured"] = {"pages": m["pages"], "skills_lines": m["skills_lines"], "free_pt": m["free_pt"]}
                lp = os.path.join(folder, "layout.json")
                cur = json.load(open(lp, encoding="utf-8")) if os.path.exists(lp) else {}
                cur.update(lim)
                with open(lp, "w", encoding="utf-8") as f:
                    json.dump(cur, f, indent=2, ensure_ascii=False)
                if m["pages"] > 1:
                    res["warnings"].append("your resume is %d pages; tailored versions will be kept to %d pages" % (m["pages"], m["pages"]))
            except Exception as ex:                       # noqa: BLE001 - still usable; first job build will show the error
                res["warnings"].append("test build failed: %s" % str(ex).splitlines()[0][:300])
        os.replace(tmp, os.path.join(folder, "base.tex"))
        res["ok"] = True
    except Exception as ex:                               # noqa: BLE001
        res["error"] = str(ex)
        res["trace"] = traceback.format_exc()[-1500:]
    if os.path.isdir(folder):
        with open(os.path.join(folder, "marks.json"), "w", encoding="utf-8") as f:
            json.dump({k: v for k, v in res.items() if k != "trace"}, f, indent=2, ensure_ascii=False)
    print(json.dumps(res, ensure_ascii=False))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
