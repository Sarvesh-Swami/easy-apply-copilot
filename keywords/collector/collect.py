"""Collect LinkedIn job descriptions for keyword extraction (stand-alone, nothing is applied to).

  python keywords/collector/collect.py                      25 jobs from your saved job search
  python keywords/collector/collect.py --max 30
  python keywords/collector/collect.py --query "Forward Deployed Engineer" --location India
  python keywords/collector/collect.py --url "https://www.linkedin.com/jobs/search/?keywords=..."
  python keywords/collector/collect.py --all                also titles outside your title filter

Opens Chrome (its own profile, keywords/.chrome-profile - log in to LinkedIn there once), opens the job
search, then for each job: click it, expand "About the job", read the text and details, and save
keywords/jobs/<job id>.json. A job that is already saved is skipped. Ctrl+C stops after the current job.
"""
import argparse
import datetime
import json
import os
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROOT = os.path.dirname(os.path.dirname(HERE))

from linkedin import LinkedIn, pause   # noqa: E402
from store import JobStore            # noqa: E402


def active_profile():
    """The active user's profile from the copilot (search settings + title filter), if there is one."""
    try:
        pdir = os.path.join(ROOT, "extension", "profiles")
        with open(os.path.join(pdir, "index.json"), encoding="utf-8") as f:
            uid = json.load(f).get("active")
        with open(os.path.join(pdir, f"{uid}.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def default_title_filter():
    try:
        with open(os.path.join(ROOT, "extension", "config.js"), encoding="utf-8") as f:
            src = f.read()
        return json.loads(src[src.index("{"):src.rindex("}") + 1])["filters"]["include"]
    except Exception:
        return r"\b(ai|ml|machine learning|llm|data scien\w*|generative|nlp|computer vision)\b"


def search_url(query, location, posted):
    p = {"keywords": query, "f_AL": "true", "sortBy": "DD"}
    if location:
        p["location"] = location
    if posted:
        p["f_TPR"] = posted
    return "https://www.linkedin.com/jobs/search/?" + urllib.parse.urlencode(p)


def main():
    prof = active_profile()
    search = (prof.get("settings") or {}).get("search") or {}
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max", type=int, default=25, help="how many new jobs to save (default 25)")
    ap.add_argument("--query", default=search.get("keywords") or "AI Engineer")
    ap.add_argument("--location", default=search.get("location") or "India")
    ap.add_argument("--posted", default=search.get("posted") or "", help="r86400 = 24 h, r604800 = week, r2592000 = month")
    ap.add_argument("--url", help="use this LinkedIn job search URL instead")
    ap.add_argument("--all", action="store_true", help="save every job, not only titles that match your filter")
    ap.add_argument("--browser", default="chrome", choices=["chrome", "chromium"], help="chromium needs: playwright install chromium")
    a = ap.parse_args()

    title_rx = None if a.all else re.compile(((prof.get("filters") or {}).get("include")) or default_title_filter(), re.I)
    url = a.url or search_url(a.query, a.location, a.posted)
    store = JobStore()
    print(f"Saving up to {a.max} new jobs to {store.folder}  ({len(store.ids())} saved already)")
    print(f"Search: {url}")

    li = LinkedIn(browser=a.browser)
    saved = 0
    try:
        li.open(url)
        if li.logged_out() and not li.wait_for_login(url):
            print("Not logged in to LinkedIn - stopped.")
            return
        if not li.wait_for_cards():
            print("No job list found on the page - is the search empty?")
            return
        seen, stuck = set(), 0
        while saved < a.max:
            todo = [c for c in li.cards() if c["key"] not in seen]
            if not todo:
                if stuck < 4 and li.scroll():
                    stuck += 1
                    continue
                if li.next_page():
                    stuck = 0
                    li.wait_for_cards()
                    continue
                print("No more jobs in this search.")
                break
            stuck = 0
            card = todo[0]
            seen.add(card["key"])
            if title_rx and not title_rx.search(card["title"]):
                print(f"  -  {card['title'][:60]:60}  skipped: title not in your filter")
                continue
            if not li.click(card["key"]) or not li.wait_detail(card["title"]):
                print(f"  !  {card['title'][:60]:60}  the job did not open")
                continue
            about, meta = li.read_job(card)
            if not about or about.get("chars", 0) < 80:
                print(f"  !  {card['title'][:60]:60}  no description found")
                continue
            if not meta.get("job_id"):
                print(f"  !  {card['title'][:60]:60}  no job id")
                continue
            extra = {"captured_at": datetime.datetime.now().isoformat(timespec="seconds"), "user": prof.get("id", ""),
                     "search": a.query, "collected_by": "collector"}
            dup = store.same_as(about.get("text", ""))
            if dup and dup != meta["job_id"]:
                print(f"  =  {meta['title'][:60]:60}  same description as {dup}.json - skipped")
                continue
            if not store.save(meta, about, extra):
                print(f"  =  {meta['title'][:60]:60}  already saved")
                continue
            saved += 1
            print(f"{saved:3}  {meta['title'][:52]:52}  {meta['company'][:24]:24}  {about['chars']:5} chars  -> {meta['job_id']}.json")
            pause(1.5, 3.5)
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        print(f"\n{saved} new job descriptions saved. Next: .venv\\Scripts\\python keywords\\extractor\\run.py")
        li.close()


if __name__ == "__main__":
    main()
