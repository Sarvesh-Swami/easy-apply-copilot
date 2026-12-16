"""Decides what goes on the resume for one job. Pure rules, no AI:

  1. bullets   - for every bullet, the library wording that shows the most of what the job wants,
                 never longer (in lines) than your original bullet
  2. summary   - the library summary that shows the most of what the job wants (2 lines)
  3. skills    - wanted skills routed into rows, the flexible 3rd row takes the job's theme
                 (ML & Vision / Voice AI / Frontend / LLMOps / Data Engineering), unwanted items leave,
                 then the block is cut to its line budget by removing whatever costs the least
"""
import math

from common import latex_escape, latex_to_plain, skills_in


def _w(wanted, names):
    return sum(wanted.get(n, 0) for n in names)


# ---------------- bullets and summary ----------------

def choose_text(variants, wanted, lines, covered, same, max_lines, ignore=(), bonus=None, penalty=0.0):
    """Index of the best variant; `covered` = skills already shown by earlier bullets (count less).
    `ignore`: skills every resume shows anyway (Python) - they don't make one wording better than another.
    `bonus`: {index: extra score} (a summary written for this job's theme)."""
    best, best_score = 0, -1.0
    original = {same.get(n, n) for n in skills_in(latex_to_plain(variants[0]))}
    for i, t in enumerate(variants):
        if lines.get(t, 9) > max_lines:
            continue
        names = {same.get(n, n) for n in skills_in(latex_to_plain(t))} - set(ignore)
        score = sum(wanted.get(n, 0) * (0.3 if n in covered else 1.0) for n in names) + (bonus or {}).get(i, 0)
        # a wording that brings in tech the job never asked for ("Voice AI" on an agentic job) costs a little
        score -= penalty * len([n for n in names - original if n not in wanted])
        if score > best_score + 1e-9:
            best, best_score = i, score
    return best


def plan_text(library, base_parts, wanted, lines, layout, theme_key=""):
    same = layout["same"]
    ignore = layout.get("bullet_ignore", [])
    bullets, covered, picks = {}, set(), {}
    for bid in base_parts["order"]:
        variants = library["bullets"].get(bid) or [base_parts["bullets"][bid]]
        max_lines = lines.get(variants[0], 9)
        i = choose_text(variants, wanted, lines, covered, same, max_lines, ignore, None, layout.get("unwanted_penalty", 0))
        picks[bid] = i
        bullets[bid] = variants[i]
        covered |= {same.get(n, n) for n in skills_in(latex_to_plain(variants[i]))}
    sums = library["summaries"]
    themes = library.get("summary_themes", [])
    bonus = {i: library.get("theme_bonus", 3) for i, t in enumerate(themes) if theme_key in t}
    s = choose_text(sums, wanted, lines, set(), same, lines.get(sums[0], 2), ignore, bonus)
    return {"bullets": bullets, "bullet_picks": picks, "summary": sums[s], "summary_pick": s}


# ---------------- skills ----------------

