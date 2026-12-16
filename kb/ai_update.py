"""Updates the knowledge bank from kb/update_question_bank.md with an AI model (Knowledge > Update with AI).

  python kb/ai_update.py models  [--provider P --key K --base URL]   list the models this key can use
  python kb/ai_update.py prompt                                     the full prompt (Copy prompt button)
  python kb/ai_update.py update                                     ask the saved model, then apply its answer
  python kb/ai_update.py apply <reply.json>                         apply a reply pasted from any AI chat

Settings (provider, key, model) are in kb/ai_settings.json - plain text, never committed.
Every command prints one JSON line at the end ({"ok": ...}); progress lines start with "..".

What the AI may do with each answered question (it must answer with JSON, nothing is run blindly):
  skip        already answered by an existing rule/answer, or not a real question
  widen_rule  make an existing built-in rule also match this wording            -> kb/rules.json
  add_rule    a new built-in rule for everyone (answers point to profile values) -> kb/rules.json
  bank        an exact answer for one user                                       -> that user's profile "bank"
  user_rule   a pattern rule for one user                                        -> that user's profile "concepts"
Each change is checked before it is written: the pattern compiles, matches the questions it is for,
does not take over questions another rule answers today (kb/known_questions.json + every saved answer),
and built-in rules never carry personal values. Changes that fail stay out and their questions stay in
the file. A copy of everything touched goes to kb/backups/<time>/ first.
"""
import argparse
import datetime
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
QB = os.path.join(HERE, "update_question_bank.md")
RULES = os.path.join(HERE, "rules.json")
KNOWN = os.path.join(HERE, "known_questions.json")
SETTINGS = os.path.join(HERE, "ai_settings.json")
BACKUPS = os.path.join(HERE, "backups")
PROFILES = os.path.join(ROOT, "extension", "profiles")
sys.path.insert(0, HERE)

PROVIDERS = {
    "anthropic": {"name": "Anthropic (Claude)", "kind": "anthropic", "base": "https://api.anthropic.com/v1"},
    "openai": {"name": "OpenAI", "kind": "openai", "base": "https://api.openai.com/v1"},
    "gemini": {"name": "Google Gemini", "kind": "gemini", "base": "https://generativelanguage.googleapis.com/v1beta"},
    "openrouter": {"name": "OpenRouter", "kind": "openai", "base": "https://openrouter.ai/api/v1"},
    "groq": {"name": "Groq", "kind": "openai", "base": "https://api.groq.com/openai/v1"},
    "mistral": {"name": "Mistral", "kind": "openai", "base": "https://api.mistral.ai/v1"},
    "deepseek": {"name": "DeepSeek", "kind": "openai", "base": "https://api.deepseek.com/v1"},
    "xai": {"name": "xAI (Grok)", "kind": "openai", "base": "https://api.x.ai/v1"},
    "custom": {"name": "Other (OpenAI-compatible URL)", "kind": "openai", "base": ""},
}
TOKENS = ["@HIGHEST", "@DECLINE", "@DOB", "@SUMMARY", "@PROJECT", "@SKILLS", "@HEADLINE", "@SKIP", "@CHECK"]
BATCH = 40

HEADER = """# update_question_bank.md

## Purpose (keep this section, never delete it)

This file collects every application question that the script could not answer by itself and that a
person answered during a run (you in the control panel / hands popup, or Claude). The hands append one
line per answer under **Entries** below.

To fold them into the knowledge bank: control panel > Knowledge > Update with AI (uses your AI key), or
press "Copy prompt" there and paste it into any AI chat, then paste its reply back with "Apply reply".
Both run kb/ai_update.py, which checks every change before writing it and removes only the entries it
handled. Reload the extension and the LinkedIn tab afterwards.

## Entries
"""


def say(msg):
    print(".. " + msg, flush=True)


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[*?]", "", (s or "").lower())).strip()


def load_json(path, default):
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=1, ensure_ascii=False)
    os.replace(tmp, path)


# ---------------- question file ----------------

