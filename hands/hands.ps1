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
    [switch]$NoPanel,
    [string]$LogFile = (Join-Path (Split-Path $PSScriptRoot -Parent) 'logs\hands.log')
)
$ErrorActionPreference = 'Stop'

# If anything fails at start-up, show the error instead of the window silently closing.
trap {
    $msg = "The hands stopped with an error:`r`n`r`n$($_.Exception.Message)`r`n`r`n$($_.InvocationInfo.PositionMessage)"
    try { $ed = Join-Path (Split-Path $PSScriptRoot -Parent) 'logs'; New-Item -ItemType Directory -Force $ed | Out-Null; Add-Content (Join-Path $ed 'hands-error.log') ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), ($msg -replace "`r`n", ' | ')) } catch {}
    Write-Host $msg -ForegroundColor Red
    try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($msg, 'Easy Apply Copilot - hands error', 'OK', 'Error') | Out-Null } catch {}
    exit 1
}

# Only one copy of the hands may run - two copies fight over the mouse.
# A copy that was closed with the X leaves an "abandoned" lock behind; that is fine, we take it over.
$appDir = Join-Path $env:APPDATA 'EasyApplyCopilot'; New-Item -ItemType Directory -Force $appDir | Out-Null
$pidFile = Join-Path $appDir 'hands.pid'
$script:mutex = New-Object System.Threading.Mutex($false, 'Local\EasyApplyCopilotHands')
$got = $false
try { $got = $script:mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $got = $true }
if (-not $got) {
    # Already running: just open its control panel again (start.bat twice = reopen the panel).
    try {
        $appInfo = Get-Content -Raw (Join-Path (Split-Path $PSScriptRoot -Parent) 'extension\profiles\app.json') | ConvertFrom-Json
        $u = "http://localhost:$($appInfo.port)/"
        $ch = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($ch) { Start-Process $ch "--app=$u" } else { Start-Process $u }
        Write-Host 'Easy Apply Copilot is already running - opened its control panel.' -ForegroundColor Yellow
        exit 0
    } catch {}
    $other = $null
    try { $other = Get-Process -Id ([int](Get-Content $pidFile -ErrorAction Stop | Select-Object -First 1)) -ErrorAction Stop } catch {}
    Add-Type -AssemblyName System.Windows.Forms
    $since = if ($other) { " (process $($other.Id), running since $($other.StartTime.ToString('HH:mm:ss')))" } else { '' }
    $ans = [System.Windows.Forms.MessageBox]::Show("The hands are already running$since.`r`n`r`nYes = close that copy and start this one`r`nNo = keep the running copy and close this window", 'Easy Apply Copilot - hands already running', 'YesNo', 'Warning')
    if ("$ans" -ne 'Yes') { Write-Host 'Hands already running - this copy was not started.' -ForegroundColor Yellow; exit 3 }
    if ($other) { Stop-Process -Id $other.Id -Force -ErrorAction SilentlyContinue }
    try { $got = $script:mutex.WaitOne(8000) } catch [System.Threading.AbandonedMutexException] { $got = $true }
    if (-not $got) { [System.Windows.Forms.MessageBox]::Show('Could not stop the other copy of the hands. Close its window yourself and try again.', 'Easy Apply Copilot', 'OK', 'Error') | Out-Null; exit 3 }
}
Set-Content -Path $pidFile -Value $PID

if (-not ('LeaNative' -as [type])) {
Add-Type @"
#pragma warning disable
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
            if (StopHotkey() || Frozen) return 3;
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
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    public static bool CtrlAlt(int vk) { return (GetAsyncKeyState(0x11) & 0x8000) != 0 && (GetAsyncKeyState(0x12) & 0x8000) != 0 && (GetAsyncKeyState(vk) & 0x8000) != 0; }
    public static bool IslandHotkey() { return (GetAsyncKeyState(0x11) & 0x8000) != 0 && (GetAsyncKeyState(0x12) & 0x8000) != 0 && (GetAsyncKeyState(0x49) & 0x8000) != 0; }
    public static volatile bool Frozen;   // set by Ctrl+Alt+S / Exit: every movement and click stops at once
    public static bool StopHotkey() { return (GetAsyncKeyState(0x11) & 0x8000) != 0 && (GetAsyncKeyState(0x12) & 0x8000) != 0 && (GetAsyncKeyState(0x53) & 0x8000) != 0; }
    public static void Wheel(int delta) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = 0x0800; i.u.mi.mouseData = (uint)delta; Send(i); }
}
"@
}

