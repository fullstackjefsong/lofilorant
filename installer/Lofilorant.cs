// Lofilorant launcher (C# 5 / .NET Framework 4.x, built into Windows 10/11). Installed by Inno Setup (Lofilorant.iss).
//   (no args) -> serves the game files in .\web on 127.0.0.1 and opens them in an Edge/Chrome app window
//                (default browser as fallback); quits when the game window/tab closes, or from the tray icon.
//   --quit    -> asks a running copy to exit.   --serve -> headless server only (used by CI smoke tests).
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

    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" }, { ".svg", "image/svg+xml" }, { ".png", "image/png" },
        { ".webmanifest", "application/manifest+json" }, { ".wasm", "application/wasm" }, { ".json", "application/json" }, { ".ico", "image/x-icon" }
    };

    static string AppDir { get { return Path.GetDirectoryName(Path.GetFullPath(Application.ExecutablePath)); } }
    static string GameUrl { get { return "http://127.0.0.1:" + Port + "/"; } }

    [STAThread]
    static int Main(string[] argv)
    {
        var args = new List<string>(argv);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            if (args.Contains("--quit")) { StopRunningCopy(); return 0; }
            if (args.Contains("--serve")) { StartServer(); Thread.Sleep(Timeout.Infinite); return 0; }
            return Play();
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, DisplayName, MessageBoxButtons.OK, MessageBoxIcon.Error);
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
            string profile = Path.Combine(AppDir, "AppProfile");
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
        string web = Path.Combine(AppDir, "web");
        if (Directory.Exists(web))
            foreach (string file in Directory.GetFiles(web, "*", SearchOption.AllDirectories))
                assets["/" + file.Substring(web.Length + 1).Replace('\\', '/')] = File.ReadAllBytes(file);
        if (!assets.ContainsKey("/index.html")) throw new InvalidOperationException("Lofilorant's game files are missing. Please reinstall Lofilorant.");
        // The installed app is always served locally, so the PWA offline cache only causes stale builds after an
        // upgrade. Replace the service worker with a kill switch that clears caches, unregisters and reloads open pages.
        assets["/sw.js"] = Encoding.ASCII.GetBytes(
            "self.addEventListener('install',()=>self.skipWaiting());" +
            "self.addEventListener('activate',e=>e.waitUntil((async()=>{" +
            "for(const k of await caches.keys())await caches.delete(k);" +
            // navigate() only works on clients this worker controls, so claim the stale pages first.
            "await self.clients.claim();" +
            "const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});" +
            "await self.registration.unregister();" +
            "await Promise.all(cs.map(c=>c.navigate(c.url).catch(()=>{})));})()));");
        assets["/registerSW.js"] = Encoding.ASCII.GetBytes(
            "navigator.serviceWorker&&navigator.serviceWorker.getRegistrations().then(r=>r.forEach(x=>x.unregister()));");
        return assets;
    }

    // Minimal loopback-only HTTP/1.1 server: no admin URL reservation, no firewall prompt, serves the game files only.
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

    // Asks a running copy to exit (used by the installer/uninstaller before replacing or removing files).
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
}