def read_entries():
    """[(line text, entry dict)] under ## Entries."""
    if not os.path.exists(QB):
        return []
    with open(QB, encoding="utf-8-sig") as f:
        text = f.read()
    at = text.find("## Entries")
    body = text[at + len("## Entries"):] if at >= 0 else text
    out = []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if isinstance(e, dict) and e.get("q"):
            out.append((line, e))
    return out


def remove_entries(done_lines):
    """Rewrites the file without the handled lines (read again first: a run may have added lines since)."""
    current = read_entries()
    keep = [line for line, _ in current if line not in done_lines]
    tmp = QB + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\r\n") as f:
        f.write(HEADER + "".join(l + "\n" for l in keep))
    os.replace(tmp, QB)
    return len(keep)


# ---------------- knowledge ----------------

def generic_rules():
    """Built-in rules exactly as config.js will have them (kb/build_config.py + kb/rules.json)."""
    import build_config
    return build_config.all_concepts(load_rules())


def load_rules():
    r = load_json(RULES, {})
    r.setdefault("rules", [])
    r.setdefault("widen", {})
    return r


def profiles():
    out = {}
    if os.path.isdir(PROFILES):
        for n in sorted(os.listdir(PROFILES)):
            if n.endswith(".json") and n not in ("app.json", "index.json"):
                p = load_json(os.path.join(PROFILES, n), None)
                if isinstance(p, dict) and p.get("id"):
                    out[p["id"]] = p
    return out


def active_user():
    ix = load_json(os.path.join(PROFILES, "index.json"), {})
    return ix.get("active")


def flat_keys(d, pre=""):
    out = []
    for k, v in (d or {}).items():
        if isinstance(v, dict) and k != "dob":
            out += flat_keys(v, pre + k + ".")
        else:
            out.append(pre + k)
    return out


class Resolver:
    """The brain's answer order (extension/brain.js resolve + expand), in Python."""

    def __init__(self, generic, profile):
        import build_config
        facts = json.loads(json.dumps(build_config.FACTS))
        p = profile or {}
        for k, v in (p.get("facts") or {}).items():
            if isinstance(v, dict) and isinstance(facts.get(k), dict):
                facts[k] = {**facts[k], **v}
            else:
                facts[k] = v
        self.facts = facts
        self.bank = dict(p.get("bank") or {})
        self.learned = dict(p.get("learned") or {})
        self.concepts = list(p.get("concepts") or []) + list(generic)
        self.rx = [(c[0], re.compile(c[1], re.I), c[2]) for c in self.concepts]

    def fact(self, path):
        v = self.facts
        for k in path.split("."):
            v = v.get(k) if isinstance(v, dict) else None
        return v

    def expand(self, a, depth=0):
        if not isinstance(a, str) or depth > 4:
            return a
        if a.startswith("@Q:"):
            k = a[3:]
            v = self.learned.get(k, self.bank.get(k))
            return "" if v is None else self.expand(v, depth + 1)
        if a.startswith("@R:"):
            c = next((c for c in self.concepts if c[0] == a[3:]), None)
            return self.expand(c[2], depth + 1) if c else ""
        if a.startswith("@F:"):
            v = self.fact(a[3:])
            if v is None:
                return ""
            return self.expand(v, depth + 1) if isinstance(v, str) and v.startswith("@") and not v.startswith("@F:") else str(v)
        return a

    def match(self, q):
        """The rule that answers this question (None if none) - the pattern stage only."""
        k = norm(q)
        for cid, rx, a in self.rx:
            if not rx.search(k):
                continue
            if isinstance(a, str) and a.startswith("@F:") and self.expand(a) == "":
                continue
            return cid
        return None

    def resolve(self, q, use_learned=True):
        k = norm(q)
        if use_learned and k in self.learned:
            return self.learned[k], "learned"
        if k in self.bank:
            return self.bank[k], "bank"
        cid = self.match(q)
        if cid:
            return next(c[2] for c in self.concepts if c[0] == cid), "rule:" + cid
        return None, None


# ---------------- the prompt ----------------

