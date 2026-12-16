@echo off
REM One-time setup for the keyword extractor: a private Python environment in keywords\.venv
REM with PyTorch (graphics-card build when an NVIDIA card is found) and Hugging Face transformers.
REM Safe to run again - it only installs what is missing, and replaces a PyTorch build that cannot use your card.
cd /d "%~dp0"
if not exist .venv (
  py -3 -m venv .venv 2>nul || python -m venv .venv
)
if not exist .venv\Scripts\python.exe ( echo Could not create the Python environment - is Python installed and on PATH? & pause & exit /b 1 )
.venv\Scripts\python -m pip install --upgrade pip
set GPUTEST=import torch,warnings; warnings.simplefilter('ignore'); assert torch.cuda.is_available(); (torch.zeros(1,device='cuda')+1).item()
where nvidia-smi >nul 2>nul
if errorlevel 1 goto cpu
echo NVIDIA graphics card found - installing a GPU build of PyTorch that can run on it
REM newest CUDA first (RTX 50-series cards need CUDA 12.8 or newer); each build is tested on the card before it is kept
for %%v in (cu130 cu128 cu126) do (
  .venv\Scripts\python -c "%GPUTEST%" 2>nul || ( .venv\Scripts\python -m pip uninstall -y torch >nul 2>nul & .venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/%%v )
)
.venv\Scripts\python -c "%GPUTEST%" 2>nul && goto rest
echo No GPU build of PyTorch works on this card - falling back to the processor build.
.venv\Scripts\python -m pip uninstall -y torch >nul 2>nul
:cpu
.venv\Scripts\python -c "import torch" 2>nul || .venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
:rest
.venv\Scripts\python -c "import torch" 2>nul
if errorlevel 1 ( echo. & echo PyTorch could not be installed - scroll up for the pip error. & pause & exit /b 1 )
.venv\Scripts\python -m pip install -r requirements.txt
echo.
echo Downloading the two JobBERT models (about 900 MB, only the first time)...
.venv\Scripts\python extractor\run.py --download
.venv\Scripts\python -c "import torch; print(\"PyTorch\", torch.__version__, \"- graphics card:\", torch.cuda.get_device_name(0) if torch.cuda.is_available() else \"none (processor)\")"
echo.
echo Setup done. Next: collect.bat (saves job descriptions), then extract.bat.
pause
