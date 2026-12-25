using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

static class InAttendLauncher {
    public enum Listener { Free, Own, Other, Unknown }
    [StructLayout(LayoutKind.Sequential)]
    struct TcpRow { public uint State, LocalAddress, LocalPort, RemoteAddress, RemotePort, OwningPid; }
    [DllImport("iphlpapi.dll", SetLastError=true)]
    static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int family, int tableClass, uint reserved);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int processId);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static string ProcessPath(int pid) {
        IntPtr handle=OpenProcess(0x1000,false,pid);
        if(handle==IntPtr.Zero)return null;
        try { var path=new StringBuilder(32768);int length=path.Capacity;return QueryFullProcessImageName(handle,0,path,ref length)?path.ToString():null; }
        finally { CloseHandle(handle); }
    }
    public static Listener FindListener(string root,int port) {
        int bytes=0;uint result=GetExtendedTcpTable(IntPtr.Zero,ref bytes,true,2,3,0);
        if(result!=122||bytes<4)return Listener.Unknown;
        IntPtr table=Marshal.AllocHGlobal(bytes);
        try {
            if(GetExtendedTcpTable(table,ref bytes,true,2,3,0)!=0)return Listener.Unknown;
            int count=Marshal.ReadInt32(table),rowSize=Marshal.SizeOf(typeof(TcpRow));
            if(count<0||count>(bytes-4)/rowSize)return Listener.Unknown;
            bool own=false;
            for(int i=0;i<count;i++) {
                var row=(TcpRow)Marshal.PtrToStructure(IntPtr.Add(table,4+i*rowSize),typeof(TcpRow));
                int listenPort=(ushort)IPAddress.NetworkToHostOrder((short)(row.LocalPort&0xffff));
                if(listenPort!=port)continue;
                string path=ProcessPath((int)row.OwningPid);
                if(path==null)return Listener.Unknown;
                if(!String.Equals(path,Path.Combine(root,@"runtime\node.exe"),StringComparison.OrdinalIgnoreCase))return Listener.Other;
                own=true;
            }
            return own?Listener.Own:Listener.Free;
        } finally { Marshal.FreeHGlobal(table); }
    }
    public static bool Healthy(int port) {
        try {
            var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:"+port+"/api/health");
            request.Proxy=null;request.Timeout=1500;request.ReadWriteTimeout=1500;request.AllowAutoRedirect=false;
            using(var response=(HttpWebResponse)request.GetResponse()) {
                if(response.StatusCode!=HttpStatusCode.OK||!(response.ContentType??"").StartsWith("application/json",StringComparison.OrdinalIgnoreCase))return false;
                using(var reader=new StreamReader(response.GetResponseStream())) {
                    char[] buffer=new char[2048];int count=reader.ReadBlock(buffer,0,buffer.Length);
                    return Regex.IsMatch(new String(buffer,0,count),"\\\"ok\\\"\\s*:\\s*true(?:\\s*[,}])");
                }
            }
        } catch(WebException) { return false; } catch(IOException) { return false; }
    }
    public static bool NeedsElevation(string root,bool elevated) {
        if(elevated)return false;
        foreach(string folder in new[]{Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)})
            if(!String.IsNullOrEmpty(folder)&&(root.TrimEnd('\\')+"\\").StartsWith(Path.GetFullPath(folder).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))return true;
        return false;
    }
    static bool WaitUntilReady(string root,int port,Process child) {
        var timer=Stopwatch.StartNew();
        while(timer.ElapsedMilliseconds<20000) {
            if(child!=null&&child.HasExited)return false;
            var state=FindListener(root,port);
            if(state==Listener.Other||state==Listener.Unknown)return false;
            if(state==Listener.Own&&Healthy(port))return true;
            Thread.Sleep(250);
        }
        return false;
    }
    [STAThread] static int Main(string[] args) {
        string root=AppDomain.CurrentDomain.BaseDirectory;
        try {
            if(args.Length==2&&args[0]=="--install-root"&&Path.IsPathRooted(args[1]))root=Path.GetFullPath(args[1]);
            else if(args.Length!=0)throw new ArgumentException("Invalid launch options.");
            root=Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
            string config=Path.Combine(root,".env.mssql"),runtime=Path.Combine(root,@"runtime\node.exe");
            if(!File.Exists(config)||!File.Exists(runtime)){MessageBox.Show("Complete the initial setup before starting InAttend.","InAttend");return 1;}
            const int port=3000;
            var listener=FindListener(root,port);
            if(listener==Listener.Other||listener==Listener.Unknown){MessageBox.Show("Port 3000 is in use by another application, or its owner could not be verified. Close the other application and try again.","InAttend");return 1;}
            Process process=null;
            if(listener==Listener.Free) {
                bool elevated;using(var identity=WindowsIdentity.GetCurrent())elevated=new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
                if(NeedsElevation(root,elevated)) {
                    string installed=Path.Combine(root,"InAttend.exe");
                    if(!File.Exists(installed))throw new IOException("The installed InAttend launcher is missing.");
                    Process.Start(new ProcessStartInfo(installed){UseShellExecute=true,Verb="runas",WorkingDirectory=root});return 0;
                }
                var start=new ProcessStartInfo(runtime,"--env-file=\""+config+"\" scripts/start-prod.mjs") {WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true};
                foreach(string key in new[]{"DATABASE_URL","INATTEND_BOOTSTRAP_DATABASE_URL","INATTEND_COMPANY_DB_URLS","INATTEND_SINGLE_SQL_IDENTITY","INATTEND_SINGLE_SQL_COMPANIES","INATTEND_SQL_SECRET_REF","INATTEND_SQL_SECRET_DIR_B64","INATTEND_TRUSTED_TENANT_ROUTING","INATTEND_SETUP_KEY","INATTEND_SECRET_KEY","INATTEND_MSSQL_FLAG_STORAGE","INATTEND_MSSQL_SINGLE_ORG","INATTEND_SERVICE_HOST"})start.EnvironmentVariables.Remove(key);
                start.EnvironmentVariables["NODE_ENV"]="production";start.EnvironmentVariables["HOST"]="127.0.0.1";start.EnvironmentVariables["PORT"]="3000";start.EnvironmentVariables["INATTEND_DESKTOP_AUTOSTOP"]="1";
                start.EnvironmentVariables["INATTEND_INSTALL_STATE_PATH"]=Path.Combine(root,@".data\production-setup\installation-state.json");
                process=Process.Start(start);
            }
            if(!WaitUntilReady(root,port,process)){MessageBox.Show("InAttend did not become ready. Check the SQL Server connection, application configuration and port 3000.","InAttend");return 1;}
            Process.Start(new ProcessStartInfo("http://127.0.0.1:3000") {UseShellExecute=true});return 0;
        } catch(Exception e) {MessageBox.Show("InAttend could not start: "+e.Message,"InAttend");return 1;}
    }
}