SYSTEM = """You maintain the knowledge bank of a LinkedIn Easy Apply copilot. It answers application questions
from (1) the user's exact answers ("bank", keys are the normalized question), (2) the user's own pattern
rules, (3) built-in pattern rules shared by every user. Patterns are JavaScript regular expressions tested
case-insensitively against the NORMALIZED question: lowercase, "?" and "*" removed, runs of spaces made one.
The first matching rule wins. Answers can be literal text or:
  @F:<fact>   a value from the user's profile (keys listed in the context, e.g. @F:expected_ctc, @F:policy.experience)
  @Q:<normalized question>   the same answer as that exact question
  @R:<rule id>  the answer of that rule
  @HIGHEST (best option of a choice)  @DECLINE (the prefer-not-to-say option)  @DOB  @SUMMARY  @PROJECT
  @SKILLS  @HEADLINE  @SKIP (leave empty)  @CHECK (tick a checkbox)

You get questions that people answered by hand during runs ("entries"). For EACH entry decide the best way to
store it, in this order of preference:
  1. "skip": the existing knowledge already gives this answer for that user, or the entry is not a real
     question (stray fragment, a single checkbox option with no question), or it was answered wrongly by mistake.
  2. "widen_rule": an existing built-in rule has the same meaning but its pattern missed this wording ->
     give an extra pattern that will be OR-ed with the rule's pattern.
  3. "add_rule": the question is common and its answer is the same for everyone once it points to profile
     values -> a new built-in rule. Its answer MUST be an @F:/@R:/@ token or short text that is right for
     every person (e.g. "Yes" for a privacy-notice consent). NEVER put a personal value (salary, phone, city,
     years, names) into a built-in rule - use @F: instead.
  4. "bank": an exact answer for one user (personal, or too specific to generalize). Prefer @F:/@Q: links over
     copying a value that already exists in the profile.
  5. "user_rule": a pattern rule for one user (several wordings of the same personal question).
Patterns: keep them specific (they must not catch other questions), escape regex characters, no lookbehind,
no inline flags like (?i), no named groups. For a choice question (radio/select) the answer must be one of
its options exactly, or @HIGHEST/@DECLINE, or an @F:/@Q:/@R: value that gives one of the options.
Every entry index must appear in exactly one action.

Reply with ONE JSON object and nothing else:
{"actions": [
  {"entries": [0, 3], "do": "skip", "why": "..."},
  {"entries": [1], "do": "widen_rule", "rule": "<existing built-in rule id>", "pattern": "<extra regex>", "why": "..."},
  {"entries": [2], "do": "add_rule", "id": "<new_snake_case_id>", "pattern": "<regex>", "answer": "<answer>", "why": "..."},
  {"entries": [4], "do": "bank", "user": "<user id>", "answer": "<answer>", "why": "..."},
  {"entries": [5, 6], "do": "user_rule", "user": "<user id>", "id": "<new id>", "pattern": "<regex>", "answer": "<answer>", "why": "..."}
], "summary": "<one or two sentences>"}"""


def context(entries, generic, profs, default_user):
    users = {}
    for i, (_, e) in enumerate(entries):
        u = e.get("user") or default_user
        if u and u in profs and u not in users:
            p = profs[u]
            users[u] = {
                "name": p.get("name"),
                "profile_fact_keys": flat_keys(p.get("facts") or {}),
                "answer_rules (facts.policy)": (p.get("facts") or {}).get("policy", {}),
                "bank": p.get("bank") or {},
                "own_rules": p.get("concepts") or [],
                "learned_in_runs": p.get("learned") or {},
            }
    items = []
    for i, (_, e) in enumerate(entries):
        it = {"i": i, "user": e.get("user") or default_user, "question": e.get("q"), "normalized": norm(e.get("q")),
              "type": e.get("type"), "answer": e.get("answer"), "answered_by": e.get("by"),
              "job": (e.get("job") or "")[:80], "company": e.get("company")}
        if e.get("options"):
            it["options"] = e["options"]
        if e.get("mapped"):
            it["answer_is_a_link"] = True
        items.append(it)
    return {"built_in_rules": [{"id": c[0], "pattern": c[1], "answer": c[2]} for c in generic],
            "users": users, "entries": items}


