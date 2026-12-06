# Easy Apply Copilot - hands (real mouse + keyboard)
# The brain (inside the LinkedIn tab) puts one command at a time into the tab title:
#   LEA#<id>#{"id":..,"op":"click|move|type|key","x":..,"y":..,"text":..,"iw":..,"ih":..,"dpr":..}
# This script watches Chrome's window title, converts the page point to a screen point and performs
# the action with smooth, human-like movement. The brain confirms each action by seeing the real
# (trusted) event arrive in the page, so no reply channel is needed.
#
# Run:   powershell -ExecutionPolicy Bypass -File .\hands\hands.ps1
#        add -DryRun to move the mouse without clicking or typing
# STOP:  push the mouse into the TOP-LEFT corner of the screen (the brain is told to stop too),
#        or press the Pause key while Chrome is focused, or close this window.

param(
    [switch]$DryRun,
    [string]$LogFile = (Join-Path (Split-Path $PSScriptRoot -Parent) 'logs\hands.log')
)
$ErrorActionPreference = 'Stop'

if (-not ('LeaNative' -as [type])) {
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Threading;

public struct LRect { public int Left; public int Top; public int Right; public int Bottom; }
public struct LPoint { public int X; public int Y; }

[StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }

public static class LeaNative {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out LRect r);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out LPoint p);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint p);

    public static IntPtr FoundWindow; public static string FoundTitle;

    // Top-level Chrome/Edge window whose title carries a LEA command.
    public static bool FindLeaWindow() {
        FoundWindow = IntPtr.Zero; FoundTitle = null;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            if (!IsWindowVisible(h)) return true;
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            if (c.ToString() != "Chrome_WidgetWin_1") return true;
            var t = new StringBuilder(8192); GetWindowText(h, t, 8192);
            string s = t.ToString();
            if (s.StartsWith("LEA#")) { FoundWindow = h; FoundTitle = s; return false; }
            return true;
        }, IntPtr.Zero);
        return FoundWindow != IntPtr.Zero;
    }

    // Page area (render widget) whose size is closest to the size the page reported.
    public static LRect FindViewport(IntPtr top, int wantW, int wantH) {
        LRect best = new LRect(); long bestScore = long.MaxValue;
        EnumChildWindows(top, delegate (IntPtr h, IntPtr l) {
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            if (c.ToString() != "Chrome_RenderWidgetHostHWND") return true;
            LRect r; GetWindowRect(h, out r);
            int w = r.Right - r.Left, hh = r.Bottom - r.Top;
            if (w < 50 || hh < 50) return true;
            long score = Math.Abs(w - wantW) + Math.Abs(hh - wantH);
            if (score < bestScore) { bestScore = score; best = r; }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    static INPUT Key(ushort vk, ushort scan, uint flags) {
        INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i;
    }
    static void Send(params INPUT[] a) { SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))); }
    public static void VkDown(ushort vk) { Send(Key(vk, 0, 0)); }
    public static void VkUp(ushort vk) { Send(Key(vk, 0, 2)); }
    public static void Char(char ch) { Send(Key(0, ch, 4), Key(0, ch, 4 | 2)); }   // KEYEVENTF_UNICODE
    public static void MouseDown() { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = 0x0002; Send(i); }
    public static void MouseUp() { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = 0x0004; Send(i); }
    // Smooth human-like move done natively (precise timing): cubic Bezier bent to one side,
    // easeInOutCubic speed profile, sub-pixel jitter, optional small overshoot + correction.
    // Returns 0 ok, 1 = cursor pushed to the top-left corner, 2 = the user moved the mouse.
    public static int MoveHuman(double tx, double ty, int durMs, int seed) {
        Random r = new Random(seed);
        LPoint p; GetCursorPos(out p); double sx = p.X, sy = p.Y;
        double dx = tx - sx, dy = ty - sy, dist = Math.Sqrt(dx * dx + dy * dy);
        if (dist < 2) { SetCursorPos((int)sx + 3, (int)sy + 2); Thread.Sleep(25); SetCursorPos((int)Math.Round(tx), (int)Math.Round(ty)); return 0; }
        bool over = dist > 120 && r.NextDouble() < 0.18;
        double ex = tx, ey = ty;
        if (over) { double k = (4 + r.NextDouble() * 6) / dist; ex = tx + dx * k; ey = ty + dy * k; }
        double nx = -dy / dist, ny = dx / dist;
        double bend = (0.06 + r.NextDouble() * 0.16) * dist * (r.NextDouble() < 0.5 ? -1 : 1);
        double a1 = 0.2 + r.NextDouble() * 0.15, a2 = 0.65 + r.NextDouble() * 0.2, b2 = 0.3 + r.NextDouble() * 0.5;
        double c1x = sx + dx * a1 + nx * bend, c1y = sy + dy * a1 + ny * bend;
        double c2x = sx + dx * a2 + nx * bend * b2, c2y = sy + dy * a2 + ny * bend * b2;
        int steps = Math.Max(14, durMs / 7);
        Stopwatch sw = Stopwatch.StartNew(); int lx = (int)sx, ly = (int)sy;
        for (int i = 1; i <= steps; i++) {
            double u = (double)i / steps;
            double t = u < 0.5 ? 4 * u * u * u : 1 - Math.Pow(-2 * u + 2, 3) / 2, a = 1 - t;
            double x = a * a * a * sx + 3 * a * a * t * c1x + 3 * a * t * t * c2x + t * t * t * ex;
            double y = a * a * a * sy + 3 * a * a * t * c1y + 3 * a * t * t * c2y + t * t * t * ey;
            if (i < steps) { x += r.NextDouble() * 1.2 - 0.6; y += r.NextDouble() * 1.2 - 0.6; }
            LPoint c; GetCursorPos(out c);
            if (c.X <= 2 && c.Y <= 2) return 1;
            if (Math.Abs(c.X - lx) > 40 || Math.Abs(c.Y - ly) > 40) return 2;
            lx = (int)Math.Round(x); ly = (int)Math.Round(y); SetCursorPos(lx, ly);
            long due = (long)(durMs * u); while (sw.ElapsedMilliseconds < due) Thread.Sleep(1);
        }
        if (over) {
            Thread.Sleep(60 + r.Next(90));
            int n = 6 + r.Next(5); LPoint c0; GetCursorPos(out c0);
            for (int i = 1; i <= n; i++) { double t = (double)i / n; SetCursorPos((int)Math.Round(c0.X + (tx - c0.X) * t), (int)Math.Round(c0.Y + (ty - c0.Y) * t)); Thread.Sleep(9 + r.Next(8)); }
        }
        return 0;
    }
    public static void Wheel(int delta) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = 0x0800; i.u.mi.mouseData = (uint)delta; Send(i); }
}
"@
}