if (-not ('LeaIsland' -as [type])) {
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing @"
#pragma warning disable
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;

// Soft two-note chime (E5 -> B5, gentle attack, long fade, low volume) built in memory - no harsh beep.
public static class LeaSound {
    static System.Media.SoundPlayer sp;
    static byte[] Build() {
        int rate = 44100, n = (int)(rate * 1.3); short[] s = new short[n];
        for (int i = 0; i < n; i++) {
            double t = (double)i / rate, v = 0;
            v += Math.Sin(2 * Math.PI * 659.25 * t) * Math.Exp(-t * 3.5) * Math.Min(1.0, t / 0.012);
            double t2 = t - 0.18; if (t2 > 0) v += 0.8 * Math.Sin(2 * Math.PI * 987.77 * t2) * Math.Exp(-t2 * 3.8) * Math.Min(1.0, t2 / 0.012);
            v += 0.15 * Math.Sin(2 * Math.PI * 1318.5 * t) * Math.Exp(-t * 6.0);     // a little shimmer
            s[i] = (short)(v * 0.16 * 32767);
        }
        System.IO.MemoryStream ms = new System.IO.MemoryStream(); System.IO.BinaryWriter w = new System.IO.BinaryWriter(ms);
        w.Write(new char[] { 'R', 'I', 'F', 'F' }); w.Write(36 + n * 2); w.Write(new char[] { 'W', 'A', 'V', 'E', 'f', 'm', 't', ' ' });
        w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(rate); w.Write(rate * 2); w.Write((short)2); w.Write((short)16);
        w.Write(new char[] { 'd', 'a', 't', 'a' }); w.Write(n * 2); foreach (short x in s) w.Write(x); w.Flush();
        return ms.ToArray();
    }
    public static void Play() {
        try { if (sp == null) { sp = new System.Media.SoundPlayer(new System.IO.MemoryStream(Build())); sp.Load(); } sp.Play(); } catch { }
    }
}

// "Dynamic island": always-on-top status bar. Own UI thread (smooth animation even while the hands
// are moving the mouse), never takes focus, mouse clicks pass through it.
public class LeaIsland : Form {
    [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int a, int b, int c, int d, int e, int f);
    static LeaIsland inst; static Thread th;
    class Dec { public string K, T, At; }

    const int W = 620, HEAD = 70, ROW = 25, ROWS = 4, PAD = 18, MW = 400, MH = 52, BTN = 22;
    bool mini = false; int hover = 0;            // hover: 1 = minimise button, 2 = close button
    static bool userClosed = false;
    int mode; string title = "Easy Apply Copilot", sub = "Hands ready", chip1 = "", chip2 = "", hint = "Ctrl+Alt+S";
    List<Dec> decs = new List<Dec>();
    float anim = 1f; DateTime animStart; System.Windows.Forms.Timer tm;
    string iconFont; Font fTitle, fSub, fRow, fIcon, fRowIcon, fChip, fKey, fMini1, fMini2, fMiniIcon, fBtn;

    public static void Start() {
        if (th != null) return;
        th = new Thread(delegate () { Application.EnableVisualStyles(); inst = new LeaIsland(); Application.Run(inst); });
        th.SetApartmentState(ApartmentState.STA); th.IsBackground = true; th.Start();
        for (int i = 0; i < 100 && (inst == null || !inst.IsHandleCreated); i++) Thread.Sleep(20);
    }
    public static void Post(int mode, string title, string sub, string chip1, string chip2, string hint, string[] k, string[] t, string[] at, int resumable) {
        LeaIsland f = inst; if (f == null || !f.IsHandleCreated) return;
        try { f.BeginInvoke((MethodInvoker)delegate () { f.resumable = resumable; f.Apply(mode, title, sub, chip1, chip2, hint, k, t, at); }); } catch { }
    }
    // button clicks on the island are picked up by the hands' main loop
    static string action = null; static readonly object actLock = new object();
    public static string TakeAction() { lock (actLock) { string a = action; action = null; return a; } }
    static void SetAction(string a) { lock (actLock) { action = a; } }
    public int resumable = 0;
    Rectangle BtnResume { get { return new Rectangle(W - PAD - BTN * 2 - 10 - 170, 38, 84, 24); } }
    Rectangle BtnExit { get { return new Rectangle(W - PAD - BTN * 2 - 10 - 80, 38, 80, 24); } }
    bool ShowRunButtons { get { return !mini && resumable > 0 && mode != 1 && mode != 2; } }

    static bool FontExists(string n) { using (Font f = new Font(n, 10f)) { return f.Name == n; } }
    public LeaIsland() {
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
        DoubleBuffered = true; Width = W; Height = HEAD + ROWS * ROW + 16; BackColor = Color.FromArgb(17, 18, 22); Opacity = 0.96;
        LoadPos();
        Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 30, 30));
        try { if (System.IO.File.Exists(StateFile) && System.IO.File.ReadAllText(StateFile).Trim() == "mini") { mini = true; Width = MW; Height = MH; Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 26, 26)); } } catch { }
        iconFont = FontExists("Segoe Fluent Icons") ? "Segoe Fluent Icons" : "Segoe MDL2 Assets";
        fTitle = new Font("Segoe UI Semibold", 11f); fSub = new Font("Segoe UI", 9f); fRow = new Font("Segoe UI", 9f);
        fIcon = new Font(iconFont, 15f); fRowIcon = new Font(iconFont, 9.5f); fChip = new Font("Segoe UI Semibold", 8.25f); fKey = new Font("Segoe UI Semibold", 8f);
        fMini1 = new Font("Segoe UI Semibold", 9.5f); fMini2 = new Font("Segoe UI", 8.25f); fMiniIcon = new Font(iconFont, 12f); fBtn = new Font(iconFont, 7.5f);
        tm = new System.Windows.Forms.Timer(); tm.Interval = 15;
        tm.Tick += delegate (object s, EventArgs e) {
            float p = (float)(DateTime.Now - animStart).TotalMilliseconds / 280f; anim = p >= 1f ? 1f : p; Invalidate(); if (p >= 1f) tm.Stop();
        };
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get {
        CreateParams cp = base.CreateParams; cp.ExStyle |= 0x08000000 | 0x00000080 | 0x00000008 | 0x00080000; return cp; } }

    // ----- dragging: drag anywhere on the island; double-click puts it back at the top centre -----
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    static bool pass = false;
    static string PosFile { get { return System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "EasyApplyCopilot", "island-pos.txt"); } }
    // While the hands click/scroll/type, the island lets the mouse pass through so it never blocks them.
    public static void Passthrough(bool on) {
        LeaIsland f = inst; if (f == null || !f.IsHandleCreated || pass == on) return; pass = on;
        try { f.BeginInvoke((MethodInvoker)delegate () { int ex = GetWindowLong(f.Handle, -20); SetWindowLong(f.Handle, -20, on ? (ex | 0x20) : (ex & ~0x20)); }); } catch { }
    }
    void DefaultPos() { Rectangle wa = Screen.PrimaryScreen.WorkingArea; Left = wa.Left + (wa.Width - W) / 2; Top = wa.Top + 8; }
    void LoadPos() {
        try {
            if (System.IO.File.Exists(PosFile)) {
                string[] p = System.IO.File.ReadAllText(PosFile).Split(',');
                int x = int.Parse(p[0]), y = int.Parse(p[1]);
                foreach (Screen s in Screen.AllScreens) if (s.WorkingArea.Contains(x + 40, y + 20)) { Left = x; Top = y; return; }
            }
        } catch { }
        DefaultPos();
    }
    void SavePos() { try { System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(PosFile)); System.IO.File.WriteAllText(PosFile, Left + "," + Top); } catch { } }
    Rectangle BtnMin { get { return mini ? new Rectangle(Width - 12 - BTN * 2 - 4, (MH - BTN) / 2, BTN, BTN) : new Rectangle(Width - 12 - BTN * 2 - 4, 8, BTN, BTN); } }
    Rectangle BtnClose { get { return mini ? new Rectangle(Width - 12 - BTN, (MH - BTN) / 2, BTN, BTN) : new Rectangle(Width - 12 - BTN, 8, BTN, BTN); } }
    static string StateFile { get { return System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "EasyApplyCopilot", "island-state.txt"); } }
    void SetMini(bool v) {
        mini = v; int keepRight = Left + Width;
        Width = v ? MW : W; Height = v ? MH : HEAD + ROWS * ROW + 16;
        Left = keepRight - Width;                                               // grow/shrink from the right edge, where the button is
        Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, v ? 26 : 30, v ? 26 : 30));
        try { System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(StateFile)); System.IO.File.WriteAllText(StateFile, v ? "mini" : "full"); } catch { }
        SavePos(); Invalidate();
    }
    public static void ShowIsland() {
        LeaIsland f = inst; if (f == null || !f.IsHandleCreated) return; userClosed = false;
        try { f.BeginInvoke((MethodInvoker)delegate () { if (!f.Visible) f.Show(); f.Invalidate(); }); } catch { }
    }
    protected override void OnMouseMove(MouseEventArgs e) { int hv = BtnMin.Contains(e.Location) ? 1 : BtnClose.Contains(e.Location) ? 2 : (ShowRunButtons && BtnResume.Contains(e.Location)) ? 3 : (ShowRunButtons && BtnExit.Contains(e.Location)) ? 4 : 0; if (hv != hover) { hover = hv; Invalidate(); } base.OnMouseMove(e); }
    protected override void OnMouseLeave(EventArgs e) { if (hover != 0) { hover = 0; Invalidate(); } base.OnMouseLeave(e); }
    protected override void OnMouseUp(MouseEventArgs e) {
        if (e.Button == MouseButtons.Left) {
            if (ShowRunButtons && BtnResume.Contains(e.Location)) SetAction("resume");
            else if (ShowRunButtons && BtnExit.Contains(e.Location)) SetAction("exit");
            else if (BtnMin.Contains(e.Location)) SetMini(!mini);
            else if (BtnClose.Contains(e.Location)) { userClosed = true; hover = 0; Hide(); }
        }
        base.OnMouseUp(e);
    }
    void DrawWinButtons(Graphics g) {
        string[] glyphs = { mini ? "\uE740" : "\uE921", "\uE8BB" }; Rectangle[] rs = { BtnMin, BtnClose };
        for (int i = 0; i < 2; i++) {
            if (hover == i + 1) using (GraphicsPath gp = Round(rs[i], 6)) using (SolidBrush b = new SolidBrush(i == 1 ? Color.FromArgb(200, 196, 43, 28) : Color.FromArgb(60, 255, 255, 255))) g.FillPath(b, gp);
            TextRenderer.DrawText(g, glyphs[i], fBtn, rs[i], hover == i + 1 ? Color.White : Color.FromArgb(150, 156, 168), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
        }
    }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x21) { m.Result = (IntPtr)3; return; }                    // WM_MOUSEACTIVATE -> don't take focus
        if (m.Msg == 0x84) {                                                    // drag from anywhere except the two buttons
            base.WndProc(ref m);
            if ((int)m.Result == 1) {
                long lp = (long)m.LParam; Point pt = PointToClient(new Point((short)(lp & 0xFFFF), (short)((lp >> 16) & 0xFFFF)));
                bool onBtn = BtnMin.Contains(pt) || BtnClose.Contains(pt) || (ShowRunButtons && (BtnResume.Contains(pt) || BtnExit.Contains(pt)));
                m.Result = onBtn ? (IntPtr)1 : (IntPtr)2;
            }
            return;
        }
        if (m.Msg == 0xA3) { DefaultPos(); SavePos(); return; }                 // double-click: reset position
        if (m.Msg == 0x232) SavePos();                                          // finished dragging
        base.WndProc(ref m);
    }

    void Apply(int m, string t1, string t2, string c1, string c2, string hk, string[] k, string[] t, string[] at) {
        bool becameStuck = m == 1 && mode != 1;
        mode = m; title = t1 ?? ""; sub = t2 ?? ""; chip1 = c1 ?? ""; chip2 = c2 ?? ""; hint = hk ?? "";
        if (becameStuck && !Visible) { userClosed = false; Show(); }            // closed island comes back when you're needed
        List<Dec> inc = new List<Dec>();
        if (k != null) for (int i = 0; i < k.Length && i < ROWS + 1; i++) inc.Add(new Dec { K = k[i], T = t[i], At = at[i] });
        bool fresh = inc.Count > 0 && (decs.Count == 0 || inc[0].T != decs[0].T || inc[0].At != decs[0].At);
        decs = inc;
        if (fresh) { animStart = DateTime.Now; anim = 0f; tm.Start(); }
        Invalidate();
    }

    static Color Accent(int m) {
        switch (m) { case 1: return Color.FromArgb(255, 176, 32); case 2: return Color.FromArgb(96, 148, 255); case 3: return Color.FromArgb(240, 92, 92); case 4: return Color.FromArgb(48, 209, 88); default: return Color.FromArgb(142, 148, 160); }
    }
    static string ModeGlyph(int m) {
        switch (m) { case 1: return "\uE7BA"; case 2: return "\uE769"; case 3: return "\uE71A"; case 4: return "\uE768"; default: return "\uE823"; }
    }
    static void KindStyle(string k, out string glyph, out Color c) {
        switch (k) {
            case "apply":  glyph = "\uE73E"; c = Color.FromArgb(48, 209, 88); break;
            case "answer": glyph = "\uE70F"; c = Color.FromArgb(100, 210, 255); break;
            case "skip":   glyph = "\uE893"; c = Color.FromArgb(150, 155, 168); break;
            case "open":   glyph = "\uE8A7"; c = Color.FromArgb(96, 148, 255); break;
            case "ask":    glyph = "\uE897"; c = Color.FromArgb(255, 176, 32); break;
            case "issue":  glyph = "\uE7BA"; c = Color.FromArgb(240, 92, 92); break;
            case "page":   glyph = "\uE76C"; c = Color.FromArgb(150, 155, 168); break;
            default:       glyph = "\uE946"; c = Color.FromArgb(150, 155, 168); break;
        }
    }
    static GraphicsPath Round(RectangleF r, float rad) {
        GraphicsPath p = new GraphicsPath(); float d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
    }
    float Chip(Graphics g, string text, float right, float y, Color fg, Color bg, Font f) {
        SizeF sz = g.MeasureString(text, f); float w = sz.Width + 14, x = right - w;
        using (GraphicsPath gp = Round(new RectangleF(x, y, w, 20), 10)) using (SolidBrush b = new SolidBrush(bg)) g.FillPath(b, gp);
        using (SolidBrush b = new SolidBrush(fg)) g.DrawString(text, f, b, x + 7, y + (20 - sz.Height) / 2 + 0.5f);
        return x;
    }

    protected override void OnPaint(PaintEventArgs e) {
        Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        Color acc = Accent(mode);
        using (GraphicsPath gp = Round(new RectangleF(1, 1, Width - 3, Height - 3), 14)) using (Pen pen = new Pen(Color.FromArgb(mode == 0 ? 40 : 110, acc), 1.4f)) g.DrawPath(pen, gp);

        if (mini) {
            RectangleF d2 = new RectangleF(10, (MH - 32) / 2f, 32, 32);
            using (SolidBrush b = new SolidBrush(Color.FromArgb(38, acc))) g.FillEllipse(b, d2);
            TextRenderer.DrawText(g, ModeGlyph(mode), fMiniIcon, Rectangle.Round(d2), acc, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            int tw = Width - 52 - (BTN * 2 + 22);
            string line2 = decs.Count > 0 ? decs[0].T : sub;
            TextRenderer.DrawText(g, title, fMini1, new Rectangle(50, 7, tw, 19), Color.FromArgb(245, 246, 250), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.VerticalCenter);
            TextRenderer.DrawText(g, line2, fMini2, new Rectangle(50, 26, tw, 18), Color.FromArgb(150, 156, 168), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.VerticalCenter);
            DrawWinButtons(g);
            return;
        }

        // status disc + glyph
        RectangleF disc = new RectangleF(PAD, 16, 38, 38);
        using (SolidBrush b = new SolidBrush(Color.FromArgb(38, acc))) g.FillEllipse(b, disc);
        TextRenderer.DrawText(g, ModeGlyph(mode), fIcon, Rectangle.Round(disc), acc, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);

        // right side: stop key + chips (left of the minimise/close buttons)
        float right = W - PAD - BTN * 2 - 10;
        float kx = Chip(g, hint, right, 14, Color.FromArgb(230, 232, 238), Color.FromArgb(44, 47, 56), fKey);
        using (SolidBrush b = new SolidBrush(Color.FromArgb(120, 126, 138))) { SizeF s = g.MeasureString("Stop", fKey); g.DrawString("Stop", fKey, b, kx - s.Width - 4, 16.5f); }
        float cx = right;
        if (ShowRunButtons) {
            Rectangle[] rb = { BtnResume, BtnExit }; string[] lb = { "\uE768  Resume", "\uE711  Exit" };
            Color[] bg = { Color.FromArgb(hover == 3 ? 255 : 210, 48, 160, 92), Color.FromArgb(hover == 4 ? 255 : 200, 64, 68, 80) };
            for (int i = 0; i < 2; i++) {
                using (GraphicsPath gp = Round(rb[i], 12)) using (SolidBrush b = new SolidBrush(bg[i])) g.FillPath(b, gp);
                string[] parts = lb[i].Split(new string[] { "  " }, StringSplitOptions.None);
                SizeF ts = g.MeasureString(parts[1], fChip); float total = 14 + ts.Width; float sx = rb[i].X + (rb[i].Width - total) / 2;
                TextRenderer.DrawText(g, parts[0], fBtn, new Rectangle((int)sx, rb[i].Y, 12, rb[i].Height), Color.White, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                using (SolidBrush tb = new SolidBrush(Color.White)) g.DrawString(parts[1], fChip, tb, sx + 14, rb[i].Y + (rb[i].Height - ts.Height) / 2 + 0.5f);
            }
        } else {
            if (chip2 != "") cx = Chip(g, chip2, cx, 40, Color.FromArgb(200, 205, 214), Color.FromArgb(32, 35, 42), fChip) - 6;
            if (chip1 != "") Chip(g, chip1, cx, 40, Color.FromArgb(200, 205, 214), Color.FromArgb(32, 35, 42), fChip);
        }

        // title + what it's looking at
        int textW = W - 66 - PAD - 190;
        TextRenderer.DrawText(g, title, fTitle, new Rectangle(66, 14, textW, 24), Color.FromArgb(245, 246, 250), TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
        TextRenderer.DrawText(g, sub, fSub, new Rectangle(66, 38, textW, 20), Color.FromArgb(150, 156, 168), TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);

        using (Pen sep = new Pen(Color.FromArgb(34, 255, 255, 255), 1f)) g.DrawLine(sep, PAD, HEAD, W - PAD, HEAD);

        // decisions: newest slides in from the top, the oldest is pushed out at the bottom
        float ease = 1f - (float)Math.Pow(1f - anim, 3);
        g.SetClip(new RectangleF(0, HEAD + 2, W, ROWS * ROW + 6));
        for (int i = 0; i < decs.Count && i <= ROWS; i++) {
            float y = HEAD + 6 + (i - (1f - ease)) * ROW;
            int alpha = i == 0 ? (int)(255 * ease) : (i == ROWS ? (int)(255 * (1f - ease)) : (i == ROWS - 1 ? 150 : 255));
            if (alpha <= 0) continue;
            string glyph; Color c; KindStyle(decs[i].K, out glyph, out c);
            using (SolidBrush gb = new SolidBrush(Color.FromArgb(alpha, c))) g.DrawString(glyph, fRowIcon, gb, PAD + 2, y + 4);
            using (SolidBrush tb = new SolidBrush(Color.FromArgb(alpha, i == 0 ? Color.FromArgb(235, 237, 242) : Color.FromArgb(178, 183, 194))))
            using (StringFormat sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
                g.DrawString(decs[i].T, fRow, tb, new RectangleF(PAD + 24, y + 3, W - PAD * 2 - 24 - 62, ROW), sf);
            using (SolidBrush ab = new SolidBrush(Color.FromArgb(alpha * 2 / 3, 120, 126, 138))) g.DrawString(decs[i].At, fRow, ab, W - PAD - 54, y + 3);
        }
        g.ResetClip();
        DrawWinButtons(g);
    }
}
"@
}
try { [LeaNative]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { [LeaNative]::SetProcessDPIAware() | Out-Null }
[LeaNative]::timeBeginPeriod(1) | Out-Null
Add-Type -AssemblyName Microsoft.VisualBasic, System.Windows.Forms, System.Drawing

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
    switch ($code) { 1 { return 'corner' } 2 { return 'user-moved' } 3 { return 'hotkey' } default { return $true } }
}

function Click-Human {
    Nap (Rnd 50 140)                                          # settle before pressing
    if ($DryRun -or [LeaNative]::Frozen -or [LeaNative]::StopHotkey()) { return }
    [LeaNative]::MouseDown(); Nap (Rnd 55 135); [LeaNative]::MouseUp()
}

function Type-Human([string]$text, [bool]$selectAll) {
    if ($DryRun) { return }
    if ($selectAll) { [LeaNative]::VkDown(0x11); Nap (Rnd 30 70); [LeaNative]::VkDown(0x41); Nap (Rnd 30 60); [LeaNative]::VkUp(0x41); Nap (Rnd 20 50); [LeaNative]::VkUp(0x11); Nap (Rnd 120 260) }
    foreach ($ch in $text.ToCharArray()) {
        if ('corner' -eq (Test-Abort)) { return 'corner' }
        if ([LeaNative]::StopHotkey() -or [LeaNative]::Frozen) { return 'hotkey' }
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

# --- dynamic island (top of the screen) + stop hotkey + signals to the brain ------
[LeaIsland]::Start()
[LeaIsland]::Post(0, 'Easy Apply Copilot - hands ready', 'Start a run from the control panel   -   drag to move, double-click to reset, Ctrl+Alt+I to show again', '', '', 'Ctrl+Alt+S', $null, $null, $null, 0)
$script:lastSig = $null; $script:lastGeo = $null; $script:lastSt = $null; $script:stoppedAt = $null
function Short([string]$s, [int]$n) { if (-not $s) { return '' }; if ($s.Length -le $n) { return $s }; return $s.Substring(0, $n - 3) + '...' }
function Update-Island($st, $help) {
    if ($st) { $script:lastSt = $st }
    $st = $script:lastSt; if (-not $st) { return }
    $inp = if ($st.n) { 'Real input' } else { 'In-page' }
    $chip1 = "Run $($st.d)/$($st.m)"; $chip2 = "Today $($st.a)"
    $who = if ($st.j) { "$($st.j) @ $($st.c)" } else { '' }
    $mode = 4; $t1 = if ($who) { $who } else { 'Applying' }; $t2 = "$($st.p)   -   $inp"
    if ($help -or $st.w -eq 1) {
        $q = if ($help) { $help.q } else { $st.p }
        $mode = 1; $t1 = 'Needs you: ' + (Short $q 80); $t2 = $(if ($st.hp -eq 'me') { 'Enter = answer in the control panel' } else { 'Enter = copy message for Claude' }) + '   -   Esc = dismiss   -   ' + (Short $who 40)
    } elseif ($st.w -eq 2) {
        $mode = 2; $t1 = 'On hold - you / Claude are on it'; $t2 = (Short $who 60) + '   -   no time limit'
    } elseif ($script:stoppedAt -and ((Get-Date) - $script:stoppedAt).TotalSeconds -lt 20) {
        $mode = 3; $t1 = 'Stopping'; $t2 = 'Finishing the current step, then the run ends'
    } elseif (-not $st.r -and $st.rs -gt 0) {
        $mode = 3; $t1 = "Stopped - $($st.rs) jobs left"; $t2 = 'Resume: Ctrl+Alt+R   -   Exit the hands: Ctrl+Alt+Q'
    } elseif (-not $st.r -and $st.fz) {
        $mode = 0; $t1 = "Finished - applied to $($st.fz) jobs"; $t2 = 'Start another run from the control panel   -   Exit the hands: Ctrl+Alt+Q'
    } elseif (-not $st.r) {
        $mode = 0; $t1 = 'Idle'; $t2 = 'Start a run from the control panel   -   drag to move, double-click to reset, Ctrl+Alt+I to show again'
    }
    $k = @(); $t = @(); $at = @()
    foreach ($d in @($st.dz)) { if ($d -and @($d).Count -ge 3) { $k += [string]$d[0]; $t += [string]$d[1]; $at += [string]$d[2] } }
    [LeaIsland]::Post($mode, $t1, $t2, $chip1, $chip2, 'Ctrl+Alt+S', [string[]]$k, [string[]]$t, [string[]]$at, [int]$st.rs)
}
function Get-PageRect($hwnd, $geo) {
    $dpr = [double]$geo.dpr; if (-not $dpr) { $dpr = 1 }
    $vr = [LeaNative]::FindViewport($hwnd, [int]($geo.iw * $dpr), [int]($geo.ih * $dpr))
    if (($vr.Right - $vr.Left) -lt 50) { $wr = New-Object LRect; [LeaNative]::GetWindowRect($hwnd, [ref]$wr) | Out-Null; $vr = New-Object LRect; $vr.Left = $wr.Left + 8; $vr.Bottom = $wr.Bottom - 8; $vr.Right = $vr.Left + [int]($geo.iw * $dpr); $vr.Top = $vr.Bottom - [int]($geo.ih * $dpr) }
    return $vr
}
# Jump the pointer A,B,A,B between two page points the brain is watching ("stop" or "hold").
function Send-Signal([string]$kind) {
    if (-not $script:lastSig -or -not $script:lastGeo -or -not $script:lastHwnd) { Log "cannot signal '$kind' yet (no command seen from the brain)" 'Yellow'; return $false }
    [LeaIsland]::Passthrough($true); try { return (Send-SignalCore $kind) } finally { [LeaIsland]::Passthrough($false) }
}
function Send-SignalCore([string]$kind) {
    Ensure-Foreground $script:lastHwnd | Out-Null
    $vr = Get-PageRect $script:lastHwnd $script:lastGeo; $scale = ($vr.Right - $vr.Left) / [double]$script:lastGeo.iw
    $pts = if ($kind -eq 'stop') { $script:lastSig.s } elseif ($kind -eq 'resume') { $script:lastSig.r } else { $script:lastSig.h }
    if (-not $pts) { Log "brain is too old for the '$kind' signal - reload the extension" 'Yellow'; return $false }
    foreach ($i in 0, 1, 0, 1, 0) { $pt = $pts[$i]; [LeaNative]::SetCursorPos([int]($vr.Left + $pt[0] * $scale), [int]($vr.Top + $pt[1] * $scale)) | Out-Null; Nap 120 }
    $script:lastSet = $null
    return $true
}
$script:qbFile = Join-Path (Split-Path $PSScriptRoot -Parent) 'kb\update_question_bank.md'
$script:qbHeader = @'
# update_question_bank.md

## Purpose (instructions for Claude - keep this section, never delete it)

This file collects every application question that the script could not answer by itself and that a
person answered during a run (you in the control panel / hands popup, or Claude). The hands append one
line per answer under **Entries** below.

When asked to process this file, Claude must:

1. Read every entry below. Each line is JSON:
   `{"t", "by", "q", "type", "options", "answer", "mapped", "job", "company", "user"}`
   - `user` is the profile id (`extension/profiles/<user>.json`) of the person who was applying.
   - `mapped: true` means the answer is already a link (`@Q:` / `@R:` / `@F:`) to existing knowledge.
2. For each question decide the best way to store it, in this order of preference:
   - **Already covered** by a generic rule in `kb/build_config.py` (CONCEPTS) or by an answer in that
     user's profile `bank` with the same meaning -> no new entry; widen the rule's regex if the wording
     wasn't matched.
   - **Same meaning as an existing answer** but different wording -> map it: widen the rule, or add a
     bank entry that links (`@Q:<existing question>` or `@R:<rule id>`), never a duplicate value.
   - **A profile fact or answer rule** (salary, notice, years, contact, address, links, `policy.*`)
     -> answer `@F:<fact>` so it works for every user.
   - **Truly new and the same for everyone** -> a generic rule in `kb/build_config.py` that answers
     with `@F:...` (add a `policy` default there and a question in `onboarding/onboard.ps1` if needed).
   - **Personal to that user** -> an exact entry in that user's profile `bank` (or a rule in the
     profile's own `concepts`). Never put one person's answers into the generic files.
   - Respect each user's answer rules in their profile (`facts.policy`).
3. Add test cases for new/changed rules to `kb/test_concepts.js`, then run
   `python kb/build_config.py` and `node kb/test_concepts.js <user>` (all must pass).
4. Delete ONLY the entry lines that were processed. Keep this header and the `## Entries` heading.
5. Tell the user to reload the extension and the LinkedIn tab so the updated knowledge is used.

## Entries` heading.
5. Tell the user to reload the extension so the updated knowledge is used.

## Entries
'@
function Write-QuestionRecord($rec) {
    try {
        if (-not (Test-Path $script:qbFile)) { Set-Content -Path $script:qbFile -Value $script:qbHeader -Encoding utf8 }
        $line = $rec | ConvertTo-Json -Compress -Depth 4
        Add-Content -Path $script:qbFile -Value $line -Encoding utf8
        Log ("answer saved to update_question_bank.md: {0}" -f (Short ([string]$rec.q) 70)) 'Cyan'
    } catch { Log "could not write update_question_bank.md: $($_.Exception.Message)" 'Red' }
}
function Exit-Hands([string]$why) {
    Log "hands closing ($why)" 'Yellow'
    try { $Shared.listener.Stop() } catch {}
    try { Remove-Item (Join-Path $script:ProfDir 'app.json') -ErrorAction SilentlyContinue } catch {}
    try { [LeaIsland]::Passthrough($true) } catch {}
    try { $script:mutex.ReleaseMutex() } catch {}
    try { Remove-Item $pidFile -ErrorAction SilentlyContinue } catch {}
    [Environment]::Exit(0)
}
function Find-PanelWindow {
    $p = Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Easy Apply Copilot*' } | Select-Object -First 1
    if ($p) { return $p.MainWindowHandle } else { return $null }
}

function Remember($obj, $hwnd) {
    if ($obj.sig) { $script:lastSig = $obj.sig }
    if ($obj.iw) { $script:lastGeo = @{ iw = $obj.iw; ih = $obj.ih; dpr = $obj.dpr } }
    if ($hwnd) { $script:lastHwnd = $hwnd }
}
function Stop-Run {
    # Freeze first: the movement in progress ends now and every further command of this run is refused,
    # then tell the script (through the app; the pointer signal only when the extension is not connected).
    [LeaNative]::Frozen = $true; $Shared.frozenRun = $Shared.lastRunId
    Queue-ExtCmd 'stop'
    Log 'Ctrl+Alt+S - stopped. Nothing more is clicked or typed; Resume continues from the same spot.' 'Yellow'
    $script:stoppedAt = Get-Date; Update-Island $null $null; [System.Windows.Forms.Application]::DoEvents()
    $extOn = $Shared.extSeen -gt 0 -and ([DateTime]::UtcNow.Ticks - [long]$Shared.extSeen) -lt 60000000
    if (-not $extOn) { [LeaNative]::Frozen = $false; [void](Send-Signal 'stop'); [LeaNative]::Frozen = $true }
    $t = Get-Date; while ([LeaNative]::StopHotkey() -and ((Get-Date) - $t).TotalSeconds -lt 3) { Nap 30 }   # don't trigger twice
}


# --- control panel + app server ---------------------------------------------------
# The panel is served from http://localhost:<port>/ by hands\server.ps1 on its own thread.
# Settings live only in extension\profiles\*.json; the Chrome extension fetches commands from here.
$script:Root = Split-Path $PSScriptRoot -Parent
$script:ProfDir = Join-Path $script:Root 'extension\profiles'
New-Item -ItemType Directory -Force $script:ProfDir | Out-Null
$Shared = [hashtable]::Synchronized(@{})
$Shared.root = $script:Root; $Shared.version = '0.7.0'
$Shared.key = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$Shared.cmds = [System.Collections.ArrayList]::Synchronized((New-Object System.Collections.ArrayList))
$Shared.events = [System.Collections.ArrayList]::Synchronized((New-Object System.Collections.ArrayList))
$Shared.results = [hashtable]::Synchronized(@{})
$Shared.cmdSeq = 0; $Shared.evSeq = 0; $Shared.extSeen = 0; $Shared.statusAt = 0; $Shared.readyAt = 0
$Shared.exit = $false; $Shared.openUrl = $null; $Shared.extVersion = ''
$Shared.frozenRun = 0; $Shared.lastRunId = 0
$Shared.qbHeader = $script:qbHeader
function Queue-ExtCmd([string]$cmd) {
    $id = [long]$Shared.cmdSeq + 1; $Shared.cmdSeq = $id
    [void]$Shared.cmds.Add(@{ id = $id; target = 'page'; cmd = $cmd; args = $null; t = [DateTime]::UtcNow.Ticks })
}
function Find-Chrome {
    foreach ($k in 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe') {
        try { $v = (Get-ItemProperty -Path $k -ErrorAction Stop).'(default)'; if ($v -and (Test-Path $v)) { return $v } } catch {}
    }
    foreach ($c in "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") { if (Test-Path $c) { return $c } }
    return $null
}
function Open-InChrome([string]$url, [bool]$asApp) {
    $c = Find-Chrome
    if ($c) { if ($asApp) { Start-Process $c "--app=$url" } else { Start-Process $c $url } } else { Start-Process $url }
}
function Open-Panel { Open-InChrome "http://localhost:$($Shared.port)/" $true; Log "control panel opened (http://localhost:$($Shared.port)/  - reopen any time with Ctrl+Alt+P)" 'Cyan' }
function Start-AppServer {
    $l = $null; $port = $null
    foreach ($p in 47615..47640) {
        $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://localhost:$p/")
        try { $l.Start(); $port = $p; break } catch { try { $l.Close() } catch {}; $l = $null }
    }
    if (-not $port) { throw 'Could not open a local port for the control panel (47615-47640 are all busy).' }
    $Shared.listener = $l; $Shared.port = $port
    $info = '{"port":' + $port + ',"key":"' + $Shared.key + '","pid":' + $PID + ',"version":"' + $Shared.version + '"}'
    [System.IO.File]::WriteAllText((Join-Path $script:ProfDir 'app.json'), $info, (New-Object System.Text.UTF8Encoding $false))
    $rs = [runspacefactory]::CreateRunspace(); $rs.Open()
    $ps = [powershell]::Create(); $ps.Runspace = $rs
    [void]$ps.AddScript([System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'server.ps1'))).AddArgument($Shared)
    $script:serverPs = $ps; $script:serverHandle = $ps.BeginInvoke()
}
function Check-AppServer {
    if ($script:serverHandle -and $script:serverHandle.IsCompleted -and -not $script:serverReported) {
        $script:serverReported = $true
        $errs = @($script:serverPs.Streams.Error | ForEach-Object { $_.ToString() }) -join ' | '
        Log ("control panel server stopped: " + $errs + " (see logs\server.log)") 'Red'
    }
}

# --- "stuck" alert: popup on top of everything + beep for up to 15 s ---------------
# The brain puts LEA#H#{...help:true...} in the tab title while it waits for an answer.
$script:alert = $null; $script:helpId = $null; $script:helpData = $null; $script:helpHwnd = $null
$script:alertAction = $null; $script:alertStart = $null; $script:beeping = $false

function Get-HelpMessage($h) {
    $opts = if ($h.options -and @($h.options).Count) { ' Options: ' + (@($h.options) -join ' / ') + '.' } else { '' }
    $req = if ($h.req) { 'required' } else { 'optional' }
    return ("LEA is stuck ({0}) at {1} - {2}: ""{3}"" [{4}, {5}].{6} Please read the LEA log in my LinkedIn tab, answer it and take over." -f $h.kind, $h.company, $h.job, $h.q, $h.type, $req, $opts)
}

function Show-Alert($h) {
    $f = New-Object System.Windows.Forms.Form
    $f.Text = 'Easy Apply Copilot - needs you'
    $f.TopMost = $true; $f.StartPosition = 'CenterScreen'; $f.Width = 600; $f.Height = 330
    $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.ShowInTaskbar = $true
    $lbl = New-Object System.Windows.Forms.Label
    $lbl.AutoSize = $false; $lbl.Location = New-Object System.Drawing.Point(16, 12); $lbl.Size = New-Object System.Drawing.Size(555, 210)
    $lbl.Font = New-Object System.Drawing.Font('Segoe UI', 10)
    $opts = if ($h.options -and @($h.options).Count) { "`r`nOptions:  " + (@($h.options) -join '  |  ') } else { '' }
    $req = if ($h.req) { 'required' } else { 'optional' }
    $lbl.Text = "Stuck: $($h.kind)   ($req, $($h.type))`r`nJob:  $($h.job)`r`nCompany:  $($h.company)`r`n`r`nQuestion:`r`n$($h.q)$opts`r`n`r`nThe script is waiting (up to 2 min) for an answer."
    $b1 = New-Object System.Windows.Forms.Button
    $b1.Text = if ($h.helper -eq 'me') { 'Answer in the control panel  (Enter)' } else { 'Copy message for Claude  (Enter)' }; $b1.Size = New-Object System.Drawing.Size(270, 36); $b1.Location = New-Object System.Drawing.Point(16, 236)
    $b2 = New-Object System.Windows.Forms.Button
    $b2.Text = 'Dismiss  (Esc)'; $b2.Size = New-Object System.Drawing.Size(150, 36); $b2.Location = New-Object System.Drawing.Point(300, 236)
    $b1.Add_Click({ $script:alertAction = 'copy' })
    $b2.Add_Click({ $script:alertAction = 'dismiss' })
    $f.Add_FormClosing({ if (-not $script:alertAction) { $script:alertAction = 'dismiss' } })
    $f.Controls.AddRange(@($lbl, $b1, $b2)); $f.AcceptButton = $b1; $f.CancelButton = $b2
    $f.Show(); $f.Activate(); $b1.Focus() | Out-Null
    return $f
}

function Close-Alert {
    if ($script:alert) { $f = $script:alert; $script:alert = $null; try { $f.Close(); $f.Dispose() } catch {} }
}

function Update-Alert([bool]$active, [string]$title, $hwnd) {
    if ($active) {
        $h = $null; $i0 = $title.IndexOf('{'); $i1 = $title.LastIndexOf('}')
        if ($i0 -ge 0 -and $i1 -gt $i0) { try { $h = $title.Substring($i0, $i1 - $i0 + 1) | ConvertFrom-Json } catch {} }
        if ($h) { Remember $h $hwnd; Update-Island $h.st $h }
        if ($h -and $h.id -ne $script:helpId -and $h.quiet) { $script:helpId = $h.id; $script:helpData = $h; $script:helpHwnd = $hwnd; $script:beeping = $false; $script:alertAction = 'done'; Log ("STUCK again at {0}: {1}  (you're already on this job - no popup/beep)" -f $h.company, $h.q) 'Yellow' }
        elseif ($h -and $h.id -ne $script:helpId -and $h.popup -eq $false) { $script:helpId = $h.id; $script:helpData = $h; $script:helpHwnd = $hwnd; $script:beeping = $false; $script:alertAction = 'done'; Log ("STUCK ({0}) at {1}: {2}  (answer in the control panel)" -f $h.kind, $h.company, $h.q) 'Yellow' }
        elseif ($h -and $h.id -ne $script:helpId) {
            Close-Alert
            $script:helpId = $h.id; $script:helpData = $h; $script:helpHwnd = $hwnd
            $script:alertAction = $null; $script:alertStart = Get-Date; $script:beeping = $true; $script:lastChime = $null
            Log ("STUCK ({0}) at {1}: {2}" -f $h.kind, $h.company, $h.q) 'Yellow'
            Write-Host $(if ($h.helper -eq 'me') { '   -> Press Enter here (or click the popup) to answer it in the control panel; Esc to dismiss.' } else { '   -> Press Enter here (or click the popup) to copy a message for Claude; Esc to dismiss.' }) -ForegroundColor Yellow
            $script:alert = Show-Alert $h
        }
    } elseif ($script:helpId) {
        Log "help resolved - script continues" 'Green'
        Close-Alert; $script:helpId = $null; $script:beeping = $false; $script:alertAction = $null
        return
    }
    if (-not $script:helpId) { return }
    if ($script:alert) { [System.Windows.Forms.Application]::DoEvents() }
    try {
        while ([Console]::KeyAvailable) {
            $k = [Console]::ReadKey($true)
            if ($k.Key -eq 'Enter') { $script:alertAction = 'copy' } elseif ($k.Key -eq 'Escape') { $script:alertAction = 'dismiss' }
        }
    } catch {}
    if ($script:alertAction -eq 'copy' -or $script:alertAction -eq 'dismiss') {
        $what = $script:alertAction; $script:alertAction = 'done'; $script:beeping = $false
        if ($what -eq 'copy') {
            $meMode = $script:helpData.helper -eq 'me'
            if (-not $meMode) { try { [System.Windows.Forms.Clipboard]::SetText((Get-HelpMessage $script:helpData)) } catch {} }
            Close-Alert
            Ensure-Foreground $script:helpHwnd | Out-Null
            $held = $false
            for ($try = 1; $try -le 3 -and -not $held; $try++) {
                Ensure-Foreground $script:helpHwnd | Out-Null
                [void](Send-Signal 'hold')
                $t = Get-Date
                while (((Get-Date) - $t).TotalMilliseconds -lt 1500 -and -not $held) { Nap 100; if ([LeaNative]::FindLeaWindow() -and [LeaNative]::FoundTitle.Contains('"held":1')) { $held = $true } }
            }
            if ($held) { Log 'brain put on hold - it now waits until the question is answered (no 2-minute limit)' 'Cyan' }
            else { Log 'could not put the brain on hold (Chrome window covered?) - answer within the time limit, or press Hold in the control panel' 'Red' }
            if ($meMode) {
                $pw = Find-PanelWindow
                if ($pw) { [LeaNative]::SetForegroundWindow($pw) | Out-Null; Log 'control panel brought to the front - answer the question there' 'Cyan' }
                else { Log 'control panel is not open - click the Easy Apply Copilot icon in Chrome to answer' 'Yellow' }
            } else { Log 'message for Claude copied - paste it into the Claude side panel (Ctrl+V, Enter)' 'Cyan' }
        } else { Close-Alert; Log 'alert dismissed (script keeps waiting)' }
    }
    if ($script:beeping) {                                     # soft chime every 3 s, for up to 15 s (5 chimes)
        $el = ((Get-Date) - $script:alertStart).TotalSeconds
        if ($el -ge 15) { $script:beeping = $false; Log 'chime stopped after 15 s - still waiting for an answer' }
        elseif (-not $script:lastChime -or ((Get-Date) - $script:lastChime).TotalSeconds -ge 3) { [LeaSound]::Play(); $script:lastChime = Get-Date }
    }
}

# --- main loop -------------------------------------------------------------------
Start-AppServer
if (-not $NoPanel) { Open-Panel }
Log ("hands started{0}. Waiting for commands from the brain... (stop the run: Ctrl+Alt+S, control panel: Ctrl+Alt+P, island: Ctrl+Alt+I, quit: Exit in the panel or Ctrl+Alt+Q)" -f $(if ($DryRun) { ' [DRY RUN]' } else { '' })) 'Green'
$lastId = -1; $lastSid = ''; $script:lastHwnd = $null; $idle = 0
while ($true) {
    $script:lastSet = $null
    [System.Windows.Forms.Application]::DoEvents()
    if ([LeaNative]::StopHotkey()) { Stop-Run }
    $act = [LeaIsland]::TakeAction()
    if ($act -eq 'exit' -or [LeaNative]::CtrlAlt(0x51)) { Exit-Hands 'Exit (island button / Ctrl+Alt+Q)' }
    if ($act -eq 'resume' -or [LeaNative]::CtrlAlt(0x52)) {
        Log 'resume requested (island button / Ctrl+Alt+R)' 'Green'; $script:stoppedAt = $null
        $t = Get-Date; while ([LeaNative]::CtrlAlt(0x52) -and ((Get-Date) - $t).TotalSeconds -lt 2) { Nap 30 }
        Queue-ExtCmd 'resume'
    }
    if ($Shared.exit) { Exit-Hands 'Exit pressed in the control panel' }
    if ($Shared.openUrl) { $u = [string]$Shared.openUrl; $Shared.openUrl = $null; Open-InChrome $u $false; Log "opened $u" }
    if ([LeaNative]::CtrlAlt(0x50)) { Open-Panel; $t = Get-Date; while ([LeaNative]::CtrlAlt(0x50) -and ((Get-Date) - $t).TotalSeconds -lt 2) { Nap 30 } }
    Check-AppServer
    if ([LeaNative]::IslandHotkey()) { [LeaIsland]::ShowIsland(); Log 'island shown (Ctrl+Alt+I)'; $t = Get-Date; while ([LeaNative]::IslandHotkey() -and ((Get-Date) - $t).TotalSeconds -lt 2) { Nap 30 } }
    $p = Cursor; if ($p.X -le 2 -and $p.Y -le 2) { Stop-All 'corner' }
    $found = [LeaNative]::FindLeaWindow()
    $title = if ($found) { [LeaNative]::FoundTitle } else { '' }
    $helpActive = $found -and $title.StartsWith('LEA#H#')
    Update-Alert $helpActive $title $(if ($found) { [LeaNative]::FoundWindow } else { $script:lastHwnd })
    if (-not $found -or $helpActive) { Nap 50; $idle++; continue }
    $hwnd = [LeaNative]::FoundWindow; $script:lastHwnd = $hwnd
    $i0 = $title.IndexOf('{'); $i1 = $title.LastIndexOf('}')
    if ($i0 -lt 0 -or $i1 -le $i0) { Nap 100; continue }
    try { $cmd = $title.Substring($i0, $i1 - $i0 + 1) | ConvertFrom-Json } catch { Nap 100; continue }
    if ($cmd.sid -ne $lastSid) { $lastSid = $cmd.sid; $lastId = -1 }      # page (re)loaded -> new id sequence
    if ($cmd.id -le $lastId) { Nap 40; continue }                         # stale or repeated title -> never replay
    $lastId = $cmd.id
    $runId = [long]$(if ($cmd.run) { $cmd.run } else { 0 })
    if ([LeaNative]::Frozen) {
        if ($runId -gt $Shared.frozenRun) { [LeaNative]::Frozen = $false; $script:stoppedAt = $null; Log 'new run started - hands active again' 'Green' }
        elseif ($cmd.op -ne 'note' -and $cmd.op -ne 'record' -and $cmd.op -ne 'exit') { Log "#$($cmd.id) $($cmd.op) ignored - stopped (Ctrl+Alt+S)" 'DarkGray'; continue }
    }
    if ($runId) { $Shared.lastRunId = $runId }
    Remember $cmd $hwnd; Update-Island $cmd.st $null
    if ($cmd.op -eq 'note') { continue }
    if ($cmd.op -eq 'record') { Write-QuestionRecord $cmd.rec; continue }
    if ($cmd.op -eq 'exit') { Exit-Hands 'Exit hands pressed in the control panel' }
    $t0 = Get-Date
    [LeaIsland]::Passthrough($true)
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
                if (-not $DryRun -and -not [LeaNative]::Frozen) {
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
        if ('hotkey' -eq $res) { if (-not $script:stoppedAt) { Stop-Run }; continue }
        if ('user-moved' -eq $res) { Log "#$($cmd.id) $($cmd.op) cancelled - you moved the mouse (brain will retry or fall back)" 'Yellow'; continue }
        $ms = [int]((Get-Date) - $t0).TotalMilliseconds
        $what = switch ($cmd.op) { 'paste' { 'paste ' + ([string]$cmd.text).Length + ' chars' } 'type' { '"' + ([string]$cmd.text).Substring(0, [Math]::Min(30, ([string]$cmd.text).Length)) + '"' } 'key' { $cmd.key } 'keys' { ($cmd.keys -join ',') } 'wheel' { "$($cmd.notches) notches at ($($cmd.x),$($cmd.y))" } default { "($($cmd.x),$($cmd.y)) -> screen ($([int]($vr.Left + $cmd.x * $scale)),$([int]($vr.Top + $cmd.y * $scale)))" } }
        Log ("#{0} {1} {2}  {3}ms" -f $cmd.id, $cmd.op, $what, $ms)
    } catch {
        Log "#$($cmd.id) error: $($_.Exception.Message)" 'Red'
    } finally { [LeaIsland]::Passthrough($false) }
}
