using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class InAttendLauncher {
    [STAThread] static int Main() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string config = Path.Combine(root, ".env.mssql");
        if (!File.Exists(config)) { MessageBox.Show("Complete the initial setup before starting InAttend.", "InAttend"); return 1; }
        try {
            var start = new ProcessStartInfo(Path.Combine(root, @"runtime\node.exe"), "--env-file=\"" + config + "\" scripts/start-prod.mjs") {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
            };
            foreach (string key in new[] { "DATABASE_URL", "INATTEND_BOOTSTRAP_DATABASE_URL", "INATTEND_COMPANY_DB_URLS", "INATTEND_SINGLE_SQL_IDENTITY", "INATTEND_SINGLE_SQL_COMPANIES", "INATTEND_SQL_SECRET_REF", "INATTEND_SQL_SECRET_DIR_B64", "INATTEND_TRUSTED_TENANT_ROUTING", "INATTEND_SETUP_KEY", "INATTEND_SECRET_KEY", "INATTEND_MSSQL_FLAG_STORAGE", "INATTEND_MSSQL_SINGLE_ORG", "INATTEND_SERVICE_HOST" }) start.EnvironmentVariables.Remove(key);
            start.EnvironmentVariables["NODE_ENV"] = "production";
            start.EnvironmentVariables["HOST"] = "127.0.0.1";
            start.EnvironmentVariables["PORT"] = "3000";
            start.EnvironmentVariables["INATTEND_INSTALL_STATE_PATH"] = Path.Combine(root, @".data\production-setup\installation-state.json");
            var process = Process.Start(start);
            if (process.WaitForExit(2000)) { MessageBox.Show("InAttend could not start. Check the configuration, SQL Server and whether port 3000 is already in use.", "InAttend"); return 1; }
            Process.Start(new ProcessStartInfo("http://127.0.0.1:3000") { UseShellExecute = true });
            return 0;
        } catch (Exception e) { MessageBox.Show("InAttend could not start: " + e.Message, "InAttend"); return 1; }
    }
}
