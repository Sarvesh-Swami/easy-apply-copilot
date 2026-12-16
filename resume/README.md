# Custom resume for every job (no AI)

Before the copilot applies to a job, it builds a copy of your resume tailored to that job's keywords and
uploads it as `<Your Name>_Resume_<Company>.pdf`. Nothing is generated at run time: the skills are re-picked
from the job's keywords, and the summary and bullets are only swapped for wordings you approved in advance.

## Set it up (each person, once)

1. **Run `resume\setup.bat`.** It makes the Python environment (`keywords\.venv`, only `pdfplumber` is needed
   for this feature), offers to install **MiKTeX** (LaTeX) with winget, and test-builds a page. After installing
   MiKTeX, open *MiKTeX Console > Settings* and choose **Always install missing packages on-the-fly**, then run
   `setup.bat` again in a new window.
2. **Start the app** (`start.bat`) and open **Users**. Add yourself (or *Edit*), go to the **Resume** step:
   - upload your resume as a **.tex** file (in Overleaf: open the main .tex and press its download button),
   - choose **Custom resume for every job: Yes**, and save.

   The app reads the file, adds its markers and test-builds it; you see how many skill rows and bullets it
   found, plus any notes. The result is saved in `resume\users\<your id>\`.
3. Run the copilot as usual. The control panel's Settings has the same on/off switch.

### What your .tex needs

[Jake's resume template](https://github.com/jakegut/resume) and most of its variants work as they are:

- a section whose title has *Skills* (or *Technologies* / *Tools*) with one row per line:
  `\textbf{Languages:} Python, SQL \\` or Jake's `\textbf{Languages}{: Python, SQL} \\`
- bullets written as `\resumeItem{...}`
- optional: a *Summary* / *Profile* section

Only the marked parts ever change; header, dates, titles, education and certifications stay as you wrote them.
If your resume is two pages, tailored copies are kept to two pages.

## Your folder: `resume\users\<id>\` (never committed)

| File | What it is |
|---|---|
| `original.tex` | the file you uploaded |
| `base.tex` | the same resume with markers: `%@summary-begin/end`, `%@skills-begin/end`, `%@b:<id>` after each bullet |
| `marks.json` | what the upload found (rows, bullets, warnings) |
| `layout.json` | your overrides of `data\layout.json`: page/line limits measured on upload, `aliases` (your spelling -> dictionary name), `display`, `core` (skills that always stay), `related` (extra skills allowed to fill space), `keep_order` |
| `library.json` | optional: other wordings for your summary and each bullet (variant 0 is always your original). Without it, only the skills change. Write one with Claude. |
| `tracks\` | optional: hand-tailored answer keys for the tests |

Tailored resumes go to `resume\out\<id>\<job id>\` (`resume.tex`, `resume.pdf`, `changes.json`).
After a successful application the app also writes `applied\<job title>\` with `job.json` and the PDF that was sent.

## How a resume is tailored

1. **Skills - swap first.** Each of your rows keeps about its original size: the job's skills go in and your
   other items fill the row back up only to its original count and length (least needed ones leave first).
   A job skill is added on top only when nothing is left to swap. One row (your 3rd) may switch theme -
   e.g. *ML & Vision*, *Voice AI*, *Data Engineering* - when the job asks for 3+ skills of that theme.
   Skills the app's dictionary does not know stay in the row you put them in.
   Note: the job's own skills can be added to your resume, so check `changes.json` (or the PDF in
   `applied\`) and keep `core`/`related` in your `layout.json` honest.
2. **Bullets and summary** (only with a `library.json`): the wording that shows the most of what the job wants,
   never longer than your original.
3. **Fit check** (`tailor\fitter.py`): builds the PDF and checks the page count, the size of the skills block and
   the space left at the bottom; if needed it cuts one more filler skill (never one the job asked for) and
   builds again.

If anything goes wrong while applying (no resume uploaded, no pdflatex, not ready in 45 s, upload refused) the
copilot sends your usual LinkedIn resume and notes why in the run log.

## By hand

```
resume\tailor.bat --job 4493870705              one saved job (keywords\jobs\<id>.json)
resume\tailor.bat --all                         every checked job without a resume yet
resume\tailor.bat --all --redo --user <id>      rebuild everything for one user
python resume\tailor\mark.py --user <id>        re-mark users\<id>\original.tex
python resume\tailor\check_setup.py             is this PC ready?
```

## Tests (need `users\<id>\tracks\`)

```
python resume\tests\render_tracks.py round1 --user <id>    build the hand versions into out\hand\<id>\
python resume\tests\compare.py round1 --user <id>          service vs hand: bullets, summary, skills overlap
```
