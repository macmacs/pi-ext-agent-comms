// /coms-roles and the migration check. Every case runs in scratch dirs:
// XDG_CONFIG_HOME, HOME and PI_CODING_AGENT_DIR point into a temp tree, so the
// real coms.env, role copies and mcp.json are never read or written.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
// realpath: on macOS the tmpdir is a symlink (/var -> /private/var), and pi reports real paths.
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coms-roles-check-")));
const roles = await import(pathToFileURL(path.join(REPO, "extensions/coms-roles.ts")).href);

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
let n = 0;
function scratch(name) {
  const d = path.join(ROOT, `${String(++n).padStart(2, "0")}-${name}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function writeFile(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

const CLEAR = /^PI_COMS_|^PI_BACKOFFICE_DIR$|^PI_CODING_AGENT_DIR$|^XDG_CONFIG_HOME$/;
/** A fresh machine: own HOME, XDG and agent dir; returns paths. */
function machine(name) {
  const home = scratch(name);
  for (const k of Object.keys(process.env)) if (CLEAR.test(k)) delete process.env[k];
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.PI_CODING_AGENT_DIR = path.join(home, ".pi", "agent");
  const just = path.join(home, ".config", "just");
  fs.mkdirSync(just, { recursive: true });
  const cwd = path.join(home, "proj");
  fs.mkdirSync(cwd, { recursive: true });
  return { home, just, cwd, comsEnv: path.join(just, "coms.env"), rolesEnv: path.join(just, "coms-roles.env") };
}

function fakeCtx({ cwd, edits = [] }) {
  const notes = [];
  const shown = [];
  return {
    notes,
    shown,
    ctx: {
      cwd,
      hasUI: true,
      ui: {
        notify: (text, level) => notes.push({ text, level }),
        editor: async (_title, prefill) => {
          shown.push(prefill);
          const next = edits.shift();
          return typeof next === "function" ? next(prefill) : next;
        },
      },
    },
  };
}

const ALL_TOOLS = ["read", "bash", "codemode", "ctx_execute", "ctx_execute_file", "visual_explainer", "jira", "confluence"];

// ── fresh machine ───────────────────────────────────────────────────────────
console.log("fresh machine");
{
  const m = machine("fresh");
  check("fresh: default roster is the core four", roles.readRoster().join(",") === "orchestrator,builder,researcher,scribe");
  check("fresh: needs migration (no file yet)", roles.needsMigration());
  check("fresh: but no findings, so no notice", roles.migrationNotice(m.cwd) === null, roles.migrationNotice(m.cwd));
}

// ── an old setup ────────────────────────────────────────────────────────────
console.log("\nold setup");
{
  const m = machine("old");
  writeFile(m.comsEnv, "PI_COMS_MODEL_SECOPS_DEV=x/y\nPI_COMS_TEAM=team\n");
  fs.mkdirSync(path.join(m.home, "repos", "backoffice"), { recursive: true });
  writeFile(path.join(m.just, "coms-roles", "reviewer.md"), "---\nname: reviewer\nsummary: reviews diffs.\n---\nbody\n");
  writeFile(path.join(m.just, "coms-roles", "scribe.md"), "---\nname: scribe\ntools: jira,confluence\n---\nbody\n");
  writeFile(path.join(m.just, "coms-roles", "_common.md"), "## Team\n\n- old list\n");
  writeFile(
    path.join(m.home, "repos", "backoffice", ".pi", "mcp.json"),
    JSON.stringify({ mcpServers: { "mobility-microsoft": { url: "https://x", exposure: "hidden" } } }),
  );
  writeFile(path.join(m.home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { radius: { command: "r" } } }));

  const f = roles.migrationFindings(m.cwd).map((x) => x.text).join("\n");
  check("old: proposes secops-dev from its model key", /secops-dev is not on the roster, but PI_COMS_MODEL_SECOPS_DEV is set/.test(f), f);
  check("old: proposes backoffice from ~/repos/backoffice", /backoffice is not on the roster, but ~\/repos\/backoffice exists/.test(f), f);
  check("old: proposes the custom role", f.includes("custom role reviewer (user) is not on the roster"), f);
  check("old: flags PI_COMS_TEAM=team", f.includes("PI_COMS_TEAM=team is set in coms.env"), f);
  check("old: flags jira on a scribe copy", f.includes("scribe still lists jira/confluence"), f);
  check("old: flags a _common.md without placeholders", f.includes("has a fixed team list"), f);
  check("old: notice before migration", (roles.migrationNotice(m.cwd) ?? "").includes("/coms-roles"));

  const servers = roles.listMcpServers(m.cwd).map((s) => `${s.name}:${s.exposure}`).sort().join(",");
  check("mcp: global and backoffice servers found", servers === "mobility-microsoft:hidden,radius:codemode", servers);

  // The editor opens prefilled; save it as is.
  const { ctx, notes, shown } = fakeCtx({ cwd: m.cwd, edits: [(t) => t] });
  await roles.runComsRoles(ctx, ALL_TOOLS, ["node"], ctx.ui.editor);
  const pre = shown[0] ?? "";
  check("editor: roster prefilled with the proposals", pre.includes("PI_COMS_ROLES=orchestrator,builder,researcher,scribe,backoffice,secops-dev,reviewer"), pre);
  check("editor: role defaults are comments", pre.includes("#PI_COMS_TOOLS_BUILDER=none") && pre.includes("#PI_COMS_MCP_BACKOFFICE=none"), pre);
  check("editor: lists MCP servers", pre.includes("mobility-microsoft (hidden,"), pre);
  check("editor: shows the notes", pre.includes("Notes from an older setup"), pre);
  check("editor: flags tools not installed here", pre.includes("# ! not installed here: rag_index, rag_query, rag_status"), pre);
  const written = fs.readFileSync(m.rolesEnv, "utf8");
  check("save: coms-roles.env has the marker", /^# coms-roles v1$/m.test(written), written);
  check("save: only live lines are written", written.includes("PI_COMS_ROLES=orchestrator,builder,researcher,scribe,backoffice,secops-dev,reviewer") && !written.includes("PI_COMS_TOOLS_"), written);
  check("save: coms.env untouched", fs.readFileSync(m.comsEnv, "utf8") === "PI_COMS_MODEL_SECOPS_DEV=x/y\nPI_COMS_TEAM=team\n");
  check("save: reports the file", notes.some((x) => x.text.includes(`wrote ${m.rolesEnv}`)), JSON.stringify(notes));
  check("after save: no more notice", roles.migrationNotice(m.cwd) === null);
  check("after save: roster from coms-roles.env", roles.readRoster().includes("reviewer"));
  check("after save: the user role copy is untouched", fs.readFileSync(path.join(m.just, "coms-roles", "scribe.md"), "utf8").includes("jira"));
}

// ── editing and validation ──────────────────────────────────────────────────
console.log("\nediting");
{
  const m = machine("edit");
  const set = (prefill) =>
    prefill
      .replace("#PI_COMS_TOOLS_BUILDER=none", "PI_COMS_TOOLS_BUILDER=jira, nope")
      .replace("#PI_COMS_MCP_BUILDER=none", "PI_COMS_MCP_BUILDER=ghost");
  const bad = (prefill) => prefill.replace(/^PI_COMS_ROLES=.*$/m, "PI_COMS_ROLES=builder,phantom\nFOO=1");
  const fix = (prefill) => {
    check("errors: shown at the top on retry", prefill.startsWith("# ERROR: "), prefill.slice(0, 200));
    return set(prefill.replace("PI_COMS_ROLES=builder,phantom", "PI_COMS_ROLES=builder,scribe").replace("FOO=1\n", ""));
  };
  const { ctx, notes } = fakeCtx({ cwd: m.cwd, edits: [bad, fix] });
  await roles.runComsRoles(ctx, ALL_TOOLS, ["node"], ctx.ui.editor);
  const text = fs.readFileSync(m.rolesEnv, "utf8");
  check("edit: override written, spaces dropped", text.includes("PI_COMS_TOOLS_BUILDER=jira,nope"), text);
  check("edit: roster written", text.includes("PI_COMS_ROLES=builder,scribe"), text);
  const warn = notes.find((x) => x.level === "warning")?.text ?? "";
  check("edit: warns about a tool not installed", warn.includes("nope is not installed here"), warn);
  check("edit: warns about an unknown MCP server", warn.includes("no MCP server ghost"), warn);

  const again = fakeCtx({ cwd: m.cwd, edits: [(t) => t] });
  await roles.runComsRoles(again.ctx, ALL_TOOLS, ["node"], again.ctx.ui.editor);
  check("rerun: the override is a live line", again.shown[0].includes("\nPI_COMS_TOOLS_BUILDER=jira,nope\n"), again.shown[0]);

  writeFile(m.comsEnv, "PI_COMS_TOOLS_BUILDER=read\n");
  const shadow = fakeCtx({ cwd: m.cwd, edits: [undefined] });
  await roles.runComsRoles(shadow.ctx, ALL_TOOLS, ["node"], shadow.ctx.ui.editor);
  check("rerun: notes a coms.env key that wins", shadow.shown[0].includes("PI_COMS_TOOLS_BUILDER is also set in coms.env"), shadow.shown[0]);
  check("cancel: nothing written", shadow.notes.some((x) => x.text.includes("cancelled")) && fs.readFileSync(m.rolesEnv, "utf8") === text);

  const allow = fakeCtx({ cwd: m.cwd, edits: [undefined] });
  await roles.runComsRoles(allow.ctx, ["read"], ["node", "pi", "--tools", "read"], allow.ctx.ui.editor);
  check("allowlisted session: installed tools unknown", allow.shown[0].includes("Installed tools: unknown"), allow.shown[0].slice(0, 900));
}

// ── parser ──────────────────────────────────────────────────────────────────
console.log("\nparser");
{
  const known = { roles: new Set(["builder"]), servers: new Set(), installed: null };
  const p1 = roles.parseEditorText("PI_COMS_ROLES=\n", known);
  check("parse: empty roster is an error", p1.errors.some((e) => e.includes("missing or empty")), p1.errors);
  const p2 = roles.parseEditorText("PI_COMS_ROLES=builder\nPI_COMS_TOOLS_BUILDER=a b\n", known);
  check("parse: spaces inside a value are dropped", p2.values.get("PI_COMS_TOOLS_BUILDER") === "ab", [...p2.values]);
  const p3 = roles.parseEditorText("PI_COMS_ROLES=builder\nPI_COMS_TOOLS_BUILDER=a;b\n", known);
  check("parse: bad characters are an error", p3.errors.length === 1, p3.errors);
  const p4 = roles.parseEditorText("PI_COMS_ROLES=builder\nPI_COMS_MODEL_BUILDER=x\n", known);
  check("parse: model keys belong to /coms-models", p4.errors.some((e) => e.includes("not a /coms-roles key")), p4.errors);
}

// ── VS Code editor ──────────────────────────────────────────────────────────
console.log("\nvs code");
{
  const bin = path.join(ROOT, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const fake = (body) => {
    const f = path.join(bin, "code");
    fs.writeFileSync(f, `#!/bin/sh\n# $1 is --wait, $2 the file\n${body}\n`, { mode: 0o755 });
    return f;
  };
  check("path: no code yet", roles.findOnPath("code", bin) === null);
  const codeBin = fake(`printf 'PI_COMS_ROLES=builder\\n' > "$2"`);
  check("path: finds code", roles.findOnPath("code", `/nope${path.delimiter}${bin}`) === codeBin);
  const notes = [];
  let asked = 0;
  const ctx = { ui: { notify: (t) => notes.push(t), editor: async () => "bad", confirm: async () => (asked++, false) } };
  const got = await roles.codeEditor(ctx, codeBin)("t", "PI_COMS_ROLES=x\n");
  check("code: returns the saved text", got === "PI_COMS_ROLES=builder\n", got);
  check("code: tells the user where the file is", notes.some((t) => t.includes("VS Code")), notes);
  fake("exit 0");
  check("code: unchanged and not confirmed is cancel", (await roles.codeEditor(ctx, codeBin)("t", "A=1\n")) === undefined && asked === 1);
  ctx.ui.confirm = async () => true;
  check("code: unchanged and confirmed is kept", (await roles.codeEditor(ctx, codeBin)("t", "A=1\n")) === "A=1\n");
  fake(`: > "$2"`);
  check("code: emptied file is cancel", (await roles.codeEditor(ctx, codeBin)("t", "A=1\n")) === undefined);
  fake("exit 3");
  check("code: failed exit is cancel", (await roles.codeEditor(ctx, codeBin)("t", "A=1\n")) === undefined);
}

console.log(`\n${passed} checks passed, ${failures.length} failed`);
console.log(`scratch: ${ROOT}`);
if (failures.length > 0) process.exit(1);
