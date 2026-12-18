// The plist an install writes must never stay world-writable: launchd refuses to load a plist others can write, and
// says only "Bootstrap failed: 5: Input/output error". Failure modes: an install from a umask-0 shell (a GUI app's)
// writes the plist born world-writable and the service never starts; a later reinstall rewrites the bytes but keeps
// the mode, so the machine stays broken however many times it reinstalls.
import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { testShell } from "./test-shell.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { setup } from "./helpers.ts";

const home = setup("service-plist");
const person = join(home, "person");
const fakes = join(home, "fakes");
mkdirSync(person);
mkdirSync(fakes);
process.env.USERPROFILE = process.env.HOME = person;
process.env.PATH = `${fakes}${delimiter}${process.env.PATH}`;
// `print` says no service is loaded, so the wait for the old one to be gone ends at once; the rest just succeed.
writeFileSync(
  join(fakes, "launchctl"),
  `#!/bin/sh
[ "$1" = "print" ] && exit 1
exit 0
`,
);
chmodSync(join(fakes, "launchctl"), 0o755);
const windows = process.platform === "win32";
const modes = new Map<string, number>();
if (windows) {
  Object.defineProperty(process, "getuid", { value: () => 501 });
  const exec = cp.execFileSync,
    spawn = cp.spawnSync;
  cp.execFileSync = ((file: string, args: string[]) => {
    assert.equal(file, "launchctl");
    return exec(testShell, [join(fakes, file), ...args]);
  }) as typeof exec;
  cp.spawnSync = ((file: string, args: string[]) => {
    assert.equal(file, "launchctl");
    return spawn(testShell, [join(fakes, file), ...args]);
  }) as typeof spawn;
  // NTFS does not retain Unix group bits. Record the mode requested by the real installer.
  const chmod = fs.chmodSync;
  fs.chmodSync = (file, mode) => {
    chmod(file, mode);
    modes.set(String(file), Number(mode));
  };
  syncBuiltinESMExports();
}
Object.defineProperty(process, "platform", { value: "darwin" });
const { installService } = await import("../host/service.ts");

const agents = join(person, "Library", "LaunchAgents");

test("a plist born world-writable is repaired by the next install, not just rewritten", () => {
  const umask = process.umask(0o000);
  try {
    installService(); // the incident: an install whose files are born world-writable
  } finally {
    process.umask(umask);
  }
  const [name] = readdirSync(agents);
  assert.match(name!, /^agent-autoloop.*\.plist$/);
  chmodSync(join(agents, name!), 0o666); // what the broken install left on the machine
  installService(); // a reinstall must fix the file, not only its contents
  assert.equal(windows ? modes.get(join(agents, name!)) : statSync(join(agents, name!)).mode & 0o777, 0o644);
});
