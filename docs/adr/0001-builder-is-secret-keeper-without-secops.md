# Builder is the secret keeper when secops-dev is not on the roster

secops-dev is now an optional role. When it is not on the roster, the builder runs secret-gated steps. It uses scripts that use a secret without printing it, and it avoids reading the raw value. A secret that still ends up in the session history is acceptable: we are cleared to use the AI tools for all tasks, so the old "secrets never travel" wall was stricter than our clearance needs. The same relaxed rule holds when secops-dev is on the roster. secops-dev keeps `tools: none` as an extra wall, not as the only one.

## Considered Options

- Make the human run every secret-gated step. Rejected: it is slow, and our clearance does not require it.
- Keep the strict "only secops-dev, never in a message" rule when secops-dev is present. Rejected: two different rules depending on the machine are harder to follow than one.
