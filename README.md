# pi-ext-agent-comms

Peer-to-peer agent communication for the pi coding agent: local agents talk to
each other over unix sockets. One extension, `extensions/coms.ts`. No hub, no
server process, no runtime dependencies beyond pi's bundled packages. Each agent
gets a name, a pool, a model and a tool budget, and can prompt, await and respawn
its peers.

Slimmed down from the "Pi to Pi" work:

- [disler/pi-vs-claude-code](https://github.com/disler/pi-vs-claude-code): the
  original `coms` work (IndyDevDan's "Pi to Pi")
- [terakael/pi-vs-claude-code](https://github.com/terakael/pi-vs-claude-code):
  TUI/race fixes
- [TheMule71/pi-vs-claude-code](https://github.com/TheMule71/pi-vs-claude-code):
  the fork this repo came from

## Start here

Three steps. Do them once per machine.

```bash
pi install git:github.com/macmacs/pi-ext-agent-comms   # 1. install, then restart pi
```

```
/coms-setup    # 2. in pi: wire `just -g`, write the settings file
/coms-roles    # 3. in pi: pick the roster, tools and MCP for this machine
```

Then launch a peer from any project: `just -g role builder`.

### Slash commands

| Command | When | What it does |
|---|---|---|
| `/coms-setup` | once after install, and after you move the package | writes the global justfile shim so `just -g` works anywhere, the `coms.env` settings template, and on zsh the `j` helper. Ends by offering `/coms-roles`. `/coms-setup force` replaces a foreign or linked shim (with a backup). |
| `/coms-roles` | after setup, and when tools or MCP servers change | one editor screen: the roster (which roles may launch), the tools per role, and which role gets which MCP server. Writes `coms-roles.env`. Opens in VS Code when `code` is on PATH. |
| `/coms-models` | when you want another model for a role | lists each role's model and where it came from. `set <role> <provider>/<id>` and `unset <role>` change it on this machine (next launch). |
| `/coms` | any time | refreshes the pool view. `--all`, `--project <name>`, `--pools` filter it. |

Run `/coms-roles` in a plain pi session, not in a role peer: a role peer only
sees its own tools, so the tool list would be short.

## Install

Needs [just](https://github.com/casey/just) 1.42.4 or newer
(`brew install just`).

```bash
pi install git:github.com/macmacs/pi-ext-agent-comms
```

Restart pi, then run the setup command once:

```
/coms-setup
```

That writes the global justfile shim so the recipes run from any directory, and
proves the shim resolves back to the installed package. It also drops a
commented settings file next to the shim. On zsh it writes the `j` helper to
`~/.config/just/coms.zsh` and offers to add one `source` line to `~/.zshrc`
(backup first; an existing `j` is left alone). At the end it offers
`/coms-roles` (below). Check it:

```bash
just -g --list
```

Update later with `pi update --extensions` (it follows main). After an update,
coms checks for settings from an older version and points you to `/coms-roles`
once. To work on a
checkout instead of an install:

```bash
pi -e extensions/coms.ts
```

If any of this refuses or fails, see
[docs/troubleshooting.md](docs/troubleshooting.md).

## Quick start

One peer, in the current directory:

```bash
just -g role builder
```

Start `just -g role scribe` in another terminal to give it someone to talk to.
Or start the whole team at once in one tmux session:
`just -g team orchestrator builder scribe researcher`.
Each peer reads its identity (name, color, model, tool budget, MCP grant) from
`<name>.md` and registers in the default pool (`guppies`). Only roles on the
roster launch: by default orchestrator, builder, researcher and scribe. Role files are looked up in
`./.pi/coms/roles/`, then `~/.config/just/coms-roles/`, then the shipped
`roles/`, so you can add your own roles or replace a shipped one.

- Tools: `coms_list` (peers and status), `coms_send` (prompt a peer, await its
  reply), `coms_interrupt` (stop a peer and drop its queued messages), plus the
  respawn tools. A message to a busy peer waits in its inbox until it is idle.
- TUI: `/coms` opens the pool view, `%agent` talks to one peer directly, Ctrl+O
  expands message details.
- Models: `/coms-models` (see [Slash commands](#slash-commands)).
- Roles, tools, MCP: `/coms-roles` (see [Slash commands](#slash-commands)). A
  role without an MCP grant starts with `--no-mcp`. Every role has `codemode`.
- Respawn replaces a session in place with a fresh context, and a cold respawn
  costs the peer no turn at all. Details in [docs/coms.md](docs/coms.md).

## Recipes

`just -g` needs the shim that `/coms-setup` writes.

| `just -g ...` | What it does |
|---|---|
| `role <name>` | role-file peer in the current dir (`--team <pool>` picks the pool) |
| `backoffice` | backoffice peer, pinned to `PI_BACKOFFICE_DIR` |
| `team <roles...>` | the whole team in one tmux session, one pane per role |
| `role-team <pool> <roles...>` | same, on a named pool (`--windows` gives one window per role, `--iterm` native iTerm2 panes) |
| `teams` | list pools and who is registered in each |
| `local-coms` | plain peer in the current dir, no role file |
| `lean` | your own session, minus the rarely-used tools |
| `typecheck` | tsc over the extensions (`npm install` once in the package) |
| `respawn-demo` | scripted respawn smoke test |
| `--list` | every recipe, with descriptions |

Roles, the roster, pools, per-role models, tool budgets and MCP grants live in
[docs/team.md](docs/team.md).

## Variables

| Variable | Default | Controls |
|---|---|---|
| `PI_COMS_REPO` | the package dir (via `source_directory()`); fallback `$HOME/repos/local/pi-ext-agent-comms` | where `roles/` and `scripts/` are found |
| `PI_BACKOFFICE_DIR` | `$HOME/repos/backoffice` | the dir `just backoffice` launches in |
| `PI_COMS_ROLES` | `orchestrator,builder,researcher,scribe` | the roster: roles that may launch and are named in prompts |
| `PI_COMS_TOOLS_<ROLE>` | unset | per-machine role tools; replaces `tools:` in the role file (`none` = core only) |
| `PI_COMS_MCP_<ROLE>` | unset | per-machine MCP grant; replaces `mcp:` in the role file (`none` = `--no-mcp`) |
| `PI_COMS_TEAM` | `guppies` | default pool for `role` / `backoffice` / `team` (override per-run with `--team`) |
| `PI_COMS_TMUX_CC` | unset | `1` = `team` / `role-team` always act as if `--iterm` was passed (iTerm2 tmux integration) |
| `PI_COMS_ROLES_DIR` | `${XDG_CONFIG_HOME:-$HOME/.config}/just/coms-roles` | your own role files, looked up after `./.pi/coms/roles/` and before the shipped `roles/` |
| `PI_COMS_MODEL_<ROLE>` | unset | per-machine model for one role, e.g. `PI_COMS_MODEL_SECOPS_DEV`; beats `model:` in the role file, loses to `--model` |
| `PI_COMS_CACHE_TTL_MS` | `300000` (5 min) | prompt-cache TTL used for the idle / `cache cold` marker in `coms_list` |
| `PI_COMS_DIR` | `$HOME/.pi/coms` | root of the registry (`projects/<pool>/agents/*.json`) |
| `PI_COMS_MAX_HOPS` | `5` | hop limit per message; beyond it the receiver nacks with `hops exceeded` |
| `PI_COMS_PING_INTERVAL_MS` | `10000` (10s) | keepalive / cascade-ping period; peers are evicted as stale after 3 missed cycles |

`PI_COMS_PROJECT` and `PI_COMS_NAME` are written by the extension at boot (they
carry the identity for co-loaded extensions, and give `/reload` a stable name).
`PI_PARENT_SESSION` is read-only; nothing in this repo or in pi sets it today, so
every coms agent counts as root.

`PI_COMS_TEAM`, `PI_BACKOFFICE_DIR`, `PI_COMS_TMUX_CC`, `PI_LEAN_EXCLUDE` (the `just lean`
denylist), `PI_COMS_ROLES_DIR`, `PI_COMS_MODEL_<ROLE>` and the roster keys can
also live in a settings file next to the shim,
`${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.env`; `/coms-setup` writes it once
as a commented template and never overwrites it. `/coms-roles` writes its keys
to `coms-roles.env` in the same folder instead; `coms.env` wins over it. Plain `KEY=value` lines. An
environment variable always wins, and a project `.env` wins in between when
just loads it for a recipe. The other variables above are read by the
extension at runtime, not by the recipes, and stay environment-only.

Pointing `PI_COMS_DIR` somewhere else gives you a completely separate registry,
which is the clean way to try things out without touching a live pool. Export it
for the whole shell, so `just teams` and the peers agree on it:

```bash
export PI_COMS_DIR=/tmp/coms-scratch
just -g role builder    # registers in the scratch registry, invisible to the real pool
```

## Docs

- [docs/coms.md](docs/coms.md) - registry, `%` mentions, respawn, TUI
- [docs/team.md](docs/team.md) - roles, roster, recipes, pools, tmux, models, tool budgets, MCP
- [docs/multi-agent.md](docs/multi-agent.md) - example prompts, other pi patterns
- [docs/troubleshooting.md](docs/troubleshooting.md) - install and setup failures

## Notes

- Typecheck: `npm install` once in the package, then `just typecheck`. The dev
  deps are the pinned tsc 5.9.3 plus the pi packages for their `.d.ts` only,
  nothing at runtime. CI runs the same check (`npm ci`, `just typecheck`) on
  pushes to `main` and on pull requests.
- Checks: `just check` runs the tracked harnesses in `tests/` against scratch
  dirs (the two RPC ones spawn `pi`); 212 cases across transport, setup,
  install and settings. `just check-install` additionally needs network: it
  clones the git install and compares it to `origin/main`. CI runs `just check`
  on push and PR, and `just check-install` on push to `main` only.
- `coms.ts` loads its helpers (`editor-host.ts`, `naming.ts`) as plain modules.
  The manifest lists only `coms.ts` and `editor-host.ts` as extensions, so
  helpers are never boot surfaces.
- Extensions removed from this repo over time (agent-team, agent-chain, pi-pi,
  subagent-widget, ...) are recoverable from git history:
  `git show 75a2a8d:extensions/subagent-widget.ts`.
