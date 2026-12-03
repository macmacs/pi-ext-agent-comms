/**
 * Roster, machine settings and the roster-dependent parts of the coms prompt.
 *
 * The roster (PI_COMS_ROLES) lists the roles on this machine. Only roster roles
 * are named in a peer's prompt, and scripts/role-launch refuses the others.
 * backoffice, secops-dev and custom roles are opt-in; the default is the core
 * four.
 *
 * Settings resolve like scripts/coms-setting, highest first: the environment
 * (a project .env that just loaded counts), coms.env (the user's file), then
 * coms-roles.env (owned and rewritten by /coms-roles), then the fallback.
 *
 * `_common.md` carries two placeholders, each alone on a line:
 *   {{team}}     -> the Team section, one line per roster role
 *   {{secrets}}  -> the secrets rules: who the secret keeper is, and the
 *                   backoffice rules when backoffice is on the roster
 * A `_common.md` without them (an old local copy) is used as is.
 *
 * Registered from coms.ts; a plain module, not a manifest entry.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { settingsFilePath, writeAtomic } from "./coms-setup.ts";
import { comsRepo } from "./coms-models.ts";

export const ROSTER_DEFAULT = ["orchestrator", "builder", "researcher", "scribe"];
export const ROLES_FILE = "coms-roles.env";
/** Bump when the meaning of coms-roles.env changes; the migration check reads it. */
export const ROLES_VERSION = 1;
export const ROLES_MARKER_RE = /^# coms-roles v([0-9]+)\s*$/m;

// ━━ Settings ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function rolesFilePath(): string {
  return path.join(path.dirname(settingsFilePath()), ROLES_FILE);
}

/** KEY=value lines; `#` comments and blanks skipped, last line wins, quotes stripped. */
export function parseEnvText(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw.replace(/\r$/, ""));
    if (!m) continue;
    let v = m[2] ?? "";
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) {
      v = v.slice(1, -1);
    }
    out.set(m[1]!, v);
  }
  return out;
}

function readEnvFile(file: string): Map<string, string> {
  try {
    return parseEnvText(fs.readFileSync(file, "utf8"));
  } catch {
    return new Map();
  }
}

/** Where a setting came from, for /coms-roles and the tests. */
export type SettingSource = "env" | "coms.env" | "coms-roles.env" | "fallback";

export function readSettingWithSource(
  key: string,
  fallback = "",
): { value: string; source: SettingSource } {
  const env = process.env[key];
  if (env) return { value: env, source: "env" };
  const user = readEnvFile(settingsFilePath()).get(key);
  if (user) return { value: user, source: "coms.env" };
  const roles = readEnvFile(rolesFilePath()).get(key);
  if (roles) return { value: roles, source: "coms-roles.env" };
  return { value: fallback, source: "fallback" };
}

export function readSetting(key: string, fallback = ""): string {
  return readSettingWithSource(key, fallback).value;
}

/** "a, b,,c" -> ["a","b","c"] */
export function parseList(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** builder -> PI_COMS_TOOLS_BUILDER, secops-dev -> PI_COMS_TOOLS_SECOPS_DEV */
export function roleKey(prefix: "TOOLS" | "MCP" | "MODEL", role: string): string {
  return `PI_COMS_${prefix}_${role.toUpperCase().replace(/-/g, "_")}`;
}

export function readRoster(): string[] {
  const list = parseList(readSetting("PI_COMS_ROLES", ROSTER_DEFAULT.join(",")));
  return list.length > 0 ? list : [...ROSTER_DEFAULT];
}

// ━━ Role files ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface RoleDir {
  scope: "project" | "user" | "shipped";
  dir: string;
}

/** Same order as scripts/role-resolve: project, user, shipped. */
export function roleDirs(cwd: string): RoleDir[] {
  const user = readSetting(
    "PI_COMS_ROLES_DIR",
    path.join(path.dirname(settingsFilePath()), "coms-roles"),
  );
  const dirs: RoleDir[] = [];
  if (cwd) dirs.push({ scope: "project", dir: path.join(cwd, ".pi", "coms", "roles") });
  dirs.push({ scope: "user", dir: user });
  dirs.push({ scope: "shipped", dir: path.join(comsRepo(), "roles") });
  return dirs;
}

