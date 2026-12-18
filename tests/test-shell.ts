import { existsSync } from "node:fs";
import { join } from "node:path";

// Git for Windows often adds only Git/cmd to PATH, leaving sh.exe in Git/bin.
const gitShell = join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "bin", "sh.exe");
export const testShell = process.platform === "win32" && existsSync(gitShell) ? gitShell : "sh";
