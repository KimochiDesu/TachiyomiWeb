// Tachiyomi Web for Windows: your Tachiyomi Web server in its own window.
// A WinForms window around WebView2 (the Edge engine built into Windows 10/11).
// Written for the C# 5 compiler that ships with .NET Framework 4.8 (no .NET SDK needed): see build.ps1.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TachiyomiWeb
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    /// <summary>Settings kept in %LOCALAPPDATA%\TachiyomiWeb\settings.txt (key=value lines).</summary>
    static class Settings
    {
        /// <summary>Shown greyed out in the empty server box; the app has no built-in server.</summary>
        public const string ExampleServer = "https://manga.example.com";
        public static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TachiyomiWeb");
        static readonly string File_ = Path.Combine(Dir, "settings.txt");

        public static string Get(string key, string fallback)
        {
            try
            {
                if (!File.Exists(File_)) return fallback;
                foreach (var line in File.ReadAllLines(File_))
                {
                    var i = line.IndexOf('=');
                    if (i > 0 && line.Substring(0, i) == key) return line.Substring(i + 1);
                }
            }
            catch { }
            return fallback;
        }

        public static void Set(string key, string value)
        {
            Directory.CreateDirectory(Dir);
            var lines = File.Exists(File_) ? new System.Collections.Generic.List<string>(File.ReadAllLines(File_)) : new System.Collections.Generic.List<string>();
            lines.RemoveAll(l => l.StartsWith(key + "="));
            lines.Add(key + "=" + value);
            File.WriteAllLines(File_, lines.ToArray());
        }
    }

    class MainForm : Form
    {
        readonly WebView2 web = new WebView2();
        Uri server;
        bool fullscreen;
        FormWindowState stateBeforeFullscreen;

        // window menu (Alt+Space / right-click on the title bar)
        const int WM_SYSCOMMAND = 0x112;
        const int MF_SEPARATOR = 0x800;
        const int CMD_RELOAD = 0x1001, CMD_SERVER = 0x1002, CMD_FULLSCREEN = 0x1003, CMD_BROWSER = 0x1004;
        [DllImport("user32.dll")] static extern IntPtr GetSystemMenu(IntPtr hWnd, bool revert);
        const int EM_SETCUEBANNER = 0x1501;
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool AppendMenu(IntPtr menu, int flags, int id, string text);

        public MainForm()
        {
            Text = "Tachiyomi Web";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(0x1b, 0x1b, 0x1f);
            MinimumSize = new Size(420, 480);
            RestoreBounds_();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);
            KeyPreview = true;
            Load += async (s, e) => await Start();
            FormClosing += (s, e) => SaveBounds();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            var menu = GetSystemMenu(Handle, false);
            AppendMenu(menu, MF_SEPARATOR, 0, null);
            AppendMenu(menu, 0, CMD_RELOAD, "Reload\tF5");
            AppendMenu(menu, 0, CMD_FULLSCREEN, "Full screen\tF11");
            AppendMenu(menu, 0, CMD_BROWSER, "Open in browser");
            AppendMenu(menu, 0, CMD_SERVER, "Change server…");
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_SYSCOMMAND)
            {
                switch (m.WParam.ToInt32())
                {
                    case CMD_RELOAD: if (web.CoreWebView2 != null) web.CoreWebView2.Reload(); return;
                    case CMD_FULLSCREEN: SetFullscreen(!fullscreen); return;
                    case CMD_SERVER: AskServer(true); return;
                    case CMD_BROWSER: OpenExternal(web.Source != null ? web.Source.ToString() : server.ToString()); return;
                }
            }
            base.WndProc(ref m);
        }

        async Task Start()
        {
            var saved = Settings.Get("server", null);
            if (saved == null)
            {
                if (!AskServer(false)) { Close(); return; }
            }
            else server = new Uri(saved);

            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Settings.Dir, "WebView2"));
                await web.EnsureCoreWebView2Async(env);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show(this, "Tachiyomi Web needs the Microsoft Edge WebView2 Runtime, which is missing on this PC.\n\nOpen the download page?", "Tachiyomi Web", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                    OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
                Close();
                return;
            }

            var core = web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.DocumentTitleChanged += (s, e) => Text = string.IsNullOrEmpty(core.DocumentTitle) ? "Tachiyomi Web" : core.DocumentTitle;
            core.ContainsFullScreenElementChanged += (s, e) => SetFullscreen(core.ContainsFullScreenElement);
            // links to other sites open in the normal browser
            core.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                if (IsOwn(e.Uri)) core.Navigate(e.Uri);
                else OpenExternal(e.Uri);
            };
            core.NavigationStarting += (s, e) =>
            {
                if (e.Uri.StartsWith("data:") || e.Uri.StartsWith("about:") || IsOwn(e.Uri)) return;
                e.Cancel = true;
                OpenExternal(e.Uri);
            };
            core.NavigationCompleted += (s, e) =>
            {
                // HttpStatusCode is 0 only when no response came back; a 401 sign-in page is still a page
                if (!e.IsSuccess && e.HttpStatusCode == 0 && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) ShowOffline(e.WebErrorStatus.ToString());
            };
            core.WebMessageReceived += (s, e) =>
            {
                var msg = e.TryGetWebMessageAsString();
                if (msg == "retry") core.Navigate(server.ToString());
                else if (msg == "server") AskServer(true);
            };
            web.KeyDown += OnKey;
            core.Navigate(server.ToString());
        }

        void OnKey(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.F11) { SetFullscreen(!fullscreen); e.Handled = true; }
            else if (e.KeyCode == Keys.Escape && fullscreen) { SetFullscreen(false); e.Handled = true; }
            else if (e.KeyCode == Keys.F5 && web.CoreWebView2 != null) { web.CoreWebView2.Reload(); e.Handled = true; }
        }

        bool IsOwn(string uri)
        {
            Uri u;
            return Uri.TryCreate(uri, UriKind.Absolute, out u) && u.Host.Equals(server.Host, StringComparison.OrdinalIgnoreCase) && u.Port == server.Port;
        }

        void ShowOffline(string reason)
        {
            var html = "<!doctype html><html><head><meta charset=utf-8><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#1b1b1f;color:#e4e1e6;font:16px 'Segoe UI',sans-serif;text-align:center}" +
                "button{margin:6px;padding:10px 22px;border:0;border-radius:20px;font:inherit;cursor:pointer;background:#adc6ff;color:#102f60}button.alt{background:#303034;color:#e4e1e6}p{color:#c7c5d0}</style></head><body><div>" +
                "<h2>Can't reach your Tachiyomi Web server</h2><p>" + System.Net.WebUtility.HtmlEncode(server.Host) + " · " + System.Net.WebUtility.HtmlEncode(reason) + "</p>" +
                "<button onclick=\"chrome.webview.postMessage('retry')\">Try again</button><button class=alt onclick=\"chrome.webview.postMessage('server')\">Change server</button></div></body></html>";
            web.CoreWebView2.NavigateToString(html);
        }

        /// <summary>Asks for the server address. Returns false if cancelled on first run.</summary>
        bool AskServer(bool navigate)
        {
            var current = server != null ? server.ToString().TrimEnd('/') : "";
            while (true)
            {
                var value = Prompt("Tachiyomi Web server", "Address of your Tachiyomi Web server:", current);
                if (value == null) return server != null;
                value = value.Trim();
                if (value.Length == 0)
                {
                    MessageBox.Show(this, "Enter your server's address.", "Tachiyomi Web", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    continue;
                }
                if (!value.StartsWith("http://") && !value.StartsWith("https://")) value = "https://" + value;
                Uri u;
                if (Uri.TryCreate(value, UriKind.Absolute, out u) && !string.IsNullOrEmpty(u.Host))
                {
                    server = u;
                    Settings.Set("server", u.ToString());
                    if (navigate && web.CoreWebView2 != null) web.CoreWebView2.Navigate(u.ToString());
                    return true;
                }
                MessageBox.Show(this, "That isn't a web address.", "Tachiyomi Web", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                current = value;
            }
        }

        string Prompt(string title, string label, string value)
        {
            using (var f = new Form())
            {
                f.Text = title;
                f.FormBorderStyle = FormBorderStyle.FixedDialog;
                f.StartPosition = FormStartPosition.CenterParent;
                f.MinimizeBox = f.MaximizeBox = false;
                f.ClientSize = new Size(420, 130);
                f.Font = new Font("Segoe UI", 9.5f);
                var l = new Label { Text = label, Left = 14, Top = 14, Width = 390 };
                var t = new TextBox { Text = value, Left = 14, Top = 40, Width = 390 };
                var ok = new Button { Text = "OK", DialogResult = DialogResult.OK, Left = 238, Top = 84, Width = 80 };
                var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Left = 324, Top = 84, Width = 80 };
                f.Controls.AddRange(new Control[] { l, t, ok, cancel });
                t.HandleCreated += (s, e) => SendMessage(t.Handle, EM_SETCUEBANNER, (IntPtr)1, Settings.ExampleServer);
                f.AcceptButton = ok;
                f.CancelButton = cancel;
                return f.ShowDialog(this) == DialogResult.OK ? t.Text : null;
            }
        }

        void SetFullscreen(bool on)
        {
            if (on == fullscreen) return;
            fullscreen = on;
            if (on)
            {
                stateBeforeFullscreen = WindowState;
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Normal; // needed so Maximized covers the taskbar
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                FormBorderStyle = FormBorderStyle.Sizable;
                WindowState = stateBeforeFullscreen;
            }
        }

        static void OpenExternal(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        void RestoreBounds_()
        {
            StartPosition = FormStartPosition.Manual;
            var b = Settings.Get("bounds", null);
            Rectangle r = Rectangle.Empty;
            if (b != null)
            {
                var p = b.Split(',');
                int x, y, w, h;
                if (p.Length == 4 && int.TryParse(p[0], out x) && int.TryParse(p[1], out y) && int.TryParse(p[2], out w) && int.TryParse(p[3], out h)) r = new Rectangle(x, y, w, h);
            }
            var screen = Screen.FromPoint(r.IsEmpty ? Cursor.Position : r.Location).WorkingArea;
            if (r.IsEmpty || !screen.IntersectsWith(r))
            {
                var w = Math.Min(1280, screen.Width - 80);
                var h = Math.Min(860, screen.Height - 80);
                r = new Rectangle(screen.Left + (screen.Width - w) / 2, screen.Top + (screen.Height - h) / 2, w, h);
            }
            Bounds = r;
            if (Settings.Get("maximized", "0") == "1") WindowState = FormWindowState.Maximized;
        }

        void SaveBounds()
        {
            try
            {
                if (fullscreen) return;
                var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                Settings.Set("bounds", r.X + "," + r.Y + "," + r.Width + "," + r.Height);
                Settings.Set("maximized", WindowState == FormWindowState.Maximized ? "1" : "0");
            }
            catch { }
        }
    }
}
