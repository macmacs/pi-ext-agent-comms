# Troubleshooting

Install, setup and recipe failures. Runtime and design gotchas (the respawn
confirm gate, `coms_list` idleness caveats, old-build peers) live in
[coms.md](coms.md).

## Boot exits 1: `Tool "coms_list" conflicts ...`

**Symptom.** Pi exits 1 before it starts. The error names
`Tool "coms_list" conflicts`, plus six duplicate-flag errors for
`--cname`, `--role`, `--purpose`, `--project`, `--color` and `--explicit`.

**Cause.** This package is installed twice, once from a local path and once from
git. To pi those are different identities, so both entries load `coms.ts` and
both register the same tools and flags. One entry can also hide in a project's
`.pi/settings.json` while the other is global.

**Fix.** Remove one of the two entries: `/settings` in pi, or edit
`~/.pi/agent/settings.json` (and any project `.pi/settings.json`).

When you switch from a local checkout to the git install, do both in **one**
step: add the git entry and remove the local-path entry together. Adding the git
entry first breaks the next boot, because that is the boot where both exist.

## `/coms-setup: coms was loaded with -e/--extension`

**Symptom.** `/coms-setup` refuses to run:

```
/coms-setup: coms was loaded with -e/--extension, not as a package, so there is no package root to wire.
```

**Cause.** A session started with `pi -e extensions/coms.ts` has no package
install behind it, so there is nothing for the shim to import.

**Fix.** Install the package, restart pi, rerun `/coms-setup`:

```bash
pi install git:github.com/macmacs/pi-ext-agent-comms
```

A dev checkout works too, as long as it is installed:
`pi install /path/to/checkout`.

## `/coms-setup: just X.Y.Z is too old`

**Symptom.** `/coms-setup` refuses with `just 1.40.0 is too old; this needs just
>= 1.42.4.`

**Cause.** The shim imports the package justfile, and imported justfiles need
the 1.42.4 import-scope fix to resolve `source_directory()` correctly.

**Fix.** Upgrade just (`brew install just`, `cargo install just`,
`apt install just`), then rerun `/coms-setup`.

## `/coms-setup` refuses a symlink

**Symptom.**

```
/coms-setup: /home/you/.config/just/justfile is a symlink to /home/you/repos/.../justfile;
refusing to write through it, because that would rewrite the file it points at.
```

**Cause.** The old manual setup symlinked `~/.config/just/justfile` into the
checkout. Writing through a symlink would rewrite the file it points at, so the
command never follows one.

**Fix.** Either remove the link and rerun `/coms-setup`:

```bash
rm ~/.config/just/justfile
```

or run `/coms-setup force`. Force replaces the link node itself (temp file plus
rename) and leaves the target file untouched.

## `/coms-setup` refuses a foreign justfile

**Symptom.**

```
/coms-setup: /home/you/.config/just/justfile is a justfile this package did not write.
```

**Cause.** Something else owns the global justfile. The command only overwrites
its own shim, recognised by the `# coms-setup-shim vN` marker line.

**Fix.** Move the file aside, or run `/coms-setup force`, which backs it up to
`justfile.bak-<stamp>` first. A **directory** at that path is refused even with
force; move it aside.

## Bare `just -g` fails from an unrelated directory

**Symptom.** Outside the repo, `just -g` prints:

```
error: justfile contains no default recipe
```

**Cause.** The global justfile is the shim, which holds only an import. A bare
`just` runs the first recipe defined in that file, and the shim defines none, so
it fails before anything runs. Naming the recipe gets further: `just -g default`
does run the package `default`, but that is `just --list` without `-g`, so it
fails too, with `error: no justfile found` when your directory has no justfile
of its own (and prints your own project's recipes when it has one).

**Fix.** Name what you want:

```bash
just -g --list
just -g teams
just -g role builder
```

## A setting in `coms.env` has no effect

**Symptom.** You edited `${XDG_CONFIG_HOME:-$HOME/.config}/just/coms.env`, but
`just -g role` still joins the old pool (or the default).

**Cause.** Something with higher precedence wins: a `--team` flag, a real
environment variable, or a project `.env` that just loaded for the recipe.
Values in the file only apply when nothing above them is set.

**Fix.** Ask the helper what the recipe sees:

```bash
"$(just -g --evaluate repo)"/scripts/coms-setting PI_COMS_TEAM
```

It prints the environment value, else the file value, else nothing. Check the
path too: with `XDG_CONFIG_HOME` set, just reads the shim, and `/coms-setup`
wrote `coms.env`, under that directory.

## `just typecheck: no local typescript found`

**Symptom.**

```
typecheck: no local typescript found at /path/to/package/node_modules/typescript/bin/tsc
```

**Cause.** Typechecking is a development-only path. An installed package has no
`node_modules` (npm's dev dependencies are not installed for a git install), so
the pinned tsc is missing.

**Fix.** In a checkout, run `npm install` once (it installs the pinned tsc plus
the pi packages as type-only dev deps, nothing at runtime), then `just typecheck`.

## `X is not on the roster`

**Symptom.** `just -g role secops-dev` (or `backoffice`, or your own role) exits
with `secops-dev is not on the roster (...)`.

**Cause.** Only roles on the roster (`PI_COMS_ROLES`) launch. The default is
orchestrator, builder, researcher and scribe; the others are opt-in.

**Fix.** Run `/coms-roles` in pi and add the role to `PI_COMS_ROLES`, or set
`PI_COMS_ROLES=...` in `coms.env`. Check what the launcher sees:

```bash
"$(just -g --evaluate repo)"/scripts/coms-setting PI_COMS_ROLES
```

## `MCP tools are only reachable from the codemode or tool_search tool`

**Symptom.** Every peer shows this warning at start.

**Cause.** An older launcher, or a peer started by hand. A global
`~/.pi/agent/mcp.json` connects its servers in every session, and the peer's
`--tools` list had no `codemode`.

**Fix.** Launch peers with `just -g role <name>`: `codemode` is in the core
tools, and a role without an MCP grant starts with `--no-mcp`. Give the one
role that needs MCP a grant with `/coms-roles` (`PI_COMS_MCP_<ROLE>=<server>`).

## `coms: X not installed here`

**Symptom.** A peer warns at start that one of its role tools is not installed.

**Cause.** The role file (or `PI_COMS_TOOLS_<ROLE>`) names a tool this machine
does not have. pi would drop it without a word.

**Fix.** Install the extension that brings the tool, or run `/coms-roles` and
change that role's tools for this machine.

## tmux panes are not the width you asked for

**Symptom.** After `just team`, the main pane is not `PI_COMS_MAIN_PANE_WIDTH`
(default `60%`).

**Cause.** tmux builds a detached session at 80x24 and scales the layout on
attach. The launcher works around this; see [team.md](team.md).

**Fix.** Launch from a real terminal (without one, the fix only runs when a
client attaches). If the width is still wrong, report it with `tmux -V`.

## `just team` says tmux is not installed

**Fix.** `brew install tmux` (macOS) or `sudo apt install tmux` (Debian,
Ubuntu). `just role` works without tmux.

