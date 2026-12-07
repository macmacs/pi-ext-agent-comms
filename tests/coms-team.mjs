// `just team` / `just role-team` (scripts/coms-team) against a real tmux.
// Sandboxed: own HOME, XDG_CONFIG_HOME and TMUX_TMPDIR (so a private tmux
// server, never your own sessions), and a fake `pi` on PATH that logs its
// args, cwd and one env marker, then sleeps. Skips when tmux is missing.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..");

if (spawnSync("tmux", ["-V"]).status !== 0) {
  console.log("coms-team: tmux not installed, skipped");
  process.exit(0);
}

// realpath: on macOS the tmpdir is a symlink (/var -> /private/var).
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coms-team-check-")));
let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` :: ${String(detail).slice(0, 600)}` : ""}`);
  }
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const home = path.join(ROOT, "home");
const proj = path.join(ROOT, "proj");
const bo = path.join(ROOT, "backoffice");
const bin = path.join(ROOT, "bin");
const logs = path.join(ROOT, "logs");
const tmuxDir = path.join(ROOT, "tmux");
for (const d of [home, proj, bo, bin, logs, tmuxDir, path.join(home, ".config", "just")]) fs.mkdirSync(d, { recursive: true });

// Fake pi: one log file per --cname/--project pair.
fs.writeFileSync(
  path.join(bin, "pi"),
  `#!/usr/bin/env bash
name="" proj=""
args=("$@")
while [ $# -gt 0 ]; do
  case "$1" in --cname) shift; name="$1" ;; --project) shift; proj="$1" ;; esac
  shift
