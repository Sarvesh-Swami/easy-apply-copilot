@echo off
setlocal EnableExtensions
title Easy Apply Copilot - Setup
cd /d "%~dp0"
echo.
echo  ==========================================================
echo    Easy Apply Copilot - Setup
echo  ==========================================================
echo   Run it once on a new PC, after an update, or to repair.
echo   It only adds what is missing - your users, answers and resumes are kept.
echo.
set "PY=%~dp0.venv\Scripts\python.exe"
set "WARN="

REM ---------------- 1. Python ----------------
echo [1/6] Python environment
if exist "%PY%" goto py_ready
set "BASEEXE=" & set "BASEARG="
py -3 -c "import sys" >nul 2>nul && (set "BASEEXE=py" & set "BASEARG=-3")
if not defined BASEEXE ( python -c "import sys" >nul 2>nul && set "BASEEXE=python" )
if defined BASEEXE goto make_venv
echo   Python 3 is not installed.
choice /c YN /m "   Install Python 3.12 now with winget"
if errorlevel 2 goto no_python
winget install -e --id Python.Python.3.12 --scope user --accept-source-agreements --accept-package-agreements
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "BASEEXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined BASEEXE goto no_python
:make_venv
echo   creating the app's own Python environment (.venv) ...
"%BASEEXE%" %BASEARG% -m venv .venv
if not exist "%PY%" ( echo   Could not create .venv - scroll up for the error. & goto fail )
:py_ready
"%PY%" -m pip install --upgrade pip --quiet --disable-pip-version-check >nul 2>nul
"%PY%" -c "import pdfplumber" >nul 2>nul || "%PY%" -m pip install pdfplumber --disable-pip-version-check
"%PY%" -c "import pdfplumber" >nul 2>nul || ( echo   pdfplumber could not be installed - scroll up for the pip error. & goto fail )
echo   ok
echo.

REM ---------------- 2. LaTeX (builds the custom resume PDFs) ----------------
echo [2/6] LaTeX for custom resumes
call :find_tex
if defined TEXBIN goto tex_ready
echo   MiKTeX is not installed. It turns your resume into a PDF for each job (about 250 MB).
choice /c YN /m "   Install MiKTeX now with winget"
if errorlevel 2 ( echo   Skipped - custom resumes stay off until it is installed. Run Setup again any time. & set "WARN=1" & goto tex_done )
winget install -e --id MiKTeX.MiKTeX --accept-source-agreements --accept-package-agreements
call :find_tex
if not defined TEXBIN ( echo   MiKTeX was not found after installing - restart the PC and run Setup again. & set "WARN=1" & goto tex_done )
:tex_ready
REM missing LaTeX packages install on their own instead of a hidden "install?" dialog
if exist "%TEXBIN%\initexmf.exe" "%TEXBIN%\initexmf.exe" --set-config-value=[MPM]AutoInstall=1 >nul 2>nul
echo   ok - %TEXBIN%
:tex_done
echo.

REM ---------------- 3. Test build ----------------
echo [3/6] Test build
if not defined TEXBIN ( echo   skipped - no LaTeX & goto test_done )
"%PY%" resume\tailor\check_setup.py
if errorlevel 1 ( echo   The test build failed - custom resumes will send your usual resume until this is fixed. & set "WARN=1" )
:test_done
echo.

REM ---------------- 4. Bring older installs up to date ----------------
echo [4/6] Updating older files
"%PY%" resume\tailor\migrate.py
"%PY%" kb\build_config.py >nul 2>nul && echo      knowledge rules: rebuilt extension\config.js
if not exist "keywords\.venv" goto old_done
echo   Found keywords\.venv - the Python environment from before this update. The app now uses .venv
echo   (made in step 1), so the old one is only taking up disk space.
choice /c YN /m "   Delete the old keywords\.venv"
if errorlevel 2 goto old_done
rmdir /s /q "keywords\.venv" && echo      deleted keywords\.venv
:old_done
echo.

REM ---------------- 5. Optional: keyword research tools ----------------
echo [5/6] Keyword research tools (optional)
echo   Applying and custom resumes do NOT need these - they use the built-in skills list.
echo   They are only for growing that list from saved job descriptions with two AI models.
"%PY%" -c "import torch, transformers" >nul 2>nul && ( echo   already installed & goto research_done )
choice /c NY /m "   Install them (PyTorch + 2 JobBERT models, 2-3 GB)"
if errorlevel 2 call :research
:research_done
echo.

REM ---------------- 6. Shortcuts with icons ----------------
echo [6/6] Shortcuts
choice /c YN /m "   Also put an Easy Apply Copilot shortcut on the Desktop"
if errorlevel 2 ( set "DESK=" ) else ( set "DESK=-Desktop" )
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0assets\shortcuts.ps1" %DESK%
echo.
echo  ==========================================================
if defined WARN ( echo    Setup finished with notes - see the lines above. ) else ( echo    Setup done. )
echo    Start the app with the "Easy Apply Copilot" icon.
echo    New here? In the control panel open Users ^> + New user.
echo    Custom resume: Users ^> Edit ^> Resume - upload your resume .tex
echo  ==========================================================
pause
exit /b 0

:no_python
echo   Install Python 3.10 or newer from https://www.python.org (tick "Add python.exe to PATH"), then run Setup again.
goto fail

:fail
echo.
echo Setup stopped - fix the problem above and run it again.
pause
exit /b 1

REM ---------------- helpers ----------------
:find_tex
set "TEXBIN="
for %%d in ("%LOCALAPPDATA%\Programs\MiKTeX\miktex\bin\x64" "%ProgramFiles%\MiKTeX\miktex\bin\x64") do if exist "%%~d\pdflatex.exe" set "TEXBIN=%%~d"
if defined TEXBIN exit /b 0
for /f "delims=" %%p in ('where pdflatex 2^>nul') do if not defined TEXBIN set "TEXBIN=%%~dpp"
if defined TEXBIN set "TEXBIN=%TEXBIN:~0,-1%"
exit /b 0

:research
REM PyTorch: graphics-card build when an NVIDIA card is found (each build is tested on the card before it is kept)
set GPUTEST=import torch,warnings; warnings.simplefilter('ignore'); assert torch.cuda.is_available(); (torch.zeros(1,device='cuda')+1).item()
where nvidia-smi >nul 2>nul
if errorlevel 1 goto research_cpu
echo   NVIDIA graphics card found - installing a GPU build of PyTorch
for %%v in (cu130 cu128 cu126) do (
  "%PY%" -c "%GPUTEST%" 2>nul || ( "%PY%" -m pip uninstall -y torch >nul 2>nul & "%PY%" -m pip install torch --index-url https://download.pytorch.org/whl/%%v )
)
"%PY%" -c "%GPUTEST%" 2>nul && goto research_rest
echo   No GPU build of PyTorch works on this card - using the processor build.
"%PY%" -m pip uninstall -y torch >nul 2>nul
:research_cpu
"%PY%" -c "import torch" 2>nul || "%PY%" -m pip install torch --index-url https://download.pytorch.org/whl/cpu
:research_rest
"%PY%" -c "import torch" 2>nul || ( echo   PyTorch could not be installed - scroll up for the pip error. & set "WARN=1" & exit /b 0 )
"%PY%" -m pip install -r keywords\requirements.txt --disable-pip-version-check
echo   downloading the two JobBERT models (about 900 MB, only the first time)...
"%PY%" keywords\extractor\run.py --download
exit /b 0