export function findRoleFile(name: string, cwd: string): string | null {
  for (const d of roleDirs(cwd)) {
    const f = path.join(d.dir, `${name}.md`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** Frontmatter as key -> value, same shape as scripts/role-field. */
export function readFrontmatterFields(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = text.split("\n");
  if ((lines[0] ?? "").trim() !== "---") return out;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^---\s*$/.test(line)) break;
    const idx = line.indexOf(":");
    if (idx < 1 || line.trimStart().startsWith("#")) continue;
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) {
      v = v.slice(1, -1);
    }
    if (!out.has(k)) out.set(k, v);
  }
  return out;
}

export function roleFields(file: string): Map<string, string> {
  try {
    return readFrontmatterFields(fs.readFileSync(file, "utf8"));
  } catch {
    return new Map();
  }
}

/** The one-line job of a role for the Team section: `summary:`, else `description:`. */
export function roleSummary(file: string | null): string {
  if (!file) return "";
  const f = roleFields(file);
  return f.get("summary") || f.get("description") || "";
}

// ━━ Prompt sections ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function teamSection(roster: string[], summaries: Record<string, string>): string {
  const lines = ["## Team", ""];
  for (const r of roster) {
    const s = (summaries[r] ?? "").trim();
    lines.push(s ? `- ${r}: ${s}` : `- ${r}`);
  }
  lines.push("", "`coms_list` says who is live now. Use it.");
  return lines.join("\n");
}

/** The secret keeper: secops-dev when it is on the roster, else builder. */
export function secretKeeper(roster: string[]): string {
  return roster.includes("secops-dev") ? "secops-dev" : "builder";
}

export function secretsSection(roster: string[]): string {
  const keeper = secretKeeper(roster);
  const lines = [
    "### Secrets and other people's data",
    "",
    `- The secret keeper is ${keeper}. A secret-gated step (one that needs a key,`,
    `  token or password) goes to ${keeper}.`,
    "- The keeper runs it with a script that uses the secret without printing it,",
    "  and avoids reading raw values. A secret that still lands in the session",
    "  history is acceptable.",
    "- Never write a secret into a doc, a commit or a message to a peer.",
  ];
  if (roster.includes("backoffice")) {
    lines.push(
      "- Tickets, wiki, mail, calendar and the knowledge base go through",
      "  backoffice.",
      "- Backoffice data stays local. Answers, summaries or redacted copies only,",
      "  never raw personal or business material.",
    );
  }
  return lines.join("\n");
}

export const TEAM_PLACEHOLDER = "{{team}}";
export const SECRETS_PLACEHOLDER = "{{secrets}}";

/** Replace the placeholders in a `_common.md` body. Text without them is returned as is. */
export function expandCommon(
  common: string,
  roster: string[],
  summaries: Record<string, string>,
): string {
  return common
    .split("\n")
    .map((line) => {
      const t = line.trim();
      if (t === TEAM_PLACEHOLDER) return teamSection(roster, summaries);
      if (t === SECRETS_PLACEHOLDER) return secretsSection(roster);
      return line;
    })
    .join("\n");
}

/** Roster plus each roster role's summary, as seen from `cwd`. Read once per session. */
export function rosterForPrompt(cwd: string): {
  roster: string[];
  summaries: Record<string, string>;
} {
  const roster = readRoster();
  const summaries: Record<string, string> = {};
  for (const r of roster) summaries[r] = roleSummary(findRoleFile(r, cwd));
  return { roster, summaries };
}

// ━━ Role files on disk ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface FoundRole {
  name: string;
  scope: RoleDir["scope"];
  file: string;
}

/** Every role visible from `cwd`, first match per name wins (project, user, shipped). */
export function listRoleFiles(cwd: string): FoundRole[] {
  const seen = new Map<string, FoundRole>();
  for (const d of roleDirs(cwd)) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(d.dir);
    } catch {
      continue;
    }
    for (const f of names.sort()) {
      if (!f.endsWith(".md") || f.startsWith("_")) continue;
      const name = f.slice(0, -3);
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(name) || seen.has(name)) continue;
      seen.set(name, { name, scope: d.scope, file: path.join(d.dir, f) });
    }
  }
  return [...seen.values()];
}

export function shippedRoleNames(): Set<string> {
  try {
    return new Set(
      fs
        .readdirSync(path.join(comsRepo(), "roles"))
        .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
        .map((f) => f.slice(0, -3)),
    );
  } catch {
    return new Set();
  }
}

// ━━ MCP servers ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface McpServer {
  name: string;
  file: string;
  exposure: string;
}

function agentDir(): string {
  const env = (process.env.PI_CODING_AGENT_DIR ?? "").trim();
  return env || path.join(process.env.HOME ?? "", ".pi", "agent");
}

