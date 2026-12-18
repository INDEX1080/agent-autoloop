import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Git for Windows often adds only Git/cmd to PATH, leaving sh.exe in Git/bin.
const gitShell = join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "bin", "sh.exe");
export const testShell = process.platform === "win32" && existsSync(gitShell) ? gitShell : "sh";

export const shellPath = (path: string) =>
  process.platform === "win32"
    ? path.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive) => "/" + drive.toLowerCase())
    : path;

// Run the Linux service cases in a dedicated test process. Never resolve systemctl from the host.
// Both the test process and the copied CLI need the same mapping before importing host/service.
export function linuxFixture(folder: string, systemctl: string, fileJunctions = false) {
  const preload = join(folder, "linux.cjs");
  writeFileSync(
    preload,
    `
const cp = require("node:child_process");
const exec = cp.execFileSync;
const spawn = cp.spawnSync;
const shell = ${JSON.stringify(testShell)};
const service = ${JSON.stringify(systemctl)};
cp.spawnSync = (file,args,opts) => file==="systemctl"
  ? spawn(shell,[service,...args],opts)
  : spawn(file,args,opts);
cp.execFileSync = (file,args,opts) => {
  if (file==="systemctl") return exec(shell,[service,...args],opts);
  if (file==="ps" && args[0]==="-p" && Number.isSafeInteger(Number(args[1]))) {
    const ps = require("node:path").join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
    return exec(ps,["-NoProfile","-NonInteractive","-Command","(Get-CimInstance Win32_Process -Filter 'ProcessId = "+Number(args[1])+"').CommandLine"],opts);
  }
  return exec(file,args,opts);
};
// The Linux CLI requests directory symlinks for Skills. Junctions need no Developer Mode.
const fs = require("node:fs");
const link = fs.symlinkSync;
fs.symlinkSync = (target,file,type) => link(target,file,type==="dir" ? "junction" : type);
// NTFS records the target of a junction to a file but cannot follow it as a directory.
// Resolve just those fixture links via readlink; ownership checks and unlink remain real.
if (${fileJunctions}) {
  const real = fs.realpathSync;
  const path = require("node:path");
  fs.realpathSync = Object.assign((file, ...args) => {
    if (typeof file==="string" && file.startsWith(process.env.USERPROFILE + path.sep) &&
        path.basename(file)==="agent-autoloop" && fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink())
      return real(fs.readlinkSync(file),...args);
    return real(file,...args);
  },{native:real.native});
}
Object.defineProperty(process,"platform",{value:"linux"});
require("node:module").syncBuiltinESMExports();
`,
  );
  return preload;
}

// For real Windows hubs in loop tests, record notification data without showing a tray icon.
export function desktopFixture(home: string) {
  if (process.platform !== "win32") return [];
  const preload = join(home, "notify.cjs");
  writeFileSync(
    preload,
    `
const cp=require("node:child_process");
const sync=cp.execFileSync, asyncExec=cp.execFile;
const decode=args=>Buffer.from(args.at(-1),"base64").toString("utf16le");
cp.execFileSync=(file,args,opts)=>{
 if(file.endsWith("powershell.exe") && decode(args).includes("Get-Process explorer")) return "True";
 return sync(file,args,opts);
};
cp.execFile=(file,args,opts,done)=>{
 if(!file.endsWith("powershell.exe")) return asyncExec(file,args,opts,done);
 const data=/FromBase64String\\('([^']+)'\\)/.exec(decode(args));
 if(!data) return asyncExec(file,args,opts,done);
 const {body}=JSON.parse(Buffer.from(data[1],"base64").toString());
 require("node:fs").appendFileSync(${JSON.stringify(join(home, "notified.txt"))},body+"\\n");
 setImmediate(done,null);
};
require("node:module").syncBuiltinESMExports();
`,
  );
  return ["--require", preload];
}
