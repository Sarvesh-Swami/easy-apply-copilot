"""Builds extension/config.js from kb/bank.json + kb/learned.json (if present) + the rules below.
Run:  python kb/build_config.py
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
K = lambda *p: os.path.join(ROOT, *p)

FACTS = {
    "name": "Sarvesh Swami", "first_name": "Sarvesh", "last_name": "Swami",
    "email": "sarveshswami10701@gmail.com", "phone": "8290323758",
    "title": "AI Engineer", "company": "Maaze",
    "years": "3", "notice_days": "15",
    "current_ctc": "480000", "expected_ctc": "900000", "expected_monthly": "75000",
    "resume_file": "Sarvesh-1.pdf",
    "dob": {"y": 2001, "m": 7, "d": 10},
    "address": {"street": "N34, Uttam Nagar East", "city": "Delhi", "state": "Delhi",
                "postal": "110059", "country": "India"},
    "links": {"linkedin": "https://www.linkedin.com/in/sarvesh-swami-10701e",
              "github": "https://github.com/Sarvesh-Swami", "portfolio": "https://sarveshh.me/",
              "x": "https://x.com/dev_sarvi"},
    "headline": "AI Engineer | RAG, LLM Orchestration, Agentic & Real-time AI",
    "summary": ("AI Engineer building production RAG systems, LLM orchestration platforms, and real-time "
                "distributed AI applications. Built a real-time AI meeting assistant for Teams, Meet and Zoom "
                "(150+ daily users, 92% satisfaction), an intent-routing orchestrator across rule-based, ML and LLM "
                "pipelines (+28% accuracy, -30% inference cost), and a fleet-operations chatbot that cut manual "
                "lookup time 40%. Hands-on with Python, FastAPI, Node.js, OpenAI/Azure OpenAI, AWS Bedrock, "
                "LangGraph, WebSockets, Twilio Voice and Docker/Kubernetes."),
    "project": ("At Maaze (AI Engineer, Mar 2026 - present) I built a fleet-operations AI chatbot that answers "
                "natural-language questions about drivers, trucks, fleets, insurance and business data. My role: I "
                "built it end to end - the LLM and retrieval (RAG) pipeline over the company's operational data and "
                "the backend service. The main challenge was getting accurate, grounded answers from scattered "
                "business data that previously had to be looked up manually. Outcome: manual lookup time dropped by "
                "40%. In the same role I also built a vision-based collision detection system (94% accuracy), a CCTV "
                "person re-identification system using YOLO and BoxMOT (90% re-ID accuracy across cameras), and a "
                "collision prediction model on g-sensor, GPS and speed data (92% accuracy)."),
    "skills": ("Python, TypeScript, SQL, LLMs (OpenAI/Azure OpenAI, AWS Bedrock), RAG, Agentic AI, LangGraph, "
               "Embeddings, Pinecone, Knowledge Graphs, Prompt Engineering, PyTorch, TensorFlow, NLP, Computer Vision "
               "(YOLO, BoxMOT), FastAPI, Node.js, Docker, Kubernetes, CI/CD, MLOps, PostgreSQL, Redis, AWS, Azure"),
}

# Ordered: first match wins. Patterns run on the normalized question (lowercase, no * or ?).
# Special answers: @HIGHEST (best option), @DECLINE (prefer-not-to-say option), @DOB, @SUMMARY,
# @PROJECT, @SKILLS, @HEADLINE, @SKIP (leave blank on purpose).
CONCEPTS = [
    ["job_title_short", r"^(current )?job title:?$|^designation:?$", "AI Engineer"],
    ["relative_employee", r"(friend|family|relative).*(current )?employee|related to (any|an) employee", "No"],
    ["side_business", r"directorship|side business(es)?|running any (side )?business", "No"],
    ["project_yn", r"^(have you|did you|do you have).*(completed|delivered|led|developed|designed|created|handled|managed|shipped).*(project|pipeline|system|model|application|solution)", "Yes"],
    ["did_yn", r"^(have you|did you|do you have experience)\b.*(trained|fine-?tuned|built|used|worked|implemented|deployed|developed|created|integrated|led|managed|shipped|designed|written|wrote|optimi[sz]ed|done|performed|handled|contributed)", "Yes"],
    ["comfortable_yn", r"^are you (comfortable|willing|open|able|ready|okay|ok) (to|with|for|discussing|working|in)", "Yes"],
    ["years_select_total", r"select your total years of (professional )?experience", "3 years"],
    ["months_extra", r"additional months of experience", "0 month"],
    ["years", r"^how many years|years of (work |hands-on |relevant |professional )?experience|^total (years of )?experience|^(total |relevant )?experience \(in years\)|^how much experience", "3"],
    ["salary_month", r"(expected|expectation).*(salary|ctc|compensation|package|pay).*month|month.*(expected|expectation).*(salary|ctc)", "75000"],
    ["salary_current", r"(current|present|existing|cctc|last drawn).*(salary|ctc|compensation|package|pay)|^what('s| is) your cctc|current fixed", "480000"],
    ["salary_expected", r"(expected|expectation|ectc|desired).*(salary|ctc|compensation|package|pay)|^what('s| is) your ectc|salary expectation", "900000"],
    ["serving_notice", r"serv(ing|icing).*notice|on notice period", "No"],
    ["start_now", r"start immediately|join immediately|immediate joiner", "No"],
    ["notice", r"notice period|how soon.*join|joining time|when can you (join|start)|earliest.*(join|start)", "15"],
    ["delhi", r"(staying|based|located|living|reside|residing|live).*(delhi|ncr)|(delhi|ncr).*(based|resident)", "Yes"],
    ["relocate", r"comfortable (for|with) (the )?work location|comfortable commuting|commut|relocat|comfortable (working )?(in )?(an )?(onsite|on-site|hybrid|remote|office)|work from (the )?office|willing to work (onsite|on-site|from office|hybrid)|open to (onsite|hybrid|remote)", "Yes"],
    ["masters", r"(completed|have|hold|pursued).*(master|masters|post.?graduat|mca|m\.?tech|mba|ph\.?d)", "No"],
    ["bachelors", r"(completed|have|hold).*(bachelor|graduat|undergrad|degree)", "Yes"],
    ["authorized", r"legally authori[sz]ed|authori[sz]ed to work|work authori[sz]ation|eligible to work", "Yes"],
    ["sponsorship", r"sponsorship|require.*visa|need.*visa", "No"],
    ["english", r"proficiency in english|english (proficiency|level|fluency)", "Professional"],
    ["self_rating", r"scale (of )?1.?(-|to).?10|rate yourself|out of 10|on a scale", "9"],
    ["level_select", r"experience level|proficiency level|level of (expertise|proficiency)|skill level", "@HIGHEST"],
    ["publications", r"published.*(paper|research|publication)", "No"],
    ["experience_yn", r"^(do you have|have you|are you|did you).*(experience|experienced|worked|work with|hands-on|familiar|exposure|knowledge|used|built|implemented|deployed)|^experience (with|in)|familiarity with", "Yes"],
    ["drug_bg", r"drug test|background (check|verification)|18 years|over 18|age of 18", "Yes"],
    ["employed", r"currently employed|currently working", "Yes"],
    ["gender", r"gender|^sex$", "Male"],
    ["salutation", r"salutation|^title$|^prefix$", "Mr."],
    ["dob", r"date of birth|birth ?date|^dob$", "@DOB"],
    ["diversity", r"disabilit|veteran|ethnic|race|caste|religion|sexual orientation|pronoun", "@DECLINE"],
    ["street", r"^(street|street address|address( line)?( 1)?|address|residential address|current address)$", FACTS["address"]["street"]],
    ["postal", r"postal|pin ?code|zip", FACTS["address"]["postal"]],
    ["state", r"^(province|state|state/province|region|state or province)$", FACTS["address"]["state"]],
    ["city", r"^city$|current city|city of residence|^location( \(city\))?$|current location", FACTS["address"]["city"]],
    ["country", r"^country$|country of residence", FACTS["address"]["country"]],
    ["linkedin", r"linkedin", FACTS["links"]["linkedin"]],
    ["github", r"github", FACTS["links"]["github"]],
    ["portfolio", r"portfolio|personal website|^website|blog", FACTS["links"]["portfolio"]],
    ["x", r"twitter|^x\b|\(formerly twitter\)", FACTS["links"]["x"]],
    ["facebook", r"facebook|instagram", "NA"],
    ["cur_title", r"current (job )?title|current designation|^designation$|current role", FACTS["title"]],
    ["cur_company", r"current (company|employer|organi[sz]ation)", FACTS["company"]],
    ["first_name", r"^first name$", FACTS["first_name"]],
    ["last_name", r"^last name$|^surname$", FACTS["last_name"]],
    ["phone", r"phone|mobile", FACTS["phone"]],
    ["email", r"e-?mail", FACTS["email"]],
    ["headline", r"^headline$", "@HEADLINE"],
    ["summary", r"^summary$|about (yourself|you)|introduce yourself|cover letter", "@SUMMARY"],
    ["project", r"describe .*project|tell us about .*project|recent project", "@PROJECT"],
    ["why", r"why (do you want|are you interested|should we hire)|what makes you", "@SUMMARY"],
    ["skills", r"^skill ?set$|^key skills$|list your skills", "@SKILLS"],
    ["hear", r"how did you hear|where did you (hear|find)|referral source|source of (this )?application", "LinkedIn"],
]

FILTERS = {
    "include": r"\b(ai|a\.i\.|ml|machine learning|gen ?ai|generative|llm|nlp|deep learning|data scien\w*|artificial intelligence|computer vision|mlops|agentic)\b",
    "exclude": r"\b(manager|director|head of|principal|architect|vp|vice president|intern|internship|lead\b|chief)\b",
}

TIMING = {  # milliseconds
    "afterAction": [450, 1300], "readQuestion": [500, 1500], "beforeSubmit": [1200, 2600],
    "betweenJobs": [700, 2200], "pageLoad": 8000, "helpTimeout": 120000,
}

def main():
    bank = json.load(open(K('kb', 'bank.json'), encoding='utf-8'))
    lp = K('kb', 'learned.json')
    if os.path.exists(lp):
        bank.update(json.load(open(lp, encoding='utf-8')))
    for _, rx, _a in CONCEPTS:
        re.compile(rx)
    cfg = {"version": 1, "facts": FACTS, "bank": bank, "concepts": CONCEPTS, "filters": FILTERS,
           "timing": TIMING, "maxJobsPerRun": 20, "dailyCap": 40, "fillOptional": True, "pasteOver": 90, "autoSubmit": True,
           "input": "auto", "onHelpTimeout": "skip_job",
           "popups": [
               {"id": "sent", "match": "Your application was sent to", "click": ["Not now", "Dismiss", "Done"], "where": "shadow"},
               {"id": "discard_confirm", "match": "Save this application", "click": ["Discard"], "where": "any"},
               {"id": "stale_toast", "match": "couldn.t submit your application", "click": ["Dismiss"], "where": "toast"},
           ]}
    out = "window.LEA_CONFIG = " + json.dumps(cfg, ensure_ascii=False, indent=1) + ";\n"
    open(K('extension', 'config.js'), 'w', encoding='utf-8').write(out)
    print('config.js written:', len(bank), 'bank entries,', len(CONCEPTS), 'concepts')

if __name__ == '__main__':
    main()
