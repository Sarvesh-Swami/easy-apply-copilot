"""Checks that a tailored resume can be built on this PC: Python packages + pdflatex + the LaTeX packages
Jake's resume template uses (MiKTeX downloads missing ones the first time - that is why this runs in a window).

  python resume/tailor/check_setup.py
"""
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TEST = r"""\documentclass[letterpaper,11pt]{article}
\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage{marvosym}
\usepackage[usenames,dvipsnames]{color}
\usepackage{verbatim}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\usepackage{microtype}
\input{glyphtounicode}
\pdfgentounicode=1
\begin{document}
\section{Technical Skills}
\begin{itemize}[leftmargin=0in, label={}]
  \small{\item{\textbf{Languages:} Python, SQL}}
\end{itemize}
\end{document}
"""


def main():
    ok = True
    try:
        import pdfplumber  # noqa: F401
        print("[ok] Python packages")
    except ImportError:
        print("[!!] pdfplumber is missing - run setup.bat")
        ok = False
    import fitter
    if fitter.PDFLATEX == "pdflatex" and not shutil.which("pdflatex"):
        print("[!!] pdflatex not found - install MiKTeX (setup.bat offers to)")
        return 1
    print("[ok] pdflatex:", fitter.PDFLATEX)
    folder = tempfile.mkdtemp(prefix="eac_check_")
    try:
        print("     building a test page (the first time MiKTeX downloads a few packages - can take a few minutes)...", flush=True)
        pdf = fitter.compile_tex(TEST, folder, "check", timeout=900)
        m = fitter.measure(pdf)
        print("[ok] test resume built (%d page)" % m["pages"])
    except Exception as ex:                                         # noqa: BLE001
        print("[!!] test build failed:", str(ex)[:800])
        ok = False
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    if not shutil.which("pdftotext"):
        print("[--] pdftotext not found (optional) - coverage is read with pdfplumber instead")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
