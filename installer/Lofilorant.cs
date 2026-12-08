// Lofilorant installer + launcher. One self-contained exe (C# 5 / .NET Framework 4.x, built into Windows 10/11).
//   Run from anywhere  -> per-user install (no admin): %LOCALAPPDATA%\Programs\Lofilorant, Start menu + desktop shortcuts.
//   Run installed copy -> serves the embedded game on 127.0.0.1 and opens it in an Edge/Chrome app window
//   (default browser as fallback); quits when the game window/tab closes, or from the tray icon.
//   --uninstall [/S]   -> removes shortcuts, the Apps & features entry and the install folder.
//   /S                 -> silent install.   --serve -> headless server only (used by CI smoke tests).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program
{
    const string AppName = "Lofilorant";
    const string DisplayName = "Lofilorant";
    const string Publisher = "SONG Labs";
    // Fixed port: browser settings and offline cache are tied to the origin, so it must not change between launches.
    const int Port = 41797;
    const string QuitEventName = "Local\\Lofilorant-Quit";
    const string PlayMutexName = "Local\\Lofilorant-Play";
    const string UninstallKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lofilorant";

    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" }, { ".svg", "image/svg+xml" }, { ".png", "image/png" },
        { ".webmanifest", "application/manifest+json" }, { ".wasm", "application/wasm" }, { ".json", "application/json" }, { ".ico", "image/x-icon" }
    };

    static string Version { get { return Assembly.GetExecutingAssembly().GetName().Version.ToString(3); } }
    static string InstallDir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppName); } }
    static string InstalledExe { get { return Path.Combine(InstallDir, AppName + ".exe"); } }
    static string GameUrl { get { return "http://127.0.0.1:" + Port + "/"; } }
    static string StartMenuLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"); } }
    static string DesktopLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"); } }

    [STAThread]
    static int Main(string[] argv)
    {
        var args = new List<string>(argv);
        bool silent = args.Contains("/S") || args.Contains("--silent");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            if (args.Contains("--uninstall")) return Uninstall(silent);
            if (args.Contains("--serve")) { StartServer(); Thread.Sleep(Timeout.Infinite); return 0; }
            string self = Path.GetFullPath(Application.ExecutablePath);
            if (args.Contains("--play") || string.Equals(self, Path.GetFullPath(InstalledExe), StringComparison.OrdinalIgnoreCase)) return Play();
            return Install(silent);
        }
        catch (Exception ex)
        {
            if (!silent) MessageBox.Show(ex.Message, DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    // ---------- Play: local web server + browser + tray ----------

    static int Play()
    {
        bool first;
        using (var mutex = new Mutex(true, PlayMutexName, out first))
        {
            if (!first) { OpenBrowser(); return 0; }
            try { StartServer(); }
            catch (SocketException)
            {
                MessageBox.Show("Lofilorant needs local port " + Port + ", but another program is using it.\nClose that program and try again.",
                    DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
            OpenBrowser();
            using (var quit = new EventWaitHandle(false, EventResetMode.ManualReset, QuitEventName))
            using (var tray = new NotifyIcon())
            {
                tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                tray.Text = "Lofilorant is running";
                var menu = new ContextMenuStrip();
                menu.Items.Add("Play Lofilorant", null, delegate { OpenBrowser(); });
                menu.Items.Add("Quit Lofilorant", null, delegate { Application.Exit(); });
                tray.ContextMenuStrip = menu;
                tray.DoubleClick += delegate { OpenBrowser(); };
                tray.Visible = true;
                tray.ShowBalloonTip(3000, "Lofilorant is running", "Closing the game window quits Lofilorant.", ToolTipIcon.Info);
                // Lets a re-install or uninstall ask this instance to exit so the exe can be replaced.
                var poll = new System.Windows.Forms.Timer { Interval = 500 };
                // Quit when all game pages are gone. Pages ping every 15 s (background tabs may be throttled to
                // 1/min, hence 150 s); once our app-window process has exited, 70 s is enough. The process exit
                // alone isn't trusted: Edge may hand the launch off to an already-running instance.
                poll.Tick += delegate { if (quit.WaitOne(0) || AllPagesClosed(AppWindowClosed() ? 70 : 150)) Application.Exit(); };
                poll.Start();
                Application.Run();
                tray.Visible = false;
            }
            mutex.ReleaseMutex();
        }
        return 0;
    }

    static Process appWindow;
    static DateTime appStarted;

    // Opens the game as a standalone app window (Edge/Chrome --app with its own profile), like an installed PWA.
    static void OpenBrowser()
    {
        string browser = FindBrowser();
        if (browser != null)
        {
            string profile = Path.Combine(InstallDir, "AppProfile");
            var p = Process.Start(new ProcessStartInfo(browser,
                "--app=" + GameUrl + " --user-data-dir=\"" + profile + "\" --start-maximized --no-first-run --no-default-browser-check --disable-features=msEdgeSidebarV2")
                { UseShellExecute = false });
            if (appWindow == null || appWindow.HasExited) { appWindow = p; appStarted = DateTime.UtcNow; }
            return;
        }
        Process.Start(new ProcessStartInfo(GameUrl) { UseShellExecute = true });
    }

    static string FindBrowser()
    {
        foreach (string exe in new[] { "msedge.exe", "chrome.exe" })
        {
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                using (var k = hive.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + exe))
                {
                    var v = k == null ? null : k.GetValue(null) as string;
                    if (!string.IsNullOrEmpty(v) && File.Exists(v.Trim('"'))) return v.Trim('"');
                }
        }
        foreach (string pf in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles") })
        {
            if (string.IsNullOrEmpty(pf)) continue;
            string edge = Path.Combine(pf, "Microsoft\\Edge\\Application\\msedge.exe");
            if (File.Exists(edge)) return edge;
        }
        return null;
    }

    /** True once the app window we launched has been closed (quit the server with it). */
    static bool AppWindowClosed()
    {
        return appWindow != null && appWindow.HasExited && (DateTime.UtcNow - appStarted).TotalSeconds > 4;
    }

    // Game pages ping /__alive every 15 s and send /__bye on close. This also covers the default-browser
    // fallback, where the launched process can't be tracked (it usually hands off to an existing browser).
    static readonly object clientLock = new object();
    static readonly Dictionary<string, DateTime> clients = new Dictionary<string, DateTime>();
    static DateTime lastActivity = DateTime.MaxValue;

    static void Heartbeat(string id, bool alive)
    {
        lock (clientLock)
        {
            if (alive) clients[id] = DateTime.UtcNow;
            else clients.Remove(id);
            lastActivity = DateTime.UtcNow;
        }
    }

    /** True when every game page that connected has closed or gone silent for longer than liveSecs. */
    static bool AllPagesClosed(double liveSecs)
    {
        lock (clientLock)
        {
            var now = DateTime.UtcNow;
            // No page ever connected: only give up if the app window we launched is gone.
            if (lastActivity == DateTime.MaxValue) return AppWindowClosed() && (now - appStarted).TotalSeconds > 30;
            // Grace period so a page reload (bye, then a new alive) doesn't quit.
            if ((now - lastActivity).TotalSeconds < 6) return false;
            foreach (var seen in clients.Values) if ((now - seen).TotalSeconds < liveSecs) return false;
            return true;
        }
    }

    static Dictionary<string, byte[]> LoadAssets()
    {
        var assets = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        var asm = Assembly.GetExecutingAssembly();
        foreach (string name in asm.GetManifestResourceNames())
        {
            if (!name.StartsWith("web/")) continue;
            using (var stream = asm.GetManifestResourceStream(name))
            using (var memory = new MemoryStream()) { stream.CopyTo(memory); assets["/" + name.Substring(4)] = memory.ToArray(); }
        }
        if (!assets.ContainsKey("/index.html")) throw new InvalidOperationException("This Lofilorant build is missing its game files.");
        return assets;
    }

    // Minimal loopback-only HTTP/1.1 server: no admin URL reservation, no firewall prompt, serves embedded files only.
    static void StartServer()
    {
        var assets = LoadAssets();
        var listener = new TcpListener(IPAddress.Loopback, Port);
        listener.Start();
        var thread = new Thread(delegate ()
        {
            while (true)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); } catch { return; }
                ThreadPool.QueueUserWorkItem(delegate { Handle(client, assets); });
            }
        });
        thread.IsBackground = true;
        thread.Start();
    }

    static void Handle(TcpClient client, Dictionary<string, byte[]> assets)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 5000;
                var stream = client.GetStream();
                string requestLine = ReadHeaders(stream);
                if (requestLine == null) return;
                string[] parts = requestLine.Split(' ');
                if (parts.Length < 2) { Respond(stream, 400, "Bad Request", "text/plain", Encoding.ASCII.GetBytes("Bad request"), false); return; }
                string method = parts[0];
                if (method != "GET" && method != "HEAD") { Respond(stream, 405, "Method Not Allowed", "text/plain", Encoding.ASCII.GetBytes("Method not allowed"), false); return; }
                string path = parts[1];
                int cut = path.IndexOfAny(new[] { '?', '#' });
                if (cut >= 0) path = path.Substring(0, cut);
                path = Uri.UnescapeDataString(path);
                if (path == "/__alive" || path == "/__bye")
                {
                    int q = parts[1].IndexOf("id=", StringComparison.Ordinal);
                    Heartbeat(q < 0 ? "" : parts[1].Substring(q + 3), path == "/__alive");
                    Respond(stream, 204, "No Content", "text/plain", new byte[0], true);
                    return;
                }
                if (path == "/") path = "/index.html";
                byte[] body;
                if (!assets.TryGetValue(path, out body)) { Respond(stream, 404, "Not Found", "text/plain", Encoding.ASCII.GetBytes("Not found"), method == "HEAD"); return; }
                string type;
                if (!Mime.TryGetValue(Path.GetExtension(path), out type)) type = "application/octet-stream";
                Respond(stream, 200, "OK", type, body, method == "HEAD");
            }
            catch (IOException) { }
            catch (SocketException) { }
            catch (ObjectDisposedException) { }
        }
    }

    static string ReadHeaders(NetworkStream stream)
    {
        var buffer = new List<byte>();
        int b;
        while ((b = stream.ReadByte()) != -1)
        {
            buffer.Add((byte)b);
            int n = buffer.Count;
            if (n >= 4 && buffer[n - 4] == '\r' && buffer[n - 3] == '\n' && buffer[n - 2] == '\r' && buffer[n - 1] == '\n') break;
            if (n > 16384) return null;
        }
        if (buffer.Count == 0) return null;
        string text = Encoding.ASCII.GetString(buffer.ToArray());
        int end = text.IndexOf("\r\n", StringComparison.Ordinal);
        return end < 0 ? text : text.Substring(0, end);
    }

    static void Respond(NetworkStream stream, int code, string reason, string type, byte[] body, bool headOnly)
    {
        string head = "HTTP/1.1 " + code + " " + reason + "\r\n" +
            "Content-Type: " + type + "\r\n" +
            "Content-Length: " + body.Length + "\r\n" +
            "Cache-Control: no-cache\r\n" +
            "X-Content-Type-Options: nosniff\r\n" +
            "Connection: close\r\n\r\n";
        byte[] headBytes = Encoding.ASCII.GetBytes(head);
        stream.Write(headBytes, 0, headBytes.Length);
        if (!headOnly) stream.Write(body, 0, body.Length);
        stream.Flush();
    }

    // ---------- Install ----------

    static int Install(bool silent)
    {
        bool desktop = true, launch = !silent;
        if (!silent)
        {
            using (var form = new InstallForm(Version, InstallDir))
            {
                if (form.ShowDialog() != DialogResult.OK) return 2;
                desktop = form.DesktopShortcut;
                launch = form.LaunchAfter;
            }
        }
        StopRunningCopy();
        Directory.CreateDirectory(InstallDir);
        CopyWithRetry(Application.ExecutablePath, InstalledExe);

        CreateShortcut(StartMenuLink, InstalledExe, "", "Play Lofilorant");
        if (desktop) CreateShortcut(DesktopLink, InstalledExe, "", "Play Lofilorant");
        else if (File.Exists(DesktopLink)) File.Delete(DesktopLink);

        using (var key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            key.SetValue("DisplayName", DisplayName);
            key.SetValue("DisplayVersion", Version);
            key.SetValue("Publisher", Publisher);
            key.SetValue("DisplayIcon", InstalledExe);
            key.SetValue("InstallLocation", InstallDir);
            key.SetValue("UninstallString", "\"" + InstalledExe + "\" --uninstall");
            key.SetValue("QuietUninstallString", "\"" + InstalledExe + "\" --uninstall /S");
            key.SetValue("URLInfoAbout", "https://github.com/fullstackjefsong/lofilorant");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            key.SetValue("EstimatedSize", (int)Math.Max(1, new FileInfo(InstalledExe).Length / 1024), RegistryValueKind.DWord);
        }

        if (!silent)
            MessageBox.Show("Lofilorant " + Version + " is installed!\n\nFind it in the Start menu" + (desktop ? " or on your desktop" : "") +
                ".\nUninstall anytime from Settings > Apps.", DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Information);
        if (launch) Process.Start(InstalledExe);
        return 0;
    }

    static void StopRunningCopy()
    {
        EventWaitHandle quit;
        if (!EventWaitHandle.TryOpenExisting(QuitEventName, out quit)) return;
        using (quit) quit.Set();
        for (int i = 0; i < 50; i++)
        {
            Mutex running;
            if (!Mutex.TryOpenExisting(PlayMutexName, out running)) break;
            running.Dispose();
            Thread.Sleep(100);
        }
        Thread.Sleep(300);
    }

    static void CopyWithRetry(string from, string to)
    {
        if (string.Equals(Path.GetFullPath(from), Path.GetFullPath(to), StringComparison.OrdinalIgnoreCase)) return;
        for (int attempt = 0; ; attempt++)
        {
            try { File.Copy(from, to, true); return; }
            catch (IOException) { if (attempt >= 20) throw new IOException("Lofilorant is still running. Quit it from the tray icon and run the installer again."); Thread.Sleep(250); }
        }
    }

    static void CreateShortcut(string linkPath, string target, string arguments, string description)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(linkPath));
        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { linkPath });
        Type linkType = link.GetType();
        linkType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[] { target });
        linkType.InvokeMember("Arguments", BindingFlags.SetProperty, null, link, new object[] { arguments });
        linkType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link, new object[] { Path.GetDirectoryName(target) });
        linkType.InvokeMember("Description", BindingFlags.SetProperty, null, link, new object[] { description });
        linkType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, link, new object[] { target + ",0" });
        linkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
    }

    // ---------- Uninstall ----------

    static int Uninstall(bool silent)
    {
        if (!silent && MessageBox.Show("Uninstall Lofilorant? The bots will miss you.", DisplayName,
                MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 2;
        StopRunningCopy();
        foreach (string link in new[] { StartMenuLink, DesktopLink })
            if (File.Exists(link)) File.Delete(link);
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);

        string self = Path.GetFullPath(Application.ExecutablePath);
        bool runningFromInstall = self.StartsWith(Path.GetFullPath(InstallDir) + "\\", StringComparison.OrdinalIgnoreCase);
        if (runningFromInstall)
        {
            // A running exe cannot delete itself; let a short-lived hidden cmd remove the folder after we exit.
            Process.Start(new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 > nul & rmdir /s /q \"" + InstallDir + "\"")
            { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden });
        }
        else if (Directory.Exists(InstallDir)) Directory.Delete(InstallDir, true);

        if (!silent) MessageBox.Show("Lofilorant has been uninstalled. GG.", DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }
}