try { [LeaNative]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { [LeaNative]::SetProcessDPIAware() | Out-Null }
[LeaNative]::timeBeginPeriod(1) | Out-Null
Add-Type -AssemblyName Microsoft.VisualBasic, System.Windows.Forms

$logDir = Split-Path $LogFile -Parent
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory $logDir | Out-Null }
function Log([string]$msg, [string]$color = 'Gray') {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $msg
    Write-Host $line -ForegroundColor $color
    try { Add-Content -Path $LogFile -Value $line -Encoding utf8 } catch {}
}

$rand = New-Object System.Random
function Rnd([double]$a, [double]$b) { return $a + $rand.NextDouble() * ($b - $a) }
function Nap([double]$ms) { [System.Threading.Thread]::Sleep([int][Math]::Max(1, $ms)) }
function Cursor { $p = New-Object LPoint; [LeaNative]::GetCursorPos([ref]$p) | Out-Null; return $p }

$script:lastSet = $null
function Test-Abort {
    $p = Cursor
    if ($p.X -le 2 -and $p.Y -le 2) { return 'corner' }
    if ($script:lastSet -and ([Math]::Abs($p.X - $script:lastSet[0]) -gt 40 -or [Math]::Abs($p.Y - $script:lastSet[1]) -gt 40)) { return 'user-moved' }
    return $null
}

# --- smooth, human-like mouse movement -----------------------------------------
# Cubic Bezier from the current position with two random control points bent to one side,
# ease-in-out timing (fast in the middle, slow at both ends), sub-pixel jitter, and an
# occasional small overshoot that is then corrected - roughly what a hand on a mouse does.
function Move-Human([double]$tx, [double]$ty) {
    $p = Cursor; $dist = [Math]::Sqrt(($tx - $p.X) * ($tx - $p.X) + ($ty - $p.Y) * ($ty - $p.Y))
    # duration grows with distance (Fitts-like), with randomness: ~180 ms for short hops, up to ~750 ms
    $dur = [int][Math]::Min(750, [Math]::Max(180, 150 + 75 * [Math]::Log($dist / 10 + 1, 2) + (Rnd -30 90)))
    $code = [LeaNative]::MoveHuman($tx, $ty, $dur, $rand.Next())
    $script:lastSet = @([int]$tx, [int]$ty)
    switch ($code) { 1 { return 'corner' } 2 { return 'user-moved' } default { return $true } }
}

