# Creates the "Easy Apply Copilot" and "Setup" shortcuts with their icons (run by setup.bat).
# Windows cannot give a .bat file its own icon, so the shortcuts carry the icons and the two .bat files are
# hidden; the folder then shows just the two shortcuts. Moved the folder? Shortcuts point at the old place:
# show hidden files (Explorer > View > Hidden items) and run setup.bat again.
param([switch]$Desktop)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$icons = Join-Path $PSScriptRoot 'icons'
$sh = New-Object -ComObject WScript.Shell
function Make([string]$path, [string]$target, [string]$icon, [string]$desc) {
    $s = $sh.CreateShortcut($path)
    $s.TargetPath = Join-Path $root $target
    $s.WorkingDirectory = $root
    $s.IconLocation = (Join-Path $icons $icon) + ',0'
    $s.Description = $desc
    $s.Save()
}
Make (Join-Path $root 'Easy Apply Copilot.lnk') 'start.bat' 'start-classic.ico' 'Start Easy Apply Copilot (opens the control panel)'
Make (Join-Path $root 'Setup.lnk') 'setup.bat' 'setup-classic.ico' 'Set up or repair Easy Apply Copilot'
$made = @('Easy Apply Copilot', 'Setup')
if ($Desktop) {
    $d = [Environment]::GetFolderPath('Desktop')
    if ($d -and (Test-Path -LiteralPath $d)) { Make (Join-Path $d 'Easy Apply Copilot.lnk') 'start.bat' 'start-classic.ico' 'Start Easy Apply Copilot (opens the control panel)'; $made += 'Desktop: Easy Apply Copilot' }
}
foreach ($f in 'start.bat', 'setup.bat') {
    $p = Join-Path $root $f
    if (Test-Path -LiteralPath $p) { $i = Get-Item -LiteralPath $p -Force; $i.Attributes = $i.Attributes -bor [IO.FileAttributes]::Hidden }
}
Write-Host ('     shortcuts: ' + ($made -join ', ') + ' (setup.bat and start.bat are now hidden)')