done
{ printf 'cwd=%s\\n' "$PWD"; printf 'marker=%s\\n' "\${PI_COMS_MARKER:-}"; printf 'args=%s\\n' "\${args[*]}"; } > "${logs}/$proj-$name.log"
exec sleep 60
`,
  { mode: 0o755 },
);

const baseEnv = {};
for (const [k, v] of Object.entries(process.env)) {
  if (/^PI_|^XDG_CONFIG_HOME$|^TMUX/.test(k)) continue;
  baseEnv[k] = v;
}
Object.assign(baseEnv, {
  HOME: home,
  XDG_CONFIG_HOME: path.join(home, ".config"),
  TMUX_TMPDIR: tmuxDir,
  PATH: `${bin}:${process.env.PATH}`,
  PI_COMS_TEAM_NO_ATTACH: "1",
  PI_BACKOFFICE_DIR: bo,
});

const tmux = (...args) => spawnSync("tmux", args, { env: baseEnv, encoding: "utf8" });
const just = (args, extra = {}) =>
  spawnSync("just", ["--justfile", path.join(REPO, "justfile"), ...args], {
    cwd: proj,
    env: { ...baseEnv, ...extra },
    encoding: "utf8",
  });
function waitLog(file) {
  const p = path.join(logs, file);
  for (let i = 0; i < 100 && !fs.existsSync(p); i++) sleep(100);
  sleep(50);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}
const hasSession = (s) => tmux("has-session", "-t", `=${s}`).status === 0;

try {
  // Start the private server first WITHOUT the marker, so the marker can only
  // reach a pane through coms-team's explicit -e pass-through.
  tmux("new-session", "-d", "-s", "keep");

  // 1. tiled, default pool
  let r = just(["team", "orchestrator", "builder", "scribe"], { PI_COMS_MARKER: "m1" });
  check("tiled: exit 0", r.status === 0, r.stderr);
  check("tiled: session coms-guppies", hasSession("coms-guppies"));
  const wins = tmux("list-windows", "-t", "=coms-guppies", "-F", "#{window_name}").stdout.trim().split("\n");
  check("tiled: one window", wins.length === 1, wins);
  const titles = tmux("list-panes", "-t", "=coms-guppies", "-F", "#{pane_title}").stdout.trim().split("\n");
  check("tiled: pane titles are the roles", titles.join(",") === "orchestrator,builder,scribe", titles);
  const orch = waitLog("guppies-orchestrator.log");
  check("tiled: orchestrator runs in the invocation dir", orch.includes(`cwd=${proj}\n`), orch);
  check("tiled: env reaches a pane on a running server", orch.includes("marker=m1\n"), orch);
  check("tiled: role file and pool passed to pi", /--role \S+orchestrator\.md/.test(orch) && orch.includes("--project guppies"), orch);
  check("tiled: scribe started too", waitLog("guppies-scribe.log").includes("--cname scribe"));

  // 2. rerun replaces the session
  r = just(["team", "builder"]);
  const panes2 = tmux("list-panes", "-t", "=coms-guppies", "-F", "#{pane_id}").stdout.trim().split("\n");
  check("rerun: replaces the session", r.status === 0 && panes2.length === 1, panes2);

  // 3. named pool, --windows after a role, backoffice pinned to its dir
  r = just(["role-team", "ops", "builder", "--windows", "backoffice"], {
    PI_COMS_ROLES: "orchestrator,builder,researcher,scribe,backoffice",
  });
  check("windows: exit 0", r.status === 0, r.stderr);
  const wins3 = tmux("list-windows", "-t", "=coms-ops", "-F", "#{window_name}").stdout.trim();
  check("windows: one window per role", wins3 === "builder\nbackoffice", wins3);
  const boLog = waitLog("ops-backoffice.log");
  check("windows: backoffice launches in PI_BACKOFFICE_DIR", boLog.includes(`cwd=${bo}\n`), boLog);
  check("windows: builder on pool ops", waitLog("ops-builder.log").includes("--project ops"));

  // 4. a typo fails before tmux
  r = just(["role-team", "bad", "builder", "ghost"]);
  check("typo: non-zero exit", r.status !== 0);
  check("typo: no session", !hasSession("coms-bad"));
  check("typo: lists available roles", r.stderr.includes("available:") && r.stderr.includes("builder"), r.stderr);

  // 5. a role off the roster fails before tmux
  r = just(["role-team", "off", "secops-dev"]);
  check("roster: non-zero exit", r.status !== 0);
  check("roster: no session", !hasSession("coms-off"));
  check("roster: says why", r.stderr.includes("not on the roster"), r.stderr);

  // 6. PI_COMS_TMUX_CC=1 attaches in control mode. A tmux wrapper logs every
  // call; with no tty the attach fails and the hint is printed.
  const realTmux = spawnSync("bash", ["-c", "command -v tmux"], { encoding: "utf8" }).stdout.trim();
  const ccBin = path.join(ROOT, "cc-bin");
  const ccLog = path.join(ROOT, "cc.log");
  fs.mkdirSync(ccBin);
  fs.writeFileSync(path.join(ccBin, "tmux"), `#!/usr/bin/env bash\necho "$*" >> ${ccLog}\nexec ${realTmux} "$@"\n`, { mode: 0o755 });
  const viaCc = { PI_COMS_TEAM_NO_ATTACH: "", PATH: `${ccBin}:${baseEnv.PATH}`, TERM_PROGRAM: "iTerm.app" };
  r = just(["role-team", "cc", "builder"], { ...viaCc, PI_COMS_TMUX_CC: "1" });
  const calls = fs.existsSync(ccLog) ? fs.readFileSync(ccLog, "utf8") : "";
  check("cc: attaches with -CC", calls.includes("-CC attach -t =coms-cc"), calls);
  check("cc: hint names -CC", r.stderr.includes("tmux -CC attach -t coms-cc"), r.stderr);
  r = just(["role-team", "plain", "builder"], viaCc);
  let log = fs.readFileSync(ccLog, "utf8");
  check("cc: off by default", log.includes("attach -t =coms-plain") && !log.includes("-CC attach -t =coms-plain"), log);
  r = just(["team", "builder", "--iterm"], viaCc);
  log = fs.readFileSync(ccLog, "utf8");
  check("--iterm: attaches with -CC, no setting needed", r.status === 0 && log.includes("-CC attach -t =coms-guppies"), log);
  r = just(["role-team", "noiterm", "--iterm", "builder"], { ...viaCc, TERM_PROGRAM: "Apple_Terminal", LC_TERMINAL: "" });
  log = fs.readFileSync(ccLog, "utf8");
  check("--iterm outside iTerm2: plain attach", log.includes("attach -t =coms-noiterm") && !log.includes("-CC attach -t =coms-noiterm"), log);
  check("--iterm outside iTerm2: says why", r.stderr.includes("needs iTerm2"), r.stderr);
} finally {
  tmux("kill-server");
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(`\ncoms-team: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
