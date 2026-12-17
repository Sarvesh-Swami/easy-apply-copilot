# Keyword extraction

Finds the skills a job asks for. While applying, the app does this by itself with the dictionary
(`data/skills.json`) - nothing here needs to be run for that. The research tools below build and check that
dictionary; install them with **Setup** (step 5, "keyword research tools", 2-3 GB) and run them from a command
window in the project folder.

## Flow

1. **Collect** - `.venv\Scripts\python keywords\collector\collect.py` (stand-alone, separate from the control panel). It opens Chrome with
   its own profile (`keywords\.chrome-profile` - log in to LinkedIn there once), opens your job search, and for
   each job clicks it, expands "About the job" and saves `keywords/jobs/<job id>.json`. Nothing is applied to,
   and a job that is already saved is skipped. Options: `--max 30`, `--query "..."`, `--location India`,
   `--url <search url>`, `--all` (also titles outside your filter).
2. **Extract** - `.venv\Scripts\python keywords\extractor\run.py` (options: `--all`, `--job <id>`, `--no-model`,
   `--cpu`, `--skills`). Fills the `extraction` part of every new job file.
3. **Review** - Claude checks each job's keywords against its description, fixes them, writes
   `review.final_keywords`, sets `review.status` to `verified`, and improves `data/skills.json` /
   `data/ignore.json` so the same mistake does not happen again.
4. **Measure** - `.venv\Scripts\python keywords\tests\evaluate.py` shows precision and recall on the
   verified jobs.

## Files

| File | What it does |
|---|---|
| `collector/collect.py` | Entry point for collecting: opens the search, walks the jobs, saves new ones |
| `collector/linkedin.py` | Drives Chrome with Playwright (own profile, login once) |
| `collector/page.js` | Reads the LinkedIn page: job cards, the open job, "About the job", details |
| `collector/store.py` | Saves one file per job, never twice |
| `extractor/run.py` | Entry point: loads the dictionary and the model, processes the job files |
| `extractor/sections.py` | Splits the description into sections (responsibilities, requirements, nice to have, company, benefits...) |
| `extractor/dictionary.py` | Finds the skills from our dictionary in the text (whole phrases, other spellings) |
| `extractor/model.py` | JobBERT on the graphics card when there is one: `jjzha/jobbert_knowledge_extraction` (always) and `jjzha/jobbert_skill_extraction` (soft skills, only with `--skills`) |
| `extractor/normalize.py` | One key per skill for every spelling (`Node.JS` = `nodejs`, `LLMs` = `LLM`) |
| `extractor/merge.py` | Combines dictionary and model results into `keywords` and `candidates` |
| `data/skills.json` | Our own tech skills dictionary: standard name, other spellings, category |
| `data/ignore.json` | Phrases that are never resume keywords |
| `tests/evaluate.py` | Precision / recall against the verified jobs |
| `jobs/` | One file per job (not committed to git) |

Each file can be run or tested on its own; `run.py` ties them together.

## A job file

```
job_id, url, title, company, location, workplace, employment_type, posted, applicants,
easy_apply, applied, captured_at, user, search
about:      { text, chars, truncated }
extraction: { status, at, versions, sections[], stats,
              keywords[]   - known skills: name, category, surface[], sources[dictionary|model],
                             confidence, sections[], importance (required|preferred|responsibility|mentioned), count
              candidates[] - model finds not in the dictionary yet (reviewed by hand) }
review:     { status (draft|verified|duplicate), final_keywords[], changes {added, removed}, notes }
```

Keywords found only in company, benefits or equal-opportunity text are left out, and the company's own
name never counts as a skill ("Spark Eighteen" is not Apache Spark).

## Accuracy so far

| Review | Jobs | Precision | Recall | Notes |
|---|---|---|---|---|
| 1 (2026-12-13, AI Engineer search) | 23 + 2 duplicates | 99% | 98% | the dictionary was tuned on these jobs |
| 2 (2026-12-14, Forward Deployed Engineer search) | 25 | 99% | 83% | **unseen jobs, before tuning - the honest number** |
| 3 (2026-12-15, mixed AI/ML Engineer search) | 25 | 99.7% | 92% | **unseen jobs, before tuning** - one job (Onit) caused most misses |

After review 3 (extractor 0.4, dictionary 2026-12-15.1, 434 skills) all 73 checked jobs score about 99-100%,
but that is again on jobs the fixes were made for. Expect roughly 98% precision and 85-90% recall on a
new batch; most misses show up in "candidates", so the review step catches them.

Review 2 fixes: "Your Mission" no longer read as company text; headings with a lost apostrophe
("What You Ll Do") are recognised; company-blurb paragraphs before the first heading are skipped;
".NET" and ~70 other skills added; "Go"/"Beam"/"Glue" count only inside a list of skills; "regression
test suites" and "degree in Statistics" no longer count; location no longer starts with company + title.

Review 3 fixes: an unknown heading right after the company blurb ("About Onit" ... "Agentic AI Feature &
Workflow Development") now starts job content when the text below reads like the job; a skill right after
"no" / "without" is skipped ("no model training required"); ~35 skills added (CRM, ERP, Okta, Workato,
Supabase, OpenRouter, Vercel AI SDK, DVC, Cohere, Plotly, Seaborn, EDA, PII, prompt injection, diarization...).

Known limits: a skill named only in a negative sentence ("Data Science candidates are not suitable")
still counts; very generic words ("agents", "classification") are left out on purpose.