function Click-Human {
    Nap (Rnd 50 140)                                          # settle before pressing
    if ($DryRun) { return }
    [LeaNative]::MouseDown(); Nap (Rnd 55 135); [LeaNative]::MouseUp()
}

function Type-Human([string]$text, [bool]$selectAll) {
    if ($DryRun) { return }
    if ($selectAll) { [LeaNative]::VkDown(0x11); Nap (Rnd 30 70); [LeaNative]::VkDown(0x41); Nap (Rnd 30 60); [LeaNative]::VkUp(0x41); Nap (Rnd 20 50); [LeaNative]::VkUp(0x11); Nap (Rnd 120 260) }
    foreach ($ch in $text.ToCharArray()) {
        if ('corner' -eq (Test-Abort)) { return 'corner' }
        if ($ch -eq "`n") { [LeaNative]::VkDown(0x0D); [LeaNative]::VkUp(0x0D) } else { [LeaNative]::Char($ch) }
        $d = Rnd 45 140
        if ($ch -eq ' ' -or $ch -eq ',' -or $ch -eq '.') { $d += Rnd 20 90 }
        if ($rand.NextDouble() -lt 0.04) { $d += Rnd 180 450 }    # brief hesitation
        Nap $d
    }
    return $true
}

$vk = @{ enter = 0x0D; tab = 0x09; escape = 0x1B; esc = 0x1B; space = 0x20; backspace = 0x08; down = 0x28; up = 0x26; left = 0x25; right = 0x27; pause = 0x13; home = 0x24; end = 0x23 }
function Press([string]$name) {
    if ($DryRun) { return }
    $code = $vk[$name.ToLower()]; if (-not $code) { Log "unknown key '$name'" 'Yellow'; return }
    [LeaNative]::VkDown([uint16]$code); Nap (Rnd 40 110); [LeaNative]::VkUp([uint16]$code)
}

function Ensure-Foreground($hwnd) {
    if ([LeaNative]::GetForegroundWindow() -eq $hwnd) { return $true }
    if ([LeaNative]::IsIconic($hwnd)) { [LeaNative]::ShowWindow($hwnd, 9) | Out-Null }
    [LeaNative]::VkDown(0x12); [LeaNative]::VkUp(0x12)     # ALT tap lets SetForegroundWindow succeed
    [LeaNative]::SetForegroundWindow($hwnd) | Out-Null; Nap 250
    return ([LeaNative]::GetForegroundWindow() -eq $hwnd)
}

function Stop-All([string]$why) {
    Log "STOP ($why) - telling the brain to stop" 'Yellow'
    if ([LeaNative]::FindLeaWindow() -or $script:lastHwnd) {
        $h = if ([LeaNative]::FoundWindow -ne [IntPtr]::Zero) { [LeaNative]::FoundWindow } else { $script:lastHwnd }
        if (Ensure-Foreground $h) { Press 'pause' }
    }
    exit 2
}

