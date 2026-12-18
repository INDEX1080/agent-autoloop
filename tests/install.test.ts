// install.sh, in a throwaway home with a PATH made of nothing but temporary folders. The program it sets up is a copy of this
// one and `git` is a stand-in that makes that copy, so nothing needs committing and no real folder can be written to. Failure
// cases: the command goes somewhere that isn't on PATH, so `agent-autoloop` isn't found right after installing; someone's own
// agent-autoloop is overwritten; with nowhere to put it, or someone else's coming first, the next step printed doesn't work; the next
// step says `try` when nothing has been started; it asks for sudo; the Node advice can't be followed as written, leaving out
// that Homebrew's node@24 isn't on PATH; running it again redoes the setup, or installs a service after --no-service.
// A normal umask or a pre-existing directory must not expose the database, event text or worker output to other users.
// A computer that only takes work can't join, because the installer has set a hub up on it first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { after, test } from "node:test";

import { testShell } from "./test-shell.ts";
import { powershell, psQuote } from "../host/command.ts";

const windows = process.platform === "win32";
const agentCommand = windows ? `"${process.execPath}"` : "true";
const sh = windows ? testShell : "/bin/sh";
const shellPath = (path: string) =>
  windows ? path.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive) => "/" + drive.toLowerCase()) : path;
const repo = join(import.meta.dirname, "..");
const script = join(repo, "install.sh");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "agent-autoloop-install-")));
const copy = join(dir, "the-program");
for (const part of ["bin", "cli", "host", "kernel", "plugins", "protocol", "skills", "worker", "package.json"]) {
  cpSync(join(repo, part), join(copy, part), { recursive: true });
}
// The copied CLI runs natively under Git Bash. Allow its private-directory ACL operation only.
// Record service calls instead of registering, stopping or starting a real Windows task.
const preload = join(dir, "service.cjs");
if (windows)
  writeFileSync(
    preload,
    `
const cp = require("node:child_process");
const exec = cp.execFileSync;
cp.execFileSync = (file, args, options) => {
  if (!file.toLowerCase().endsWith("powershell.exe")) return exec(file,args,options);
  const script = Buffer.from(args.at(-1),"base64").toString("utf16le");
  if (script.includes("ScheduledTask")) {
    require("node:fs").appendFileSync(require("node:path").join(process.env.USERPROFILE,"called"),script+"\\n");
    return "";
  }
  if (!script.includes("DirectorySecurity")) return "";
  return exec(file,args,options);
};
require("node:module").syncBuiltinESMExports();
`,
  );