def build_prompt(entries, generic, profs, default_user):
    ctx = context(entries, generic, profs, default_user)
    return SYSTEM, "Context:\n" + json.dumps(ctx, ensure_ascii=False, indent=1) + "\n\nReturn the JSON object now."


def copy_prompt_text(entries, generic, profs, default_user):
    system, user = build_prompt(entries, generic, profs, default_user)
    return (system + "\n\n" + user + "\n\n"
            "(If you can work in the project folder easy-apply-copilot: save your JSON reply as kb/ai_reply.json and run "
            "`python kb/ai_update.py apply kb/ai_reply.json`, then report its result. Otherwise reply with the JSON only; "
            "the user pastes it into Knowledge > Update with AI > Apply reply.)")


# ---------------- providers ----------------

def http(method, url, headers=None, body=None, timeout=60):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as ex:
        txt = ex.read().decode("utf-8", "replace")
        try:
            j = json.loads(txt)
            err = j.get("error")
            msg = err.get("message") if isinstance(err, dict) else (err or j.get("message") or txt)
        except ValueError:
            msg = txt
        hint = {401: " (the key is wrong or revoked)", 403: " (this key may not use this model or API)",
                404: " (model or address not found)", 429: " (rate limit or no credit left on this key)"}.get(ex.code, "")
        raise RuntimeError("HTTP %d%s: %s" % (ex.code, hint, str(msg)[:300]))
    except urllib.error.URLError as ex:
        raise RuntimeError("could not reach %s: %s" % (url.split("?")[0], ex.reason))


def provider_info(s):
    p = PROVIDERS.get(s.get("provider") or "")
    if not p:
        raise ValueError("pick an AI provider first")
    base = (s.get("base") or p["base"]).rstrip("/")
    if not base:
        raise ValueError("enter the API address (base URL) for this provider")
    if not s.get("key"):
        raise ValueError("enter the API key first")
    return p["kind"], base


def list_models(s):
    kind, base = provider_info(s)
    key = s["key"]
    if kind == "anthropic":
        j = http("GET", base + "/models?limit=1000", {"x-api-key": key, "anthropic-version": "2023-06-01"})
        ms = [{"id": m["id"], "name": m.get("display_name") or m["id"]} for m in j.get("data", [])]
    elif kind == "gemini":
        j = http("GET", base + "/models?pageSize=1000", {"x-goog-api-key": key})
        ms = [{"id": m["name"].split("/", 1)[-1], "name": m.get("displayName") or m["name"]} for m in j.get("models", [])
              if "generateContent" in (m.get("supportedGenerationMethods") or [])]
    else:
        j = http("GET", base + "/models", {"Authorization": "Bearer " + key})
        ms = [{"id": m["id"], "name": m.get("name") or m["id"]} for m in j.get("data", []) if m.get("id")]
        if s.get("provider") == "openai":
            skip = re.compile(r"audio|realtime|tts|transcri|image|embedding|moderation|dall|whisper|babbage|davinci|search|instruct|sora", re.I)
            ms = [m for m in ms if re.match(r"(gpt-|o\d|chatgpt)", m["id"]) and not skip.search(m["id"])]
    ms.sort(key=lambda m: m["id"])
    return ms