# --- main loop -------------------------------------------------------------------
Log ("hands started{0}. Waiting for commands from the brain... (stop: mouse to top-left corner)" -f $(if ($DryRun) { ' [DRY RUN]' } else { '' })) 'Green'
$lastId = -1; $lastSid = ''; $script:lastHwnd = $null; $idle = 0
while ($true) {
    $script:lastSet = $null
    $p = Cursor; if ($p.X -le 2 -and $p.Y -le 2) { Stop-All 'corner' }
    if (-not [LeaNative]::FindLeaWindow()) { Nap 50; $idle++; continue }
    $title = [LeaNative]::FoundTitle; $hwnd = [LeaNative]::FoundWindow; $script:lastHwnd = $hwnd
    $i0 = $title.IndexOf('{'); $i1 = $title.LastIndexOf('}')
    if ($i0 -lt 0 -or $i1 -le $i0) { Nap 100; continue }
    try { $cmd = $title.Substring($i0, $i1 - $i0 + 1) | ConvertFrom-Json } catch { Nap 100; continue }
    if ($cmd.sid -ne $lastSid) { $lastSid = $cmd.sid; $lastId = -1 }      # page (re)loaded -> new id sequence
    if ($cmd.id -le $lastId) { Nap 40; continue }                         # stale or repeated title -> never replay
    $lastId = $cmd.id
    $t0 = Get-Date
    try {
        if (-not (Ensure-Foreground $hwnd)) { Log "#$($cmd.id) could not focus the browser window" 'Yellow' }
        $dpr = [double]$cmd.dpr; if (-not $dpr) { $dpr = 1 }
        $vr = [LeaNative]::FindViewport($hwnd, [int]($cmd.iw * $dpr), [int]($cmd.ih * $dpr))
        $wr = New-Object LRect; [LeaNative]::GetWindowRect($hwnd, [ref]$wr) | Out-Null
        if (($vr.Right - $vr.Left) -lt 50) {
            # no page widget found: estimate the page area from the window (page sits at the bottom-left of the window)
            $vr = New-Object LRect
            $vr.Left = $wr.Left + 8; $vr.Bottom = $wr.Bottom - 8
            $vr.Right = $vr.Left + [int]($cmd.iw * $dpr); $vr.Top = $vr.Bottom - [int]($cmd.ih * $dpr)
            Log "#$($cmd.id) page area estimated from window rect" 'Yellow'
        }
        $scale = if ($cmd.iw) { ($vr.Right - $vr.Left) / [double]$cmd.iw } else { $dpr }
        if ($cmd.op -eq 'move' -or $cmd.op -eq 'click' -or $cmd.op -eq 'wheel') {
            $px = $vr.Left + $cmd.x * $scale; $py = $vr.Top + $cmd.y * $scale
            if ($px -lt $wr.Left + 4 -or $px -gt $wr.Right - 4 -or $py -lt $wr.Top + 4 -or $py -gt $wr.Bottom - 4 -or $px -lt 10 -or $py -lt 10) {
                Log ("#{0} refused: target ({1},{2}) is outside the browser window {3},{4}-{5},{6}" -f $cmd.id, [int]$px, [int]$py, $wr.Left, $wr.Top, $wr.Right, $wr.Bottom) 'Red'
                continue
            }
        }
        $res = $true
        switch ($cmd.op) {
            'move'  { $res = Move-Human ($vr.Left + $cmd.x * $scale) ($vr.Top + $cmd.y * $scale) }
            'click' { $res = Move-Human ($vr.Left + $cmd.x * $scale) ($vr.Top + $cmd.y * $scale); if ($res -is [bool] -and $res) { Click-Human } }
            'type'  { $res = Type-Human ([string]$cmd.text) ([bool]$cmd.selectAll) }
            'key'   { Press ([string]$cmd.key) }
            'keys'  { foreach ($k in $cmd.keys) { Press ([string]$k); Nap (Rnd 90 220) } }
            'paste' {
                if (-not $DryRun) {
                    [System.Windows.Forms.Clipboard]::SetText([string]$cmd.text)
                    if ($cmd.selectAll) { [LeaNative]::VkDown(0x11); Nap (Rnd 30 70); [LeaNative]::VkDown(0x41); Nap (Rnd 30 60); [LeaNative]::VkUp(0x41); Nap (Rnd 20 50); [LeaNative]::VkUp(0x11); Nap (Rnd 150 300) }
                    [LeaNative]::VkDown(0x11); Nap (Rnd 30 70); [LeaNative]::VkDown(0x56); Nap (Rnd 30 60); [LeaNative]::VkUp(0x56); Nap (Rnd 20 50); [LeaNative]::VkUp(0x11)
                }
            }
            'wheel' {
                $res = Move-Human ($vr.Left + $cmd.x * $scale) ($vr.Top + $cmd.y * $scale)
                if ($res -is [bool] -and $res -and -not $DryRun) {
                    $n = [int]$cmd.notches; $dir = if ($n -gt 0) { -120 } else { 120 }      # negative = scroll down
                    for ($k = 0; $k -lt [Math]::Abs($n); $k++) { [LeaNative]::Wheel($dir); Nap (Rnd 45 130) }
                }
            }
            default { Log "#$($cmd.id) unknown op '$($cmd.op)'" 'Yellow' }
        }
        if ('corner' -eq $res) { Stop-All 'corner' }
        if ('user-moved' -eq $res) { Log "#$($cmd.id) $($cmd.op) cancelled - you moved the mouse (brain will retry or fall back)" 'Yellow'; continue }
        $ms = [int]((Get-Date) - $t0).TotalMilliseconds
        $what = switch ($cmd.op) { 'paste' { 'paste ' + ([string]$cmd.text).Length + ' chars' } 'type' { '"' + ([string]$cmd.text).Substring(0, [Math]::Min(30, ([string]$cmd.text).Length)) + '"' } 'key' { $cmd.key } 'keys' { ($cmd.keys -join ',') } 'wheel' { "$($cmd.notches) notches at ($($cmd.x),$($cmd.y))" } default { "($($cmd.x),$($cmd.y)) -> screen ($([int]($vr.Left + $cmd.x * $scale)),$([int]($vr.Top + $cmd.y * $scale)))" } }
        Log ("#{0} {1} {2}  {3}ms" -f $cmd.id, $cmd.op, $what, $ms)
    } catch {
        Log "#$($cmd.id) error: $($_.Exception.Message)" 'Red'
    }
}
