"""Combine the dictionary hits and the JobBERT spans into one keyword list.

keywords   - skills that are in our dictionary (found by the dictionary, the model, or both),
             with their standard name. These are the trustworthy ones.
candidates - things the model found that are NOT in the dictionary yet. Reviewed by hand: real skills
             get added to skills.json (so next time they are keywords), junk goes into ignore.json.

Each entry: name, category, surface (spellings seen), sources, kind, confidence, sections, importance, count.
importance: required (in a requirements section) > preferred > responsibility > mentioned.
Anything found only in company / benefits / equal-opportunity text is dropped.
"""
import re

from normalize import clean_span, key
from sections import KEEP, REQUIRED_RANK, label_at

RANK = {"required": 0, "preferred": 1, "responsibility": 2, "mentioned": 3}
GENERIC = {"experience", "skills", "skill", "knowledge", "ability", "team", "work", "role", "years", "year", "degree",
           "understanding", "development", "solutions", "systems", "tools", "technologies", "technology", "projects"}


def _importance(labels):
    ranks = [REQUIRED_RANK.get(l, "mentioned") for l in labels]
    return min(ranks, key=lambda r: RANK[r]) if ranks else "mentioned"


def _usable_candidate(text, kind, score, dictionary):
    words = text.split()
    k = key(text)
    if len(k) < 2 or len(words) > 5 or not re.search(r"[A-Za-z]", text):
        return False
    if k in GENERIC or dictionary.is_ignored(text):
        return False
    if len(words) == 1 and text.islower() and not re.search(r"\d", text):
        return False                                  # one plain lower-case word ("monitoring", "source") is not a tool name
    if re.search(r"\b(degree|bachelor|master|b\.?tech|m\.?tech|years?)\b", text, re.I) or text.lower().startswith(("in ", "on ", "of ")):
        return False
    if kind == "knowledge" and score < 0.55:
        return False
    if kind == "skill" and score < 0.75:
        return False
    return True


def merge(text, sections, dict_hits, model_spans, dictionary):
    found = {}       # standard name -> entry
    cands = {}       # key -> entry

    def add_known(name, category, surface, source, start, kind, score, generic=False):
        label = label_at(sections, start)
        if label not in KEEP:
            return
        e = found.setdefault(name, {"name": name, "category": category, "generic": generic, "surface": [], "sources": [], "kind": kind,
                                    "confidence": 0.0, "sections": [], "count": 0, "_pos": set()})
        if surface not in e["surface"]:
            e["surface"].append(surface)
        if source not in e["sources"]:
            e["sources"].append(source)
        if label not in e["sections"]:
            e["sections"].append(label)
        if start not in e["_pos"]:
            e["_pos"].add(start)
            e["count"] += 1
        e["confidence"] = max(e["confidence"], score)

    for h in dict_hits:
        add_known(h["name"], h["category"], h["surface"], "dictionary", h["start"], "knowledge", 0.95, h.get("generic", False))

    for sp in model_spans:
        raw = sp["text"]
        cleaned = clean_span(raw)
        if not cleaned:
            continue
        skill = dictionary.lookup(cleaned)
        if skill and any(sp["start"] < h["end"] and sp["end"] > h["start"] and h["name"] != skill["name"] for h in dict_hits):
            continue                                  # a piece of another skill ("js" inside "React.js")
        if skill:
            # the model found a known skill: mark it as confirmed by both (start offset of the cleaned text)
            off = sp["start"] + max(0, raw.find(cleaned))
            known = [h for h in dict_hits if h["name"] == skill["name"] and abs(h["start"] - off) <= len(raw)]
            if not known and dictionary.rejects(skill, text, off, off + len(cleaned)):
                continue                              # the dictionary turned this place down ("degree in Statistics")
            add_known(skill["name"], skill.get("category", ""), cleaned, "model", known[0]["start"] if known else off, sp["kind"], sp["score"], bool(skill.get("generic")))
            continue
        # spans that contain a known skill inside a longer phrase ("fine-tuning LLMs") stay candidates;
        # the dictionary already reports the inner skill on its own
        label = label_at(sections, sp["start"])
        if label not in KEEP or not _usable_candidate(cleaned, sp["kind"], sp["score"], dictionary):
            continue
        if any(sp["start"] < h["end"] and sp["end"] > h["start"] for h in dict_hits):
            continue                                  # overlaps a known skill ("fine-tuning LLMs", "RAG pipelines"): already covered
        if sp["kind"] == "skill" and len(cleaned.split()) > 4:
            continue                                  # long activity phrases are not resume keywords
        k = key(cleaned)
        c = cands.setdefault(k, {"name": cleaned, "kind": sp["kind"], "surface": [], "confidence": 0.0, "sections": [], "count": 0})
        if cleaned not in c["surface"]:
            c["surface"].append(cleaned)
        if label not in c["sections"]:
            c["sections"].append(label)
        c["count"] += 1
        c["confidence"] = max(c["confidence"], sp["score"])

    for e in found.values():
        e.pop("_pos", None)
        if len(e["sources"]) == 2:
            e["confidence"] = 0.99
        e["confidence"] = round(e["confidence"], 3)
        e["importance"] = _importance(e["sections"])
    for c in cands.values():
        c["importance"] = _importance(c["sections"])

    order = lambda e: (e.get("generic", False), RANK[e["importance"]], -e["count"], -e["confidence"], e["name"].lower())
    keywords = sorted(found.values(), key=order)
    candidates = sorted(cands.values(), key=lambda c: (c["kind"] != "knowledge",) + order(c))
    return keywords, candidates