def ask_model(s, system, user):
    kind, base = provider_info(s)
    key, model = s["key"], s.get("model")
    if not model:
        raise ValueError("check the key and choose a model first")
    if kind == "anthropic":
        j = http("POST", base + "/messages", {"x-api-key": key, "anthropic-version": "2023-06-01"},
                 {"model": model, "max_tokens": 16000, "system": system, "messages": [{"role": "user", "content": user}]}, timeout=300)
        return "".join(b.get("text", "") for b in j.get("content", []) if b.get("type") == "text")
    if kind == "gemini":
        j = http("POST", base + "/models/" + model + ":generateContent", {"x-goog-api-key": key},
                 {"systemInstruction": {"parts": [{"text": system}]}, "contents": [{"role": "user", "parts": [{"text": user}]}],
                  "generationConfig": {"responseMimeType": "application/json"}}, timeout=300)
        cands = j.get("candidates") or []
        if not cands:
            raise RuntimeError("the model returned no answer: " + json.dumps(j.get("promptFeedback", j))[:300])
        return "".join(p.get("text", "") for p in cands[0].get("content", {}).get("parts", []))
    hdr = {"Authorization": "Bearer " + key}
    if s.get("provider") == "openrouter":
        hdr.update({"HTTP-Referer": "http://localhost", "X-Title": "Easy Apply Copilot"})
    j = http("POST", base + "/chat/completions", hdr,
             {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}, timeout=300)
    ch = j.get("choices") or []
    if not ch:
        raise RuntimeError("the model returned no answer: " + json.dumps(j)[:300])
    return ch[0].get("message", {}).get("content") or ""


def parse_reply(text):
    t = (text or "").strip()
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", t, re.S)
    if m:
        t = m.group(1)
    s, e = t.find("{"), t.rfind("}")
    if s < 0 or e < s:
        raise ValueError("the reply has no JSON object")
    j = json.loads(t[s:e + 1])
    if not isinstance(j.get("actions"), list):
        raise ValueError('the reply has no "actions" list')
    return j


# ---------------- checking + applying ----------------

BAD_RX = re.compile(r"\(\?P|\(\?[aiLmsux]|\\A|\\Z|\(\?#")


def check_pattern(p):
    if not isinstance(p, str) or not p.strip():
        return "empty pattern"
    if len(p) > 600:
        return "pattern too long"
    if BAD_RX.search(p):
        return "pattern uses Python-only syntax"
    try:
        rx = re.compile(p, re.I)
    except re.error as ex:
        return "pattern does not compile: %s" % ex
    if rx.search("") or rx.search("x"):
        return "pattern matches almost anything"
    return None


def personal(answer):
    """A literal that could be someone's data (numbers, long text) - not allowed in built-in rules."""
    if not isinstance(answer, str):
        return True
    if answer.startswith("@F:") or answer.startswith("@R:") or answer in TOKENS:
        return False
    if answer.startswith("@Q:"):
        return True
    return bool(re.search(r"\d", answer)) or len(answer) > 40


def answer_ok(answer, entries):
    if not isinstance(answer, str) or not answer.strip():
        return "empty answer"
    if answer.startswith("@") and not re.match(r"@[FQR]:", answer) and answer not in TOKENS:
        return "unknown token %s" % answer
    for e in entries:
        opts = e.get("options") or []
        if e.get("type") in ("radio", "select") and opts and not answer.startswith("@"):
            if answer.strip().lower() not in [o.strip().lower() for o in opts]:
                return "answer is not one of the options of: %s" % e["q"][:60]
    return None


def choice_ok(answer, es, generic, profs, default_user, bank_new=None):
    """A link (@F:/@Q:/@R:) on a choice question must give one of its options for that question's user."""
    if not (isinstance(answer, str) and re.match(r"@[FQR]:", answer)):
        return None
    for e in es:
        opts = [o.strip().lower() for o in (e.get("options") or [])]
        if e.get("type") not in ("radio", "select") or not opts:
            continue
        u = e.get("user") or default_user
        p = json.loads(json.dumps(profs.get(u) or {}))
        p["bank"] = {**(p.get("bank") or {}), **((bank_new or {}).get(u) or {})}
        v = Resolver(generic, p).expand(answer)
        if v and v.strip().lower() not in opts and not any(o.startswith(v.strip().lower()) for o in opts):
            return "%s gives %r, which is not an option of: %s" % (answer[:40], str(v)[:40], e["q"][:60])
    return None


def link_ok(answer, profile, bank_new):
    """@Q:/@R: must point at something that exists."""
    if isinstance(answer, str) and answer.startswith("@Q:"):
        k = answer[3:]
        if k not in (profile.get("bank") or {}) and k not in (profile.get("learned") or {}) and k not in bank_new:
            return "%s points at a question with no saved answer" % answer[:60]
    return None


