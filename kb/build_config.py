"""Builds extension/config.js (generic rules + settings, no personal data) from the rules below.
Run:  python kb/build_config.py
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
K = lambda *p: os.path.join(ROOT, *p)

# Generic defaults only - every person's own data lives in extension/profiles/<id>.json
# (made on the control panel's Users page, never committed). "policy" holds how to answer recurring yes/no
# style questions; an empty policy value means "don't auto-answer, ask me".
FACTS = {
    "name": "", "first_name": "", "last_name": "", "email": "", "phone": "",
    "title": "", "company": "", "years": "", "notice_days": "",
    "current_ctc": "", "expected_ctc": "", "expected_monthly": "",
    "gender": "", "salutation": "", "employed": "Yes", "bachelors": "Yes", "masters": "No", "publications": "No",
    "dob": {"y": 0, "m": 0, "d": 0},
    "address": {"street": "", "city": "", "state": "", "postal": "", "country": ""},
    "links": {"linkedin": "", "github": "", "portfolio": "", "x": ""},
    "headline": "", "summary": "", "project": "", "skills": "",
    "policy": {
        "experience": "Yes", "willing": "Yes", "self_rating": "9", "level": "@HIGHEST",
        "serving_notice": "No", "join_within": "Yes", "start_now": "No", "relocate": "Yes",
        "authorized": "Yes", "sponsorship": "No", "passport": "Yes", "english": "Professional|Fluent|Advanced",
        "background": "Yes", "awkward": "No", "diversity": "@DECLINE", "hear": "LinkedIn",
    },
}

# Ordered: first match wins. Patterns run on the normalized question (lowercase, no * or ?).
# Special answers: @HIGHEST (best option), @DECLINE (prefer-not-to-say option), @DOB, @SUMMARY,
# @PROJECT, @SKILLS, @HEADLINE, @SKIP (leave blank on purpose).
CONCEPTS = [
    ["prev_company", r"(worked|employed|interviewed|appeared for an? interview).{0,40}(with|for|at|in) .{0,60}(this company|the company|any .{0,20}location|pvt|ltd|limited|inc\b|associate|subsidiary)|ex-?employee|previously (worked|employed|applied|interviewed)|employee id|in the last \d+ days.{0,30}interview", "@F:policy.awkward"],
    ["criminal", r"convicted|criminal (offen[cs]e|record|case)|pending (legal|litigation|court)", "@F:policy.awkward"],
    ["health_leave", r"physical ailment|state of health|medical (leave|condition)|health condition", "@F:policy.awkward"],
    ["passport", r"(valid|have an?) (indian )?passport", "@F:policy.passport"],
    ["job_title_short", r"^(current )?job title:?$|^designation:?$", "@F:title"],
    ["relative_employee", r"(friend|family|relative).*(current )?employee|related to (any|an) employee", "@F:policy.awkward"],
    ["side_business", r"directorship|side business(es)?|running any (side )?business", "@F:policy.awkward"],
    ["edu_masters", r"level of education.*(master|mca|m\.?tech|mba|post.?graduat|ph\.?d)", "@F:masters"],
    ["edu_bachelors", r"level of education.*(bachelor|graduat|degree|b\.?tech|bca|b\.?sc|b\.?e)", "@F:bachelors"],
    ["project_yn", r"^(have you|did you|do you have).*(completed|delivered|led|developed|designed|created|handled|managed|shipped).*(project|pipeline|system|model|application|solution)", "@F:policy.experience"],
    ["did_yn", r"^(have you|did you|do you have experience)\b.*(trained|fine-?tuned|built|used|worked|implemented|deployed|developed|created|integrated|led|managed|shipped|designed|written|wrote|optimi[sz]ed|done|performed|handled|contributed)", "@F:policy.experience"],
    ["comfortable_yn", r"^are you (comfortable|willing|open|able|ready|okay|ok) (to|with|for|discussing|working|in)", "@F:policy.willing"],
    ["years_select_total", r"select your total years of (professional )?experience", "@F:years"],
    ["months_extra", r"additional months of experience", "0 month"],
    ["years", r"^how many years|years? of (total |overall |work |hands-on |relevant |professional |industry |full.?time )*experience|^total (years? of )?(work |professional |relevant )?experience|^(total |relevant )?experience \(in years\)|^how much experience", "@F:years"],
    ["salary_month", r"(expected|expectation).*(salary|ctc|compensation|package|pay).*month|month.*(expected|expectation).*(salary|ctc)|salary expectation.{0,12}month", "@F:expected_monthly"],
    ["salary_current", r"(current|present|existing|cctc|last drawn).*(salary|ctc|compensation|package|pay)|^what('s| is) your cctc|current fixed|^what('s| is) your (annual |yearly )?(salary|ctc|compensation|package)( per annum| \\(.*\\))?$|^(annual )?(salary|ctc)( per annum)?$|^cctc( \(.*\))?:?$", "@F:current_ctc"],
    ["salary_expected", r"(expected|expectation|ectc|desired).*(salary|ctc|compensation|package|pay)|^what('s| is) your ectc|salary expectation|^ectc( \(.*\))?:?$|^expected ctc( \(.*\))?:?$", "@F:expected_ctc"],
    ["serving_notice", r"serv(ing|icing).*notice|on notice period", "@F:policy.serving_notice"],
    ["join_within", r"(join|start|joining).{0,30}within (1[5-9]|[2-9]\d|\d{3}) days|(join|start|joining).{0,30}within ([3-9]|\d{2}) weeks|(join|start|joining).{0,30}within \d+ months?", "@F:policy.join_within"],
    ["start_now", r"start immediately|join immediately|immediate joiner", "@F:policy.start_now"],
    ["notice", r"notice period|how soon.*join|joining time|when can you (join|start)|earliest.*(join|start)|start date|availability to (join|start)|available to (join|start)", "@F:notice_days"],
    ["relocate", r"comfortable (for|with) (the )?work location|comfortable commuting|commut|relocat|comfortable (working )?(in )?(an )?(onsite|on-site|hybrid|remote|office)|work from (the )?office|willing to work (onsite|on-site|from office|hybrid)|open to (onsite|hybrid|remote)", "@F:policy.relocate"],
    ["masters", r"(completed|have|hold|pursued).*(master|masters|post.?graduat|mca|m\.?tech|mba|ph\.?d)", "@F:masters"],
    ["bachelors", r"(completed|have|hold).*(bachelor|graduat|undergrad|degree)", "@F:bachelors"],
    ["authorized", r"legally authori[sz]ed|authori[sz]ed to work|work authori[sz]ation|eligible to work|working rights|right to work|work permit for", "@F:policy.authorized"],
    ["sponsorship", r"sponsorship|require.*visa|need.*visa", "@F:policy.sponsorship"],
    ["english", r"proficiency in english|english (proficiency|level|fluency)|level of (spoken|written|spoken and written|written and spoken) english", "@F:policy.english"],
    ["self_rating", r"scale (of )?1.?(-|to).?10|rate yourself|out of 10|on a scale", "@F:policy.self_rating"],
    ["level_select", r"experience level|proficiency level|level of (expertise|proficiency)|skill level", "@F:policy.level"],
    ["publications", r"published.*(paper|research|publication)", "@F:publications"],
    ["experience_yn", r"^(do you have|have you|are you|did you).*(experience|experienced|worked|work with|hands-on|familiar|exposure|knowledge|used|built|implemented|deployed)|^experience (with|in)|familiarity with", "@F:policy.experience"],
    ["drug_bg", r"drug test|background (check|verification)|18 years|over 18|age of 18", "@F:policy.background"],
    ["employed", r"currently employed|currently working", "@F:employed"],
    ["gender", r"gender|^sex$", "@F:gender"],
    ["salutation", r"salutation|^title$|^prefix$", "@F:salutation"],
    ["dob", r"date of birth|birth ?date|^dob$", "@DOB"],
    ["diversity", r"disabilit|veteran|ethnic|race|caste|religion|sexual orientation|pronoun", "@F:policy.diversity"],
    ["street", r"^(street|street address|address( line)?( 1)?|address|residential address|current address)$", "@F:address.street"],
    ["postal", r"postal|pin ?code|zip", "@F:address.postal"],
    ["state", r"^(province|state|state/province|region|state or province)$", "@F:address.state"],
    ["city", r"^city$|current city|city of residence|^location( \(city\))?$|current location", "@F:address.city"],
    ["country", r"^country$|country of residence", "@F:address.country"],
    ["linkedin", r"linkedin", "@F:links.linkedin"],
    ["github", r"github", "@F:links.github"],
    ["portfolio", r"portfolio|personal website|^website|blog", "@F:links.portfolio"],
    ["x", r"twitter|^x\b|\(formerly twitter\)", "@F:links.x"],
    ["facebook", r"facebook|instagram", "NA"],
    ["cur_title", r"current (job )?title|current designation|^designation$|current role", "@F:title"],
    ["cur_company", r"current (company|employer|organi[sz]ation)", "@F:company"],
    ["middle_name", r"^middle name|middle initial", "@SKIP"],
    ["first_name", r"^first name$", "@F:first_name"],
    ["last_name", r"^last name$|^surname$", "@F:last_name"],
    ["phone", r"phone|mobile", "@F:phone"],
    ["email", r"e-?mail", "@F:email"],
    ["headline", r"^headline$", "@HEADLINE"],
    ["summary", r"^summary$|about (yourself|you)|introduce yourself|cover letter", "@SUMMARY"],
    ["project", r"describe .*project|tell us about .*project|recent project", "@PROJECT"],
    ["why", r"why (do you want|are you interested|should we hire)|what makes you", "@SUMMARY"],
    ["skills", r"^skill ?set$|^key skills$|list your skills", "@SKILLS"],
    ["hear", r"how did you hear|where did you (hear|find)|referral source|source of (this )?application", "@F:policy.hear"],
]

FILTERS = {
    "include": r"\b(ai|a\.i\.|ai/ml|aiml|ml|machine learning|deep learning|artificial intelligence|gen ?ai|generative|llms?|large language models?|nlp|natural language|computer vision|data scien\w*|mlops|llmops|agentic|rag|prompt engineer\w*|conversational|chatbots?|neural|applied scientist|research scientist|intelligent automation|cognitive|speech recognition|recommendation systems?|pytorch|tensorflow|langchain|openai)\b",
    "exclude": r"\b(manager|director|head of|principal|architect|vp|vice president|intern|internship|lead\b|chief)\b",
}

TIMING = {  # milliseconds
    "afterAction": [450, 1300], "readQuestion": [500, 1500], "beforeSubmit": [1200, 2600],
    "betweenJobs": [700, 2200], "pageLoad": 8000, "helpTimeout": 120000,
}

def load_rules():
    """kb/rules.json - built-in rules added by Knowledge > Update with AI (kb/ai_update.py)."""
    try:
        with open(K('kb', 'rules.json'), encoding='utf-8-sig') as f:
            r = json.load(f)
    except (OSError, ValueError):
        r = {}
    return {"rules": r.get("rules", []), "widen": r.get("widen", {})}


def all_concepts(rules=None):
    """The rules above + kb/rules.json: added rules go first (they are the most specific), widened
    rules get the extra wordings OR-ed onto their pattern. First match wins."""
    rules = rules if rules is not None else load_rules()
    added = [[r["id"], r["pattern"], r["answer"]] for r in rules.get("rules", [])]
    out = []
    for cid, rx, a in added + [list(c) for c in CONCEPTS]:
        extra = rules.get("widen", {}).get(cid, [])
        if extra:
            rx = "|".join(["(?:%s)" % rx] + ["(?:%s)" % e for e in extra])
        re.compile(rx, re.I)
        out.append([cid, rx, a])
    ids = [c[0] for c in out]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup:
        raise ValueError('rule names used twice: ' + ', '.join(sorted(dup)))
    return out


def main():
    concepts = all_concepts()
    cfg = {"version": 2, "facts": FACTS, "bank": {}, "concepts": concepts, "filters": FILTERS,
           "timing": TIMING, "maxJobsPerRun": 20, "dailyCap": 40, "fillOptional": True, "pasteOver": 90, "maxTries": 2, "helper": "claude",
           "search": {"keywords": "AI Engineer", "location": "India", "sort": "DD", "posted": "", "workplace": ""}, "autoSubmit": True,
           "input": "real", "onHelpTimeout": "skip_job",
           "popups": [
               {"id": "sent", "match": "Your application was sent to", "click": ["Not now", "Dismiss", "Done"], "where": "shadow"},
               {"id": "discard_confirm", "match": "Save this application", "click": ["Discard"], "where": "any"},
               {"id": "stale_toast", "match": "couldn.t submit your application", "click": ["Dismiss"], "where": "toast"},
           ]}
    out = ("// Generated by kb/build_config.py - generic rules and settings only, no personal data.\n"
           "// Each person's answers live in extension/profiles/ (made on the control panel's Users page).\n"
           "window.LEA_CONFIG = " + json.dumps(cfg, ensure_ascii=False, indent=1) + ";\n")
    open(K('extension', 'config.js'), 'w', encoding='utf-8').write(out)
    print('config.js written:', len(concepts), 'generic rules')

if __name__ == '__main__':
    main()
