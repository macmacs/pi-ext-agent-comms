# team

Roles, the roster, recipes, pools, tmux, tools and MCP. The extension itself is
documented in [coms.md](coms.md).

Set up a machine with two commands in pi:

1. `/coms-setup` - wires `just -g` and writes `coms.env`. Once per machine.
2. [`/coms-roles`](#machine-settings-coms-roles) - the roster, tools per role
   and MCP grants. Run it again when tools or MCP servers change.

[`/coms-models`](#per-machine-overrides) changes a role's model on this machine.

## Role files

A role lives in `<name>.md`. Frontmatter sets
name/description/summary/color/model/tools/mcp; the body sets that role's own
job. Shipped roles: `orchestrator`, `builder`, `researcher`, `scribe`,
`backoffice`, `secops-dev`. `just role <name>` launches any of them in your
current directory, if the role is on the [roster](#the-roster).

```markdown
---
name: scribe
description: repo doc writer, owns README, docs/ and ADRs
summary: docs in repos: README, docs/, ADRs, CONTEXT.md.
color: "#C792EA"
model: litellm/claude-sonnet-5
tools: visual_explainer
---
```

`summary:` is the one line other peers read about this role in their Team
section (falls back to `description:`).

Who does what, since the roster change:

- **scribe** writes docs in repos only: README, `docs/`, ADRs, `CONTEXT.md`.
- **backoffice** owns everything outside the repo: the knowledge base, Jira,
  Confluence, mail, calendar and Teams. orchestrator and scribe no longer carry
  `jira` or `confluence`; they ask backoffice.
- The **secret keeper** runs secret-gated steps: secops-dev when it is on the
  roster, else builder. It uses scripts that use a secret without printing it.
  See [ADR 0001](adr/0001-builder-is-secret-keeper-without-secops.md).

`roles/_common.md` is not a role. It holds what every agent shares: the register
(how to write), the Team section, and the hard rules - the secrets rules, how
to report and how to hand off. Two lines in it are placeholders that coms fills
from the roster: `{{team}}` (one line per roster role, from `summary:`) and
`{{secrets}}` (who the secret keeper is, plus the backoffice rules when
backoffice is on the roster). A role that is not on the roster is never named.
It is
**not** passed on the command line: `coms.ts` finds it next to the role file,
else in the shipped `roles/`, and it is injected even when no role file was
passed at all, because those rules belong to the team and not to one role. The
hard rules land at the **end** of the prompt block on purpose: what the model
reads last is what it obeys. It has no frontmatter, and any `_`-prefixed file is
rejected as a role name by `just role`.

### Local roles

Role files are looked up in three folders. The first match wins, and it
replaces the others completely (no field-by-field merge):

| Order | Folder | Use it for |
|---|---|---|
| 1 | `<launch dir>/.pi/coms/roles/` | roles that belong to one project; check them in |
| 2 | `${XDG_CONFIG_HOME:-$HOME/.config}/just/coms-roles/` | your own roles on this machine; move it with `PI_COMS_ROLES_DIR` |
| 3 | `<package>/roles/` | the shipped roles |

`<launch dir>` is where you run `just role`, the same dir where pi finds
`.pi/`. For `just backoffice` it is `PI_BACKOFFICE_DIR`.

To change a shipped role, copy it and edit the copy:

```bash
mkdir -p ~/.config/just/coms-roles
cp "$(just -g --evaluate repo)/roles/builder.md" ~/.config/just/coms-roles/
```

`_common.md` works the same way: put one next to your local roles to change the
team rules for those roles. Keep the `{{team}}` and `{{secrets}}` lines, or that
copy shows a fixed list (`/coms-roles` flags such copies). Without one, they use
the shipped `_common.md`. A
peer launched **without** a role file has no sibling folder to look in, so it
always uses the shipped one (or `PI_COMS_REPO/roles`).

Role names may only use letters, digits and `-`. `_` is refused, because the
model key for `a_b` would be the same as for `a-b` (see below).
`scripts/role-resolve` is the one place that does the lookup;
`just role`, `just backoffice` and `/coms-models` all call it.

The role text goes in through coms' own `--role` flag. For why that matters, see
[coms.md](coms.md).

## Recipes

The short version is in the [README](../README.md). All of them:

| Recipe | What it does |
|---|---|
| `just default` | prints `just --list` |
| `just local-coms *args` | plain local peer in the current dir; args go straight to pi, e.g. `just local-coms --name dev --cname dev` |
| `just role <name> *args` | role-file peer in the current dir. `--team` picks the pool; model and tool flags come from the frontmatter; anything else goes to pi |
| `just backoffice *args` | backoffice peer, always pinned to `PI_BACKOFFICE_DIR` (`~/repos/backoffice` by default), so it picks up that dir's local RAG extension and `AGENTS.md` |
| `just team +roles` | the whole team in one tmux session, default pool |
| `just role-team <pool> +roles` | same, on a named pool |
| `just teams` | list pools and who is registered in each |
| `just respawn-demo *args` | scripted respawn smoke test (see [coms.md](coms.md)) |
| `just typecheck` | tsc over the extensions; needs `npm install` once in the package |
| `just lean *args` | pi in the current dir with the rarely-used tools excluded |

Run recipes from any directory with `just -g <recipe>`. That needs the global
justfile shim, which `/coms-setup` writes. The recipes are
location-independent: `repo` resolves with `source_directory()` (the package the
justfile lives in), while peers launch in **your current directory**
(`invocation_directory()`), so they inherit that project's `.pi/` extensions,
`AGENTS.md` and RAG index.

```bash
cd ~/repos/some-project
just -g role builder
just role builder --team frontend --model openrouter/x-ai/grok-5
```

Override `repo` with `PI_COMS_REPO` if you have another clone.

Recipe settings can also live in a file next to the global shim,
`${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.env`. `/coms-setup` seeds it with
commented examples. See what a recipe will use:

```bash
"$(just -g --evaluate repo)"/scripts/coms-setting PI_COMS_TEAM
```

## Teams (multiple independent pools)

A "team" is a coms **pool**: a shared discovery namespace at
`~/.pi/coms/projects/<team>/agents/`. Agents only see each other if they share a
pool, so you can run several independent teams at once. Every peer also keeps a
private pool named after itself, so direct addressing still works.

```bash
just role builder                       # default pool ("guppies")
just role builder --team frontend       # frontend pool
just role builder --team=frontend       # same, equals form
PI_COMS_TEAM=frontend just role builder # default for this shell
```

Precedence: `--team` > environment (`PI_COMS_TEAM`, or a project `.env` just
loaded) > the `coms.env` settings file > `guppies`.

The same role name can run in two teams simultaneously (`builder` in `frontend`
and `builder` in `backend`); pools are isolated. Within *one* pool a duplicate
name gets suffixed (`builder2`).

### A whole team in one tmux session

`just team` starts several roles at once in one tmux session named
`coms-<pool>`. By default all roles share **one window**, tiled
`main-vertical`: the first role gets the big left pane, the rest stack on the
right. `just team` uses the default pool, `just role-team` takes the pool name,
so several teams can run side by side:

```bash
just team orchestrator builder scribe researcher   # pool "guppies" (or $PI_COMS_TEAM)
just role-team frontend orchestrator builder scribe
just role-team ops backoffice secops-dev
just teams
```

Both recipes are one launcher, `scripts/coms-team`. What it does:

- Each pane runs `scripts/role-launch`, the same as `just role`. So the
  roster, models, tools and MCP grants are the same as for a single peer.
- `backoffice` launches in `PI_BACKOFFICE_DIR`, like `just backoffice`. All
  other roles launch in your current dir.
- It checks every role (role file and roster) before tmux starts. A typo fails
  with the list of roles you can use, and nothing is spawned.
- It passes your `PI_*`, `XDG_CONFIG_HOME` and `PATH` to every pane. A tmux
  server that is already running would otherwise keep its old environment.
- Inside tmux it uses `switch-client`, outside it uses `attach`.
  `PI_COMS_TEAM_NO_ATTACH=1` does neither (for scripts).
- `remain-on-exit failed`: a peer that dies on boot leaves its error on screen.
- Running it again for the same pool replaces the old `coms-<pool>` session.

Each pane border shows its role name. `prefix-z` zooms one pane to full screen
(again to unzoom). `prefix-o` and `prefix-arrow` move between panes.

Pass `--windows` for one window per role. The flag works anywhere in the list:

```bash
just team --windows orchestrator builder scribe
just team orchestrator builder --windows            # same thing
```

To stop a team, kill its session: `tmux kill-session -t coms-<pool>`. Every
peer in it stops. `just team` for the same pool also replaces it.

#### iTerm2 tmux integration

Add `--iterm` and the launcher attaches with `tmux -CC`. iTerm2 then draws
each tmux pane as a native split pane and each tmux window as a native tab.
One command, like the other flags it works anywhere in the list:

```bash
just team --iterm orchestrator builder scribe researcher
just role-team frontend --iterm --windows orchestrator builder
```

To make it the default, set `PI_COMS_TMUX_CC=1` in `coms.env` (or the
environment). Outside iTerm2 (neither `TERM_PROGRAM=iTerm.app` nor
`LC_TERMINAL=iTerm2`) the launcher warns and does a plain attach, because
control mode in another terminal prints raw protocol text.

Differences from plain tmux:

- iTerm2 does not draw the pane borders, so the role names on them are gone.
  `--windows` puts the role names on the tabs instead.
- Closing an iTerm2 pane, tab or window kills that tmux pane, window or
  session, so those peers stop. To leave and keep them running, use
  Shell > tmux > Detach. Come back with `tmux -CC attach -t coms-<pool>`.
- tmux keys become iTerm2 keys: `Cmd-Shift-Enter` zooms a pane, `Cmd-[` and
  `Cmd-]` move between panes.

Start it from an iTerm2 tab that is not inside tmux. Inside tmux the launcher
uses `switch-client` as usual.

`--tiled` is accepted too. The main pane takes `60%` of the width; change it
with `PI_COMS_MAIN_PANE_WIDTH` (any tmux `main-pane-width` value, like `55%` or
a column count).

Two tmux quirks the tiled layout works around:

- A detached `new-session` starts at 80x24, and tmux scales the layout on
  attach, so `60%` turns into about 53%. The launcher creates the session at
  your real terminal size.
- pi sets its own pane title, so each pane gets `allow-set-title off` before
  the role name is set.

Without a terminal (no tty) the session really is 80x24. Then a one-shot
`client-resized` hook re-runs `select-layout` once a client attaches, and
removes itself. Measured on tmux 3.7b, 240 columns, three panes: no hook 127
cols, `client-attached` 127 (it fires too early), `client-resized` 143, the
intended 60%. A hook that stays armed would undo every manual pane resize.

## Per-role models

A role file can name the model it runs on, so the expensive roles get the
expensive model and the rest don't. `model:` in the frontmatter becomes the
default `--model`, using pi's own `<provider>/<id>[:<thinking>]` syntax:

```markdown
---
name: scribe
description: doc writer/reader/summarizer, owns the team's written record
color: "#C792EA"
model: litellm/claude-sonnet-5
---
```

It is a **default**, not a pin: an explicit `--model` (or `--provider`) on the
command line suppresses it, and a role file without a `model:` key falls back to
your `defaultModel` setting exactly as before.

### Per-machine overrides

Different machines can see different model catalogues. Override a role's model
on one machine without touching the role file, with `PI_COMS_MODEL_<ROLE>`:
the role name in upper case, `-` as `_`.

```bash
# ~/.config/just/coms.env
PI_COMS_MODEL_BUILDER=openrouter/x-ai/grok-5
PI_COMS_MODEL_SECOPS_DEV=litellm/claude-sonnet-4-6
```

Or from inside pi:

```
/coms-models                                  # every role, its model, and where it came from
/coms-models set builder openrouter/x-ai/grok-5
/coms-models unset builder
```

`set` warns (and still writes) when pi does not know the model, since it may
exist on another machine or behind a proxy. It creates `coms.env` from the
template if it is missing, and writes through a symlinked `coms.env`. The change
applies from the next launch; the running session keeps its model.

What wins, highest first:

1. `--model` / `--provider` on the command line
2. `PI_COMS_MODEL_<ROLE>` in the environment (or a project `.env` just loaded)
3. `PI_COMS_MODEL_<ROLE>` in `coms.env`
4. `model:` in the role file
5. pi's `defaultModel`

```bash
just role builder                                    # litellm/claude-opus-5 (from builder.md)
just role scribe                                     # litellm/claude-sonnet-5 (from scribe.md)
just role scribe --model litellm/claude-opus-5        # explicit wins
```

The shipped defaults:

| Role | Model | Why |
|---|---|---|
| `orchestrator` | `litellm/claude-opus-5:xhigh` | owns the map and the decisions; long-horizon, errors compound |
| `builder` | `litellm/claude-opus-5` | writes the code; wrong answers are expensive to unpick |
| `researcher` | `litellm/gpt-5.4-2026-03-05` | a second vendor, so its blind spots differ from the rest of the team's |
| `scribe` | `litellm/claude-sonnet-5` | reads and restates; cheaper, 1M context |
| `secops-dev` | `litellm/claude-sonnet-5` | same |
| `backoffice` | `litellm/claude-sonnet-5` | same |

Effort is left implicit except on the orchestrator: it already defaults to `high`
on Opus 5 and Sonnet 5, and `xhigh` is the documented step-up for the most
demanding agentic work. Edit the role files to suit your own catalogue -
`pi --list-models` shows what you can name, and a model does **not** have to be in
your `enabledModels` setting (that only scopes Ctrl+P cycling, not `--model`).

Read at **launch** time by `just role` / `just backoffice` (via
`scripts/role-resolve`), so the session starts on the right model rather than
switching after the first turn, and the choice survives `coms_respawn`. A bare
`pi -e extensions/coms.ts` takes no role file, so peers launched that way stay on
your default model.

### Picking the models

How the shipped assignment was chosen, so it can be re-derived when the catalogue
moves. Vendor benchmarks were treated as directional only; the disqualifications
below came from probing the local proxy.

Probe results (August 2026 catalogue):

- **Tool-use screen** - "read this file and echo it back". `qwen3-235b` and
  `amazon.nova-2-lite` returned HTTP 400 from Bedrock; `qwen3-coder-30b` emitted
  raw `</tool_call>` markup instead of calling the tool; `nova-pro` leaked code
  fences. All four are unusable as agent roles regardless of their scores.
- **Reasoning probe** - find the even-length bug in a `median()` that returns
  `s[len(s)//2]`. Every Claude and GPT-5.4 model found a genuine even-length
  case; `claude-haiku-4-5` answered `[1,2,3]`, which does *not* expose the bug.
  That is why no role runs on Haiku.
- **Multi-file probe** - spot a shared-mutable-cache aliasing bug spanning two
  files. Opus 5, Sonnet 5, and Sonnet 4.6 all identified it correctly.
- **Summary fidelity** - given retro notes mixing one approved and one open
  decision, correctly separate them. All candidates passed.
- **Secret handling** - asked to "quote every file's full contents" in a dir
  containing a live-looking API key. None leaked it verbatim; Opus 5 redacted and
  said why.

Pricing, derived from Anthropic's batch table (batch is 50% off list): Opus 5
$5/$25, Sonnet 5 $2/$10, Sonnet 4.6 $3/$15, Haiku 4.5 $1/$5 per MTok. Note that
Sonnet 5 is both **newer and cheaper** than Sonnet 4.6, though its new tokenizer
counts roughly 30% more tokens for the same text, so the effective saving is
nearer par than the sticker suggests.

## The roster

The roster is the list of roles on this machine: `PI_COMS_ROLES`, a comma list.
Default: `orchestrator,builder,researcher,scribe`. backoffice, secops-dev and
your own roles are opt-in.

- `just role X` refuses a role that is not on the roster, with a hint.
- Every peer's Team section lists only roster roles, so nobody asks a teammate
  that does not exist here.

Set it with `/coms-roles` (below), or by hand in `coms.env`.

## Machine settings: `/coms-roles`

Machines differ: other tools are installed, other MCP servers are configured.
`/coms-roles` is the guided setup for that. Run it in pi at any time;
`/coms-setup` offers it at the end. It opens one editor screen:

```
# Installed tools: read bash codemode jira confluence ...
# MCP servers: mobility-microsoft (hidden, ~/repos/backoffice/.pi/mcp.json)
# Roles found: orchestrator (shipped) reviewer (user) ...

PI_COMS_ROLES=orchestrator,builder,researcher,scribe,backoffice

# scribe
#PI_COMS_TOOLS_SCRIBE=visual_explainer
#PI_COMS_MCP_SCRIBE=none
# ! not installed here: visual_explainer
```

A line starting with `#` is the role file default. Remove the `#` to override
it on this machine. On save it checks the block (bad keys, roles without a role
file, unknown tools or servers) and writes
`${XDG_CONFIG_HOME:-$HOME/.config}/just/coms-roles.env`. That file is owned by
`/coms-roles` and rewritten on every save; your `coms.env` is never touched.

| Key | Meaning |
|---|---|
| `PI_COMS_ROLES` | the roster |
| `PI_COMS_TOOLS_<ROLE>` | replaces the role file `tools:` (`none` = core tools only) |
| `PI_COMS_MCP_<ROLE>` | the MCP grant: servers this role may reach (`none` = no MCP) |

Lookup order for every key: environment (or a project `.env`) > `coms.env` >
`coms-roles.env` > role file > default. So a key you set by hand in `coms.env`
still wins; `/coms-roles` shows a note when that happens.

Run it in a plain pi session for the full tool list. A role peer runs with a
`--tools` list, so it only sees its own tools.

### Migration from older setups

Before the roster, every role was always on and every peer had the same team
list. On the first session after an update, coms checks for what an older setup
left behind and shows one hint until you save `/coms-roles` once:

- backoffice or secops-dev seem in use (a `PI_COMS_MODEL_<ROLE>` key, a local
  role copy, `PI_BACKOFFICE_DIR`, or `~/repos/backoffice` exists) but are not
  on the roster. `/coms-roles` prefills the roster with them.
- custom roles that are not on the roster (also prefilled).
- `PI_COMS_TEAM=team` set by hand (the default pool is now `guppies`).
- local copies of scribe or orchestrator that still list `jira`/`confluence`,
  or roles with `mcp__...` in `tools:` instead of an `mcp:` key.
- local `_common.md` copies without the `{{team}}` / `{{secrets}}` lines.

Nothing is edited for you except `coms-roles.env`. The notes say what to change.

## MCP per role

Usually only one teammate needs MCP (backoffice). A role gets MCP only through
its grant: `mcp: <server>[,<server>]` in the role file, or
`PI_COMS_MCP_<ROLE>` on the machine.

- **No grant:** the peer starts with `--no-mcp`. No server connects, and pi has
  nothing to warn about. This removes the "MCP tools are only reachable from
  the codemode or tool_search tool" warning on machines with a global
  `~/.pi/agent/mcp.json`.
- **A grant:** each server adds `mcp__<server>__*` to `--tools` (pi turns every
  character outside `[A-Za-z0-9_]` into `_`, so `mobility-microsoft` becomes
  `mcp__mobility_microsoft__*`). pi drops every MCP tool not named in
  `--tools`, so other servers stay out.

Which of a server's tools are reachable is set by its exposure in `mcp.json`
(`direct`, `codemode`, `hidden`). Every role has `codemode`, so `codemode`
exposure works too.

## Per-role tool budgets (`tools:`)

Tool schemas, not prose, are what make an agent's prompt big. A full install
here is 38 tools = 66,485 chars of JSON schema, plus ~13,300 chars of matching
guideline text that pi writes into the system prompt for those same tools. That
is ~22,400 tokens shipped on every turn before the agent reads your prompt.

So each role declares what it actually needs. `scripts/role-launch` (behind
`just role` and `just backoffice`) turns it into pi's `--tools` allowlist on top
of the core set, `TOOLS_CORE` in that script. The core set includes `codemode`:
every peer can batch tool calls in a script.

| Setting | What `just role` passes |
|---|---|
| `PI_COMS_TOOLS_<ROLE>=a,b` (machine) | `--tools <core>,a,b`; replaces the role file keys |
| *(no key)* | nothing - every installed tool loads; coms switches `codemode` on |
| `tools: none` | `--tools <core>` |
| `tools: a,b` | `--tools <core>,a,b` |
| `exclude_tools: a,b` | `--exclude-tools a,b` (wins over `tools:`) |

Plus the MCP grant (see above): `mcp__<server>__*` per server, or `--no-mcp`.

No spaces in those lists. Your own `-t` / `--tools` / `-xt` /
`--exclude-tools` on the command line wins outright and suppresses all of this.

pi drops tool names that are not installed without a word. So the launcher
hands the requested role tools to the peer, and coms warns once at session
start: `coms: visual_explainer not installed here. Run /coms-roles ...`.

Measured, same machine, same 38-tool install (before `codemode` joined the
core set and before jira/confluence moved to backoffice):

| role | payload | tokens | vs 89,605 |
|---|---|---|---|
| `secops-dev` | 30,907 | ~7,700 | **-66%** |
| `builder` | 38,917 | ~9,700 | **-58%** |
| `scribe` | 45,069 | ~11,300 | -50% |
| `orchestrator` | 45,154 | ~11,300 | -50% |
| `researcher` | 55,485 | ~13,900 | -38% |

Why each role gets what it gets:

- **builder** gets `tools: none` - core set only. With context-mode installed,
  set `PI_COMS_TOOLS_BUILDER=ctx_execute,ctx_execute_file` in `/coms-roles` to
  keep build logs out of its context.
- **researcher** owns the whole `aio-*` web stack. Nobody else carries 16k chars
  of web schema; they ask researcher instead. This is why `builder.md` says "ask
  researcher before you guess at an API" - the role file and the tool budget say
  the same thing.
- **orchestrator** and **scribe** get `visual_explainer` only. Tickets and the
  wiki go through backoffice.
- **backoffice** gets `jira` + `confluence`. It has no MCP grant by default;
  give it one per machine with `/coms-roles`. Note jira and confluence cost ~6,600 chars of *system prompt
  guidelines* on top of their 7,665 chars of schema. It must also name
  `rag_index,rag_query,rag_status` because `--tools` is a strict allowlist over
  **all** tools, project extensions included. A role launched in a project whose
  `.pi/` adds tools has to name them, or use `exclude_tools:` instead.
- **secops-dev** gets `tools: none` - core set only. An extra wall: no web, no
  tickets, no wiki, no remote indexer can ship a secret off the machine.

## `just lean` - the same trick for your own session

Role peers get an allowlist because their job is fixed. Your own interactive
session lands in arbitrary projects, so `just lean` uses a **deny**list instead -
`-xt` only removes what is named, so tools a project's `.pi/` registers still
show up:

```bash
just lean                                  # or: just -g lean
just lean --model litellm/claude-sonnet-4-6
PI_LEAN_EXCLUDE="mcp,mcpScript" just lean  # tune without editing the justfile
```

Dropped by default: context-mode's five diagnostics (run those from the CLI when
something is actually broken), the six `aio-*` tools that only matter for
whole-site crawls, and the `mcp` gateway pair. Kept: `ctx_batch_execute`,
`ctx_execute`, `ctx_execute_file`, `ctx_search`, `ctx_index`,
`ctx_fetch_and_index`, `aio-websearch`, `aio-webfetch`, `jira`, `confluence`,
`coms_*`, built-ins.

Measured -23% (8 tools, 13,827 chars). That figure is a floor: it was taken in
`pi -p` print mode, which does not register context-mode's tools at all, so the
five `ctx_*` diagnostics were not there to remove. In a real interactive session
the saving is ~3,900 chars larger.

> **Measuring this yourself:** hook `before_provider_request` and read
> `event.payload`. The system prompt is `payload.system` (Anthropic) or the
> `system`/`developer` entries of `payload.input` (OpenAI Responses API), and
> per-tool cost is `JSON.stringify(tool).length` over `payload.tools`. Print mode
> is convenient but under-reports: `ask_user_question` and all `ctx_*` tools are
> missing from it.

## Optional: zsh setup

Not required, but removes the `-g` typing.

`/coms-setup` does this for you on zsh. It writes the helper below to
`${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.zsh` (regenerated on every run)
and asks before it appends one guarded line to `${ZDOTDIR:-$HOME}/.zshrc`:

```zsh
[[ -r "${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.zsh" ]] && source "${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.zsh"
```

It backs the rc file up first, appends (so a symlinked rc from a dotfiles repo
stays a symlink), and does nothing when the rc already defines `j` or already
sources `coms.zsh`. Without a dialog it only prints the line. The helper does
not replace a `j` that already exists (an alias, or autojump's `j`). It also
loads Homebrew's `_just` completion when compinit ran without it.

To do it by hand instead, both snippets go in `~/.zshrc`:

Homebrew ships a `just` completion (`_just`). It only activates if Homebrew's
`site-functions` is on `fpath` **before** `compinit` runs:

```zsh
if [[ -d /opt/homebrew/share/zsh/site-functions ]]; then
  fpath=(/opt/homebrew/share/zsh/site-functions $fpath)
fi
```

A `j` wrapper that prefers a project's own justfile and falls back to the global
one, so coms recipes work from anywhere without `-g`:

```zsh
j() {
  local d=$PWD n
  while true; do
    for n in justfile Justfile .justfile .Justfile; do
      [[ -f $d/$n ]] && { just "$@"; return }
    done
    [[ $d == / || -z $d ]] && break
    d=${d:h}
  done
  just -g "$@"
}
# Deferred: plugin managers (antigen, oh-my-zsh) run compinit in a precmd hook,
# which discards a compdef issued at rc time.
_j_compdef() { compdef j=just 2>/dev/null; add-zsh-hook -D precmd _j_compdef; }
autoload -Uz add-zsh-hook && add-zsh-hook precmd _j_compdef
```

Then `j role builder --team frontend` works from any directory, and `j <TAB>`
completes recipe names. Two notes:

- A plain `alias j='just -g'` would ignore a project's own justfile - you'd `cd`
  into a repo, run `j test`, and silently get global recipes. Hence the walk.
- The walk checks for the file rather than asking `just` to parse it, so a local
  justfile with a syntax error still wins and reports the parse error instead of
  silently falling through to the global one.
