using System;
using System.Diagnostics;
using System.IO;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

// Runs only synthetic recovery tests under the SCM identity of the temporary InAttend service.
sealed class RecoveryServiceHost : ServiceBase {
    readonly string root, node, output;
    Process child;
    RecoveryServiceHost(string root, string node, string output) {
        ServiceName = "InAttend";
        this.root = root; this.node = node; this.output = output;
    }
    protected override void OnStart(string[] args) {
        if (!String.Equals(WindowsIdentity.GetCurrent().Name, @"NT SERVICE\InAttend", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Unexpected service identity.");
        new Thread(RunTests) { IsBackground = true }.Start();
    }
    void RunTests() {
        var log = new StringBuilder();
        log.AppendLine("Windows identity: " + WindowsIdentity.GetCurrent().Name);
        int code = -1;
        try {
            var start = new ProcessStartInfo(node, "--test tests/windows-org-secret-store.test.js tests/mssql-service-recovery.test.js") {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.EnvironmentVariables["TEMP"] = output;
            start.EnvironmentVariables["TMP"] = output;
            child = new Process { StartInfo = start };
            child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) lock (log) log.AppendLine(e.Data); };
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) lock (log) log.AppendLine(e.Data); };
            child.Start(); child.BeginOutputReadLine(); child.BeginErrorReadLine();
            if (!child.WaitForExit(120000)) { child.Kill(); child.WaitForExit(); throw new System.TimeoutException("Recovery tests timed out."); }
            child.WaitForExit(); code = child.ExitCode;
        } catch (Exception e) { lock (log) log.AppendLine(e.ToString()); }
        lock (log) File.WriteAllText(Path.Combine(output, "test-output.txt"), log.ToString());
        File.WriteAllText(Path.Combine(output, "result.txt"), code.ToString());
    }
    protected override void OnStop() {
        if (child != null && !child.HasExited) { child.Kill(); child.WaitForExit(); }
    }
    static int Main(string[] args) {
        if (args.Length != 3) return 2;
        ServiceBase.Run(new RecoveryServiceHost(args[0], args[1], args[2]));
        return 0;
    }
}
