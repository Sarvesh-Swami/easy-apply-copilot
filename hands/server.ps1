# Easy Apply Copilot - app server (runs on its own thread inside hands.ps1)
# Serves the control panel at http://localhost:<port>/ and is the ONE place where settings live:
# every change is written to extension\profiles\<user>.json. The Chrome extension asks this server
# for commands (Start, Stop, answers, new settings) and sends back status, logs and questions.
# Only this PC can reach it, and every /api call needs the secret key from extension\profiles\app.json.
param($Shared)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web.Extensions
$Listener = $Shared.listener
$Key = $Shared.key
$Root = $Shared.root
$ExtDir = Join-Path $Root 'extension'
$ProfDir = Join-Path $ExtDir 'profiles'
$IndexFile = Join-Path $ProfDir 'index.json'
$QbFile = Join-Path $Root 'kb\update_question_bank.md'
$JobsDir = Join-Path $Root 'keywords\jobs'
$ResumeDir = Join-Path $Root 'resume'
$AppliedDir = Join-Path $Root 'applied'
# the app's Python (made by setup.bat); older installs had it in keywords\.venv
$PyExe = Join-Path (Join-Path (Join-Path $Root '.venv') 'Scripts') 'python.exe'
if (-not (Test-Path -LiteralPath $PyExe)) { $old = Join-Path $Root 'keywords\.venv\Scripts\python.exe'; if (Test-Path -LiteralPath $old) { $PyExe = $old } }
if (-not $Shared.tailors) { $Shared.tailors = [hashtable]::Synchronized(@{}) }
$LogFile = Join-Path $Root 'logs\server.log'
$Json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$Json.MaxJsonLength = 64MB
$Utf8 = New-Object System.Text.UTF8Encoding $false

function SLog([string]$m) { try { Add-Content -Path $LogFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) } catch {} }

# ---------------- JSON ----------------
function ConvertTo-JsonText($o, [int]$ind = -1) {
    # $ind -1 = compact (responses); 0+ = pretty (files)
    if ($null -eq $o) { return 'null' }
    if ($o -is [string] -or $o -is [char]) { return $Json.Serialize([string]$o) }
    if ($o -is [bool]) { if ($o) { return 'true' } else { return 'false' } }
    if ($o -is [int] -or $o -is [long] -or $o -is [double] -or $o -is [decimal] -or $o -is [single] -or $o -is [int16] -or $o -is [byte] -or $o -is [uint32] -or $o -is [uint64]) { return ([System.Convert]::ToString($o, [System.Globalization.CultureInfo]::InvariantCulture)) }
    if ($o -is [datetime]) { return $Json.Serialize($o.ToString('s')) }
    $nl = ''; $pad = ''; $end = ''; $sep = ':'; $next = -1
    if ($ind -ge 0) { $nl = "`n"; $pad = ' ' * ($ind + 1); $end = ' ' * $ind; $sep = ': '; $next = $ind + 1 }
    if ($o -is [System.Collections.IDictionary]) {
        $parts = New-Object System.Collections.Generic.List[string]
        foreach ($k in @($o.Keys)) { $parts.Add($pad + $Json.Serialize([string]$k) + $sep + (ConvertTo-JsonText $o[$k] $next)) }
        if ($parts.Count -eq 0) { return '{}' }
        return '{' + $nl + ($parts -join (',' + $nl)) + $nl + $end + '}'
    }
    if ($o -is [System.Collections.IEnumerable]) {
        $parts = New-Object System.Collections.Generic.List[string]
        foreach ($x in $o) { $parts.Add($pad + (ConvertTo-JsonText $x $next)) }
        if ($parts.Count -eq 0) { return '[]' }
        return '[' + $nl + ($parts -join (',' + $nl)) + $nl + $end + ']'
    }
    return $Json.Serialize([string]$o)
}
function New-Dict { return (New-Object 'System.Collections.Generic.Dictionary[string,object]') }
function Read-JsonFile($path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return $Json.DeserializeObject([System.IO.File]::ReadAllText($path, $Utf8))
}
function Write-JsonFile($path, $obj) {
    if (-not (Test-Path -LiteralPath $ProfDir)) { New-Item -ItemType Directory -Path $ProfDir | Out-Null }
    $tmp = $path + '.tmp'
    [System.IO.File]::WriteAllText($tmp, (ConvertTo-JsonText $obj 0), $Utf8)
    Move-Item -LiteralPath $tmp -Destination $path -Force
}
function Has($d, [string]$k) { return ($d -is [System.Collections.IDictionary]) -and $d.ContainsKey($k) }