def corpus(profs, entries):
    qs = list(load_json(KNOWN, {}).get("questions", []))
    for p in profs.values():
        qs += list((p.get("bank") or {}).keys()) + list((p.get("learned") or {}).keys())
    qs += [e["q"] for _, e in entries]
    seen, out = set(), []
    for q in qs:
        k = norm(q)
        if k and k not in seen:
            seen.add(k)
            out.append(k)
    return out


def apply_actions(reply, entries, source):
    """Checks every action, writes the good ones, rebuilds config.js. Returns the result dict."""
    import build_config
    profs = profiles()
    default_user = active_user() or (next(iter(profs)) if len(profs) == 1 else None)
    rules = load_rules()
    new_rules = json.loads(json.dumps(rules))
    bank_new = {u: {} for u in profs}
    user_rules = {u: list(p.get("concepts") or []) for u, p in profs.items()}
    qs = corpus(profs, entries)
    batch_q = {norm(e["q"]) for _, e in entries}

    def generic_now(r):
        return build_config.all_concepts(r)

    def matches_map(r):
        res = Resolver(generic_now(r), None)
        return {q: res.match(q) for q in qs}

    before = matches_map(new_rules)
    applied, rejected, handled = [], [], set()
    used = set()
    for a in reply.get("actions", []):
        if not isinstance(a, dict):
            continue
        asked = [i for i in (a.get("entries") or []) if isinstance(i, int) and 0 <= i < len(entries)]
        idx = [i for i in asked if i not in used]
        if not idx:
            if asked:
                rejected.append({"do": a.get("do"), "questions": [entries[i][1]["q"][:90] for i in asked],
                                 "why": str(a.get("why") or "")[:200], "error": "its questions were already handled by an earlier change"})
            continue
        es = [entries[i][1] for i in idx]
        do = a.get("do")
        why = str(a.get("why") or "")[:200]
        rec = {"do": do, "questions": [e["q"][:90] for e in es], "why": why}
        err = None
        if do == "skip":
            pass
        elif do in ("widen_rule", "add_rule"):
            pat = a.get("pattern")
            err = check_pattern(pat)
            trial = json.loads(json.dumps(new_rules))
            if not err and do == "widen_rule":
                rid = a.get("rule")
                if rid not in [c[0] for c in generic_now(new_rules)]:
                    err = "no built-in rule called %s" % rid
                else:
                    ans = next(c[2] for c in generic_now(new_rules) if c[0] == rid)
                    err = choice_ok(ans, es, generic_now(new_rules), profs, default_user)
                    trial["widen"].setdefault(rid, []).append(pat)
                    rec.update(rule=rid, pattern=pat)
            elif not err:
                rid = re.sub(r"[^a-z0-9_]", "_", str(a.get("id") or "").lower()).strip("_")
                ans = a.get("answer")
                if not rid:
                    err = "the new rule has no id"
                elif rid in [c[0] for c in generic_now(new_rules)]:
                    err = "a rule called %s already exists" % rid
                elif personal(ans):
                    err = "built-in rules may not hold personal values (%r) - use @F:" % ans
                elif isinstance(ans, str) and ans.startswith("@R:") and ans[3:] not in [c[0] for c in generic_now(new_rules)]:
                    err = "%s: no rule with that name" % ans
                else:
                    err = answer_ok(ans, es) or choice_ok(ans, es, generic_now(new_rules), profs, default_user)
                if not err:
                    trial["rules"].append({"id": rid, "pattern": pat, "answer": ans, "added": datetime.date.today().isoformat(), "from": source})
                    rec.update(rule=rid, pattern=pat, answer=ans)
            if not err:
                try:
                    concepts = generic_now(trial)
                except Exception as ex:                    # noqa: BLE001
                    err = "rules do not build: %s" % ex
            if not err:
                rid = rec["rule"]
                rx = re.compile(pat, re.I)
                miss = [e["q"] for e in es if not rx.search(norm(e["q"]))]
                if miss:
                    err = "the pattern does not match: %s" % miss[0][:80]
            if not err:
                after = matches_map(trial)
                stolen = [q for q in qs if q not in batch_q and before[q] and after[q] != before[q]]
                if stolen:
                    err = "it would take %d other question(s) from their rule, e.g. \"%s\" (%s -> %s)" % (
                        len(stolen), stolen[0][:70], before[stolen[0]], after[stolen[0]])
                else:
                    rec["newly_answered"] = [q[:70] for q in qs if q not in batch_q and not before[q] and after[q] == rid][:5]
                    new_rules, before = trial, after
        elif do in ("bank", "user_rule"):
            u = a.get("user") or es[0].get("user") or default_user
            if u not in profs:
                err = "unknown user %r" % u
            elif any((e.get("user") or default_user) != u for e in es):
                err = "the entries belong to different users"
            else:
                ans = a.get("answer")
                err = answer_ok(ans, es) or link_ok(ans, profs[u], bank_new[u]) or choice_ok(ans, es, generic_now(new_rules), profs, default_user, bank_new)
                if not err and isinstance(ans, str) and ans.startswith("@R:") and ans[3:] not in [c[0] for c in user_rules[u] + generic_now(new_rules)]:
                    err = "%s: no rule with that name" % ans
                if not err and do == "bank":
                    for e in es:
                        bank_new[u][norm(e["q"])] = ans
                    rec.update(user=u, answer=ans)
                elif not err:
                    pat = a.get("pattern")
                    rid = re.sub(r"[^a-z0-9_]", "_", str(a.get("id") or "").lower()).strip("_") or "rule_%d" % len(user_rules[u])
                    err = check_pattern(pat)
                    if not err:
                        rx = re.compile(pat, re.I)
                        miss = [e["q"] for e in es if not rx.search(norm(e["q"]))]
                        if miss:
                            err = "the pattern does not match: %s" % miss[0][:80]
                    if not err and rid in [c[0] for c in user_rules[u]]:
                        rid = rid + "_2"
                    if not err:
                        user_rules[u].insert(0, [rid, pat, ans])
                        rec.update(user=u, rule=rid, pattern=pat, answer=ans)
        else:
            err = "unknown action %r" % do
        if err:
            rec["error"] = err
            rejected.append(rec)
        else:
            applied.append(rec)
            used.update(idx)
            handled.update(entries[i][0] for i in idx)

    if not applied:
        return {"ok": True, "applied": [], "rejected": rejected, "left": len(read_entries()), "summary": reply.get("summary", ""),
                "message": "nothing was changed"}

    # backup, then write
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    bdir = os.path.join(BACKUPS, stamp)
    os.makedirs(bdir, exist_ok=True)
    for f in (QB, RULES, os.path.join(ROOT, "extension", "config.js")):
        if os.path.exists(f):
            shutil.copy2(f, bdir)
    changed_users = sorted({r["user"] for r in applied if r.get("user")})
    for u in changed_users:
        src = os.path.join(PROFILES, u + ".json")
        shutil.copy2(src, bdir)
        p = load_json(src, None)                           # read again: the app may have written it meanwhile
        p["bank"] = {**(p.get("bank") or {}), **bank_new[u]}
        own = list(p.get("concepts") or [])
        for c in user_rules[u]:
            if c[0] not in [x[0] for x in own]:
                own.insert(0, c)
        p["concepts"] = own
        p["updated"] = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
        write_json(src, p)
    if new_rules != rules:
        write_json(RULES, new_rules)
    build_config.main()
    known = load_json(KNOWN, {"questions": []})
    have = {norm(q) for q in known.get("questions", [])}
    for _, e in entries:
        if norm(e["q"]) not in have:
            known.setdefault("questions", []).append(e["q"])
            have.add(norm(e["q"]))
    write_json(KNOWN, known)
    left = remove_entries(handled)

    # what the script would answer now
    profs2 = profiles()
    gen = generic_rules()
    check = []
    for i, (line, e) in enumerate(entries):
        if line not in handled:
            continue
        u = e.get("user") or default_user
        r = Resolver(gen, profs2.get(u))
        a, src = r.resolve(e["q"], use_learned=False)          # what the knowledge bank itself gives (learned answers aside)
        check.append({"q": e["q"][:90], "now": None if a is None else str(r.expand(a))[:80], "from": src, "was": str(e.get("answer"))[:80]})
    return {"ok": True, "applied": applied, "rejected": rejected, "left": left, "handled": len(handled),
            "users_changed": changed_users, "rules_changed": new_rules != rules, "backup": os.path.relpath(bdir, ROOT),
            "answers_now": check, "summary": reply.get("summary", ""),
            "message": "Reload the extension and the LinkedIn tab so the new knowledge is used."}


