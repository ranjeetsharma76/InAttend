using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

sealed class Installer : Form {
    readonly TextBox destination = new TextBox(), token = new TextBox();
    readonly Label title = new Label(), description = new Label(), status = new Label();
    readonly Button browse = new Button(), action = new Button(), copy = new Button(), open = new Button();
    bool installing, setupStarted;
    System.Windows.Forms.Timer completionTimer;
    Installer() {
        Text = "InAttend Setup"; ClientSize = new Size(720, 490); MinimumSize = new Size(720, 490);
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen; BackColor = Color.White; Font = new Font("Segoe UI", 10);
        var header = new Panel { Dock = DockStyle.Top, Height = 82, BackColor = Color.FromArgb(12, 28, 49) };
        header.Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(30, 20), Size = new Size(42, 42) });
        header.Controls.Add(new Label { Text = "inAttend", ForeColor = Color.White, Font = new Font("Segoe UI", 22, FontStyle.Bold), AutoSize = true, Location = new Point(85, 18) }); Controls.Add(header);
        title.SetBounds(38, 108, 630, 35); title.Font = new Font("Segoe UI", 17, FontStyle.Bold); title.Text = "Install InAttend"; Controls.Add(title);
        description.SetBounds(40, 155, 635, 76); description.Text = "Install using the Windows account that will run InAttend. Program Files requires running setup as administrator. SQL Server 2022 or 2025 must already be available."; Controls.Add(description);
        destination.SetBounds(40, 253, 490, 30); destination.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "InAttend"); Controls.Add(destination);
        browse.SetBounds(542, 251, 120, 33); browse.Text = "Browse..."; browse.Click += Browse; Controls.Add(browse);
        token.SetBounds(40, 253, 490, 30); token.ReadOnly = true; token.Visible = false; Controls.Add(token);
        copy.SetBounds(542, 251, 120, 33); copy.Text = "Copy token"; copy.Visible = false; copy.Click += delegate { try { Clipboard.SetText(token.Text); status.Text = "Token copied. Paste it into the setup wizard."; } catch { status.Text = "Select and copy the token manually."; } }; Controls.Add(copy);
        status.SetBounds(40, 304, 630, 58); status.ForeColor = Color.FromArgb(67, 86, 103); Controls.Add(status);
        var brandPanel = new Panel { Location = new Point(40, 382), Size = new Size(305, 65), BackColor = Color.FromArgb(235, 247, 245) };
        brandPanel.Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(12, 13), Size = new Size(36, 36) });
        brandPanel.Controls.Add(new Label { Text = "YOUR WORKFORCE, IN SYNC", Font = new Font("Segoe UI", 8, FontStyle.Bold), ForeColor = Color.FromArgb(13, 110, 102), Location = new Point(58, 12), AutoSize = true });
        brandPanel.Controls.Add(new Label { Text = "Attendance  ·  Leave  ·  People", Font = new Font("Segoe UI", 9), ForeColor = Color.FromArgb(55, 75, 91), Location = new Point(58, 32), AutoSize = true });
        Controls.Add(brandPanel);
        action.SetBounds(490, 405, 172, 42); action.Text = "Install"; action.BackColor = Color.FromArgb(13, 148, 136); action.ForeColor = Color.White; action.FlatStyle = FlatStyle.Flat; action.Click += Install; Controls.Add(action);
        open.SetBounds(490, 405, 172, 42); open.Text = "Open setup"; open.BackColor = action.BackColor; open.ForeColor = Color.White; open.FlatStyle = FlatStyle.Flat; open.Visible = false; open.Click += delegate { OpenSetup(); }; Controls.Add(open);
        var close = new Button { Text = "Close", Location = new Point(385, 405), Size = new Size(90, 42), FlatStyle = FlatStyle.Flat }; close.Click += delegate { Close(); }; Controls.Add(close);
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (installing) { e.Cancel = true; return; }
            if (setupStarted && MessageBox.Show("Keep this window open until the browser setup is complete. The one-time token is shown here. Close anyway?", "InAttend Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) e.Cancel = true;
        };
        FormClosed += delegate { if (completionTimer != null) completionTimer.Dispose(); };
    }
    void Browse(object sender, EventArgs e) {
        using (var dialog = new FolderBrowserDialog { Description = "Choose the parent folder for a new InAttend installation" })
            if (dialog.ShowDialog(this) == DialogResult.OK) destination.Text = Path.Combine(dialog.SelectedPath, "InAttend");
    }
    static string RandomHex() { byte[] b = new byte[32]; using (var r = RandomNumberGenerator.Create()) r.GetBytes(b); return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant(); }
    static bool IsProgramFilesPath(string path) {
        string programFiles = Path.GetFullPath(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        return path.StartsWith(programFiles, StringComparison.OrdinalIgnoreCase);
    }
    static bool IsElevatedAdministrator() {
        using (var identity = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }
    static void ProtectDirectory(string path) {
        var acl = new DirectorySecurity(); acl.SetAccessRuleProtection(true, false);
        foreach (var sid in new[] { WindowsIdentity.GetCurrent().User, new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null) })
            acl.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        Directory.CreateDirectory(path, acl);
    }
    static void Extract(string root) {
        string prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
            foreach (var entry in zip.Entries) {
                string target = Path.GetFullPath(Path.Combine(root, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid installer path.");
                if (entry.FullName.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (var input = entry.Open()) using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None)) input.CopyTo(output);
            }
        }
    }
    void OpenSetup() {
        try { Process.Start(new ProcessStartInfo("http://127.0.0.1:3000") { UseShellExecute = true }); }
        catch { status.Text = "Open http://127.0.0.1:3000 in your browser to continue."; }
    }
    static string LocalJson(string path) {
        try {
            var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3000"+path);
            request.Proxy=null;request.Timeout=1200;request.ReadWriteTimeout=1200;request.AllowAutoRedirect=false;
            using(var response=(HttpWebResponse)request.GetResponse()) {
                if(response.StatusCode!=HttpStatusCode.OK||!(response.ContentType??"").StartsWith("application/json",StringComparison.OrdinalIgnoreCase))return "";
                using(var reader=new StreamReader(response.GetResponseStream())) {char[] data=new char[8192];int count=reader.ReadBlock(data,0,data.Length);return new String(data,0,count);}
            }
        } catch(WebException) { return ""; } catch(IOException) { return ""; }
    }
    static bool JsonFlag(string json,string key,bool value) {
        return Regex.IsMatch(json,"\\\""+Regex.Escape(key)+"\\\"\\s*:\\s*"+(value?"true":"false")+"(?=\\s*[,}])",RegexOptions.IgnoreCase);
    }
    public static bool SetupIsReady(string lifecycle,string status,string health) {
        return JsonFlag(lifecycle,"locked",true)&&JsonFlag(status,"setupRequired",false)&&JsonFlag(status,"setupRecoveryRequired",false)&&JsonFlag(health,"ok",true)&&Regex.IsMatch(status,"\\\"dbProvider\\\"\\s*:\\s*\\\"mssql\\\"",RegexOptions.IgnoreCase);
    }
    void WatchForCompletion() {
        completionTimer=new System.Windows.Forms.Timer { Interval=1500 };
        completionTimer.Tick+=async delegate {
            completionTimer.Stop();
            bool ready=await Task.Run(()=>SetupIsReady(LocalJson("/api/setup/lifecycle"),LocalJson("/api/status"),LocalJson("/api/health")));
            if(IsDisposed)return;
            if(ready){setupStarted=false;Close();}else completionTimer.Start();
        };
        completionTimer.Start();
    }
    static bool CreateShortcut(string root) {
        try {
            string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "InAttend.lnk");
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic shortcut = shell.CreateShortcut(path);
            if (File.Exists(path)) {
                string existing = (string)shortcut.TargetPath, arguments = (string)shortcut.Arguments;
                string perUser = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"InAttend\Launcher\InAttend.exe");
                bool installed = String.Equals(existing, Path.Combine(root, "InAttend.exe"), StringComparison.OrdinalIgnoreCase) && String.IsNullOrEmpty(arguments);
                bool repaired = String.Equals(existing, perUser, StringComparison.OrdinalIgnoreCase) && String.Equals(arguments, "--install-root \"" + root + "\"", StringComparison.OrdinalIgnoreCase);
                if (!installed && !repaired) return false;
            }
            shortcut.TargetPath = Path.Combine(root, "InAttend.exe"); shortcut.WorkingDirectory = root;
            shortcut.Arguments = "";
            shortcut.IconLocation = Path.Combine(root, "InAttend.exe") + ",0";
            shortcut.Description = "Start InAttend"; shortcut.Save(); return true;
        } catch { return false; }
    }
    static bool RegisterUninstaller(string root) {
        try {
            byte[] hash; using (var sha = SHA256.Create()) hash = sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(root).TrimEnd('\\').ToUpperInvariant()));
            string key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\InAttend-" + BitConverter.ToString(hash, 0, 8).Replace("-", "");
            using (var entry = Registry.CurrentUser.CreateSubKey(key)) {
                entry.SetValue("DisplayName", "InAttend"); entry.SetValue("Publisher", "InAttend");
                entry.SetValue("DisplayVersion", "0.1.0"); entry.SetValue("InstallLocation", root);
                entry.SetValue("UninstallString", "\"" + Path.Combine(root, "UninstallInAttend.exe") + "\"");
                entry.SetValue("DisplayIcon", Path.Combine(root, "InAttend.exe"));
                entry.SetValue("NoModify", 1, RegistryValueKind.DWord); entry.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
            return true;
        } catch { return false; }
    }
    static Process PrepareAndStart(string root, string setupToken, string vaultKey, int port) {
        ProtectDirectory(root); Extract(root);
        File.WriteAllText(Path.Combine(root, ".inattend-installation"), "InAttend installation v1", new UTF8Encoding(false));
        string setup = Path.Combine(root, @".data\production-setup"), secrets = Path.Combine(root, @".data\secrets");
        Directory.CreateDirectory(setup); Directory.CreateDirectory(secrets);
        var start = new ProcessStartInfo(Path.Combine(root, @"runtime\node.exe"), "scripts/start-prod.mjs") { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true };
        foreach (string key in new[] { "DATABASE_URL", "INATTEND_BOOTSTRAP_DATABASE_URL", "INATTEND_COMPANY_DB_URLS", "INATTEND_SINGLE_SQL_IDENTITY", "INATTEND_SINGLE_SQL_COMPANIES", "INATTEND_SQL_SECRET_REF", "INATTEND_SQL_SECRET_DIR_B64", "INATTEND_TRUSTED_TENANT_ROUTING", "INATTEND_MSSQL_SINGLE_ORG", "INATTEND_MSSQL_FLAG_STORAGE", "INATTEND_SERVICE_HOST", "INATTEND_DESKTOP_AUTOSTOP" }) start.EnvironmentVariables.Remove(key);
        start.EnvironmentVariables["NODE_ENV"] = "production"; start.EnvironmentVariables["DB_PROVIDER"] = "sqlite"; start.EnvironmentVariables["HOST"] = "127.0.0.1"; start.EnvironmentVariables["PORT"] = port.ToString();
        start.EnvironmentVariables["SQLITE_PATH"] = Path.Combine(setup, "bootstrap.db"); start.EnvironmentVariables["INATTEND_INSTALL_STATE_PATH"] = Path.Combine(setup, "installation-state.json");
        start.EnvironmentVariables["INATTEND_MSSQL_ENV_OUTPUT"] = Path.Combine(root, ".env.mssql"); start.EnvironmentVariables["INATTEND_EXPERIMENTAL_SINGLE_SQL_SETUP"] = "1";
        start.EnvironmentVariables["INATTEND_SQL_SECRET_DIR"] = secrets; start.EnvironmentVariables["INATTEND_SETUP_KEY"] = setupToken; start.EnvironmentVariables["INATTEND_SECRET_KEY"] = vaultKey; start.EnvironmentVariables["INATTEND_DESKTOP_SETUP"] = "1";
        var child = Process.Start(start); bool ready = false;
        try {
            for (int i = 0; i < 30; i++) {
                if (child.HasExited) throw new IOException("The setup server exited. Check prerequisites and the installation folder.");
                try { var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/setup/lifecycle"); request.Proxy = null; request.Timeout = 1000; using (var response = (HttpWebResponse)request.GetResponse()) { if (response.StatusCode == HttpStatusCode.OK) { ready = true; break; } } } catch (WebException) { }
                System.Threading.Thread.Sleep(500);
            }
            if (!ready) throw new IOException("The setup server did not respond. Inspect the installation before retrying.");
            return child;
        } catch { if (!child.HasExited) { child.Kill(); child.WaitForExit(); } throw; }
    }
    async void Install(object sender, EventArgs e) {
        string root;
        try {
            root = Path.GetFullPath(destination.Text.Trim());
            if (Directory.Exists(root) || File.Exists(root)) throw new IOException("Choose a new folder that does not already exist.");
            if (root.StartsWith(@"\\") || root.IndexOfAny(new[] { '%', '"', '\r', '\n' }) >= 0) throw new IOException("Choose a local folder without percent signs.");
            if (IsProgramFilesPath(root) && !IsElevatedAdministrator()) throw new IOException("To install in Program Files, close setup and run it as administrator using the same Windows account that will run InAttend.");
            if (IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Length > 0)
                foreach (var item in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) if (item.Port == 3000) throw new IOException("Port 3000 is already in use. Stop the existing application before installing.");
        } catch (Exception ex) { MessageBox.Show(ex.Message, "InAttend Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
        installing = true; action.Enabled = false; browse.Enabled = false; destination.Enabled = false; status.Text = "Installing application files. This may take a few minutes...";
        string setupToken = RandomHex(), vaultKey = RandomHex();
        try {
            await Task.Run(() => PrepareAndStart(root, setupToken, vaultKey, 3000));
            bool shortcutCreated = CreateShortcut(root);
            bool uninstallRegistered = RegisterUninstaller(root);
            setupStarted = true; title.Text = "Continue in your browser";
            description.Text = "Copy this one-time token, then open the guided setup. Choose SQL Server, test the connection, and create the first administrator. Keep this window open until setup is complete.";
            destination.Visible = false; browse.Visible = false; action.Visible = false; token.Text = setupToken; token.Visible = true; copy.Visible = true; open.Visible = true;
            status.Text = (shortcutCreated ? "Use InAttend in the Start menu to open the app later. " : "Use InAttend.exe in the installation folder to open the app later. ") + (uninstallRegistered ? "Uninstall is available in Windows Settings. " : "To remove the app, run UninstallInAttend.exe in the installation folder. ") + "Automatic startup and backups need separate configuration.";
            WatchForCompletion();
            OpenSetup();
        } catch (Exception ex) { status.Text = "Installation stopped. A partial folder may remain; inspect it before retrying."; MessageBox.Show(ex.Message, "InAttend Setup", MessageBoxButtons.OK, MessageBoxIcon.Error); }
        finally { installing = false; }
    }
    [STAThread] static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--verify-payload") {
            try { using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")) using (var z = new ZipArchive(s, ZipArchiveMode.Read)) { bool node = false, ui = false, launcher = false, uninstaller = false; foreach (var entry in z.Entries) { string name = entry.FullName.Replace('\\', '/'); node |= name == "runtime/node.exe"; ui |= name == "dist/index.html"; launcher |= name == "InAttend.exe"; uninstaller |= name == "UninstallInAttend.exe"; } return node && ui && launcher && uninstaller ? 0 : 1; } } catch { return 1; }
        }
        if (args.Length == 2 && args[0] == "--extract-only") {
            try { string path = Path.GetFullPath(args[1]); if (Directory.Exists(path) || File.Exists(path) || path.StartsWith(@"\\")) return 2; ProtectDirectory(path); Extract(path); return 0; } catch { return 1; }
        }
        if (args.Length == 3 && args[0] == "--smoke-install") {
            try {
                string path = Path.GetFullPath(args[1]); int port = Int32.Parse(args[2]);
                if (Directory.Exists(path) || File.Exists(path) || path.StartsWith(@"\\") || port < 1024 || port > 65535 || port == 3000) return 2;
                foreach (var item in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) if (item.Port == port) return 2;
                var child = PrepareAndStart(path, "fixture-only-setup-token-000000000000000000", "fixture-only-vault-key-00000000000000000000", port);
                if (!child.HasExited) { child.Kill(); child.WaitForExit(); } return 0;
            } catch { return 1; }
        }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); Application.Run(new Installer()); return 0;
    }
}