# ---------------- users / profiles ----------------
function Get-Index {
    $ix = Read-JsonFile $IndexFile
    if ($null -eq $ix) { $ix = New-Dict; $ix['active'] = $null; $ix['users'] = @() }
    if (-not (Has $ix 'users') -or $null -eq $ix['users']) { $ix['users'] = @() }
    return $ix
}
function Get-ProfilePath([string]$id) {
    if ($id -notmatch '^[a-z0-9][a-z0-9-]{0,60}$') { throw "bad user id: $id" }
    return (Join-Path $ProfDir ($id + '.json'))
}
function Get-Profile([string]$id) { if (-not $id) { return $null }; return (Read-JsonFile (Get-ProfilePath $id)) }
function Save-Index($active) {
    $list = New-Object System.Collections.ArrayList
    foreach ($f in (Get-ChildItem -LiteralPath $ProfDir -Filter '*.json' -ErrorAction SilentlyContinue)) {
        if ($f.Name -eq 'index.json' -or $f.Name -eq 'app.json') { continue }
        try { $p = Read-JsonFile $f.FullName } catch { continue }
        if (-not (Has $p 'id')) { continue }
        $d = New-Dict; $d['id'] = $p['id']; $d['name'] = $p['name']
        $d['email'] = $(if (Has $p 'facts') { $p['facts']['email'] } else { '' }); $d['created'] = $p['created']
        [void]$list.Add($d)
    }
    $ix = New-Dict
    if ($active -and -not (@($list | Where-Object { $_['id'] -eq $active }).Count)) { $active = $null }
    if (-not $active -and $list.Count) { $active = $list[0]['id'] }
    $ix['active'] = $active; $ix['users'] = $list.ToArray()
    Write-JsonFile $IndexFile $ix
    return $ix
}
function New-UserId([string]$name) {
    $base = (($name.ToLower() -replace '[^a-z0-9]+', '-').Trim('-'))
    if (-not $base) { $base = 'user' }
    if ($base.Length -gt 50) { $base = $base.Substring(0, 50) }
    $id = $base; $n = 2
    while (Test-Path -LiteralPath (Join-Path $ProfDir ($id + '.json'))) { $id = "$base-$n"; $n++ }
    return $id
}
function Stamp { return (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fff') }
function Active-Profile { $ix = Get-Index; if (-not $ix['active']) { return $null }; return (Get-Profile $ix['active']) }

# merge one section into a profile (panel "Save" buttons)
function Set-Section($p, [string]$section, $value) {
    switch ($section) {
        'facts' { $p['facts'] = $value }
        'filters' { $p['filters'] = $value }
        'bank' { $p['bank'] = $value }
        'concepts' { $p['concepts'] = $value }
        'learned' { $p['learned'] = $value }
        'settings' {
            if (-not (Has $p 'settings')) { $p['settings'] = New-Dict }
            foreach ($k in @($value.Keys)) { $p['settings'][$k] = $value[$k] }
        }
        'timing' {
            if (-not (Has $p 'timing')) { $p['timing'] = New-Dict }
            foreach ($k in @($value.Keys)) { $p['timing'][$k] = $value[$k] }
        }
        default { throw "unknown section: $section" }
    }
}

# ---------------- command queue + events ----------------
function Queue-Cmd([string]$target, [string]$cmd, $cmdArgs) {
    $id = [long]$Shared.cmdSeq + 1; $Shared.cmdSeq = $id
    $c = New-Dict; $c['id'] = $id; $c['target'] = $target; $c['cmd'] = $cmd; $c['args'] = $cmdArgs; $c['t'] = [DateTime]::UtcNow.Ticks
    [void]$Shared.cmds.Add($c)
    return $id
}
function Add-Event([string]$type, $data) {
    $seq = [long]$Shared.evSeq + 1; $Shared.evSeq = $seq
    $e = New-Dict; $e['seq'] = $seq; $e['type'] = $type; $e['data'] = $data
    [void]$Shared.events.Add($e)
    if ($Shared.events.Count -gt 3000) { $Shared.events.RemoveRange(0, 500) }
}

# ---------------- logs on disk (so a run can be looked at afterwards) ----------------
#   logs\runs\run-<date>.log        everything the LinkedIn tab logs (one JSON line each: pages, answers, clicks, resume steps)
#   logs\resume\trace-<date>.log    one line per job: the whole story of its custom resume (asked, built, uploaded, used)
#   logs\resume\<date>\<time>-<job>-<ok|failed>.json/.html   every upload attempt: what the page offered + the dialog
$LogDir = Split-Path $LogFile
function Log-Line([string]$sub, [string]$name, [string]$line) {
    try {
        $d = Join-Path $LogDir $sub; if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
        [System.IO.File]::AppendAllText((Join-Path $d $name), $line + "`r`n", $Utf8)
    } catch {}
}
function Log-RunEvent([string]$type, $data) {
    $e = New-Dict; $e['at'] = (Get-Date).ToString('HH:mm:ss.fff'); $e['type'] = $type; $e['data'] = $data
    Log-Line 'runs' ('run-' + (Get-Date).ToString('yyyy-MM-dd') + '.log') (ConvertTo-JsonText $e)
}
function Save-UploadReport($data) {
    $id = [string]$data['job_id']; if ($id -notmatch '^\d{1,15}$') { $id = 'job' }
    $day = (Get-Date).ToString('yyyy-MM-dd'); $dir = Join-Path (Join-Path $LogDir 'resume') $day
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $base = Join-Path $dir ((Get-Date).ToString('HHmmss') + '-' + $id + '-' + $(if ($data['ok']) { 'ok' } else { 'failed' }))
    $rep = New-Dict
    foreach ($k in 'job_id', 'title', 'company', 'file', 'ok', 'why', 'how', 'trace', 'probe') { if (Has $data $k) { $rep[$k] = $data[$k] } }
    [System.IO.File]::WriteAllText($base + '.json', (ConvertTo-JsonText $rep 0), $Utf8)
    if ($data['html']) { [System.IO.File]::WriteAllText($base + '.html', [string]$data['html'], $Utf8) }
    # keep the last 200 reports
    try { $all = @(Get-ChildItem -LiteralPath (Join-Path $LogDir 'resume') -Recurse -File -Include '*.json', '*.html' | Sort-Object LastWriteTime -Descending); if ($all.Count -gt 400) { $all | Select-Object -Skip 400 | Remove-Item -Force -ErrorAction SilentlyContinue } } catch {}
    return $base
}
function Mark-ExtSeen([string]$v) {
    if (-not (Ext-Connected)) { SLog ('LinkedIn tab connected' + $(if ($v) { ' (extension ' + $v + ')' } else { '' })); $Shared.extWasConnected = $true }
    $Shared.extSeen = [DateTime]::UtcNow.Ticks
}
function Ext-Connected { return ($Shared.extSeen -gt 0 -and ([DateTime]::UtcNow.Ticks - $Shared.extSeen) -lt 60000000) }   # seen in the last 6 s

function Write-QuestionRecord($rec) {
    try {
        if (-not (Test-Path -LiteralPath $QbFile)) { [System.IO.File]::WriteAllText($QbFile, $Shared.qbHeader + "`r`n", $Utf8) }
        [System.IO.File]::AppendAllText($QbFile, (ConvertTo-JsonText $rec) + "`r`n", $Utf8)
    } catch { SLog ('question bank write failed: ' + $_.Exception.Message) }
}
# collect mode: one file per LinkedIn job, written once (a job seen again keeps its first file)
function Save-JobCapture($d) {
    $id = [string]$d['job_id']
    if ($id -notmatch '^\d{4,15}$') { SLog "job capture without a valid id: $id"; return }
    if (-not (Test-Path -LiteralPath $JobsDir)) { New-Item -ItemType Directory -Force -Path $JobsDir | Out-Null }
    $f = Join-Path $JobsDir ($id + '.json')
    if (Test-Path -LiteralPath $f) { return }
    $job = New-Dict
    $job['schema'] = 1; $job['source'] = 'linkedin'
    foreach ($k in 'job_id', 'url', 'title', 'company', 'location', 'workplace', 'employment_type', 'posted', 'applicants', 'easy_apply', 'applied', 'captured_at', 'user', 'search') { $job[$k] = $d[$k] }
    $job['about'] = $d['about']
    $ex = New-Dict; $ex['status'] = 'pending'; $job['extraction'] = $ex
    $rv = New-Dict; $rv['status'] = 'draft'; $rv['notes'] = ''; $job['review'] = $rv
    $tmp = $f + '.tmp'
    [System.IO.File]::WriteAllText($tmp, (ConvertTo-JsonText $job 0), $Utf8)
    Move-Item -LiteralPath $tmp -Destination $f -Force
}
# ---------------- custom resume per job (resume\tailor\for_job.py) ----------------
# The tab sends "tailor_request" as soon as it decides to apply; Python builds resume\out\<job id>\resume.pdf
# in the background (this server never waits for it); when it is done the PDF goes to the tab as the
# "resumeReady" command, and the tab uploads it on the Resume step. Any failure -> the tab keeps your usual resume.
function Send-ResumeResult([string]$jobId, $res) {
    $a = New-Dict
    $a['job_id'] = $jobId; $a['ok'] = $false
    foreach ($k in 'filename', 'coverage_before', 'coverage_after', 'theme', 'error') { if (Has $res $k) { $a[$k] = $res[$k] } }
    if ((Has $res 'ok') -and $res['ok'] -and (Has $res 'pdf') -and (Test-Path -LiteralPath ([string]$res['pdf']))) {
        $a['b64'] = [System.Convert]::ToBase64String([System.IO.File]::ReadAllBytes([string]$res['pdf']))
        $a['ok'] = $true
    }
    [void](Queue-Cmd 'page' 'resumeReady' $a)
    SLog ("resume for job $jobId " + $(if ($a['ok']) { 'ready (' + $a['coverage_before'] + '% -> ' + $a['coverage_after'] + '% of the job)' } else { 'not built: ' + $a['error'] }))
}
function User-ResumeDir([string]$user) { return (Join-Path (Join-Path $ResumeDir 'users') $user) }
function Find-PdfLatex {
    $c = Get-Command pdflatex -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    # installed after this window opened (PATH not refreshed yet): look where MiKTeX puts it
    foreach ($b in @($env:LOCALAPPDATA, $env:ProgramFiles)) {
        if (-not $b) { continue }
        $f = Join-Path $b 'Programs\MiKTeX\miktex\bin\x64\pdflatex.exe'; if (Test-Path -LiteralPath $f) { return $f }
        $f = Join-Path $b 'MiKTeX\miktex\bin\x64\pdflatex.exe'; if (Test-Path -LiteralPath $f) { return $f }
    }
    return ''
}
function Resume-Status([string]$user) {
    $d = New-Dict
    $dir = $(if ($user) { User-ResumeDir $user } else { $null })
    $d['has_base'] = [bool]($dir -and (Test-Path -LiteralPath (Join-Path $dir 'base.tex')))
    $d['has_library'] = [bool]($dir -and (Test-Path -LiteralPath (Join-Path $dir 'library.json')))
    $d['marks'] = $null
    if ($dir) { $m = Join-Path $dir 'marks.json'; if (Test-Path -LiteralPath $m) { try { $d['marks'] = Read-JsonFile $m } catch {} } }
    $d['python'] = [bool](Test-Path -LiteralPath $PyExe)
    $d['pdflatex'] = Find-PdfLatex
    return $d
}
# Upload of a user's LaTeX resume: resume\tailor\mark.py adds the markers and test-builds it (blocks this request
# for up to ~2.5 minutes; it only happens on the Users page). If the build hangs (MiKTeX dialog) it is marked
# without the test build, so the resume is still saved.
function Save-ResumeBase([string]$user, [string]$tex) {
    $dir = User-ResumeDir $user
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $up = Join-Path $dir 'upload.tex'
    [System.IO.File]::WriteAllText($up, $tex, (New-Object System.Text.UTF8Encoding($false)))
    $script = Join-Path (Join-Path $ResumeDir 'tailor') 'mark.py'
    $res = $null
    foreach ($extra in @(@(), @('--no-build'))) {
        $out = Join-Path $dir 'mark.out.txt'; $err = Join-Path $dir 'mark.err.txt'
        $pargs = @(('"' + $script + '"'), '--user', $user, '--in', ('"' + $up + '"')) + $extra
        $p = Start-Process -FilePath $PyExe -ArgumentList $pargs -WorkingDirectory $Root -WindowStyle Hidden `
            -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
        if (-not $p.WaitForExit(150000)) {
            try { $p.Kill() } catch {}
            SLog "resume upload for $user - test build took too long, saving without it"
            continue
        }
        $last = ''
        try { $last = @(Get-Content -LiteralPath $out -Encoding UTF8 | Where-Object { $_.Trim().StartsWith('{') })[-1] } catch {}
        if ($last) { $res = $Json.DeserializeObject($last) }
        else { $e = ''; try { $e = Get-Content -LiteralPath $err -Raw -Encoding UTF8 } catch {}; $res = Err ('no result from Python: ' + $(if ($e) { $e.Substring([Math]::Max(0, $e.Length - 300)) } else { 'exit code ' + $p.ExitCode })) }
        if ($extra.Count -gt 0 -and $res -and (Has $res 'warnings')) { $res['warnings'] = @($res['warnings']) + @('the test build took too long (MiKTeX may be installing packages) - run Setup once') }
        break
    }
    foreach ($f in 'upload.tex', 'mark.out.txt', 'mark.err.txt') { try { Remove-Item -LiteralPath (Join-Path $dir $f) -ErrorAction SilentlyContinue } catch {} }
    if (-not $res) { $res = Err 'could not process the resume' }
    SLog ("resume uploaded for $user - " + $(if ((Has $res 'ok') -and $res['ok']) { 'ok' } else { [string]$res['error'] }))
    return $res
}
# ---------------- knowledge bank: update with an AI model (kb\ai_update.py) ----------------
$AiSettingsFile = Join-Path (Join-Path $Root 'kb') 'ai_settings.json'
$AiScript = Join-Path (Join-Path $Root 'kb') 'ai_update.py'
function Read-AiSettings { $s = $null; try { $s = Read-JsonFile $AiSettingsFile } catch {}; if (-not $s) { $s = New-Dict }; return $s }
function Count-PendingQuestions {
    if (-not (Test-Path -LiteralPath $QbFile)) { return 0 }
    $t = [System.IO.File]::ReadAllText($QbFile, $Utf8); $at = $t.IndexOf('## Entries'); if ($at -ge 0) { $t = $t.Substring($at) }
    return @($t -split "`n" | Where-Object { $_.TrimStart().StartsWith('{') }).Count
}
function Ai-Public {
    $s = Read-AiSettings; $d = New-Dict
    foreach ($k in 'provider', 'model', 'base') { $d[$k] = $(if (Has $s $k) { [string]$s[$k] } else { '' }) }
    $key = $(if (Has $s 'key') { [string]$s['key'] } else { '' })
    $d['has_key'] = [bool]$key
    $d['key_hint'] = $(if ($key.Length -gt 10) { $key.Substring(0, 6) + '...' + $key.Substring($key.Length - 4) } elseif ($key) { 'saved' } else { '' })
    $d['pending'] = Count-PendingQuestions
    $d['running'] = [bool]($Shared.aiJob -and -not $Shared.aiJob.proc.HasExited)
    $d['python'] = [bool](Test-Path -LiteralPath $PyExe)
    return $d
}
# runs kb\ai_update.py and waits (models / prompt / apply); the key goes in an environment variable, not the command line
function Run-AiTool([string[]]$cmdArgs, [string]$key = '', [int]$ms = 60000) {
    if (-not (Test-Path -LiteralPath $PyExe)) { return (Err 'Python environment missing - run Setup (setup.bat) first') }
    $tmp = Join-Path (Join-Path $Root 'logs') ('ai-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    $out = $tmp + '.out.txt'; $err = $tmp + '.err.txt'
    $pargs = @(('"' + $AiScript + '"')) + $cmdArgs
    try {
        $env:EAC_AI_KEY = $key
        $p = Start-Process -FilePath $PyExe -ArgumentList $pargs -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    } catch { return (Err ('could not start Python: ' + $_.Exception.Message)) } finally { $env:EAC_AI_KEY = $null }
    if (-not $p.WaitForExit($ms)) { try { $p.Kill() } catch {}; $r = Err ('no answer within ' + [int]($ms / 1000) + ' s') }
    else {
        $last = ''; try { $last = @(Get-Content -LiteralPath $out -Encoding UTF8 | Where-Object { $_.Trim().StartsWith('{') })[-1] } catch {}
        if ($last) { $r = $Json.DeserializeObject($last) }
        else { $e = ''; try { $e = Get-Content -LiteralPath $err -Raw -Encoding UTF8 } catch {}; $r = Err ('no result from Python: ' + $(if ($e) { $e.Substring([Math]::Max(0, $e.Length - 400)) } else { 'exit code ' + $p.ExitCode })) }
    }
    foreach ($f in $out, $err) { try { Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue } catch {} }
    return $r
}
function Ai-Changed($r) {
    # personal answers are live at once; built-in rules need the extension reloaded
    if ($r -and (Has $r 'users_changed') -and @($r['users_changed']).Count -gt 0 -and (Ext-Connected)) { [void](Queue-Cmd 'bg' 'pushProfile' $null) }
    if ($r -and (Has $r 'applied')) { SLog ('knowledge bank updated: ' + @($r['applied']).Count + ' change(s), ' + @($r['rejected']).Count + ' refused, ' + [string]$r['left'] + ' question(s) left') }
}
function Start-AiUpdate {
    if ($Shared.aiJob -and -not $Shared.aiJob.proc.HasExited) { return (Err 'an update is already running') }
    if (-not (Test-Path -LiteralPath $PyExe)) { return (Err 'Python environment missing - run Setup (setup.bat) first') }
    $tmp = Join-Path (Join-Path $Root 'logs') 'ai-update'
    $out = $tmp + '.out.txt'; $err = $tmp + '.err.txt'
    $p = Start-Process -FilePath $PyExe -ArgumentList @(('"' + $AiScript + '"'), 'update') -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    $Shared.aiJob = @{ proc = $p; out = $out; err = $err; started = [DateTime]::UtcNow; done = $false }
    $Shared.aiLast = $null
    SLog 'knowledge bank update started'
    return (Ok @{ started = $true })
}
function Ai-Status {
    $d = New-Dict; $j = $Shared.aiJob
    $d['running'] = $false; $d['progress'] = @(); $d['result'] = $Shared.aiLast
    if (-not $j) { return $d }
    $lines = @(); try { $lines = @(Get-Content -LiteralPath $j.out -Encoding UTF8 -ErrorAction Stop) } catch {}
    $d['progress'] = @($lines | Where-Object { $_.StartsWith('..') } | ForEach-Object { $_.Substring(3) })
    $d['seconds'] = [int]([DateTime]::UtcNow - $j.started).TotalSeconds
    if (-not $j.proc.HasExited) {
        if ($d['seconds'] -gt 900) { try { $j.proc.Kill() } catch {}; $Shared.aiLast = Err 'the update took over 15 minutes and was stopped'; $j.done = $true }
        else { $d['running'] = $true; return $d }
    }
    if (-not $j.done) {
        $j.done = $true
        $last = @($lines | Where-Object { $_.Trim().StartsWith('{') })[-1]
        if ($last) { $Shared.aiLast = $Json.DeserializeObject($last) }
        else { $e = ''; try { $e = Get-Content -LiteralPath $j.err -Raw -Encoding UTF8 } catch {}; $Shared.aiLast = Err ('no result from Python: ' + $(if ($e) { $e.Substring([Math]::Max(0, $e.Length - 400)) } else { 'exit code ' + $j.proc.ExitCode })) }
        Ai-Changed $Shared.aiLast
    }
    $d['result'] = $Shared.aiLast
    return $d
}
function Start-Tailor($d) {
    $id = [string]$d['job_id']
    if ($id -notmatch '^\d{4,15}$') { return }
    if ($Shared.tailors.ContainsKey($id)) { return }                       # already being built
    $fail = New-Dict; $fail['ok'] = $false
    $user = [string]$d['user']
    if (-not $user -or -not (Test-Path -LiteralPath (Join-Path (User-ResumeDir $user) 'base.tex'))) { $fail['error'] = "no resume uploaded for this user - add your .tex on the Users page (Resume step)"; Send-ResumeResult $id $fail; return }
    if (-not (Test-Path -LiteralPath $PyExe)) { $fail['error'] = 'Python environment missing - run Setup (setup.bat)'; Send-ResumeResult $id $fail; return }
    $reqDir = Join-Path (Join-Path $ResumeDir 'out') '_requests'
    if (-not (Test-Path -LiteralPath $reqDir)) { New-Item -ItemType Directory -Force -Path $reqDir | Out-Null }
    $req = Join-Path $reqDir ($id + '.json'); $out = Join-Path $reqDir ($id + '.out.txt'); $err = Join-Path $reqDir ($id + '.err.txt')
    [System.IO.File]::WriteAllText($req, (ConvertTo-JsonText $d 0), $Utf8)
    $script = Join-Path (Join-Path $ResumeDir 'tailor') 'for_job.py'
    try {
        $p = Start-Process -FilePath $PyExe -ArgumentList @(('"' + $script + '"'), '--in', ('"' + $req + '"')) -WorkingDirectory $Root `
            -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    } catch { $fail['error'] = 'could not start Python: ' + $_.Exception.Message; Send-ResumeResult $id $fail; return }
    $t = @{ proc = $p; out = $out; err = $err; started = [DateTime]::UtcNow }
    $Shared.tailors[$id] = $t
    SLog "building resume for job $id ($([string]$d['title']) @ $([string]$d['company']))"
}
function Check-Tailors {
    foreach ($id in @($Shared.tailors.Keys)) {
        $t = $Shared.tailors[$id]
        $age = ([DateTime]::UtcNow - $t.started).TotalSeconds
        if (-not $t.proc.HasExited -and $age -lt 120) { continue }
        $Shared.tailors.Remove($id)
        $res = New-Dict; $res['ok'] = $false
        if (-not $t.proc.HasExited) { try { $t.proc.Kill() } catch {}; $res['error'] = 'resume build took over 2 minutes' }
        else {
            $last = ''
            try { $last = @(Get-Content -LiteralPath $t.out -Encoding UTF8 | Where-Object { $_.Trim().StartsWith('{') })[-1] } catch {}
            if ($last) { try { $res = $Json.DeserializeObject($last) } catch { $res['error'] = 'unreadable result: ' + $last.Substring(0, [Math]::Min(200, $last.Length)) } }
            else {
                $e = ''; try { $e = (Get-Content -LiteralPath $t.err -Raw -Encoding UTF8) } catch {}
                $res['error'] = 'no result from Python: ' + $(if ($e) { $e.Substring([Math]::Max(0, $e.Length - 300)) } else { 'exit code ' + $t.proc.ExitCode })
            }
        }
        Send-ResumeResult $id $res
    }
}

# ---------------- applied jobs: applied\<job title>\ (job.json + the resume that was sent) ----------------
function Safe-Name([string]$s) {
    $n = ($s -replace '[\\/:*?"<>|\x00-\x1f]', ' ' -replace '\s+', ' ').Trim().TrimEnd('.').Trim()
    if ($n.Length -gt 80) { $n = $n.Substring(0, 80).Trim() }
    return $n
}
function Save-Applied($d) {
    $id = [string]$d['job_id']
    if ($id -notmatch '^\d{4,15}$') { SLog "applied job without a valid id: $id"; return }
    if (-not (Test-Path -LiteralPath $AppliedDir)) { New-Item -ItemType Directory -Force -Path $AppliedDir | Out-Null }
    $title = Safe-Name ([string]$d['title']); if (-not $title) { $title = $id }
    $company = Safe-Name ([string]$d['company'])
    # one folder per job, named by its title; another job with the same title gets " - company", then " (job id)"
    $folder = $null
    foreach ($name in @($title, ($title + ' - ' + $company), ($title + ' - ' + $company + ' (' + $id + ')'))) {
        $f = Join-Path $AppliedDir $name
        $jf = Join-Path $f 'job.json'
        if (-not (Test-Path -LiteralPath $f)) { $folder = $f; break }
        $old = $null; try { $old = Read-JsonFile $jf } catch {}
        if ($old -and [string]$old['job_id'] -eq $id) { $folder = $f; break }
    }
    if (-not $folder) { $folder = Join-Path $AppliedDir ($title + ' (' + $id + ')') }
    if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Force -Path $folder | Out-Null }
    $job = New-Dict
    foreach ($k in 'job_id', 'title', 'company', 'url', 'location', 'workplace', 'employment_type', 'posted', 'applicants', 'user', 'result', 'note') { if (Has $d $k) { $job[$k] = $d[$k] } }
    # every question of the form: what was asked, the options, what we answered (and why) and what the field showed
    foreach ($k in 'answers', 'money', 'pages') { if (Has $d $k) { $job[$k] = $d[$k] } }
    $job['applied_at'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
    $r = $d['resume']; $resume = New-Dict
    $outDir = Join-Path (Join-Path (Join-Path $ResumeDir 'out') ([string]$d['user'])) $id
    $src = Join-Path $outDir 'resume.pdf'
    if ($r -and $r['custom'] -and (Test-Path -LiteralPath $src)) {
        $fn = Safe-Name ([string]$r['filename']); if (-not $fn) { $fn = 'resume.pdf' }
        Copy-Item -LiteralPath $src -Destination (Join-Path $folder $fn) -Force
        $resume['sent'] = 'custom'; $resume['file'] = $fn
        foreach ($k in 'coverage_before', 'coverage_after', 'theme') { if (Has $r $k) { $resume[$k] = $r[$k] } }
        $ch = Join-Path $outDir 'changes.json'
        if (Test-Path -LiteralPath $ch) { Copy-Item -LiteralPath $ch -Destination (Join-Path $folder 'resume-changes.json') -Force }
    } else {
        $resume['sent'] = 'default'; $resume['file'] = $(if ($r) { [string]$r['file'] } else { '' })
        $resume['why'] = $(if ($r -and $r['why']) { [string]$r['why'] } else { 'no custom resume for this job' })
    }
    $job['resume'] = $resume
    $kw = Join-Path $JobsDir ($id + '.json')
    if (Test-Path -LiteralPath $kw) {
        try { $k = Read-JsonFile $kw; $job['description'] = $k['about']['text']
              if ((Has $k 'review') -and $k['review']['status'] -eq 'verified') { $job['keywords'] = $k['review']['final_keywords'] }
              elseif ((Has $k 'extraction') -and (Has $k['extraction'] 'keywords')) { $job['keywords'] = @($k['extraction']['keywords'] | ForEach-Object { $_['name'] }) } } catch {}
    }
    $tmp = Join-Path $folder 'job.json.tmp'
    [System.IO.File]::WriteAllText($tmp, (ConvertTo-JsonText $job 0), $Utf8)
    Move-Item -LiteralPath $tmp -Destination (Join-Path $folder 'job.json') -Force
    SLog "applied: $([string]$d['title']) @ $([string]$d['company']) -> $folder"
}

function Save-Learned($data) {
    $uid = [string]$data['user']; if (-not $uid) { return }
    $p = Get-Profile $uid; if (-not $p) { return }
    $p['learned'] = $data['map']                                   # no 'updated' bump: the brain already has it
    Write-JsonFile (Get-ProfilePath $uid) $p
}
# panel changes saved in Chrome by older versions -> into the profile file, once
function Merge-OldOverrides($ovs) {
    $n = 0
    foreach ($key in @($ovs.Keys)) {
        $ixm = Get-Index
        $uid = $(if ($key -like 'ov:*') { $key.Substring(3) } else { $ixm['active'] })
        $ov = $ovs[$key]; $p = $null
        try { $p = Get-Profile $uid } catch {}
        if (-not $p -or -not ($ov -is [System.Collections.IDictionary])) { continue }
        $stale = (Has $ov '_rev') -and [string]$ov['_rev'] -ne [string]$p['updated']
        foreach ($s in 'facts', 'filters', 'settings', 'timing') {
            if (-not (Has $ov $s)) { continue }
            if ($stale -and $s -ne 'timing') { continue }            # the profile file was changed later - it wins
            if ($s -eq 'facts') {
                foreach ($k in @($ov['facts'].Keys)) { if (-not (Has $p 'facts')) { $p['facts'] = New-Dict }; $p['facts'][$k] = $ov['facts'][$k] }
            } else { Set-Section $p $s $ov[$s] }
        }
        if (Has $ov 'bank') { if (-not (Has $p 'bank')) { $p['bank'] = New-Dict }; foreach ($k in @($ov['bank'].Keys)) { $p['bank'][$k] = $ov['bank'][$k] } }
        $p['updated'] = Stamp
        Write-JsonFile (Get-ProfilePath $uid) $p; $n++
    }
    return $n
}

# ---------------- HTTP ----------------
$Static = @{
    'panel.html' = 'text/html; charset=utf-8'; 'panel.css' = 'text/css; charset=utf-8'; 'panel.js' = 'text/javascript; charset=utf-8'
    'panel-host.js' = 'text/javascript; charset=utf-8'; 'users.js' = 'text/javascript; charset=utf-8'; 'resume.js' = 'text/javascript; charset=utf-8'; 'theme.js' = 'text/javascript; charset=utf-8'
    'config.js' = 'text/javascript; charset=utf-8'; 'profile-merge.js' = 'text/javascript; charset=utf-8'
    'icon16.png' = 'image/png'; 'icon48.png' = 'image/png'; 'icon128.png' = 'image/png'
}
function Send($ctx, [int]$code, [string]$type, [byte[]]$bytes) {
    $r = $ctx.Response
    $r.StatusCode = $code; $r.ContentType = $type
    $r.Headers['Cache-Control'] = 'no-store'
    $r.Headers['X-Content-Type-Options'] = 'nosniff'
    $r.ContentLength64 = $bytes.Length
    $r.OutputStream.Write($bytes, 0, $bytes.Length); $r.OutputStream.Close()
}
function Send-Json($ctx, $obj, [int]$code = 200) { Send $ctx $code 'application/json; charset=utf-8' ($Utf8.GetBytes((ConvertTo-JsonText $obj))) }
function Ok($extra) { $d = New-Dict; $d['ok'] = $true; if ($extra) { foreach ($k in $extra.Keys) { $d[$k] = $extra[$k] } }; return $d }
function Err([string]$m) { $d = New-Dict; $d['error'] = $m; return $d }
function Read-Body($ctx) {
    $sr = New-Object System.IO.StreamReader($ctx.Request.InputStream, $Utf8)
    $t = $sr.ReadToEnd(); $sr.Close()
    if (-not $t) { return (New-Dict) }
    return $Json.DeserializeObject($t)
}

function Handle($ctx) {
    $req = $ctx.Request; $path = $req.Url.AbsolutePath; $method = $req.HttpMethod
    if ($path -eq '/' ) { $path = '/panel.html' }
    if (-not $path.StartsWith('/api/')) {
        $name = $path.TrimStart('/')
        if ($method -ne 'GET' -or -not $Static.ContainsKey($name)) { Send $ctx 404 'text/plain' ($Utf8.GetBytes('not found')); return }
        $file = Join-Path $ExtDir $name
        if ($name -eq 'panel.html') {
            $html = [System.IO.File]::ReadAllText($file, $Utf8)
            $inject = '<script>window.LEA_KEY=' + $Json.Serialize($Key) + ';window.LEA_APP_VERSION=' + $Json.Serialize($Shared.version) + ';</script><script src="panel-host.js"></script>'
            $html = $html.Replace('<!--LEA_HOST-->', $inject)
            Send $ctx 200 $Static[$name] ($Utf8.GetBytes($html)); return
        }
        Send $ctx 200 $Static[$name] ([System.IO.File]::ReadAllBytes($file)); return
    }
    # ---- API: needs the key; browsers' cross-site requests are refused ----
    if ($req.Headers['X-LEA-Key'] -ne $Key) { Send-Json $ctx (Err 'forbidden') 403; return }
    $origin = $req.Headers['Origin']
    if ($origin -and $origin -notmatch '^(http://localhost:\d+|chrome-extension://[a-p]{32})$') { Send-Json $ctx (Err 'forbidden origin') 403; return }
    $q = $req.QueryString
    $body = $(if ($method -eq 'POST') { Read-Body $ctx } else { $null })
    switch ($path) {
        # ---------- extension side ----------
        '/api/ext/poll' {
            Mark-ExtSeen ([string]$q['v'])
            $Shared.extVersion = [string]$q['v']
            try { Check-Tailors } catch { SLog ('resume check failed: ' + $_.Exception.Message) }
            $out = New-Object System.Collections.ArrayList
            [System.Threading.Monitor]::Enter($Shared.cmds.SyncRoot)
            try { foreach ($c in $Shared.cmds) { [void]$out.Add($c) }; $Shared.cmds.Clear() } finally { [System.Threading.Monitor]::Exit($Shared.cmds.SyncRoot) }
            $d = New-Dict; $d['cmds'] = $out.ToArray(); Send-Json $ctx $d; return
        }
        '/api/ext/events' {
            Mark-ExtSeen ''
            foreach ($e in @($body['events'])) {
                $type = [string]$e['type']; $data = $e['data']
                if ($type -eq 'status') { $Shared.status = $data; $Shared.statusAt = [DateTime]::UtcNow.Ticks }
                elseif ($type -eq 'learned') { Save-Learned $data }
                elseif ($type -eq 'record') { Write-QuestionRecord $data }
                elseif ($type -eq 'job_capture') { Save-JobCapture $data }
                elseif ($type -eq 'resume_upload') {
                    $where = ''; try { $where = Save-UploadReport $data } catch { SLog ('could not save the upload report: ' + $_.Exception.Message) }
                    SLog ("resume upload for job $([string]$data['job_id']): " + $(if ($data['ok']) { 'OK - ' + [string]$data['file'] + ' (' + [string]$data['how'] + ')' } else { 'FAILED - ' + [string]$data['why'] + $(if ($data['how']) { ' (' + [string]$data['how'] + ')' } else { '' }) + ' | file boxes: ' + (@($data['inputs']) -join ', ') + ' | resumes listed: ' + (@($data['radios']) -join ', ') }) + $(if ($where) { ' | report: ' + $where.Replace($Root, '').TrimStart('\', '/') + '.json' } else { '' }))
                }
                elseif ($type -eq 'job_record') {
                    try {
                        $id = [string]$data['job_id']; if ($id -notmatch '^\d{1,15}$') { $id = 'job' }
                        $res = ([string]$data['result']) -replace '[^a-z_?]', ''; $res = $res.Replace('?', '-unsure')
                        $dir = Join-Path (Join-Path $LogDir 'jobs') (Get-Date).ToString('yyyy-MM-dd')
                        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
                        $f = Join-Path $dir ((Get-Date).ToString('HHmmss') + '-' + $id + '-' + $res + '.json')
                        [System.IO.File]::WriteAllText($f, (ConvertTo-JsonText $data 0), $Utf8)
                        SLog ("job record: $([string]$data['title']) @ $([string]$data['company']) - $([string]$data['result']), " + @($data['answers']).Count + ' answers -> ' + $f.Replace($Root, '').TrimStart('\', '/'))
                    } catch { SLog ('could not save the job record: ' + $_.Exception.Message) }
                    Add-Event $type @{ job_id = [string]$data['job_id']; result = [string]$data['result'] }
                }
                elseif ($type -eq 'resume_trace') {
                    Log-Line 'resume' ('trace-' + (Get-Date).ToString('yyyy-MM-dd') + '.log') ((Get-Date).ToString('HH:mm:ss') + '  ' + (ConvertTo-JsonText $data))
                    SLog ("resume for job $([string]$data['job_id']) ($([string]$data['title']) @ $([string]$data['company'])): " + [string]$data['state'] + $(if ($data['why']) { ' - ' + [string]$data['why'] } else { '' }) + ' | job result: ' + [string]$data['result'])
                }
                elseif ($type -eq 'tailor_request') { try { Start-Tailor $data } catch { SLog ('resume start failed: ' + $_.Exception.Message) } }
                elseif ($type -eq 'job_applied') { try { Save-Applied $data } catch { SLog ('saving applied job failed: ' + $_.Exception.Message) }; Add-Event $type $data }
                else {
                    if ($type -eq 'log' -or $type -eq 'decision') { Log-RunEvent $type $data }
                    if ($type -eq 'help') { $Shared.help = $data }
                    elseif ($type -eq 'help_done') { $Shared.help = $null }
                    elseif ($type -eq 'ready') { $Shared.ready = $data; $Shared.readyAt = [DateTime]::UtcNow.Ticks }
                    Add-Event $type $data
                }
            }
            Send-Json $ctx (Ok $null); return
        }
        '/api/ext/result' { $Shared.results[[string]$body['id']] = $body['data']; Send-Json $ctx (Ok $null); return }
        '/api/ext/migrate' { $n = Merge-OldOverrides $body['overrides']; SLog "migrated panel settings for $n user(s)"; Send-Json $ctx (Ok @{ merged = $n }); return }

        # ---------- panel side ----------
        '/api/state' {
            $since = [long]$(if ($q['since']) { $q['since'] } else { 0 })
            $ev = New-Object System.Collections.ArrayList
            [System.Threading.Monitor]::Enter($Shared.events.SyncRoot)
            try { foreach ($e in $Shared.events) { if ([long]$e['seq'] -gt $since) { [void]$ev.Add($e) } } } finally { [System.Threading.Monitor]::Exit($Shared.events.SyncRoot) }
            $d = New-Dict
            $d['seq'] = [long]$Shared.evSeq; $d['events'] = $ev.ToArray()
            $ext = New-Dict; $ext['connected'] = (Ext-Connected); $ext['version'] = $Shared.extVersion
            $ext['ready'] = $Shared.ready; $d['ext'] = $ext
            $wasConn = [bool]$Shared.extWasConnected; $nowConn = [bool](Ext-Connected); $Shared.extWasConnected = $nowConn
            if ($wasConn -and -not $nowConn) { SLog 'LinkedIn tab disconnected (no contact for 6 s - closed, reloaded, or the extension was reloaded)' }
            # the tab re-sends its status every 5 s; while it is connected its last status stands (it was dropped after
            # 30 s before, which left Start disabled when the tab had been idle or the app had just been restarted)
            $d['status'] = $(if ($nowConn -and $Shared.statusAt -gt 0) { $Shared.status } else { $null })
            $d['help'] = $(if (Ext-Connected) { $Shared.help } else { $null })
            $d['hands'] = $true; $d['version'] = $Shared.version
            Send-Json $ctx $d; return
        }
        '/api/rpc' {
            if (-not (Ext-Connected)) { Send-Json $ctx (Err 'LinkedIn tab not connected - open or reload a LinkedIn jobs tab in Chrome'); return }
            if ([string]$body['cmd'] -eq 'stop') { $Shared.frozenRun = $Shared.lastRunId; try { [LeaNative]::Frozen = $true } catch {} }   # the mouse stops at once
            $id = Queue-Cmd ([string]$body['target']) ([string]$body['cmd']) $body['args']
            Send-Json $ctx (Ok @{ id = $id }); return
        }
        '/api/result' {
            $id = [string]$q['id']; $d = New-Dict
            if ($Shared.results.ContainsKey($id)) { $d['done'] = $true; $d['data'] = $Shared.results[$id]; $Shared.results.Remove($id) } else { $d['done'] = $false }
            Send-Json $ctx $d; return
        }
        '/api/keywords/ids' {
            $ids = @(); if (Test-Path -LiteralPath $JobsDir) { $ids = @(Get-ChildItem -LiteralPath $JobsDir -Filter '*.json' | ForEach-Object { $_.BaseName }) }
            $d = New-Dict; $d['ids'] = $ids; $d['count'] = $ids.Count; Send-Json $ctx $d; return
        }
        '/api/profile' {
            $ix = Get-Index; $d = New-Dict; $d['index'] = $ix
            $d['profile'] = $(if ($ix['active']) { Get-Profile $ix['active'] } else { $null })
            Send-Json $ctx $d; return
        }
        '/api/profile/save' {
            $p = Active-Profile
            if (-not $p) { Send-Json $ctx (Err 'No user yet - add one on the Users page'); return }
            $section = [string]$body['section']
            if ($section -eq 'whole') {
                $v = $body['value']
                foreach ($k in 'id', 'created', 'legacy') { if (Has $p $k) { $v[$k] = $p[$k] } }
                if (Has $v 'facts') { $v['name'] = ([string]$v['facts']['first_name'] + ' ' + [string]$v['facts']['last_name']).Trim() }
                $p = $v
            } else { Set-Section $p $section $body['value'] }
            if ($section -eq 'facts') { $p['name'] = ([string]$p['facts']['first_name'] + ' ' + [string]$p['facts']['last_name']).Trim(); if (-not $p['name']) { $p['name'] = [string]$p['facts']['name'] } }
            $p['updated'] = Stamp
            Write-JsonFile (Get-ProfilePath $p['id']) $p
            if ($section -eq 'facts' -or $section -eq 'whole') { $ix = Get-Index; [void](Save-Index $ix['active']) }
            if (Ext-Connected) { [void](Queue-Cmd 'bg' 'pushProfile' $null) }
            Send-Json $ctx (Ok @{ updated = $p['updated']; applied = (Ext-Connected) }); return
        }
        '/api/ai/settings' {
            if ($method -eq 'POST') {
                $s = Read-AiSettings
                $prov = [string]$body['provider']
                if ($prov -and $prov -ne [string]$s['provider']) { $s['provider'] = $prov; $s['model'] = ''; if (-not $body['key']) { $s['key'] = '' } }
                if ($body['key']) { $s['key'] = ([string]$body['key']).Trim() }
                if ($null -ne $body['base']) { $s['base'] = ([string]$body['base']).Trim() }
                if ($null -ne $body['model']) { $s['model'] = [string]$body['model'] }
                Write-JsonFile $AiSettingsFile $s
            }
            Send-Json $ctx (Ai-Public); return
        }
        '/api/ai/models' {
            $s = Read-AiSettings
            $prov = [string]$body['provider']; $key = ([string]$body['key']).Trim(); $base = ([string]$body['base']).Trim()
            if (-not $key -and $prov -eq [string]$s['provider']) { $key = [string]$s['key'] }
            $a = @('models', '--provider', $prov); if ($base) { $a += @('--base', ('"' + $base + '"')) }
            $r = Run-AiTool $a $key 45000
            if ((Has $r 'ok') -and $r['ok']) {               # the key works: keep it with this provider
                if ($prov -ne [string]$s['provider']) { $s['model'] = '' }
                $s['provider'] = $prov; $s['key'] = $key; $s['base'] = $base
                $ids = @($r['models'] | ForEach-Object { $_['id'] })
                if ($s['model'] -and $ids -notcontains $s['model']) { $s['model'] = '' }
                Write-JsonFile $AiSettingsFile $s
                $r['settings'] = Ai-Public
            }
            Send-Json $ctx $r; return
        }
        '/api/ai/prompt' { Send-Json $ctx (Run-AiTool @('prompt') '' 30000); return }
        '/api/ai/update' { Send-Json $ctx (Start-AiUpdate); return }
        '/api/ai/status' { Send-Json $ctx (Ai-Status); return }
        '/api/ai/apply' {
            $reply = [string]$body['reply']
            if ($reply.Trim().Length -lt 10) { Send-Json $ctx (Err 'paste the AI reply first'); return }
            $f = Join-Path (Join-Path $Root 'kb') 'ai_reply.json'
            [System.IO.File]::WriteAllText($f, $reply, $Utf8)
            $r = Run-AiTool @('apply', ('"' + $f + '"')) '' 120000
            try { Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue } catch {}
            Ai-Changed $r
            Send-Json $ctx $r; return
        }
        '/api/resume/status' {
            Send-Json $ctx (Resume-Status ([string]$q['user'])); return
        }
        '/api/resume/tex' {
            # the user's resume as uploaded (to edit and upload again); older installs only have base.tex
            $dir = User-ResumeDir ([string]$q['user'])
            $f = $null; foreach ($n in 'original.tex', 'base.tex') { $c = Join-Path $dir $n; if (Test-Path -LiteralPath $c) { $f = $c; break } }
            if (-not $f) { Send-Json $ctx (Err 'no resume uploaded yet'); return }
            $d = New-Dict; $d['ok'] = $true; $d['name'] = ([string]$q['user']) + '-resume.tex'; $d['tex'] = [System.IO.File]::ReadAllText($f, $Utf8)
            $d['saved'] = (Get-Item -LiteralPath $f).LastWriteTime.ToString('yyyy-MM-dd HH:mm')
            Send-Json $ctx $d; return
        }
        '/api/resume/recent' {
            # the custom resumes built for this user, newest first
            $user = [string]$q['user']; $list = New-Object System.Collections.ArrayList
            $od = Join-Path (Join-Path $ResumeDir 'out') $user
            if ($user -and (Test-Path -LiteralPath $od)) {
                $dirs = @(Get-ChildItem -LiteralPath $od -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 40)
                foreach ($dd in $dirs) {
                    $e = New-Dict; $e['job_id'] = $dd.Name; $e['made_at'] = $dd.LastWriteTime.ToString('yyyy-MM-dd HH:mm')
                    $e['has_pdf'] = [bool](Test-Path -LiteralPath (Join-Path $dd.FullName 'resume.pdf'))
                    $ch = Join-Path $dd.FullName 'changes.json'
                    if (Test-Path -LiteralPath $ch) {
                        try {
                            $c = Read-JsonFile $ch
                            foreach ($k in 'title', 'company', 'url') { if (Has $c $k) { $e[$k] = $c[$k] } }
                            if (Has $c 'coverage') { $e['before'] = $c['coverage']['before']; $e['after'] = $c['coverage']['after'] }
                            if ((Has $c 'skills') -and (Has $c['skills'] 'added')) { $e['added'] = $c['skills']['added'] }
                        } catch {}
                    }
                    [void]$list.Add($e)
                }
            }
            $d = New-Dict; $d['items'] = $list.ToArray(); Send-Json $ctx $d; return
        }
        '/api/resume/pdf' {
            $user = [string]$q['user']; $job = ([string]$q['job']) -replace '[^0-9A-Za-z_-]', ''
            $f = Join-Path (Join-Path (Join-Path (Join-Path $ResumeDir 'out') $user) $job) 'resume.pdf'
            if (-not $user -or -not $job -or -not (Test-Path -LiteralPath $f)) { Send-Json $ctx (Err 'that resume PDF is not there any more'); return }
            $d = New-Dict; $d['ok'] = $true; $d['b64'] = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($f))
            Send-Json $ctx $d; return
        }
        '/api/resume/base' {
            $id = [string]$body['id']; $tex = [string]$body['tex']
            if (-not $id -or -not (Get-Profile $id)) { Send-Json $ctx (Err "no such user: $id"); return }
            if ($tex.Length -lt 50 -or $tex -notmatch '\\begin\{document\}') { Send-Json $ctx (Err 'that is not a LaTeX resume (.tex with \begin{document})'); return }
            if ($tex.Length -gt 500KB) { Send-Json $ctx (Err 'the .tex file is too large'); return }
            if (-not (Test-Path -LiteralPath $PyExe)) { Send-Json $ctx (Err 'Python environment missing - run Setup (setup.bat) first'); return }
            $r = Save-ResumeBase $id $tex
            $r['status'] = Resume-Status $id
            Send-Json $ctx $r; return
        }
        '/api/users' {
            $ix0 = Get-Index; $ix = Save-Index $ix0['active']
            $list = New-Object System.Collections.ArrayList
            foreach ($u in @($ix['users'])) { $p = Get-Profile $u['id']; if ($p) { [void]$list.Add($p) } }
            $d = New-Dict; $d['active'] = $ix['active']; $d['users'] = $list.ToArray()
            Send-Json $ctx $d; return
        }
        '/api/users/save' {
            $p = $body['profile']; $id = [string]$body['id']
            $name = ([string]$p['facts']['first_name'] + ' ' + [string]$p['facts']['last_name']).Trim()
            if (-not $name) { Send-Json $ctx (Err 'First and last name are needed'); return }
            if ($id) {
                $old = Get-Profile $id; if (-not $old) { Send-Json $ctx (Err "no such user: $id"); return }
                foreach ($k in @($p.Keys)) { $old[$k] = $p[$k] }
                $old['id'] = $id; $p = $old
            } else {
                $id = New-UserId $name; $p['id'] = $id; $p['created'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
                if (-not (Has $p 'bank')) { $p['bank'] = New-Dict }
                if (-not (Has $p 'concepts')) { $p['concepts'] = @() }
            }
            $p['name'] = $name; $p['facts']['name'] = $name; $p['updated'] = Stamp
            Write-JsonFile (Get-ProfilePath $id) $p
            $ix = Get-Index
            [void](Save-Index $ix['active'])
            $ix2 = Get-Index
            if ($ix2['active'] -eq $id -and (Ext-Connected)) { [void](Queue-Cmd 'bg' 'pushProfile' $null) }
            Send-Json $ctx (Ok @{ id = $id }); return
        }
        '/api/users/activate' {
            $id = [string]$body['id']; if (-not (Get-Profile $id)) { Send-Json $ctx (Err "no such user: $id"); return }
            [void](Save-Index $id)
            if (Ext-Connected) { [void](Queue-Cmd 'bg' 'pushProfile' $null) }
            Send-Json $ctx (Ok $null); return
        }
        '/api/users/delete' {
            $id = [string]$body['id']; $f = Get-ProfilePath $id
            if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }
            $ix = Get-Index; $act = $(if ($ix['active'] -eq $id) { $null } else { $ix['active'] })
            [void](Save-Index $act)
            if (Ext-Connected) { [void](Queue-Cmd 'bg' 'pushProfile' $null) }
            Send-Json $ctx (Ok $null); return
        }
        '/api/app' {
            $op = [string]$body['op']
            if ($op -eq 'exit') {
                # close NOW: freeze the mouse, tell the LinkedIn tab to stop (it picks this up within a second),
                # then end the whole process - even if the main thread is in the middle of a movement
                try { [LeaNative]::Frozen = $true } catch {}
                if (Ext-Connected) { [void](Queue-Cmd 'page' 'stop' $null) }
                Send-Json $ctx (Ok $null)
                $t0 = [DateTime]::UtcNow
                while ($Shared.cmds.Count -gt 0 -and (Ext-Connected) -and ([DateTime]::UtcNow - $t0).TotalMilliseconds -lt 1500) { Start-Sleep -Milliseconds 50 }
                try { Remove-Item -LiteralPath (Join-Path $ProfDir 'app.json') -ErrorAction SilentlyContinue } catch {}
                try { $Listener.Stop() } catch {}
                SLog 'exit pressed in the control panel - closing'
                [Environment]::Exit(0)
            }
            if ($op -eq 'openLinkedIn') { $Shared.openUrl = [string]$body['url']; Send-Json $ctx (Ok $null); return }
            Send-Json $ctx (Err "unknown op: $op"); return
        }
        default { Send-Json $ctx (Err "unknown api: $path") 404; return }
    }
}

# Profiles made before custom resumes existed: switch the feature on only for people who already have a resume
# in resume\users\<id>\; everyone else keeps it off and gets a one-time offer in the control panel.
function Set-TailorDefaults {
    if (-not (Test-Path -LiteralPath $ProfDir)) { return }
    foreach ($f in @(Get-ChildItem -LiteralPath $ProfDir -Filter '*.json' -File)) {
        if ($f.Name -eq 'app.json' -or $f.Name -eq 'index.json') { continue }
        try {
            $p = Read-JsonFile $f.FullName
            if (-not $p -or -not (Has $p 'id')) { continue }
            if (-not (Has $p 'settings') -or -not ($p['settings'] -is [System.Collections.IDictionary])) { $p['settings'] = New-Dict }
            if (Has $p['settings'] 'tailorResume') { continue }
            $has = Test-Path -LiteralPath (Join-Path (User-ResumeDir ([string]$p['id'])) 'base.tex')
            $p['settings']['tailorResume'] = [bool]$has
            Write-JsonFile $f.FullName $p
            SLog ("custom resume for " + [string]$p['id'] + ": " + $(if ($has) { 'on (resume found)' } else { 'off until a resume is uploaded' }))
        } catch { SLog ('could not check ' + $f.Name + ': ' + $_.Exception.Message) }
    }
}
Set-TailorDefaults
SLog ('server listening on ' + ($Listener.Prefixes -join ' '))
while ($Listener.IsListening) {
    $ctx = $null
    try { $ctx = $Listener.GetContext() } catch { if (-not $Listener.IsListening) { break }; SLog ('accept failed: ' + $_.Exception.Message); continue }
    try { Handle $ctx }
    catch {
        $m = $_.Exception.Message + ' @ ' + $_.InvocationInfo.ScriptLineNumber
        SLog ('error ' + $ctx.Request.Url.AbsolutePath + ': ' + $m)
        try { Send-Json $ctx (Err $m) 500 } catch {}
    }
}