const locked: string[] = [];
after(() => {
  for (const folder of locked) chmodSync(folder, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

const system = (name: string) => ["/bin", "/usr/bin"].map((place) => join(place, name)).find(existsSync)!;
const executable = (file: string, body: string) => {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

let people = 0;
/** Somebody's computer: a home, and a folder of the commands the script needs that it can't write to. */
function computer({ node = "real" }: { node?: "real" | "old" | "none" } = {}) {
  const person = join(dir, `person-${++people}`);
  const tools = join(person, "tools");
  mkdirSync(tools, { recursive: true });
  for (const name of ["mkdir", "ln", "cat", "cp", "chmod", "sed", "sort", "tail"])
    if (windows) {
      // Git Bash cannot apply mkdir -m on NTFS. The native CLI sets the ACL checked below.
      // A hard link preserves -ef without requiring the Windows symlink privilege.
      executable(
        join(tools, name),
        name === "mkdir"
          ? 'if [ "$1 $2 $3" = "-p -m 700" ]; then shift 3; exec /usr/bin/mkdir -p "$@"; fi; exec /usr/bin/mkdir "$@"'
          : name === "ln"
            ? 'exec /usr/bin/ln "$2" "$3"'
            : `exec /usr/bin/${name} "$@"`,
      );
    } else symlinkSync(system(name), join(tools, name));
  const called = join(person, "called");
  executable(
    join(tools, "git"),
    `echo "git $*" >> "${called}"
case " $* " in *" clone "*) for target; do :; done; cp -R "${copy}" "$target"; mkdir "$target/.git" ;; esac
[ "$3" != config ] || echo https://github.com/KKKKhazix/agent-autoloop.git`,
  );
  // `launchctl print` failing says nothing's loaded, which is what lets a first load go ahead at once.
  executable(join(tools, "launchctl"), `echo "launchctl $*" >> "${called}"\n[ "$1" != print ]`);
  executable(join(tools, "systemctl"), `echo "systemctl $*" >> "${called}"`);
  if (node === "real") {
    if (windows)
      executable(join(tools, "node"), `exec "${shellPath(process.execPath)}" --require "${shellPath(preload)}" "$@"`);
    else symlinkSync(process.execPath, join(tools, "node"));
  }
  if (node === "old") executable(join(tools, "node"), `[ "$1" = -v ] && echo v22.1.0 || exit 1`);
  chmodSync(tools, 0o555);
  locked.push(tools);
  const hub = join(person, ".agent-autoloop");
  const program = join(hub, "app", "bin", "agent-autoloop.ts");
  const local = join(person, ".local", "bin");
  const run = (path: string[], args = ["--no-service", "--command", agentCommand, "--port", "3999"], shell = sh) => {
    const env: NodeJS.ProcessEnv = { HOME: person, USERPROFILE: person, PATH: [...path, tools].join(":") };
    // A relative tools entry cannot be selected for installation, even where chmod cannot make it read-only.
    const argv = windows
      ? [
          "-c",
          'export HOME="$1" PATH="$2"; shift 2; exec /bin/sh "$@"',
          "installer",
          // Git Bash can map a concurrent shell's temp root to /tmp. Use the same spelling as PATH.
          shellPath(person),
          [...path.map(shellPath), "tools"].join(":"),
          shellPath(script),
          ...args,
        ]
      : [script, ...args];
    if (windows) {
      env.SystemRoot = process.env.SystemRoot;
      env.PATH = "";
      env.TEMP = made(join(person, "temp"));
    }
    return spawnSync(shell, argv, {
      cwd: person,
      windowsHide: true,
      env,
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  };
  return { person, tools, hub, program, local, called, run, folder: (name: string) => join(person, name) };
}
const made = (place: string) => {
  mkdirSync(place, { recursive: true });
  return place;
};
function checkLink(file: string, target: string) {
  if (windows) assert.equal(statSync(file, { bigint: true }).ino, statSync(target, { bigint: true }).ino);
  else assert.equal(readlinkSync(file), target);
}
const how = (program: string) => (windows ? `& ${psQuote(process.execPath)} ${psQuote(program)}` : program);
const isLink = (file: string) =>
  windows ? existsSync(file) : lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;

test("installation keeps data private even when its root already exists with mode 0755", () => {
  const it = computer();
  mkdirSync(it.hub, { mode: 0o755 });
  chmodSync(it.hub, 0o755);
  const done = it.run([it.local]);
  assert.equal(done.status, 0, done.stderr + done.stdout);
  if (windows)
    assert.equal(powershell(`[IO.Directory]::GetAccessControl(${psQuote(it.hub)}).AreAccessRulesProtected`), "True");
  else assert.equal(statSync(it.hub).mode & 0o777, 0o700);
});

test("a computer that only takes work joins through the installer, with nothing of a hub set up on it", () => {
  const it = computer();
  const done = it.run([it.local], ["join", "https://hub.test", "--worker", "mac", "--key", "k", "--no-service"]);
  assert.equal(done.status, 0, done.stderr + done.stdout);
  assert.deepEqual(JSON.parse(readFileSync(join(it.hub, "config.json"), "utf8")), {
    url: "https://hub.test",
    worker: { name: "mac", key: "k" },
  });
  assert.match(done.stdout, /接活/);
  checkLink(join(it.local, "agent-autoloop"), it.program);
  // A second try, with the key corrected, must say it did nothing rather than that it updated.
  const again = it.run([it.local], ["join", "https://hub.test", "--worker", "mac", "--key", "other", "--no-service"]);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /已经配置过了/);
  assert.equal(JSON.parse(readFileSync(join(it.hub, "config.json"), "utf8")).worker.key, "k");
});

// A relative link target would start in the bin folder, not where the installer found the program.
test("a relative install home gives the PATH link the same target as an absolute home", () => {
  const source = readFileSync(script, "utf8");
  // Evaluate just the path assignments and print the arguments to ln without creating the link.
  const paths = source.match(/^ROOT=[^\n]*\n[\s\S]*?^PROGRAM=[^\n]*/m)![0];
  const args = source.match(/^\s*ln -sf (.+)$/m)![1];
  for (const root of ["./my tools", "/work/my tools"]) {
    const probe = [paths, 'set -- "/home/u/.local/bin"', `printf '%s\\n' "$(pwd -P)" ${args}`].join("\n");
    const result = spawnSync(testShell, ["-c", probe], {
      env: { ...process.env, AGENT_AUTOLOOP_HOME: root },
      windowsHide: true,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const [cwd, target, link] = result.stdout.trim().split(/\r?\n/);
    const program = posix.resolve(cwd, root, "app/bin/agent-autoloop.ts");
    assert.equal(posix.resolve(posix.dirname(link), target), program);
    assert.ok(posix.isAbsolute(target), "the path printed for use from another folder is absolute");
  }
});

test("the command goes in ~/.local/bin when that's on PATH, even behind another place it could go", () => {
  const it = computer();
  const other = made(it.folder("other"));
  const done = it.run([other, it.local]);
  assert.equal(done.status, 0, done.stderr);
  checkLink(join(it.local, "agent-autoloop"), it.program);
  assert.ok(!isLink(join(other, "agent-autoloop")));
  const run = windows ? how(it.program) : "agent-autoloop";
  assert.ok(done.stdout.includes(`先运行 ${run} up 启动中台，再开一个终端运行 ${run} try`), done.stdout);
  assert.doesNotMatch(done.stdout, /alias/);
});

test("the same goes for dash, which is what sh is on Ubuntu", { skip: !existsSync("/bin/dash") }, () => {
  const it = computer();
  const done = it.run([it.local], undefined, "/bin/dash");
  assert.equal(done.status, 0, done.stderr);
  assert.ok(isLink(join(it.local, "agent-autoloop")));
  assert.doesNotMatch(done.stdout, /alias/);
});

test("with ~/.local/bin not on PATH it goes in the first place that is, and leaves ~/.local/bin alone", () => {
  const it = computer();
  const first = made(it.folder("first"));
  const second = made(it.folder("second"));
  const done = it.run(["relative/bin", ".", it.folder("not-there"), first, second]);
  assert.equal(done.status, 0, done.stderr);
  checkLink(join(first, "agent-autoloop"), it.program);
  assert.ok(!existsSync(it.local));
  assert.ok(!isLink(join(second, "agent-autoloop")));
  assert.ok(done.stdout.includes((windows ? how(it.program) : "agent-autoloop") + " try"));
  assert.doesNotMatch(done.stdout, /alias/);
});

test("someone's own agent-autoloop stays as it was, and the next step doesn't send them to it", () => {
  const it = computer();
  const theirs = made(it.local);
  executable(join(theirs, "agent-autoloop"), "echo their own");
  const after = made(it.folder("after"));
  const done = it.run([theirs, after]);
  assert.equal(done.status, 0, done.stderr);
  assert.match(readFileSync(join(theirs, "agent-autoloop"), "utf8"), /echo their own/);
  checkLink(join(after, "agent-autoloop"), it.program);
  assert.ok(done.stdout.includes(`先运行 ${how(it.program)} up`));
  assert.ok(done.stdout.includes(`alias agent-autoloop='${shellPath(it.program)}'`));

  const linked = computer();
  const place = made(linked.local);
  symlinkSync(join(place, "somewhere-else"), join(place, "agent-autoloop"), windows ? "junction" : "file");
  assert.equal(linked.run([place]).status, 0);
  assert.equal(readlinkSync(join(place, "agent-autoloop")), join(place, "somewhere-else"));
});

test(
  "with nowhere on PATH to put it, the next step gives the full path and no link is left anywhere",
  { skip: process.getuid?.() === 0 },
  () => {
    const it = computer();
    const done = it.run([]);
    assert.equal(done.status, 0, done.stderr);
    assert.ok(!existsSync(it.local));
    assert.ok(done.stdout.includes(`先运行 ${how(it.program)} up 启动中台，再开一个终端运行 ${how(it.program)} try`));
    assert.ok(done.stdout.includes(`alias agent-autoloop='${shellPath(it.program)}'`));
    assert.doesNotMatch(readFileSync(script, "utf8"), /sudo/);
  },
);

test("the next step is try alone when a service has been started", () => {
  const it = computer();
  const done = it.run([it.local], ["--command", agentCommand, "--port", "3999"]);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(
    done.stdout.includes(`运行 ${windows ? how(it.program) : "agent-autoloop"} try 跑一遍完整流程`),
    done.stdout,
  );
  assert.doesNotMatch(done.stdout, / up 启动中台/);
  if (windows) assert.match(readFileSync(it.called, "utf8"), /Register-ScheduledTask /);
});

for (const [node, words] of [
  ["old", /需要 Node\.js 24 或更新，现在是 v22\.1\.0/],
  ["none", /需要 Node\.js 24 或更新，这台电脑上没找到/],
] as const) {
  test(`with Node ${node === "old" ? "too old" : "missing"} it says what to run, and those lines work as written`, () => {
    const it = computer({ node });
    const done = it.run([]);
    assert.equal(done.status, 1);
    assert.match(done.stdout, words);
    assert.match(done.stdout, /^ +brew install node@24$/m);
    assert.match(done.stdout, /^ +nvm install 24$/m);
    assert.ok(!existsSync(it.hub), "nothing is set up");
    // The line about PATH, as it's printed, run where `brew --prefix` answers as Homebrew does.
    const shell = made(it.folder("shell"));
    executable(join(shell, "brew"), `[ "$*" = "--prefix node@24" ] && echo /homebrew/opt/node@24`);
    const line = done.stdout.split("\n").find((printed) => printed.includes("brew --prefix"))!;
    const pasted = spawnSync(sh, ["-c", line.trim()], {
      env: { HOME: shell, PATH: shell },
      encoding: "utf8",
    });
    assert.equal(pasted.status, 0, pasted.stderr);
    assert.equal(readFileSync(join(shell, ".zshrc"), "utf8"), 'export PATH="/homebrew/opt/node@24/bin:$PATH"\n');
  });
}

test("running it again updates and doesn't set anything up over what's there", () => {
  const it = computer();
  assert.equal(it.run([it.local]).status, 0);
  writeFileSync(join(it.hub, "rules.json"), "my rules");
  const config = readFileSync(join(it.hub, "config.json"), "utf8");
  rmSync(it.called);
  const kept = it.run([it.local]);
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /更新好了/);
  assert.equal(readFileSync(join(it.hub, "rules.json"), "utf8"), "my rules");
  assert.equal(readFileSync(join(it.hub, "config.json"), "utf8"), config);
  checkLink(join(it.local, "agent-autoloop"), it.program);
  // This stand-in lists no releases. What happens with some is in releases.test.ts, with the real git.
  assert.deepEqual(readFileSync(it.called, "utf8").trim().split("\n"), [
    `git -C ${shellPath(join(it.hub, "app"))} config --get remote.origin.url`,
    "git ls-remote --refs --tags https://github.com/KKKKhazix/agent-autoloop.git v*",
    `git -C ${shellPath(join(it.hub, "app"))} pull --ff-only --quiet`,
  ]);

  rmSync(it.called);
  assert.equal(it.run([it.local], []).status, 0);
  const service = windows
    ? /Start-ScheduledTask /
    : process.platform === "darwin"
      ? /^launchctl bootstrap /m
      : /^systemctl --user enable --now /m;
  assert.match(readFileSync(it.called, "utf8"), service, "without --no-service an update restarts the service");
});