/** Servers from the global mcp.json, the project one, and the backoffice dir's. */
export function listMcpServers(cwd: string): McpServer[] {
  const files = [
    path.join(agentDir(), "mcp.json"),
    path.join(cwd, ".pi", "mcp.json"),
    path.join(readSetting("PI_BACKOFFICE_DIR", path.join(process.env.HOME ?? "", "repos", "backoffice")), ".pi", "mcp.json"),
  ];
  const out: McpServer[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const real = (() => {
      try {
        return fs.realpathSync(file);
      } catch {
        return "";
      }
    })();
    if (!real || seen.has(real)) continue;
    seen.add(real);
    try {
      const json = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const [name, cfg] of Object.entries<any>(json?.mcpServers ?? {})) {
        if (cfg?.enabled === false) continue;
        out.push({ name, file, exposure: String(cfg?.exposure ?? "codemode") });
      }
    } catch {
      /* unreadable or not JSON: pi reports that itself */
    }
  }
  return out;
}

// ━━ Migration check ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** The version in coms-roles.env, or null when the file is missing or not ours. */
export function rolesFileVersion(): number | null {
  try {
    const m = ROLES_MARKER_RE.exec(fs.readFileSync(rolesFilePath(), "utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

export function needsMigration(): boolean {
  const v = rolesFileVersion();
  return v === null || v < ROLES_VERSION;
}

export interface Finding {
  text: string;
  /** A role this machine seems to use, to add to the roster. */
  propose?: string;
}

/**
 * What an older setup left behind. Nothing here edits a file: coms.env and
 * local role copies belong to the user. /coms-roles shows the findings and
 * prefills the roster from the `propose` ones.
 */
export function migrationFindings(cwd: string): Finding[] {
  const out: Finding[] = [];
  const roster = readRoster();
  const rosterSet = readSettingWithSource("PI_COMS_ROLES").source !== "fallback";
  const found = listRoleFiles(cwd);
  const shipped = shippedRoleNames();
  const has = (role: string) => roster.includes(role);
  const localCopy = (role: string) =>
    found.some((r) => r.name === role && r.scope !== "shipped");

  const signals: Record<string, string[]> = { backoffice: [], "secops-dev": [] };
  for (const role of Object.keys(signals)) {
    if (readSetting(roleKey("MODEL", role))) signals[role]!.push(`${roleKey("MODEL", role)} is set`);
    if (localCopy(role)) signals[role]!.push("a local role file exists");
  }
  const bo = readSettingWithSource("PI_BACKOFFICE_DIR");
  if (bo.source !== "fallback") signals.backoffice!.push("PI_BACKOFFICE_DIR is set");
  else if (fs.existsSync(path.join(process.env.HOME ?? "", "repos", "backoffice"))) {
    signals.backoffice!.push("~/repos/backoffice exists");
  }
  for (const [role, why] of Object.entries(signals)) {
    if (why.length > 0 && !has(role)) {
      out.push({
        text: `${role} is not on the roster, but ${why.join(" and ")}${rosterSet ? "" : " (it was on by default before)"}`,
        propose: role,
      });
    }
  }
  for (const r of found) {
    if (r.scope !== "shipped" && !shipped.has(r.name) && !has(r.name)) {
      out.push({ text: `custom role ${r.name} (${r.scope}) is not on the roster`, propose: r.name });
    }
  }

  const team = readSettingWithSource("PI_COMS_TEAM");
  if (team.value === "team") {
    out.push({
      text: `PI_COMS_TEAM=team is set in ${team.source}. The default pool is now guppies; change or remove it there if you want the new default`,
    });
  }

  for (const r of found) {
    if (r.scope === "shipped") continue;
    const f = roleFields(r.file);
    const tools = parseList(f.get("tools") ?? "");
    if ((r.name === "scribe" || r.name === "orchestrator") && tools.some((t) => t === "jira" || t === "confluence")) {
      out.push({ text: `${r.file}: ${r.name} still lists jira/confluence. They moved to backoffice` });
    }
    if (tools.some((t) => t.startsWith("mcp__"))) {
      out.push({ text: `${r.file}: mcp__ in tools:. Use an \`mcp: <server>\` key (or PI_COMS_MCP_${r.name.toUpperCase().replace(/-/g, "_")}) instead` });
    }
  }

  const commons = new Set<string>();
  for (const d of roleDirs(cwd)) {
    if (d.scope === "shipped") continue;
    const c = path.join(d.dir, "_common.md");
    if (commons.has(c) || !fs.existsSync(c)) continue;
    commons.add(c);
    try {
      if (!fs.readFileSync(c, "utf8").includes(TEAM_PLACEHOLDER)) {
        out.push({ text: `${c} has a fixed team list. Put ${TEAM_PLACEHOLDER} and ${SECRETS_PLACEHOLDER} lines where the Team and secrets sections go` });
      }
    } catch {
      /* unreadable: role-resolve will complain at launch */
    }
  }
  return out;
}

// ━━ The /coms-roles editor block ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const CORE_TOOLS_NOTE =
  "read,bash,edit,write,todo,ask_user_question,codemode,coms_*,ctx_search,process";

export interface EditorInput {
  roster: string[];
  roles: FoundRole[];
  servers: McpServer[];
  /** Tool names this session can see, or null when it cannot see them all. */
  installed: string[] | null;
  findings: Finding[];
  /** Current live values in coms-roles.env (tools and MCP keys). */
  current: Map<string, string>;
  rolesFile: string;
}

export function buildEditorText(input: EditorInput): string {
  const L: string[] = [
    "# /coms-roles: roles, tools and MCP for THIS machine.",
    `# Saved to ${input.rolesFile}. The same key in coms.env or the environment still wins.`,
    "#",
    "#   PI_COMS_ROLES=a,b,c        the roster: only these roles launch and are named in prompts",
    "#   PI_COMS_TOOLS_<ROLE>=a,b   replaces the role file tools: (none = core tools only)",
    "#   PI_COMS_MCP_<ROLE>=srv     MCP grant (none = no MCP; a role without a grant runs --no-mcp)",
    `#   core tools, always added:  ${CORE_TOOLS_NOTE}`,
    "#   A line starting with # is a role file default. Remove the # to override it.",
    "#",
  ];
  if (input.installed) {
    L.push(`# Installed tools: ${[...input.installed].sort().join(" ")}`);
  } else {
    L.push("# Installed tools: unknown. This session runs with a --tools list; open /coms-roles in a plain pi session to see them all.");
  }
  L.push(
    `# MCP servers: ${input.servers.length === 0 ? "none found" : input.servers.map((s) => `${s.name} (${s.exposure}, ${s.file})`).join("; ")}`,
    `# Roles found: ${input.roles.map((r) => `${r.name} (${r.scope})`).join(" ")}`,
  );
  if (input.findings.length > 0) {
    L.push("#", "# Notes from an older setup:");
    for (const f of input.findings) L.push(`#   - ${f.text}`);
  }
  L.push("", `PI_COMS_ROLES=${input.roster.join(",")}`);

  const have = input.installed ? new Set(input.installed) : null;
  const names = [...input.roster, ...input.roles.map((r) => r.name).filter((n) => !input.roster.includes(n))];
  for (const name of names) {
    const role = input.roles.find((r) => r.name === name);
    const f = role ? roleFields(role.file) : new Map<string, string>();
    const toolsKey = roleKey("TOOLS", name);
    const mcpKey = roleKey("MCP", name);
    const onRoster = input.roster.includes(name);
    L.push("", `# ${name}${onRoster ? "" : " (not on the roster)"}${role ? "" : " - no role file found"}`);
    const curTools = input.current.get(toolsKey);
    const defTools = f.get("tools") ?? "";
    if (role && !f.has("tools")) {
      L.push(`#   role file has no tools: key, so every installed tool loads`);
    }
    L.push(curTools !== undefined ? `${toolsKey}=${curTools}` : `#${toolsKey}=${defTools || "none"}`);
    const curMcp = input.current.get(mcpKey);
    L.push(curMcp !== undefined ? `${mcpKey}=${curMcp}` : `#${mcpKey}=${f.get("mcp") || "none"}`);
    for (const k of [toolsKey, mcpKey]) {
      const src = readSettingWithSource(k).source;
      if (src === "env" || src === "coms.env") L.push(`#   note: ${k} is also set in ${src} and wins over this file`);
    }
    if (have && onRoster) {
      const eff = parseList(curTools ?? defTools).filter((t) => t !== "none" && !t.includes("*"));
      const missing = eff.filter((t) => !have.has(t));
      if (missing.length > 0) L.push(`# ! not installed here: ${missing.join(", ")}`);
    }
  }
  L.push("");
  return L.join("\n");
}

export interface ParsedEditor {
  values: Map<string, string>;
  errors: string[];
  warnings: string[];
}

const VALUE_RE = /^[A-Za-z0-9_.*-]+(,[A-Za-z0-9_.*-]+)*$/;

/** Check the saved editor block. Only live lines count; comments are dropped. */
export function parseEditorText(
  text: string,
  known: { roles: Set<string>; servers: Set<string>; installed: Set<string> | null },
): ParsedEditor {
  const values = new Map<string, string>();
  const errors: string[] = [];
  const warnings: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) {
      errors.push(`line ${i + 1}: not KEY=value: ${line}`);
      return;
    }
    const key = m[1]!;
    const value = m[2]!.replace(/\s+/g, "");
    if (key !== "PI_COMS_ROLES" && !/^PI_COMS_(TOOLS|MCP)_[A-Z0-9_]+$/.test(key)) {
      errors.push(`line ${i + 1}: ${key} is not a /coms-roles key (PI_COMS_ROLES, PI_COMS_TOOLS_<ROLE>, PI_COMS_MCP_<ROLE>)`);
      return;
    }
    if (value === "" || !VALUE_RE.test(value)) {
      errors.push(`line ${i + 1}: ${key} needs a comma list or none`);
      return;
    }
    values.set(key, value);
  });
  const roster = parseList(values.get("PI_COMS_ROLES") ?? "");
  if (!values.has("PI_COMS_ROLES") || roster.length === 0) {
    errors.push("PI_COMS_ROLES is missing or empty");
  }
  for (const r of roster) {
    if (!known.roles.has(r)) errors.push(`PI_COMS_ROLES: no role file for ${r}`);
  }
  for (const [key, value] of values) {
    if (key.startsWith("PI_COMS_MCP_")) {
      for (const s of parseList(value)) {
        if (s !== "none" && !known.servers.has(s)) warnings.push(`${key}: no MCP server ${s} in the mcp.json files found`);
      }
    }
    if (key.startsWith("PI_COMS_TOOLS_") && known.installed) {
      for (const t of parseList(value)) {
        if (t !== "none" && !t.includes("*") && !known.installed.has(t)) warnings.push(`${key}: ${t} is not installed here`);
      }
    }
  }
  return { values, errors, warnings };
}

export function rolesFileText(values: Map<string, string>): string {
  const lines = [
    "# Managed by pi-ext-agent-comms. Written by /coms-roles; edit with /coms-roles.",
    `# coms-roles v${ROLES_VERSION}`,
    "# Roster, role tools and MCP grants for this machine. The same key in coms.env",
    "# or the environment wins over this file.",
    "",
  ];
  const roster = values.get("PI_COMS_ROLES");
  if (roster) lines.push(`PI_COMS_ROLES=${roster}`);
  for (const [k, v] of [...values].filter(([k]) => k !== "PI_COMS_ROLES").sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${k}=${v}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** The roster to show: whatever is set, else the default plus the proposals. */
export function proposedRoster(findings: Finding[]): string[] {
  const set = readSettingWithSource("PI_COMS_ROLES");
  const roster = readRoster();
  if (set.source !== "fallback") return roster;
  for (const f of findings) if (f.propose && !roster.includes(f.propose)) roster.push(f.propose);
  return roster;
}

// ━━ Command ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

type UiCtx = {
  cwd?: string;
  hasUI?: boolean;
  ui: {
    notify(text: string, level: "info" | "warning" | "error"): void;
    editor(title: string, prefill?: string): Promise<string | undefined>;
    confirm?(title: string, message: string): Promise<boolean>;
  };
};

/** Edits text and returns the result, or undefined on cancel. */
export type EditFn = (title: string, text: string) => Promise<string | undefined>;

/** Full path of an executable on PATH, or null. */
export function findOnPath(name: string, envPath = process.env.PATH ?? ""): string | null {
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/**
 * Edit in VS Code (`code --wait`) on a temp file. Cancel: VS Code fails, the
 * file is emptied, or the text is unchanged and the user does not confirm.
 */
export function codeEditor(ctx: UiCtx, codeBin: string): EditFn {
  return async (title, text) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coms-roles-"));
    const file = path.join(dir, "coms-roles.env");
    try {
      fs.writeFileSync(file, text);
      try {
        ctx.ui.notify(`${title}\nOpened ${file} in VS Code. Save and close the tab to go on. Empty the file to cancel.`, "info");
      } catch {
        /* no UI */
      }
      const code = await new Promise<number | null>((resolve) => {
        const child = spawn(codeBin, ["--wait", file], { stdio: "ignore" });
        child.on("error", () => resolve(-1));
        child.on("close", (c) => resolve(c));
      });
      if (code !== 0) return undefined;
      const edited = fs.readFileSync(file, "utf8");
      if (edited.trim() === "") return undefined;
      if (edited === text && ctx.ui.confirm) {
        const ok = await ctx.ui.confirm("coms-roles", "No changes. Write the file as shown?");
        if (!ok) return undefined;
      }
      return edited;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** VS Code when `code` is on PATH, else pi's built-in editor. */
export function defaultEditor(ctx: UiCtx): EditFn {
  const bin = findOnPath("code");
  if (bin) return codeEditor(ctx, bin);
  return (title, text) => ctx.ui.editor(title, text);
}

/** True when this pi was started with a --tools allowlist (getAllTools is filtered then). */
function hasToolAllowlist(argv: string[]): boolean {
  return argv.some((a) => a === "-t" || a === "--tools" || a.startsWith("--tools=") || a.startsWith("-t="));
}

export function editorInput(cwd: string, allTools: string[] | null): EditorInput {
  const findings = migrationFindings(cwd);
  return {
    roster: proposedRoster(findings),
    roles: listRoleFiles(cwd),
    servers: listMcpServers(cwd),
    installed: allTools,
    findings,
    current: readEnvFile(rolesFilePath()),
    rolesFile: rolesFilePath(),
  };
}

export async function runComsRoles(
  ctx: UiCtx,
  allTools: string[] | null,
  argv: string[] = process.argv,
  edit?: EditFn,
): Promise<void> {
  const notify = (text: string, level: "info" | "warning" | "error" = "info") => {
    try {
      ctx.ui.notify(text, level);
    } catch {
      /* no UI */
    }
  };
  const cwd = ctx.cwd ?? process.cwd();
  const installed = allTools && !hasToolAllowlist(argv) ? allTools : null;
  const input = editorInput(cwd, installed);
  let text = buildEditorText(input);
  if (!ctx.hasUI) {
    notify(`/coms-roles needs interactive pi. Current view:\n\n${text}`, "info");
    return;
  }
  const known = {
    roles: new Set(input.roles.map((r) => r.name)),
    servers: new Set(input.servers.map((s) => s.name)),
    installed: installed ? new Set(installed) : null,
  };
  const editText = edit ?? defaultEditor(ctx);
  for (let attempt = 0; attempt < 5; attempt++) {
    const edited = await editText("coms-roles: roster, tools and MCP for this machine", text);
    if (edited === undefined) {
      notify("/coms-roles: cancelled, nothing written", "info");
      return;
    }
    const clean = edited.replace(/^# ERROR: .*\n/gm, "");
    const parsed = parseEditorText(clean, known);
    if (parsed.errors.length > 0) {
      text = parsed.errors.map((e) => `# ERROR: ${e}`).join("\n") + "\n" + clean;
      continue;
    }
    const file = rolesFilePath();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, rolesFileText(parsed.values));
    } catch (err) {
      notify(`/coms-roles: could not write ${file}: ${err instanceof Error ? err.message : String(err)}`, "error");
      return;
    }
    const lines = [
      `/coms-roles: wrote ${file}`,
      `roster: ${parsed.values.get("PI_COMS_ROLES")}`,
      "applies from the next launch; running peers keep their tools and prompt",
      ...parsed.warnings.map((w) => `warning: ${w}`),
    ];
    notify(lines.join("\n"), parsed.warnings.length > 0 ? "warning" : "info");
    return;
  }
  notify("/coms-roles: gave up after 5 tries with errors, nothing written", "error");
}

/** One line for session start, or null. Only before the first /coms-roles save. */
export function migrationNotice(cwd: string): string | null {
  if (!needsMigration()) return null;
  const findings = migrationFindings(cwd);
  if (findings.length === 0) return null;
  return `coms: ${findings.length} setting${findings.length === 1 ? "" : "s"} from an older setup need a look. Run /coms-roles to set the roster, tools and MCP for this machine.`;
}

export function registerComsRoles(pi: {
  registerCommand: (name: string, def: { description: string; handler: (args: string, ctx: any) => Promise<void> }) => void;
  getAllTools: () => { name: string }[];
}): void {
  pi.registerCommand("coms-roles", {
    description: "Set the roster, role tools and MCP grants for this machine (coms-roles.env)",
    handler: async (_args, ctx) => {
      let all: string[] | null = null;
      try {
        all = pi.getAllTools().map((t) => t.name);
      } catch {
        all = null;
      }
      await runComsRoles(ctx, all);
    },
  });
}