# ---------------- commands ----------------

def settings():
    return load_json(SETTINGS, {})


def cmd_models(a):
    s = settings()
    if a.provider:
        key = a.key or os.environ.get("EAC_AI_KEY") or (s.get("key") if s.get("provider") == a.provider else "")
        s = {"provider": a.provider, "key": key, "base": a.base or ""}
    return {"ok": True, "models": list_models(s)}


def pending():
    entries = read_entries()
    profs = profiles()
    return entries, profs, active_user() or (next(iter(profs)) if len(profs) == 1 else None)


def cmd_prompt(a):
    entries, profs, du = pending()
    if not entries:
        return {"ok": True, "entries": 0, "prompt": ""}
    entries = entries[:BATCH]
    return {"ok": True, "entries": len(entries), "prompt": copy_prompt_text(entries, generic_rules(), profs, du)}


def cmd_update(a):
    s = settings()
    entries, profs, du = pending()
    if not entries:
        return {"ok": True, "applied": [], "rejected": [], "left": 0, "message": "no answered questions are waiting"}
    total = {"ok": True, "applied": [], "rejected": [], "answers_now": [], "summary": []}
    while entries:
        chunk = entries[:BATCH]
        say("asking %s (%s) about %d question(s)..." % (PROVIDERS.get(s.get("provider"), {}).get("name", "?"), s.get("model"), len(chunk)))
        system, user = build_prompt(chunk, generic_rules(), profs, du)
        reply = parse_reply(ask_model(s, system, user))
        say("checking and applying %d change(s)..." % len(reply["actions"]))
        r = apply_actions(reply, chunk, "ai:%s/%s" % (s.get("provider"), s.get("model")))
        for k in ("applied", "rejected", "answers_now"):
            total[k] += r.get(k, [])
        if r.get("summary"):
            total["summary"].append(r["summary"])
        for k in ("left", "backup", "message"):
            if k in r:
                total[k] = r[k]
        if not r.get("handled"):
            break                                              # nothing more can be done this time
        entries, profs, du = pending()
        entries = [x for x in entries if x[0] not in {l for l, _ in chunk}]
    total["summary"] = " ".join(total["summary"])
    return total


def cmd_apply(a):
    with open(a.file, encoding="utf-8-sig") as f:
        reply = parse_reply(f.read())
    entries, profs, du = pending()
    entries = entries[:BATCH]                                  # the copied prompt holds the first BATCH entries
    if not entries:
        return {"ok": False, "error": "no answered questions are waiting in kb/update_question_bank.md"}
    return apply_actions(reply, entries, "pasted reply")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("models")
    m.add_argument("--provider")
    m.add_argument("--key", help="or set EAC_AI_KEY (the app does, so the key is not on the command line)")
    m.add_argument("--base")
    sub.add_parser("prompt")
    sub.add_parser("update")
    p = sub.add_parser("apply")
    p.add_argument("file")
    a = ap.parse_args()
    try:
        res = {"models": cmd_models, "prompt": cmd_prompt, "update": cmd_update, "apply": cmd_apply}[a.cmd](a)
    except Exception as ex:                                    # noqa: BLE001
        res = {"ok": False, "error": str(ex)}
    print(json.dumps(res, ensure_ascii=False), flush=True)
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
