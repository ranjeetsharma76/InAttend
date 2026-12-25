using System;

static class LauncherFixture {
    static int Main(string[] args) {
        if(args.Length==1 && args[0]=="readiness") {
            const string lifecycle="{\"locked\":true}", healthy="{\"ok\":true}", ready="{\"dbProvider\":\"mssql\",\"setupRequired\":false,\"setupRecoveryRequired\":false}";
            if(!Installer.SetupIsReady(lifecycle,ready,healthy))return 1;
            if(Installer.SetupIsReady("{\"locked\":false}",ready,healthy))return 2;
            if(Installer.SetupIsReady(lifecycle,ready.Replace("mssql","sqlite"),healthy))return 3;
            if(Installer.SetupIsReady(lifecycle,ready.Replace("setupRequired\":false","setupRequired\":true"),healthy))return 4;
            if(Installer.SetupIsReady(lifecycle,ready.Replace("setupRecoveryRequired\":false","setupRecoveryRequired\":true"),healthy))return 5;
            if(Installer.SetupIsReady(lifecycle,ready,"{\"ok\":false}"))return 6;
            if(Installer.SetupIsReady(lifecycle,"{}",healthy))return 7;
            string programFiles=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            if(!InAttendLauncher.NeedsElevation(System.IO.Path.Combine(programFiles,"InAttend"),false))return 9;
            if(InAttendLauncher.NeedsElevation(System.IO.Path.Combine(programFiles,"InAttend"),true))return 10;
            return 0;
        }
        if(args.Length==3&&args[0]=="listener") {
            int port=Int32.Parse(args[2]);
            Console.WriteLine(InAttendLauncher.FindListener(args[1],port));
            Console.WriteLine(InAttendLauncher.Healthy(port));
            return 0;
        }
        return 8;
    }
}
