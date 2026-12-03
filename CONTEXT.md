# Agent comms

A team of pi agents that find each other and talk on one machine. Each agent plays one role.

## Language

### Team

**Role**:
A named job an agent plays (orchestrator, builder, researcher, scribe, backoffice, secops-dev), defined by one role file.
_Avoid_: persona, agent type

**Peer**:
A running agent session that plays a role and is in a pool.
_Avoid_: pane, worker

**Pool**:
The set of peers that can see and message each other.
_Avoid_: team (as a noun for the pool), project

**Roster**:
The roles that exist on this machine. Agents only learn about roles on the roster.
_Avoid_: team list, enabled roles

**Optional role**:
A role that is not on the roster by default and must be added per machine: backoffice, secops-dev, and every custom role.

**Secret-gated step**:
A step that needs a secret value (key, token, password) to run.

**Secret keeper**:
The role that runs secret-gated steps: secops-dev when it is on the roster, else builder.
_Avoid_: secrets owner

### Tools

**Core tools**:
The tools every peer gets, no matter its role.

**Role tools**:
The extra tools one role gets on top of the core tools.
_Avoid_: tool budget (for the list itself)

**MCP grant**:
The MCP servers one role may reach. A role with no MCP grant has no MCP at all.
_Avoid_: MCP config (that is pi's mcp.json)

**Machine settings**:
The per-machine values that beat the role file defaults: roster, models, role tools, MCP grants.
_Avoid_: coms config, local overrides
