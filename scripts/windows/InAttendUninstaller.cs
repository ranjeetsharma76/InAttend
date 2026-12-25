using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

static class InAttendUninstaller {
    const string Marker = ".inattend-installation";
    const string MarkerValue = "InAttend installation v1";
    const string RegistryRoot = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\";

    public static string RegistrationName(string root) {
        using (var sha = SHA256.Create()) {
            var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar).ToUpperInvariant()));
            return "InAttend-" + BitConverter.ToString(bytes, 0, 8).Replace("-", "");
        }
    }
    static bool Elevated() { using (var user = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(user).IsInRole(WindowsBuiltInRole.Administrator); }
    static bool UnderProgramFiles(string root) {
        foreach (var item in new[]{Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)})
            if (!String.IsNullOrEmpty(item) && (root + "\\").StartsWith(Path.GetFullPath(item).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }
    static void CheckRoot(string root) {
        root = Path.GetFullPath(root).TrimEnd('\\');
        if (root.Length < 4 || root.StartsWith(@"\\") || root.Equals(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase) || !Directory.Exists(root)) throw new IOException("Invalid installation folder.");
        for (var dir = new DirectoryInfo(root); dir != null; dir = dir.Parent)
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("Installation folder and its parent folders cannot be links.");
        var marker = Path.Combine(root, Marker);
        if (!File.Exists(marker) || (File.GetAttributes(marker) & FileAttributes.ReparsePoint) != 0 || File.ReadAllText(marker).Trim() != MarkerValue) throw new IOException("Installation marker is missing or invalid.");
    }
    static string CheckedPath(string root, string relative) {
        if (String.IsNullOrWhiteSpace(relative) || Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0) throw new IOException("Invalid application file path.");
        var segments = relative.Replace('/', '\\').Split('\\');
        if (segments.Any(s => s.Length == 0 || s == "." || s == "..") || segments[0].Equals(".data", StringComparison.OrdinalIgnoreCase) || segments[0].StartsWith(".env", StringComparison.OrdinalIgnoreCase)) throw new IOException("Protected path in application manifest.");
        string target = Path.GetFullPath(Path.Combine(root, Path.Combine(segments)));
        if (!target.StartsWith(root.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("Application file is outside installation folder.");
        string part = root;
        foreach (string segment in segments) {
            part = Path.Combine(part, segment);
            if ((File.Exists(part) || Directory.Exists(part)) && (File.GetAttributes(part) & FileAttributes.ReparsePoint) != 0) throw new IOException("A linked application path needs manual inspection: " + relative);
        }
        return target;
    }
    public static void RemoveFiles(string root, IEnumerable<string> entries) {
        root = Path.GetFullPath(root).TrimEnd('\\'); CheckRoot(root);
        var files = entries.Select(entry => CheckedPath(root, entry)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string file in files) {
            string dir = Path.GetDirectoryName(file);
            while (!String.IsNullOrEmpty(dir) && !dir.Equals(root, StringComparison.OrdinalIgnoreCase)) { directories.Add(dir); dir = Path.GetDirectoryName(dir); }
        }
        foreach (string file in files) if (File.Exists(file)) File.Delete(file);
        foreach (string dir in directories.OrderByDescending(x => x.Length)) if (Directory.Exists(dir)) { try { Directory.Delete(dir, false); } catch (IOException) { } }
    }
    static string[] Manifest() {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("uninstall-manifest.txt")) {
            if (stream == null) throw new IOException("Application manifest is missing.");
            using (var reader = new StreamReader(stream, Encoding.UTF8)) return reader.ReadToEnd().Split(new[]{'\r','\n'}, StringSplitOptions.RemoveEmptyEntries);
        }
    }
    static bool IsRunning(string root) {
        foreach (var process in Process.GetProcessesByName("node")) {
            using (process) {
                try { if (String.Equals(process.MainModule.FileName, Path.Combine(root, @"runtime\node.exe"), StringComparison.OrdinalIgnoreCase)) return true; }
                catch (System.ComponentModel.Win32Exception) { throw new IOException("Cannot check running application processes. Run as administrator and try again."); }
                catch (InvalidOperationException) { }
            }
        }
        return false;
    }
    public static bool IsOwnedShortcut(string root,string target,string arguments) {
        if(String.Equals(target,Path.Combine(root,"InAttend.exe"),StringComparison.OrdinalIgnoreCase)&&String.IsNullOrEmpty(arguments))return true;
        string perUser=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"InAttend\Launcher\InAttend.exe");
        return String.Equals(target,perUser,StringComparison.OrdinalIgnoreCase)&&String.Equals(arguments,"--install-root \""+root+"\"",StringComparison.OrdinalIgnoreCase);
    }
    static void RemoveShortcut(string root) {
        string shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "InAttend.lnk");
        if (!File.Exists(shortcut)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(shortcut);
        if (IsOwnedShortcut(root,(string)link.TargetPath,(string)link.Arguments)) File.Delete(shortcut);
    }
    static void RemoveRegistration(string root) {
        string key = RegistryRoot + RegistrationName(root);
        using (var entry = Registry.CurrentUser.OpenSubKey(key)) {
            if (entry == null) return;
            if (!String.Equals(entry.GetValue("InstallLocation") as string, root, StringComparison.OrdinalIgnoreCase)) throw new IOException("Windows uninstall registration does not match this installation.");
        }
        Registry.CurrentUser.DeleteSubKeyTree(key, false);
    }
    [STAThread] static int Main() {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        try {
            string executable = Assembly.GetExecutingAssembly().Location, root = Path.GetDirectoryName(executable);
            if (!Path.GetFileName(executable).Equals("UninstallInAttend.exe", StringComparison.OrdinalIgnoreCase)) throw new IOException("Run the uninstaller from its installation folder.");
            CheckRoot(root);
            if (UnderProgramFiles(root) && !Elevated()) { Process.Start(new ProcessStartInfo(executable) { UseShellExecute = true, Verb = "runas" }); return 0; }
            if (MessageBox.Show("Remove the InAttend application files?\n\nYour SQL Server database, SQL logins, configuration, protected credentials, backups and other user files will be kept. Stop InAttend and any InAttend service before continuing.\n\nThe uninstall program and installation marker remain in the folder.", "Uninstall InAttend", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            if (IsRunning(root)) throw new IOException("InAttend is still running. Stop any InAttend service and close the node.exe process from this installation's runtime folder, then try again. See the release guide for the exact command.");
            RemoveFiles(root, Manifest()); RemoveShortcut(root); RemoveRegistration(root);
            MessageBox.Show("InAttend application files were removed. Your database, configuration, credentials, backups and other user files were kept. The uninstaller and installation marker remain in the folder.", "Uninstall InAttend", MessageBoxButtons.OK, MessageBoxIcon.Information); return 0;
        } catch (Exception ex) { MessageBox.Show("Uninstall did not complete. " + ex.Message + "\n\nYour data was not intentionally removed. Close InAttend and retry, or ask an administrator for help.", "Uninstall InAttend", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
    }
}
