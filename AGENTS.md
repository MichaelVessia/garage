# Agent Instructions

`garage` is a Bun/TypeScript/Effect monorepo

## Route before editing

1. Read [CONTEXT-MAP.md](CONTEXT-MAP.md) and identify every context touched by
   the change.
2. Read the nearest applicable `AGENTS.md` and its linked `CONTEXT.md` before
   editing.
3. For cross-context changes, follow every affected context's instructions and
   vocabulary.

The most local applicable instructions take precedence over broader ones.

## Repository-wide rules

- Keep changes narrow; do not mix unrelated behavior, formatting, and automation
  work.
- When you add a game to Garage or change a Garage game’s public URL, update the [Pocket Arcade](apps/games/AGENTS.md) in the same change.
- Do not edit generated output.
- Use workspace package names for cross-workspace imports; never import
  production code from another app.
- Add focused behavior tests for public behavior changes. Use Vitest through
  repository scripts, not Bun's test runner.
- Run the focused checks named by the owning context, then `bun run validate`
  before committing.

## Source-first Effect and Alchemy work

Read `node_modules/effect/AGENTS.md` first. To inspect the pinned Effect or
Alchemy source, run `./scripts/vendor-agent-sources.sh`. Read the mirrors in
`.agent_sources/github.com/`. Use `--refresh` to update existing mirrors.

## Deeper guidance

- [Repository conventions](docs/reference/conventions.md)
- [Contribution and validation guide](CONTRIBUTING.md)
- [Agent setup and workflows](docs/agents/)
- [System-wide ADRs](docs/adr/)
- [Engineering guardrails](docs/guardrails/)
