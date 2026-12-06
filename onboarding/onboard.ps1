# Easy Apply Copilot - users and onboarding (Windows PowerShell 5.1)
# Lists the people this copilot can apply as, adds a new one with a short question wizard,
# edits or removes one, and picks who the next runs apply as.
# Data: extension\profiles\index.json + extension\profiles\<id>.json  (never committed to git)
# Run with onboard.bat in the project folder.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Web.Extensions
[System.Windows.Forms.Application]::EnableVisualStyles()

$Root = Split-Path -Parent $PSScriptRoot
$ProfDir = Join-Path $Root 'extension\profiles'
$IndexFile = Join-Path $ProfDir 'index.json'
$Json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$Json.MaxJsonLength = 50MB
$Utf8 = New-Object System.Text.UTF8Encoding $false

# ---------------- json helpers ----------------
function ConvertTo-JsonText($o, [int]$ind = 0) {
    # small JSON writer (works the same for every PowerShell object wrapper); non-ASCII is written as \uXXXX
    $pad = ' ' * ($ind + 1); $end = ' ' * $ind
    if ($null -eq $o) { return 'null' }
    if ($o -is [string] -or $o -is [char]) {
        $sb = New-Object System.Text.StringBuilder; [void]$sb.Append('"')
        foreach ($ch in ([string]$o).ToCharArray()) {
            $n = [int]$ch
            if ($ch -eq '"') { [void]$sb.Append('\"') } elseif ($ch -eq '\') { [void]$sb.Append('\\') }
            elseif ($n -eq 10) { [void]$sb.Append('\n') } elseif ($n -eq 13) { [void]$sb.Append('\r') } elseif ($n -eq 9) { [void]$sb.Append('\t') }
            elseif ($n -lt 32 -or $n -gt 126) { [void]$sb.Append(('\u{0:x4}' -f $n)) } else { [void]$sb.Append($ch) }
        }
        [void]$sb.Append('"'); return $sb.ToString()
    }
    if ($o -is [bool]) { if ($o) { return 'true' } else { return 'false' } }
    if ($o -is [int] -or $o -is [long] -or $o -is [double] -or $o -is [decimal] -or $o -is [single] -or $o -is [int16] -or $o -is [byte]) { return ([System.Convert]::ToString($o, [System.Globalization.CultureInfo]::InvariantCulture)) }
    if ($o -is [System.Collections.IDictionary]) {
        $parts = New-Object System.Collections.Generic.List[string]
        foreach ($k in @($o.Keys)) { $parts.Add($pad + (ConvertTo-JsonText ([string]$k)) + ': ' + (ConvertTo-JsonText $o[$k] ($ind + 1))) }
        if ($parts.Count -eq 0) { return '{}' }
        return "{`n" + ($parts -join ",`n") + "`n" + $end + '}'
    }
    if ($o -is [System.Collections.IEnumerable]) {
        $parts = New-Object System.Collections.Generic.List[string]
        foreach ($x in $o) { $parts.Add($pad + (ConvertTo-JsonText $x ($ind + 1))) }
        if ($parts.Count -eq 0) { return '[]' }
        return "[`n" + ($parts -join ",`n") + "`n" + $end + ']'
    }
    return (ConvertTo-JsonText ([string]$o) $ind)
}
function Read-JsonFile($path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return $Json.DeserializeObject([System.IO.File]::ReadAllText($path, $Utf8))
}
function Write-JsonFile($path, $obj) {
    if (-not (Test-Path -LiteralPath $ProfDir)) { New-Item -ItemType Directory -Path $ProfDir | Out-Null }
    $tmp = $path + '.tmp'
    [System.IO.File]::WriteAllText($tmp, (ConvertTo-JsonText $obj), $Utf8)
    Move-Item -LiteralPath $tmp -Destination $path -Force
}
function New-Dict { return (New-Object 'System.Collections.Generic.Dictionary[string,object]') }
function Get-Path($obj, [string]$path) {
    $cur = $obj
    foreach ($p in $path.Split('.')) {
        if ($null -eq $cur) { return $null }
        if ($cur -is [System.Collections.IDictionary] -and $cur.ContainsKey($p)) { $cur = $cur[$p] } else { return $null }
    }
    return $cur
}
function Set-Path($obj, [string]$path, $value) {
    $parts = $path.Split('.'); $cur = $obj
    for ($i = 0; $i -lt $parts.Length - 1; $i++) {
        $p = $parts[$i]
        if (-not $cur.ContainsKey($p) -or -not ($cur[$p] -is [System.Collections.IDictionary])) { $cur[$p] = New-Dict }
        $cur = $cur[$p]
    }
    $cur[$parts[-1]] = $value
}

# ---------------- users ----------------
function Get-Index {
    $ix = Read-JsonFile $IndexFile
    if ($null -eq $ix) { $ix = New-Dict; $ix['active'] = $null; $ix['users'] = @() }
    if (-not $ix.ContainsKey('users') -or $null -eq $ix['users']) { $ix['users'] = @() }
    return $ix
}
function Get-ProfileFile([string]$id) { return (Join-Path $ProfDir ($id + '.json')) }
function Get-Users {
    $ix = Get-Index; $list = @()
    foreach ($u in @($ix['users'])) {
        $p = Read-JsonFile (Get-ProfileFile $u['id'])
        if ($p) { $list += , $p }
    }
    return , $list
}
function Save-Index($users, $active) {
    $ix = New-Dict; $ix['active'] = $active
    $ix['users'] = @($users | ForEach-Object { $d = New-Dict; $d['id'] = $_['id']; $d['name'] = $_['name']; $d['email'] = (Get-Path $_ 'facts.email'); $d['created'] = $_['created']; $d })
    Write-JsonFile $IndexFile $ix
}
function New-UserId([string]$name, $users) {
    $base = (($name.ToLower() -replace '[^a-z0-9]+', '-').Trim('-'))
    if (-not $base) { $base = 'user' }
    $id = $base; $n = 2
    while (@($users | Where-Object { $_['id'] -eq $id }).Count -gt 0) { $id = "$base-$n"; $n++ }
    return $id
}

# ---------------- questions ----------------
# Kind: text, multi, choice, date, number. Generic = same for most people (the "Same as" box starts ticked).
$YesNo = @(, @('Yes', 'Yes')) + @(, @('No', 'No'))
$AskYes = @(, @('Yes - answer Yes automatically', 'Yes')) + @(, @('No - answer No automatically', 'No')) + @(, @('Ask me each time', ''))
$AskNo = @(, @('No - answer No automatically', 'No')) + @(, @('Yes - answer Yes automatically', 'Yes')) + @(, @('Ask me each time', ''))
function Q($step, $key, $label, $kind = 'text', $opts = $null, $generic = $false, $hint = '', $req = $false) {
    return @{ Step = $step; Key = $key; Label = $label; Kind = $kind; Opts = $opts; Generic = $generic; Hint = $hint; Req = $req }
}
$Steps = @(
    @{ Title = 'About you'; Text = 'Your name and contact details, exactly as you want them on applications.' },
    @{ Title = 'Address'; Text = 'Used for address questions on application forms.' },
    @{ Title = 'Work and pay'; Text = 'Your current job, experience and salary. Salaries are yearly, in rupees, without commas.' },
    @{ Title = 'Links'; Text = 'Leave a link empty if you do not have it.' },
    @{ Title = 'Written answers'; Text = 'Reused for summary, cover letter, project and skills questions.' },
    @{ Title = 'Answer rules'; Text = 'How to answer the questions that come up again and again. "Ask me" means the run stops and asks you.' },
    @{ Title = 'Job search'; Text = 'Which jobs to look for and how runs behave.' }
)
$Questions = @(
    (Q 0 'facts.first_name' 'First name' -req $true),
    (Q 0 'facts.last_name' 'Last name' -req $true),
    (Q 0 'facts.email' 'Email' -req $true -hint 'The email on your LinkedIn account'),
    (Q 0 'facts.phone' 'Mobile number' -req $true -hint '10 digits, no +91'),
    (Q 0 'facts.gender' 'Gender' 'choice' (@(, @('Male', 'Male')) + @(, @('Female', 'Female')) + @(, @('Prefer not to say', '@DECLINE')))),
    (Q 0 'facts.salutation' 'Title' 'choice' (@(, @('Mr.', 'Mr.')) + @(, @('Ms.', 'Ms.')) + @(, @('Mrs.', 'Mrs.')) + @(, @('Dr.', 'Dr.')))),
    (Q 0 'facts.dob' 'Date of birth' 'date' -hint 'Tick the box, then pick the date'),
    (Q 1 'facts.address.street' 'Street address'),
    (Q 1 'facts.address.city' 'City'),
    (Q 1 'facts.address.state' 'State'),
    (Q 1 'facts.address.postal' 'PIN code'),
    (Q 1 'facts.address.country' 'Country' -generic $true),
    (Q 2 'facts.title' 'Current job title' -hint 'As on your resume'),
    (Q 2 'facts.company' 'Current company'),
    (Q 2 'facts.employed' 'Currently employed?' 'choice' $YesNo),
    (Q 2 'facts.years' 'Years of experience to give' 'number' -hint 'Used for every "how many years of experience with X" question'),
    (Q 2 'facts.notice_days' 'Notice period (days)' 'number' -hint '0 if you can join immediately'),
    (Q 2 'facts.current_ctc' 'Current CTC per year' 'number' -hint 'e.g. 480000'),
    (Q 2 'facts.expected_ctc' 'Expected CTC per year' 'number' -hint 'e.g. 900000'),
    (Q 2 'facts.expected_monthly' 'Expected per month' 'number' -hint 'Leave empty to use yearly / 12'),
    (Q 2 'facts.bachelors' "Completed a bachelor's degree?" 'choice' $YesNo -generic $true),
    (Q 2 'facts.masters' "Completed a master's degree?" 'choice' ($YesNo[1], $YesNo[0]) -generic $true),
    (Q 2 'facts.publications' 'Published research papers?' 'choice' ($YesNo[1], $YesNo[0]) -generic $true),
    (Q 3 'facts.links.linkedin' 'LinkedIn profile URL'),
    (Q 3 'facts.links.github' 'GitHub URL'),
    (Q 3 'facts.links.portfolio' 'Portfolio / website URL'),
    (Q 3 'facts.links.x' 'X (Twitter) URL'),
    (Q 4 'facts.headline' 'Headline' 'multi' -hint 'One line, e.g. "Data Analyst | SQL, Python, Power BI"'),
    (Q 4 'facts.summary' 'Summary / cover letter' 'multi' -hint '3-5 sentences about you and your best results'),
    (Q 4 'facts.project' 'A recent project' 'multi' -hint 'What it was, your role, the challenge, the result'),
    (Q 4 'facts.skills' 'Skills list' 'multi' -hint 'Comma separated'),
    (Q 5 'facts.policy.experience' '"Do you have experience with X?" questions' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.willing' '"Are you comfortable / willing to ...?" questions' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.self_rating' 'Self-rating on a 1-10 scale' 'choice' (@(, @('10', '10')) + @(, @('9', '9')) + @(, @('8', '8')) + @(, @('7', '7')) + @(, @('Ask me each time', ''))) -generic $true),
    (Q 5 'facts.policy.level' 'Skill level dropdowns (Beginner ... Expert)' 'choice' (@(, @('Pick the highest level', '@HIGHEST')) + @(, @('Ask me each time', ''))) -generic $true),
    (Q 5 'facts.policy.serving_notice' 'Are you serving your notice period now?' 'choice' $AskNo -generic $true),
    (Q 5 'facts.policy.join_within' '"Can you join within N days/weeks?"' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.start_now' '"Can you start immediately?"' 'choice' $AskNo -generic $true),
    (Q 5 'facts.policy.relocate' 'Relocate / commute / work on-site or hybrid?' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.authorized' 'Legally allowed to work in India?' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.sponsorship' 'Need visa sponsorship?' 'choice' $AskNo -generic $true),
    (Q 5 'facts.policy.passport' 'Have a valid passport?' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.english' 'English level' 'choice' (@(, @('Professional / fluent', 'Professional|Fluent|Advanced')) + @(, @('Native or bilingual', 'Native|Bilingual|Fluent|Professional')) + @(, @('Intermediate', 'Intermediate|Conversational|Limited')) + @(, @('Ask me each time', ''))) -generic $true),
    (Q 5 'facts.policy.background' 'OK with background check / drug test?' 'choice' $AskYes -generic $true),
    (Q 5 'facts.policy.awkward' 'Criminal record, health leave, ex-employee, relative at company, side business' 'choice' $AskNo -generic $true),
    (Q 5 'facts.policy.diversity' 'Disability, caste, religion, veteran questions' 'choice' (@(, @('Prefer not to say', '@DECLINE')) + @(, @('Ask me each time', ''))) -generic $true),
    (Q 5 'facts.policy.hear' '"How did you hear about us?"' -generic $true),
    (Q 6 'settings.search.keywords' 'Job search keywords' -req $true -hint 'e.g. Data Analyst'),
    (Q 6 'settings.search.location' 'Location' -generic $true -hint 'e.g. India, Bengaluru'),
    (Q 6 'settings.search.posted' 'Date posted' 'choice' (@(, @('Any time', '')) + @(, @('Past 24 hours', 'r86400')) + @(, @('Past week', 'r604800')) + @(, @('Past month', 'r2592000'))) -generic $true),
    (Q 6 'settings.search.workplace' 'Workplace' 'choice' (@(, @('Any', '')) + @(, @('On-site', '1')) + @(, @('Remote', '2')) + @(, @('Hybrid', '3')) + @(, @('Remote or hybrid', '2,3'))) -generic $true),
    (Q 6 'filters.include' 'Apply only if the title has one of' -hint 'Comma separated words, e.g. data analyst, analytics, power bi'),
    (Q 6 'filters.exclude' 'Never apply if the title has' -generic $true -hint 'Comma separated, e.g. manager, director, intern'),
    (Q 6 'settings.maxJobsPerRun' 'Jobs per run' 'number' -generic $true),
    (Q 6 'settings.dailyCap' 'Most applications per day' 'number' -generic $true),
    (Q 6 'settings.helper' 'When a question is new' 'choice' (@(, @('Ask Claude (copy a message for Claude)', 'claude')) + @(, @('I answer it myself in the control panel', 'me'))) -generic $true)
)
$Defaults = @{
    'facts.address.country' = 'India'; 'facts.employed' = 'Yes'
    'facts.bachelors' = 'Yes'; 'facts.masters' = 'No'; 'facts.publications' = 'No'
    'facts.policy.experience' = 'Yes'; 'facts.policy.willing' = 'Yes'; 'facts.policy.self_rating' = '9'; 'facts.policy.level' = '@HIGHEST'
    'facts.policy.serving_notice' = 'No'; 'facts.policy.join_within' = 'Yes'; 'facts.policy.start_now' = 'No'; 'facts.policy.relocate' = 'Yes'
    'facts.policy.authorized' = 'Yes'; 'facts.policy.sponsorship' = 'No'; 'facts.policy.passport' = 'Yes'; 'facts.policy.english' = 'Professional|Fluent|Advanced'
    'facts.policy.background' = 'Yes'; 'facts.policy.awkward' = 'No'; 'facts.policy.diversity' = '@DECLINE'; 'facts.policy.hear' = 'LinkedIn'
    'settings.search.location' = 'India'; 'settings.search.posted' = ''; 'settings.search.workplace' = ''
    'filters.exclude' = 'manager, director, head of, principal, architect, vp, vice president, intern, internship, lead\b, chief'
    'settings.maxJobsPerRun' = '20'; 'settings.dailyCap' = '40'; 'settings.helper' = 'claude'
}

# filters are stored as \b(a|b|c)\b ; shown as "a, b, c"
function Words-FromRegex($rx) {
    $s = [string]$rx
    if ($s -match '^\\b\((.*)\)\\b$') { return (($matches[1] -split '\|') -join ', ') }
    return $s
}
function Regex-FromWords($w) {
    $parts = @(([string]$w) -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if (-not $parts.Count) { return '' }
    return '\b(' + ($parts -join '|') + ')\b'
}
# value as shown in the form, from a profile
function Get-FieldValue($prof, $q) {
    if ($null -eq $prof) { if ($Defaults.ContainsKey($q.Key)) { return $Defaults[$q.Key] }; return '' }
    $v = Get-Path $prof $q.Key
    if ($q.Key -like 'filters.*') { return (Words-FromRegex $v) }
    if ($q.Kind -eq 'date') {
        if ($v -is [System.Collections.IDictionary] -and $v['y']) { return ('{0:0000}-{1:00}-{2:00}' -f [int]$v['y'], [int]$v['m'], [int]$v['d']) }
        return ''
    }
    if ($null -eq $v) { if ($Defaults.ContainsKey($q.Key)) { return $Defaults[$q.Key] }; return '' }
    return [string]$v
}

# ---------------- UI helpers ----------------
$FontUI = New-Object System.Drawing.Font('Segoe UI', 9.75)
$FontBold = New-Object System.Drawing.Font('Segoe UI Semibold', 9.75)
$FontTitle = New-Object System.Drawing.Font('Segoe UI Semibold', 15)
$FontSmall = New-Object System.Drawing.Font('Segoe UI', 8.5)
$Accent = [System.Drawing.Color]::FromArgb(10, 102, 194)
$Muted = [System.Drawing.Color]::FromArgb(100, 108, 120)
$Soft = [System.Drawing.Color]::FromArgb(245, 247, 250)

function New-Button($text, $x, $y, $w = 120, $primary = $false) {
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $text; $b.Location = New-Object System.Drawing.Point($x, $y); $b.Size = New-Object System.Drawing.Size($w, 32)
    $b.Font = $FontUI; $b.FlatStyle = 'Flat'; $b.Cursor = 'Hand'
    if ($primary) { $b.BackColor = $Accent; $b.ForeColor = [System.Drawing.Color]::White; $b.FlatAppearance.BorderSize = 0 }
    else { $b.BackColor = [System.Drawing.Color]::White; $b.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(200, 205, 212) }
    return $b
}
function Show-Msg($text, $icon = 'Information', $buttons = 'OK') {
    return [System.Windows.Forms.MessageBox]::Show($text, 'Easy Apply Copilot', $buttons, $icon)
}

# ---------------- the wizard ----------------
function Show-Wizard($editing, $users) {
    $others = @($users | Where-Object { -not $editing -or $_['id'] -ne $editing['id'] })
    $script:copyBankBox = $null
    $form = New-Object System.Windows.Forms.Form
    $form.Text = $(if ($editing) { 'Edit user - ' + $editing['name'] } else { 'New user' })
    $form.Size = New-Object System.Drawing.Size(900, 690); $form.StartPosition = 'CenterScreen'; $form.Font = $FontUI
    $form.BackColor = [System.Drawing.Color]::White; $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false

    # left: steps
    $side = New-Object System.Windows.Forms.Panel; $side.Dock = 'Left'; $side.Width = 200; $side.BackColor = $Soft
    $form.Controls.Add($side)
    $stepLabels = @()
    for ($i = 0; $i -lt $Steps.Count; $i++) {
        $l = New-Object System.Windows.Forms.Label; $l.Text = ('{0}.  {1}' -f ($i + 1), $Steps[$i].Title)
        $l.Location = New-Object System.Drawing.Point(18, (24 + 34 * $i)); $l.Size = New-Object System.Drawing.Size(175, 26); $l.Font = $FontUI; $l.ForeColor = $Muted
        $l.Tag = $i; $l.Cursor = 'Hand'
        $side.Controls.Add($l); $stepLabels += $l
    }

    # top: copy-from
    $head = New-Object System.Windows.Forms.Panel; $head.Location = New-Object System.Drawing.Point(200, 0); $head.Size = New-Object System.Drawing.Size(680, 92)
    $form.Controls.Add($head)
    $hTitle = New-Object System.Windows.Forms.Label; $hTitle.Font = $FontTitle; $hTitle.Location = New-Object System.Drawing.Point(24, 14); $hTitle.AutoSize = $true
    $hText = New-Object System.Windows.Forms.Label; $hText.ForeColor = $Muted; $hText.Location = New-Object System.Drawing.Point(26, 50); $hText.Size = New-Object System.Drawing.Size(400, 36)
    $head.Controls.AddRange(@($hTitle, $hText))
    $src = $null
    if ($others.Count) {
        $cl = New-Object System.Windows.Forms.Label; $cl.Text = 'Same-as answers come from:'; $cl.ForeColor = $Muted; $cl.Font = $FontSmall
        $cl.Location = New-Object System.Drawing.Point(440, 18); $cl.AutoSize = $true
        $src = New-Object System.Windows.Forms.ComboBox; $src.DropDownStyle = 'DropDownList'; $src.Location = New-Object System.Drawing.Point(440, 38); $src.Width = 225
        foreach ($u in $others) { [void]$src.Items.Add($u['name']) }
        $src.SelectedIndex = 0
        $head.Controls.AddRange(@($cl, $src))
    }

    # pages
    $pages = @()
    $rows = @()
    for ($s = 0; $s -lt $Steps.Count; $s++) {
        $pg = New-Object System.Windows.Forms.Panel; $pg.Location = New-Object System.Drawing.Point(200, 92); $pg.Size = New-Object System.Drawing.Size(680, 494)
        $pg.AutoScroll = $true; $pg.Visible = $false
        $form.Controls.Add($pg); $pages += $pg
        $y = 6
        foreach ($q in ($Questions | Where-Object { $_.Step -eq $s })) {
            $lab = New-Object System.Windows.Forms.Label; $lab.Text = $q.Label + $(if ($q.Req) { ' *' } else { '' }); $lab.Font = $FontBold
            $lab.Location = New-Object System.Drawing.Point(26, $y); $lab.Size = New-Object System.Drawing.Size(450, 20)
            $pg.Controls.Add($lab); $y += 22
            $h = 26
            switch ($q.Kind) {
                'choice' {
                    $c = New-Object System.Windows.Forms.ComboBox; $c.DropDownStyle = 'DropDownList'
                    foreach ($o in $q.Opts) { [void]$c.Items.Add($o[0]) }
                }
                'multi' { $c = New-Object System.Windows.Forms.TextBox; $c.Multiline = $true; $c.ScrollBars = 'Vertical'; $h = $(if ($q.Key -eq 'facts.headline') { 44 } else { 92 }) }
                'date' { $c = New-Object System.Windows.Forms.DateTimePicker; $c.Format = 'Custom'; $c.CustomFormat = 'dd MMM yyyy'; $c.ShowCheckBox = $true; $c.Value = [datetime]'2000-01-01'; $c.Checked = $false }
                default { $c = New-Object System.Windows.Forms.TextBox }
            }
            $c.Location = New-Object System.Drawing.Point(28, $y); $c.Size = New-Object System.Drawing.Size(450, $h); $c.Font = $FontUI
            $pg.Controls.Add($c)
            $same = $null
            if ($others.Count) {
                $same = New-Object System.Windows.Forms.CheckBox; $same.Text = 'Same as ' + $others[0]['name']; $same.Font = $FontSmall; $same.ForeColor = $Muted
                $same.Location = New-Object System.Drawing.Point(490, ($y + 3)); $same.Size = New-Object System.Drawing.Size(175, 20)
                $pg.Controls.Add($same)
            }
            $y += $h + 2
            if ($q.Hint) {
                $hl = New-Object System.Windows.Forms.Label; $hl.Text = $q.Hint; $hl.ForeColor = $Muted; $hl.Font = $FontSmall
                $hl.Location = New-Object System.Drawing.Point(27, $y); $hl.Size = New-Object System.Drawing.Size(450, 17); $pg.Controls.Add($hl); $y += 18
            }
            $y += 12
            $rows += @{ Q = $q; C = $c; Same = $same }
        }
        if ($s -eq $Steps.Count - 1 -and $others.Count) {
            $copyBank = New-Object System.Windows.Forms.CheckBox; $copyBank.Name = 'copyBank'
            $copyBank.Text = 'Also copy the general saved answers from the user above (Yes/No answers and ones that point to profile fields - never their personal text)'
            $copyBank.Location = New-Object System.Drawing.Point(28, $y); $copyBank.Size = New-Object System.Drawing.Size(640, 36); $copyBank.Checked = (-not $editing)
            $pg.Controls.Add($copyBank); $script:copyBankBox = $copyBank
        }
    }

    # value get/set
    $setVal = {
        param($row, $val)
        $c = $row.C; $q = $row.Q
        switch ($q.Kind) {
            'choice' {
                $i = -1; for ($k = 0; $k -lt $q.Opts.Count; $k++) { if ([string]$q.Opts[$k][1] -eq [string]$val) { $i = $k } }
                if ($i -lt 0 -and $val -and $q.Opts.Count) { $i = 0 }
                $c.SelectedIndex = $i
            }
            'date' { if ($val) { $c.Value = [datetime]::ParseExact($val, 'yyyy-MM-dd', $null); $c.Checked = $true } else { $c.Checked = $false } }
            default { $c.Text = ([string]$val) -replace "`r?`n", "`r`n" }
        }
    }
    $getVal = {
        param($row)
        $c = $row.C; $q = $row.Q
        switch ($q.Kind) {
            'choice' { if ($c.SelectedIndex -ge 0) { return [string]$q.Opts[$c.SelectedIndex][1] }; return '' }
            'date' { if ($c.Checked) { return $c.Value.ToString('yyyy-MM-dd') }; return '' }
            default { return $c.Text.Trim() }
        }
    }
    $srcProfile = { if ($src) { return $others[$src.SelectedIndex] }; return $null }
    $applySame = {
        param($row)
        if (-not $row.Same) { return }
        $row.C.Enabled = -not $row.Same.Checked
        if ($row.Same.Checked) { & $setVal $row (Get-FieldValue (& $srcProfile) $row.Q) }
    }

    # initial values
    foreach ($r in $rows) {
        & $setVal $r (Get-FieldValue $editing $r.Q)
        if ($r.Same) {
            $r.Same.Add_CheckedChanged({ param($sender, $e) foreach ($x in $rows) { if ($x.Same -eq $sender) { & $applySame $x } } })
            if (-not $editing -and $r.Q.Generic) { $r.Same.Checked = $true }
        }
    }
    if ($src) {
        $src.Add_SelectedIndexChanged({
                $n = $others[$src.SelectedIndex]['name']
                foreach ($x in $rows) { if ($x.Same) { $x.Same.Text = 'Same as ' + $n; & $applySame $x } }
            })
    }

    # footer
    $foot = New-Object System.Windows.Forms.Panel; $foot.Location = New-Object System.Drawing.Point(200, 588); $foot.Size = New-Object System.Drawing.Size(680, 56)
    $form.Controls.Add($foot)
    $bBack = New-Button 'Back' 330 10 100; $bNext = New-Button 'Next' 438 10 100 $true; $bSave = New-Button 'Save user' 546 10 120 $true
    $bCancel = New-Button 'Cancel' 24 10 100
    $foot.Controls.AddRange(@($bCancel, $bBack, $bNext, $bSave))
    $state = @{ Step = 0; Result = $null }
    $show = {
        param($i)
        $state.Step = $i
        for ($k = 0; $k -lt $pages.Count; $k++) {
            $pages[$k].Visible = ($k -eq $i)
            $stepLabels[$k].Font = $(if ($k -eq $i) { $FontBold } else { $FontUI })
            $stepLabels[$k].ForeColor = $(if ($k -eq $i) { $Accent } else { $Muted })
        }
        $hTitle.Text = $Steps[$i].Title; $hText.Text = $Steps[$i].Text
        $bBack.Enabled = ($i -gt 0); $bNext.Visible = ($i -lt $pages.Count - 1)
        $bSave.Visible = ($i -eq $pages.Count - 1) -or [bool]$editing
    }
    foreach ($l in $stepLabels) { $l.Add_Click({ param($sender, $e) & $show ([int]$sender.Tag) }) }
    $bBack.Add_Click({ & $show ($state.Step - 1) })
    $bNext.Add_Click({ & $show ($state.Step + 1) })
    $bCancel.Add_Click({ $form.Close() })
    $bSave.Add_Click({
            $vals = @{}
            foreach ($r in $rows) { $vals[$r.Q.Key] = & $getVal $r }
            foreach ($r in $rows) {
                if ($r.Q.Req -and -not $vals[$r.Q.Key]) { & $show $r.Q.Step; $r.C.Focus(); Show-Msg ('Please fill in: ' + $r.Q.Label) 'Warning' | Out-Null; return }
            }
            foreach ($k in 'facts.years', 'facts.notice_days', 'facts.current_ctc', 'facts.expected_ctc', 'facts.expected_monthly', 'settings.maxJobsPerRun', 'settings.dailyCap') {
                if ($vals[$k] -and $vals[$k] -notmatch '^\d+(\.\d+)?$') { $r = $rows | Where-Object { $_.Q.Key -eq $k }; & $show $r.Q.Step; Show-Msg ($r.Q.Label + ': numbers only, no commas') 'Warning' | Out-Null; return }
            }
            $state.Result = @{ Vals = $vals; Copy = ($script:copyBankBox -and $script:copyBankBox.Checked); From = (& $srcProfile) }
            $form.Close()
        })
    & $show 0
    [void]$form.ShowDialog()
    return $state.Result
}

function Save-FromWizard($result, $editing, $users) {
    $v = $result.Vals
    if ($editing) { $p = $editing } else {
        $p = New-Dict; $p['bank'] = New-Dict; $p['concepts'] = @()
        $p['created'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
    }
    foreach ($k in $v.Keys) {
        $val = $v[$k]
        if ($k -like 'filters.*') { $val = Regex-FromWords $val }
        elseif ($k -eq 'facts.dob') {
            $d = New-Dict
            if ($val) { $dt = [datetime]::ParseExact($val, 'yyyy-MM-dd', $null); $d['y'] = $dt.Year; $d['m'] = $dt.Month; $d['d'] = $dt.Day } else { $d['y'] = 0; $d['m'] = 0; $d['d'] = 0 }
            $val = $d
        }
        elseif ($k -eq 'settings.maxJobsPerRun' -or $k -eq 'settings.dailyCap') { $val = [int]$(if ($val) { $val } else { 20 }) }
        Set-Path $p $k $val
    }
    if (-not (Get-Path $p 'facts.expected_monthly') -and (Get-Path $p 'facts.expected_ctc')) { Set-Path $p 'facts.expected_monthly' ([string][math]::Round([double](Get-Path $p 'facts.expected_ctc') / 12)) }
    if (-not (Get-Path $p 'filters.include') -and $p.ContainsKey('filters')) { [void]$p['filters'].Remove('include') }
    if (-not $p.ContainsKey('bank') -or -not ($p['bank'] -is [System.Collections.IDictionary])) { $p['bank'] = New-Dict }
    Set-Path $p 'settings.search.sort' 'DD'
    $fn = Get-Path $p 'facts.first_name'; $ln = Get-Path $p 'facts.last_name'
    Set-Path $p 'facts.name' (($fn + ' ' + $ln).Trim())
    $p['name'] = Get-Path $p 'facts.name'
    if (-not $editing) { $p['id'] = New-UserId $p['name'] $users }
    if ($result.Copy -and $result.From) {
        $fb = $result.From['bank']; $n = 0
        if ($fb -is [System.Collections.IDictionary]) {
            foreach ($k in @($fb.Keys)) {
                $a = [string]$fb[$k]
                if (($a -match '^@' -or $a -match '^(Yes|No)$') -and -not $p['bank'].ContainsKey($k)) { $p['bank'][$k] = $fb[$k]; $n++ }
            }
        }
    }
    $p['updated'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fff')
    Write-JsonFile (Get-ProfileFile $p['id']) $p
    return $p
}

# ---------------- main window ----------------
$main = New-Object System.Windows.Forms.Form
$main.Text = 'Easy Apply Copilot - users'; $main.Size = New-Object System.Drawing.Size(860, 520); $main.StartPosition = 'CenterScreen'
$main.Font = $FontUI; $main.BackColor = [System.Drawing.Color]::White; $main.MinimumSize = New-Object System.Drawing.Size(760, 420)

$title = New-Object System.Windows.Forms.Label; $title.Text = 'Who is applying?'; $title.Font = $FontTitle; $title.Location = New-Object System.Drawing.Point(22, 16); $title.AutoSize = $true
$sub = New-Object System.Windows.Forms.Label; $sub.ForeColor = $Muted; $sub.Location = New-Object System.Drawing.Point(24, 52); $sub.Size = New-Object System.Drawing.Size(640, 20)
$sub.Text = 'Each person has their own answers. Runs apply as the user marked "Active".'
$main.Controls.AddRange(@($title, $sub))

$lv = New-Object System.Windows.Forms.ListView
$lv.View = 'Details'; $lv.FullRowSelect = $true; $lv.MultiSelect = $false; $lv.HideSelection = $false; $lv.GridLines = $false
$lv.Location = New-Object System.Drawing.Point(24, 84); $lv.Size = New-Object System.Drawing.Size(640, 330); $lv.Anchor = 'Top,Left,Right,Bottom'
foreach ($c in @(@('', 60), @('Name', 150), @('Email', 170), @('Looking for', 140), @('Location', 90), @('Added', 90))) { [void]$lv.Columns.Add($c[0], $c[1]) }
$main.Controls.Add($lv)

$bNew = New-Button 'New user' 684 84 140 $true
$bEdit = New-Button 'Edit' 684 124 140
$bUse = New-Button 'Apply as this user' 684 164 140
$bDel = New-Button 'Delete' 684 230 140
$bFolder = New-Button 'Open profiles folder' 684 382 140
foreach ($b in @($bNew, $bEdit, $bUse, $bDel, $bFolder)) { $b.Anchor = 'Top,Right' }
$bFolder.Anchor = 'Bottom,Right'
$main.Controls.AddRange(@($bNew, $bEdit, $bUse, $bDel, $bFolder))

$foot = New-Object System.Windows.Forms.Label; $foot.ForeColor = $Muted; $foot.Font = $FontSmall
$foot.Location = New-Object System.Drawing.Point(24, 424); $foot.Size = New-Object System.Drawing.Size(800, 36); $foot.Anchor = 'Left,Right,Bottom'
$main.Controls.Add($foot)

$script:Users = @()
function Refresh-List($selectId = $null) {
    $script:Users = Get-Users
    $ix = Get-Index
    $lv.BeginUpdate(); $lv.Items.Clear()
    foreach ($u in $script:Users) {
        $isActive = ($u['id'] -eq $ix['active'])
        $it = New-Object System.Windows.Forms.ListViewItem($(if ($isActive) { 'Active' } else { '' }))
        [void]$it.SubItems.Add([string]$u['name'])
        [void]$it.SubItems.Add([string](Get-Path $u 'facts.email'))
        [void]$it.SubItems.Add([string](Get-Path $u 'settings.search.keywords'))
        [void]$it.SubItems.Add([string](Get-Path $u 'settings.search.location'))
        [void]$it.SubItems.Add(([string]$u['created']).Split('T')[0])
        $it.Tag = $u['id']
        if ($isActive) { $it.Font = $FontBold; $it.ForeColor = $Accent }
        [void]$lv.Items.Add($it)
        if (($selectId -and $u['id'] -eq $selectId) -or (-not $selectId -and $isActive)) { $it.Selected = $true }
    }
    $lv.EndUpdate()
    $act = $script:Users | Where-Object { $_['id'] -eq $ix['active'] } | Select-Object -First 1
    if (-not $script:Users.Count) { $foot.Text = 'No users yet. Click "New user" to set up the first one.' }
    elseif ($act) { $foot.Text = 'Applying as ' + $act['name'] + '. After switching users, reload the LinkedIn tab and the control panel.' }
    else { $foot.Text = 'Nobody is active - pick a user and click "Apply as this user".' }
    Update-Buttons
}
function Selected-User {
    if ($lv.SelectedItems.Count -eq 0) { return $null }
    $id = $lv.SelectedItems[0].Tag
    return ($script:Users | Where-Object { $_['id'] -eq $id } | Select-Object -First 1)
}
function Update-Buttons { $has = ($lv.SelectedItems.Count -gt 0); $bEdit.Enabled = $has; $bUse.Enabled = $has; $bDel.Enabled = $has }
function Set-Active($id) { Save-Index $script:Users $id }

$lv.Add_SelectedIndexChanged({ Update-Buttons })
$lv.Add_DoubleClick({ $bEdit.PerformClick() })
$bNew.Add_Click({
        $r = Show-Wizard $null $script:Users
        if (-not $r) { return }
        $p = Save-FromWizard $r $null $script:Users
        $all = @($script:Users) + , $p
        $ix = Get-Index
        $active = $(if ($ix['active'] -and @($all | Where-Object { $_['id'] -eq $ix['active'] }).Count) { $ix['active'] } else { $p['id'] })
        Save-Index $all $active
        if ($active -ne $p['id']) {
            if ((Show-Msg ($p['name'] + ' was added. Apply as ' + $p['name'] + ' now?') 'Question' 'YesNo') -eq 'Yes') { Save-Index $all $p['id'] }
        }
        Refresh-List $p['id']
    })
$bEdit.Add_Click({
        $u = Selected-User; if (-not $u) { return }
        $r = Show-Wizard $u $script:Users
        if (-not $r) { return }
        $p = Save-FromWizard $r $u $script:Users
        $ix = Get-Index; Save-Index $script:Users $ix['active']
        Refresh-List $p['id']
    })
$bUse.Add_Click({
        $u = Selected-User; if (-not $u) { return }
        Set-Active $u['id']; Refresh-List $u['id']
        Show-Msg ('Runs now apply as ' + $u['name'] + '.' + "`n`n" + 'Reload the LinkedIn tab (and the control panel if it is open). Make sure Chrome is signed in to ' + $u['name'] + "'s LinkedIn account.") | Out-Null
    })
$bDel.Add_Click({
        $u = Selected-User; if (-not $u) { return }
        if ((Show-Msg ('Delete ' + $u['name'] + ' and all of their saved answers?' + "`n`nThis cannot be undone.") 'Warning' 'YesNo') -ne 'Yes') { return }
        Remove-Item -LiteralPath (Get-ProfileFile $u['id']) -Force
        $rest = @($script:Users | Where-Object { $_['id'] -ne $u['id'] })
        $ix = Get-Index
        $active = $(if ($ix['active'] -eq $u['id']) { if ($rest.Count) { $rest[0]['id'] } else { $null } } else { $ix['active'] })
        $script:Users = $rest; Save-Index $rest $active
        Refresh-List
    })
$bFolder.Add_Click({ if (-not (Test-Path $ProfDir)) { New-Item -ItemType Directory -Path $ProfDir | Out-Null }; Start-Process explorer.exe $ProfDir })

try {
    Refresh-List
    if (-not $script:Users.Count) { $main.Add_Shown({ $bNew.PerformClick() }) }
    [void]$main.ShowDialog()
}
catch {
    $msg = $_.Exception.Message + "`n" + $_.InvocationInfo.PositionMessage
    try { [System.IO.File]::WriteAllText((Join-Path $Root 'logs\onboard-error.log'), $msg) } catch {}
    Show-Msg ("Onboarding hit an error:`n`n" + $msg) 'Error' | Out-Null
}
