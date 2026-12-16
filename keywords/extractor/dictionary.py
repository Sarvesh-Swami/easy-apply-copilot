"""Our own tech skills dictionary (keywords/data/skills.json) and the matcher that finds its skills in text.

skills.json:
  { "version": "...", "skills": [ {"name": "LLM", "category": "ai", "aliases": ["LLMs", "large language models"]},
                                  {"name": "Go", "category": "language", "aliases": ["Golang"], "case_sensitive": true}, ... ] }

- Every name and alias is matched as a whole phrase (so "Java" does not match "JavaScript", and
  "C++" / "C#" / ".NET" / "Node.js" work).
- "case_sensitive": true is for names that are also normal words ("Go", "R", "Swift").
- "list_aliases": common words that only count inside a list of skills ("Rust, Go, or Python").
- "not_before": regex of words that cancel the match when they follow it ("regression" + "test suites").
- "not_in_degree": true for subjects that only count outside a degree sentence ("Statistics").
- ignore.json lists phrases that are never skills; the merger uses it for the model's spans.
"""
import json
import os
import re

from normalize import key

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(os.path.dirname(HERE), "data")


_NOT_A_SKILL_AFTER = re.compile(r"\s+(statement|notice|policy|policies)\b", re.I)


_DEGREE = re.compile(r"\b(degree|bachelor|master|ph\.?d|b\.?tech|m\.?tech|b\.?e\.?|m\.?s\.?|graduat)", re.I)
_NEGATED = re.compile(r"\b(no|without(\s+(requiring|needing|any))?)\s+(\w+\s+){0,1}$", re.I)
_LIST_GAP = re.compile(r"\s*(,|/|\||;)?\s*((or|and|&)\s+)?", re.I)


def _sentence(text, at):
    start = max(text.rfind(".", 0, at), text.rfind("\n", 0, at)) + 1
    ends = [i for i in (text.find(".", at), text.find("\n", at)) if i != -1]
    return text[start:min(ends) if ends else len(text)]


class SkillDictionary:
    def __init__(self, path=None, ignore_path=None):
        path = path or os.path.join(DATA, "skills.json")
        ignore_path = ignore_path or os.path.join(DATA, "ignore.json")
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        self.version = data.get("version", "")
        self.skills = data["skills"]
        self.by_key = {}            # normalised alias -> skill
        patterns = []               # (phrase, skill, case_sensitive)
        list_patterns = []
        for s in self.skills:
            for phrase in ([s["name"]] if s.get("match_name", True) else []) + s.get("aliases", []):
                k = key(phrase)
                if k and k not in self.by_key:
                    self.by_key[k] = s
                patterns.append((phrase, s, bool(s.get("case_sensitive"))))
            for phrase in s.get("cs_aliases", []):        # extra spellings that only count in this exact case ("REST")
                patterns.append((phrase, s, True))
            for phrase in s.get("list_aliases", []):      # common words that only count inside a list of skills ("Rust, Go, or Python")
                list_patterns.append((phrase, s, True))
        patterns.sort(key=lambda p: -len(p[0]))          # longest first: "Machine Learning Engineer" before "Machine Learning"
        self._ci = self._compile([p for p in patterns if not p[2]], re.I)
        self._cs = self._compile([p for p in patterns if p[2]], 0)
        self._list = self._compile(list_patterns, 0)
        self.ignore = set()
        if os.path.exists(ignore_path):
            with open(ignore_path, encoding="utf-8") as f:
                self.ignore = {key(x) for x in json.load(f).get("phrases", [])}

    @staticmethod
    def _compile(patterns, flags):
        if not patterns:
            return None
        lookup = {}
        alts = []
        for phrase, skill, _ in patterns:
            lookup.setdefault(phrase.lower() if flags & re.I else phrase, skill)
            body = re.escape(phrase).replace(r"\ ", r"[\s\-]+")       # "machine learning" also matches "machine-learning"
            alts.append(body)
        rx = re.compile(r"(?<![A-Za-z0-9+#.])(?:" + "|".join(alts) + r")(?![A-Za-z0-9+#])", flags)
        return rx, lookup, bool(flags & re.I)

    def lookup(self, phrase):
        """Standard skill for any spelling, or None. Case-sensitive skills ("React", "Go") only match their exact spelling."""
        skill = self.by_key.get(key(phrase))
        if skill and skill.get("case_sensitive"):
            p = re.sub(r"[\s\-]+", " ", phrase.strip())
            spellings = ([skill["name"]] if skill.get("match_name", True) else []) + skill.get("aliases", [])
            if p not in {re.sub(r"[\s\-]+", " ", x) for x in spellings}:
                return None
        return skill

    @staticmethod
    def rejects(skill, text, start, end):
        """Places where a skill word is not the skill."""
        if skill.get("not_before") and re.match(r"\s+(" + skill["not_before"] + r")\b", text[end:], re.I):
            return True                                   # "regression test suites" is testing, not the ML method
        if _NEGATED.search(text[max(0, start - 40):start]):
            return True                                   # "no model training required", "without requiring ML model training"
        if skill.get("not_in_degree") and _DEGREE.search(_sentence(text, start)):
            return True                                   # "degree in Mathematics, Physics, Statistics" is a subject, not a skill
        return False

    def is_ignored(self, phrase):
        return key(phrase) in self.ignore

    def find(self, text):
        """All dictionary skills in text: list of {name, category, surface, start, end}."""
        hits, taken = [], []
        for compiled in (self._ci, self._cs):
            if not compiled:
                continue
            rx, lookup, ci = compiled
            for m in rx.finditer(text):
                if any(m.start() < e and m.end() > s for s, e in taken):
                    continue
                if _NOT_A_SKILL_AFTER.match(text, m.end()):
                    continue                              # "Data Privacy Statement", "AI Policy": a document, not a skill
                surface = m.group(0)
                norm = re.sub(r"[\s\-]+", " ", surface)
                skill = lookup.get(norm.lower() if ci else norm) or self.lookup(surface)
                if not skill:
                    continue
                if self.rejects(skill, text, m.start(), m.end()):
                    continue
                taken.append((m.start(), m.end()))
                hits.append({"name": skill["name"], "category": skill.get("category", ""), "generic": bool(skill.get("generic")),
                             "surface": surface, "start": m.start(), "end": m.end()})
        while self._list:                                 # repeat: "Spark, Airflow, Beam, Glue" - Glue sits next to Beam
            more = self._in_lists(text, hits, taken)
            if not more:
                break
            hits.extend(more)
            taken.extend((h["start"], h["end"]) for h in more)
        return sorted(hits, key=lambda h: h["start"])

    def _in_lists(self, text, hits, taken):
        """A list-only word ("Go") counts when another skill sits right next to it in a list: "Rust, Go, or Python"."""
        rx, lookup, _ = self._list
        found = []
        for m in rx.finditer(text):
            if any(m.start() < e and m.end() > s for s, e in taken):
                continue
            before = any(_LIST_GAP.fullmatch(text[h["end"]:m.start()]) for h in hits if h["end"] <= m.start())
            after = any(_LIST_GAP.fullmatch(text[m.end():h["start"]]) for h in hits if h["start"] >= m.end())
            if before or after:
                skill = lookup[m.group(0)]
                found.append({"name": skill["name"], "category": skill.get("category", ""), "generic": bool(skill.get("generic")),
                              "surface": m.group(0), "start": m.start(), "end": m.end()})
        return found
