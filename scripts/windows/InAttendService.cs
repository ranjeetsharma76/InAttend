using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Threading;

sealed class InAttendService : ServiceBase {
    readonly string root, node;
    Process child;
    volatile bool stopping;

    InAttendService(string folder, string executable) {
        ServiceName = "InAttend";
        CanShutdown = true;
        root = folder;
        node = executable;
    }

    protected override void OnStart(string[] args) {
        var start = new ProcessStartInfo(node, "--env-file=.env.mssql scripts/start-prod.mjs") {
            UseShellExecute = false, CreateNoWindow = true,
            WorkingDirectory = root, RedirectStandardInput = true
        };
        start.EnvironmentVariables["INATTEND_SERVICE_HOST"] = "1";
        start.EnvironmentVariables["NODE_ENV"] = "production";
        start.EnvironmentVariables["HOST"] = "127.0.0.1";
        if (Environment.UserInteractive) start.Arguments += " --port 3198";
        child = Process.Start(start);
        child.Exited += delegate { if (!stopping) Environment.Exit(1); };
        child.EnableRaisingEvents = true;
        if (child.WaitForExit(1200)) throw new InvalidOperationException("InAttend exited during startup");
    }

    protected override void OnShutdown() { OnStop(); }

    protected override void OnStop() {
        stopping = true;
        if (child == null || child.HasExited) return;
        try { child.StandardInput.WriteLine("shutdown"); child.StandardInput.Close(); }
        catch (IOException) { }
        if (!child.WaitForExit(10000)) { child.Kill(); child.WaitForExit(); }
        child.Dispose();
    }

    static int Main(string[] args) {
        if (args.Length != 2 && !(args.Length == 3 && args[2] == "--smoke")) return 2;
        using (var host = new InAttendService(args[0],args[1])) {
            if (args.Length == 3 && args[2] == "--smoke") {
                try {
                    host.OnStart(new string[0]);
                    using (var client = new System.Net.WebClient()) {
                        client.Proxy = null;
                        for (int i = 0; i < 30; ++i) {
                            try {
                                if (client.DownloadString("http://127.0.0.1:3198/api/health").Contains("\"ok\":true")) return 0;
                            } catch (System.Net.WebException) {}
                            Thread.Sleep(500);
                        }
                    }
                    return 1;
                } finally { host.OnStop(); }
            }
            ServiceBase.Run(host);
            return 0;
        }
    }
}
