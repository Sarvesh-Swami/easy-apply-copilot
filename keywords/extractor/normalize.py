"""Normalising keywords so different spellings become one key.

key("Node.JS") == key("nodejs") == key("node js")  ->  "nodejs"
key("LLMs") == key("LLM")                           ->  "llm"      (simple plural only)

The skills dictionary maps every alias key to its standard name; normalize() is used both when the
dictionary is loaded and when the model's raw spans are matched against it.
"""
import re

_space = re.compile(r"\s+")
_edge = re.compile(r"^[\s\-–—•*:;,.()\[\]'\"/]+|[\s\-–—•*:;,.()\[\]'\"/]+$")
_lead_words = re.compile(r"^(and|or|the|a|an|with|using|in|of|for|on|to|strong|solid|good|excellent|deep|proven|hands[- ]on|"
                         r"experience|experienced|knowledge|understanding|familiarity|expertise|proficiency|exposure)\s+", re.I)


def clean_span(s):
    """Tidy a raw model span: unify dashes/spaces, strip punctuation and filler words at the edges."""
    s = s.replace(" ", " ").replace(" - ", "-").replace(" . ", ".").replace(" / ", "/")
    s = _space.sub(" ", s).strip()
    for _ in range(4):
        s2 = _edge.sub("", _lead_words.sub("", s)).strip()
        if s2 == s:
            break
        s = s2
    return s


def key(s):
    """Lookup key: lower case, only letters/digits/+/#, simple plural removed."""
    k = s.lower().replace("&", " and ")
    k = re.sub(r"[^a-z0-9+#]", "", k)
    if len(k) > 4 and k.endswith("s") and not k.endswith(("ss", "us", "is", "os", "ops", "js")):
        k = k[:-1]
    return k
