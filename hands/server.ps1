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
function Ext-Connected { return ($Shared.extSeen -gt 0 -and ([DateTime]::UtcNow.Ticks - $Shared.extSeen) -lt 60000000) }   # seen in the last 6 s

function Write-QuestionRecord($rec) {
    try {
        if (-not (Test-Path -LiteralPath $QbFile)) { [System.IO.File]::WriteAllText($QbFile, $Shared.qbHeader + "`r`n", $Utf8) }
        [System.IO.File]::AppendAllText($QbFile, (ConvertTo-JsonText $rec) + "`r`n", $Utf8)
    } catch { SLog ('question bank write failed: ' + $_.Exception.Message) }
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
    'panel-host.js' = 'text/javascript; charset=utf-8'; 'users.js' = 'text/javascript; charset=utf-8'; 'theme.js' = 'text/javascript; charset=utf-8'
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
            $Shared.extSeen = [DateTime]::UtcNow.Ticks
            $Shared.extVersion = [string]$q['v']
            $out = New-Object System.Collections.ArrayList
            [System.Threading.Monitor]::Enter($Shared.cmds.SyncRoot)
            try { foreach ($c in $Shared.cmds) { [void]$out.Add($c) }; $Shared.cmds.Clear() } finally { [System.Threading.Monitor]::Exit($Shared.cmds.SyncRoot) }
            $d = New-Dict; $d['cmds'] = $out.ToArray(); Send-Json $ctx $d; return
        }
        '/api/ext/events' {
            $Shared.extSeen = [DateTime]::UtcNow.Ticks
            foreach ($e in @($body['events'])) {
                $type = [string]$e['type']; $data = $e['data']
                if ($type -eq 'status') { $Shared.status = $data; $Shared.statusAt = [DateTime]::UtcNow.Ticks }
                elseif ($type -eq 'learned') { Save-Learned $data }
                elseif ($type -eq 'record') { Write-QuestionRecord $data }
                else {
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
            $d['status'] = $(if ((Ext-Connected) -and $Shared.statusAt -gt 0 -and ([DateTime]::UtcNow.Ticks - $Shared.statusAt) -lt 300000000) { $Shared.status } else { $null })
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
