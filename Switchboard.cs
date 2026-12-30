// Windows entry point for the optional Switchboard preview.
// Other windows forward unchanged to the official executable appended to PATH by Codex.
using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Text.RegularExpressions;

class Switchboard {
    static Task Pump(Stream input, Stream output) {
        return Task.Factory.StartNew(delegate {
            var buf = new byte[65536];
            for (;;) {
                int n = input.Read(buf, 0, buf.Length);
                if (n == 0) return;
                output.Write(buf, 0, n);
                output.Flush();
            }
        },TaskCreationOptions.LongRunning);
    }
    static int Main(string[] args) {
        try {
            var id = Environment.GetEnvironmentVariable("SWITCHBOARD_PIPE");
            var secret = Environment.GetEnvironmentVariable("SWITCHBOARD_NONCE");
            var exe = "";
            var paths = Environment.GetEnvironmentVariable("PATH").Split(';');
            for (int i=paths.Length-1;i>=0;i--) {
                var dir = paths[i].Trim('"');
                if (!Regex.IsMatch(dir, @"^[a-z]:\\.*\\openai\.chatgpt-[0-9.a-z-]+\\bin\\windows-x86_64$", RegexOptions.IgnoreCase)) continue;
                exe = Path.Combine(dir, "codex.exe");
                break;
            }
            if (!File.Exists(exe)) return 10;
            if (id != null && Array.IndexOf(args,"app-server") >= 0) {
                if(!Regex.IsMatch(id,@"^sb-[a-f0-9]{48}$") || secret==null || !Regex.IsMatch(secret,@"^[a-f0-9]{64}$"))return 11;
                using(var pipe=new NamedPipeClientStream(".",id,PipeDirection.InOut,PipeOptions.Asynchronous,System.Security.Principal.TokenImpersonationLevel.Identification)) {
                    pipe.Connect(12000);
                    string header=secret+" "+Convert.ToBase64String(Encoding.UTF8.GetBytes(exe))+" "+Convert.ToBase64String(Encoding.UTF8.GetBytes(String.Join("\0",args)))+"\n";
                    var bytes=Encoding.ASCII.GetBytes(header);
                    pipe.Write(bytes,0,bytes.Length);
                    pipe.Flush();
                    if (pipe.ReadByte()!=43) return 12;
                    var send=Pump(Console.OpenStandardInput(),pipe);
                    var receive=Pump(pipe,Console.OpenStandardOutput());
                    Task.WaitAny(send,receive);
                    return 0;
                }
            }
            // The tail is already quoted by VS Code. Only the executable changes.
            string cmd = Environment.CommandLine;
            int end=cmd.StartsWith("\"") ? cmd.IndexOf('"',1)+1 : cmd.IndexOf(' ');
            var info=new ProcessStartInfo(exe,end>0?cmd.Substring(end).TrimStart():"");
            info.UseShellExecute=false;
            info.CreateNoWindow=true;
            info.EnvironmentVariables.Remove("SWITCHBOARD_PIPE");
            info.EnvironmentVariables.Remove("SWITCHBOARD_NONCE");
            info.RedirectStandardInput=true;
            info.RedirectStandardOutput=true;
            info.RedirectStandardError=true;
            using(var p=Process.Start(info)){
                var send=Pump(Console.OpenStandardInput(),p.StandardInput.BaseStream);
                send.ContinueWith(delegate(Task t){try{p.StandardInput.Close();}catch{}});
                var stdout=Pump(p.StandardOutput.BaseStream,Console.OpenStandardOutput());
                var stderr=Pump(p.StandardError.BaseStream,Console.OpenStandardError());
                p.WaitForExit();
                Task.WaitAll(new Task[]{stdout,stderr},3000);
                return p.ExitCode;
            }
        } catch {return 13;}
    }
}