class SkillPlan:
    def __init__(self, layout, dictionary, wanted, wanted_raw):
        self.L = layout
        self.d = dictionary
        self.wanted = wanted
        self.wanted_raw = wanted_raw
        self.cat = {s["name"]: s.get("category", "") for s in dictionary.skills}
        self.dict_pos = {s["name"]: i for i, s in enumerate(dictionary.skills)}
        self.raw = set(layout.get("raw", []))                # the user's items the dictionary does not know
        self.row_ids = [r["id"] for r in layout["rows"]]
        self.base_pos = {}
        for r in layout["rows"]:
            for i, n in enumerate(r["base"]):
                self.base_pos.setdefault(n, (r["id"], i))
        for k, v in layout.get("implies", {}).items():       # ".NET" job -> show C# too (you have it)
            if k in wanted and v not in wanted:
                wanted[v] = 1
        self.theme = self._pick_theme()
        self.short = set()                       # skills shown with their short display name

    def _pick_theme(self):
        """The 3rd row switches away from your ML & Vision row only when the job really leans that way
        (enough of its skills, not one stray word like "Telephony")."""
        scores = {t: _w(self.wanted, spec["members"]) for t, spec in self.L["themes"].items()}
        counts = {t: len([n for n in spec["members"] if n in self.wanted]) for t, spec in self.L["themes"].items()}
        strong = [t for t in scores if counts[t] >= self.L.get("theme_min_skills", 1) or scores[t] >= self.L.get("theme_min_weight", 1)]
        best = max(strong or ["ml"], key=lambda t: (scores[t], t == "ml"))
        self.theme_active = bool(strong)
        return best

    def theme_key(self):
        if self.theme == "ml" and any(v in self.wanted for v in self.L["themes"]["ml"]["vision"]):
            return "ml_vision"
        return self.theme

    def theme_label(self):
        spec = self.L["themes"][self.theme]
        if self.theme != "ml":
            return spec["label"]
        shown = set(getattr(self, "rows", {}).get("flex", [])) or set(self.wanted) | set(spec["vision"])
        if any(v in shown for v in spec["vision"]):
            return spec["label"]
        return spec["label_nlp"] if "NLP" in shown else spec["label_no_vision"]

    def rid(self, role):
        """The row that takes skills of this role for this user (their resume may not have every kind of row)."""
        return self.L.get("R", {}).get(role, role)

    def row_of(self, name):
        if name in self.raw:                          # not in the dictionary: stays in the row the user put it in
            return self.base_pos.get(name, (self.rid("backend"), 0))[0]
        spec = self.L["themes"][self.theme]
        if (name in spec["members"] or name in spec.get("extras", [])) and "flex" in self.row_ids:
            return "flex"
        if name in self.L["route_skill"]:
            return self.rid(self.L["route_skill"][name])
        if self.theme != "ml" and name in self.L["themes"]["ml"]["members"]:
            return self.rid("genai")
        return self.rid(self.L["route"].get(self.cat.get(name, ""), "backend"))

    def build(self):
        """rows: {row_id: [skill names in order]} before fitting."""
        base_pos = {}
        for r in self.L["rows"]:
            for i, n in enumerate(r["base"]):
                base_pos.setdefault(n, (r["id"], i))
        group_of = {}
        for g in self.L["groups"]:
            for m in g["members"] + [g["head"]]:
                group_of[m] = g
        rows = {r["id"]: [] for r in self.L["rows"]}
        self.base_all = set(base_pos)
        ml = set(self.L["themes"]["ml"]["members"])
        portable = set(self.L.get("ml_portable", []))
        # start from your whole skills section: nothing leaves unless space is needed. Only when the 3rd row
        # switches theme do vision-only items (YOLO, BoxMOT, CNNs) have no row to live in.
        flex_raw = set(next((r["base"] for r in self.L["rows"] if r["id"] == "flex"), [])) & self.raw
        keep = [n for n in base_pos if not (self.theme != "ml" and ((n in ml and n not in portable) or n in flex_raw))]
        # overlapping names: when the job uses one ("AI Agents"), your near-duplicate ("Agentic AI") gives way
        for pair in self.L.get("overlaps", []):
            if any(p in self.wanted for p in pair):
                keep = [n for n in keep if n not in pair or n in self.wanted]
        names = list(dict.fromkeys(list(self.wanted) + keep))
        self.groups = {}
        for n in names:
            g = group_of.get(n)
            if g:
                self.groups.setdefault(g["show"], {"spec": g, "names": []})["names"].append(n)
                continue
            rows[self.row_of(n)].append(n)
        for show, gi in self.groups.items():
            head = gi["spec"]["head"]
            rows[self.row_of(head) if head in self.cat else self.rid(self.L["route"].get(self.cat.get(gi["names"][0], ""), "data"))].append("@" + show)
        for rid, items in rows.items():
            # most wanted first; equals in dictionary order, which keeps related tools next to each other
            items.sort(key=lambda n: (-self.weight(n), self.dict_pos.get(n, 10000), n))
        self.rows = rows
        self._swap(base_pos)
        # an item that only repeats its row's label ("Voice AI" in the Voice AI row) wastes space: the label already shows it
        for rid in rows:
            lab = latex_to_plain(self.label_text(rid)).lower()
            rows[rid] = [n for n in rows[rid] if n.lower() != lab]
        self.rows = rows
        self.rescue()
        return rows

    def _swap(self, base_pos):
        """Keep each row about the size of your original row. The job's skills stay; your other items fill the
        row back up only to its original count and length, most useful first (keep_order). So a job skill takes
        the place of your least needed item, and is added on top only when nothing is left to swap."""
        cap = self.L["chars_per_line"]
        for r in self.L["rows"]:
            rid = r["id"]
            base_items = r["base"]
            base_count = len(base_items)
            base_chars = len(r["label"]) + 2 + sum(len(latex_to_plain(self.L.get("display_user", {}).get(n) or self.L["display"].get(n, n))) + 2 for n in base_items)
            limit_chars = max(base_chars, cap * 0.5)
            items = self.rows[rid]
            wanted = [n for n in items if self.weight(n) > 0 or n in self.L["core"]]
            order = self.L.get("keep_order", {}).get(rid, [])
            others = sorted((n for n in items if n not in wanted),
                            key=lambda n: (order.index(n) if n in order else 99, base_pos.get(n, ("", 99))[1]))
            kept = list(wanted)
            for n in others:
                if len(kept) >= base_count:
                    break
                trial = kept + [n]
                chars = len(r["label"]) + 2 + sum(len(latex_to_plain(self.display(m))) + 2 for m in trial)
                if chars > limit_chars:
                    break
                kept.append(n)
            self.rows[rid] = [n for n in items if n in kept]

    def rescue(self):
        """A row that ended up thin (the old "Voice AI: Telephony") is topped up from the related list of its
        theme to a handful of items - never more."""
        rid = "flex"
        if rid not in self.rows:
            self.rescued = []
            return
        key = "theme:" + self.theme
        lo, hi = self.L.get("rescue_min_items", 5), self.L.get("rescue_max_items", 6)
        self.rescued = []
        if len(self.rows.get(rid, [])) >= lo:
            return
        shown = self.shown()
        for n in self.L.get("related", {}).get(key, []):
            n = self.L["same"].get(n, n)
            if len(self.rows[rid]) >= hi:
                break
            if n in shown or n.lower() == latex_to_plain(self.label_text(rid)).lower():
                continue
            self.rows[rid].append(n)
            self.rescued.append(n)
            shown.add(n)

    def prio(self, item):
        """How much an item deserves its place: job skills by their weight, then your own skills,
        then related skills added only to fill space."""
        w = self.weight(item)
        if w > 0:
            return 10 * w            # any number of filler items goes before one skill the job asked for
        names = self.groups[item[1:]]["names"] if item.startswith("@") else [item]
        if any(n in self.base_all for n in names):
            off_theme = self.theme != "ml" and all(n in self.L["themes"]["ml"]["members"] for n in names)
            return 0.2 if off_theme else 0.4
        return 0.1

    def weight(self, item):
        if item.startswith("@"):
            return sum(self.wanted.get(n, 0) for n in self.groups[item[1:]]["names"])
        return self.wanted.get(item, 0)

    def display(self, item):
        if item.startswith("@"):
            gi = self.groups[item[1:]]
            spec = gi["spec"]
            members = [n for n in spec["members"] if n in gi["names"]]
            has_head = spec["head"] in gi["names"]
            if not members:
                return latex_escape(spec["show"])
            if not has_head and len(members) < spec.get("min_members", 1):
                return ", ".join(latex_escape(m) for m in members)
            short = lambda m: self.L["short_display"].get(m, self.L["display"].get(m, m))
            return "%s (%s)" % (latex_escape(spec["show"]), ", ".join(latex_escape(short(m)) for m in members))
        if item in self.short and item in self.L["short_display"]:
            return latex_escape(self.L["short_display"][item])
        if item == "OpenAI API" and "Azure OpenAI" not in self.wanted_raw and "OpenAI API" in self.wanted:
            return "OpenAI API"
        mine = self.L.get("display_user", {}).get(item)    # the user's own spelling from their resume (already LaTeX)
        if mine:
            return mine
        return latex_escape(self.L["display"].get(item, item))

    def label_text(self, rid):
        spec = next(r for r in self.L["rows"] if r["id"] == rid)
        return self.theme_label() if spec.get("theme_row") else spec["label"]

    def label(self, rid):
        return latex_escape(self.label_text(rid))

    def order(self):
        """Languages first, then the rows holding the most of what the job wants (ties keep the base order)."""
        ids = [r["id"] for r in self.L["rows"]]
        first = [i for i in ids if i == "lang"][:1]
        rest = [i for i in ids if i not in first]
        rest.sort(key=lambda rid: (-sum(self.weight(n) for n in self.rows[rid]), ids.index(rid)))
        return [i for i in first + rest if self.rows[i]]

    def latex_rows(self):
        return [(self.label(rid), [self.display(n) for n in self.rows[rid]]) for rid in self.order()]

    # ---- fitting ----
    def row_chars(self, rid):
        return len(latex_to_plain(self.label(rid) + ": " + ", ".join(self.display(n) for n in self.rows[rid])))

    def estimate_lines(self):
        cap = self.L["chars_per_line"]
        return {rid: max(1, math.ceil(self.row_chars(rid) / cap)) for rid in self.order()}

    def removable(self, rid):
        core = set(self.L["core"])
        return [n for n in self.rows[rid] if n not in core]

    def cut_one_line(self, overflow=None):
        """Free one line: pick the row where removing the overflowing tail costs the least weight."""
        cap = self.L["chars_per_line"]
        est = self.estimate_lines()
        best = None
        for rid, n_lines in est.items():
            if n_lines < 2 and not (overflow and rid in overflow):
                continue
            over = (overflow or {}).get(rid)
            if over is None:
                over = self.row_chars(rid) - (n_lines - 1) * cap
            # shorter names first (free), then cheapest items, longest first among equals
            shortable = [n for n in self.rows[rid] if n in self.L["short_display"] and n not in self.short]
            saved = sum(len(self.L["display"].get(n, n)) - len(self.L["short_display"][n]) for n in shortable)
            if shortable and saved >= over:
                cand = (0, rid, "short", shortable)
            else:
                items = sorted(self.removable(rid), key=lambda n: (self.prio(n), -len(self.display(n))))
                take, got = [], saved if shortable else 0
                for n in items:
                    if got >= over:
                        break
                    take.append(n)
                    got += len(latex_to_plain(self.display(n))) + 2
                if got < over:
                    continue
                cand = (sum(self.prio(n) for n in take), rid, "drop", take, shortable)
            if best is None or cand[0] < best[0]:
                best = cand
        if best is None:
            return None
        if best[2] == "short":
            self.short |= set(best[3])
            return ("short", best[1], best[3])
        self.short |= set(best[4])
        for n in best[3]:
            self.rows[best[1]].remove(n)
        moved = self.spill(best[1], [n for n in best[3] if self.weight(n) > 0])
        return ("drop", best[1], [n for n in best[3] if n not in moved]) + ((("moved", moved),) if moved else ())

    def spill(self, source, items):
        """Put cut items that the job wants into another row that still has room on its last line
        (taking out unwanted fillers there if that makes them fit). Returns {item: row}."""
        moved = {}
        for n in sorted(items, key=lambda n: -self.weight(n)):
            if n.startswith("@"):
                continue
            order = self.L["spill_order"].get(self.cat.get(n, ""), self.L["spill_order"]["default"])
            for rid in dict.fromkeys(self.rid(x) for x in order):
                if rid == source or rid not in self.rows or not self.rows[rid]:
                    continue
                before = self.estimate_lines()[rid]
                self.rows[rid].append(n)
                if self.estimate_lines()[rid] <= before:
                    moved[n] = rid
                    break
                fillers = sorted((m for m in self.rows[rid] if self.weight(m) == 0 and m not in self.L["core"]), key=self.prio, reverse=True)
                removed = []
                while fillers and self.estimate_lines()[rid] > before:
                    f = fillers.pop()
                    self.rows[rid].remove(f)
                    removed.append(f)
                if self.estimate_lines()[rid] <= before:
                    moved[n] = rid
                    break
                self.rows[rid].remove(n)
                self.rows[rid].extend(removed)
        return moved

    def fit_estimate(self):
        steps = []
        while sum(self.estimate_lines().values()) > self.L["max_skill_lines"] or \
                max(self.estimate_lines().values()) > self.L["max_lines_per_row"]:
            s = self.cut_one_line()
            if not s:
                break
            steps.append(s)
        return steps

    def fill(self):
        """Use the space that is left: add your own and related skills to rows whose last line has room,
        or let a short row grow to a second line while the block stays within its line budget."""
        added = []
        shown = self.shown()
        lab = {rid: latex_to_plain(self.label_text(rid)).lower() for rid in self.rows}
        plan = [("flex", "theme:" + self.theme)] + [(r["id"], r["id"]) for r in self.L["rows"] if r["id"] != "flex"]
        for rid, key in plan:
            for n in self.L.get("related", {}).get(key, []):
                n = self.L["same"].get(n, n)
                if n in shown or n.lower() == lab.get(rid) or (self.theme != "ml" and key == "theme:ml"):
                    continue
                if any(n in g["spec"]["members"] for g in self.groups.values()):
                    continue                                  # vector DBs etc. live inside their group item
                self.rows[rid].append(n)
                est = self.estimate_lines()
                if sum(est.values()) <= self.L["max_skill_lines"] and est[rid] <= self.L.get("fill_max_row_lines", 2):
                    added.append(n)
                    shown.add(n)
                else:
                    self.rows[rid].remove(n)
        return added

    def shown(self):
        out = set()
        for rid in self.rows:
            for n in self.rows[rid]:
                out |= set(self.groups[n[1:]]["names"]) if n.startswith("@") else {n}
        return out