sealed class InstallForm : Form
{
    readonly CheckBox desktop = new CheckBox { Text = "Create a desktop shortcut", Checked = true, AutoSize = true };
    readonly CheckBox launch = new CheckBox { Text = "Play Lofilorant when setup finishes", Checked = true, AutoSize = true };
    public bool DesktopShortcut { get { return desktop.Checked; } }
    public bool LaunchAfter { get { return launch.Checked; } }

    public InstallForm(string version, string installDir)
    {
        Text = "Lofilorant Setup";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false; MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Font;
        Font = new Font("Segoe UI", 9f);
        ClientSize = new Size(470, 300);
        BackColor = Color.FromArgb(15, 25, 35); ForeColor = Color.FromArgb(236, 232, 225);

        var banner = new Panel { Dock = DockStyle.Top, Height = 74, BackColor = Color.FromArgb(255, 70, 85) };
        var logo = new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(14, 13, 48, 48), BackColor = Color.Transparent };
        var title = new Label { Text = "LOFILORANT", ForeColor = Color.White, Font = new Font("Impact", 22f), AutoSize = true, Location = new Point(72, 8), BackColor = Color.Transparent };
        var tagline = new Label { Text = "SONG Labs  \u00B7  v" + version, ForeColor = Color.White, AutoSize = true, Location = new Point(76, 48), BackColor = Color.Transparent };
        banner.Controls.AddRange(new Control[] { logo, title, tagline });

        var info = new Label
        {
            Text = "Lo-fi Valorant-style movement & aim trainer. Single player, fully offline.\n\n" +
                   "Lofilorant will be installed for your Windows account only (no admin needed) in:\n" + installDir +
                   "\n\nIt opens in its own game window (via Microsoft Edge). Closing the window quits the game.",
            Location = new Point(18, 88), Size = new Size(434, 110), UseMnemonic = false
        };
        desktop.Location = new Point(20, 204);
        launch.Location = new Point(20, 228);
        var install = new Button { FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(255, 70, 85), ForeColor = Color.White, Font = new Font("Segoe UI", 9f, FontStyle.Bold), Text = "Install", DialogResult = DialogResult.OK, Size = new Size(96, 30), Location = new Point(248, 258) };
        var cancel = new Button { FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(236, 232, 225), ForeColor = Color.Black, Text = "Cancel", DialogResult = DialogResult.Cancel, Size = new Size(96, 30), Location = new Point(356, 258) };
        install.FlatAppearance.BorderSize = 0;
        cancel.FlatAppearance.BorderSize = 0;
        AcceptButton = install; CancelButton = cancel;
        Controls.AddRange(new Control[] { banner, info, desktop, launch, install, cancel });
    }
}

