using System;
using System.Reflection;
using Microsoft.Win32;

static class UninstallerFixture {
    static int Main(string[] args) {
        try {
            if (args[0] == "ownership") {
                var root=args[1];var perUser=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"InAttend\Launcher\InAttend.exe");
                if(!InAttendUninstaller.IsOwnedShortcut(root,System.IO.Path.Combine(root,"InAttend.exe"),""))return 10;
                if(!InAttendUninstaller.IsOwnedShortcut(root,perUser,"--install-root \""+root+"\""))return 11;
                if(InAttendUninstaller.IsOwnedShortcut(root,perUser,"--install-root \"C:\\Elsewhere\""))return 12;
                if(InAttendUninstaller.IsOwnedShortcut(root,System.IO.Path.Combine(root,"Unrelated.exe"),""))return 13;
                return 0;
            }
            if (args[0] == "registration") {
                string key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + InAttendUninstaller.RegistrationName(args[1]);
                if (Registry.CurrentUser.OpenSubKey(key) != null) return 3;
                try {
                    var register = typeof(Installer).GetMethod("RegisterUninstaller", BindingFlags.Static | BindingFlags.NonPublic);
                    if (!(bool)register.Invoke(null, new object[]{args[1]})) return 4;
                    using (var entry = Registry.CurrentUser.OpenSubKey(key)) if (entry == null || (string)entry.GetValue("InstallLocation") != args[1]) return 5;
                    typeof(InAttendUninstaller).GetMethod("RemoveRegistration", BindingFlags.Static | BindingFlags.NonPublic).Invoke(null, new object[]{args[1]});
                    using (var entry = Registry.CurrentUser.OpenSubKey(key)) if (entry != null) return 6;
                    return 0;
                } finally {
                    bool owned;
                    using (var entry = Registry.CurrentUser.OpenSubKey(key)) owned = entry != null && (string)entry.GetValue("InstallLocation") == args[1];
                    if (owned) Registry.CurrentUser.DeleteSubKeyTree(key, false);
                }
            }
            string[] files;
            if (args[0] == "valid") files = new[]{"dist/index.html", "runtime/node.exe"};
            else if (args[0] == "traversal") files = new[]{"dist/index.html", "../outside.txt"};
            else if (args[0] == "protected") files = new[]{"dist/index.html", ".data/secrets/secret.dpapi"};
            else return 2;
            InAttendUninstaller.RemoveFiles(args[1], files); return 0;
        } catch { return 1; }
    }
}
