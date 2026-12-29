# Agent guidance ships with the framework (#455, item 1.4)

**Goal:** the guidance an AI coding agent reads describes the `hono-preact`
version the app has installed, and changes when that dependency changes.

## Design

`hono-preact` publishes an `agents/` directory:

| File | Content |
| --- | --- |
| `agents/guide.md` | Conventions, entry points, and links to everything below |
| `agents/skills/*.md` | Step-by-step recipes |
| `agents/llms-full.txt` | The full docs text, generated from the site's docs |

The scaffolder and `create-hono-preact add-agents` write two files to the app:

- `AGENTS.md` names the framework, states that it is Preact and that routes are
  declared in `src/routes.ts`, and tells the agent to read
  `node_modules/hono-preact/agents/guide.md` before writing code. It links the
  online docs for installs where that path does not exist (Yarn PnP).
- `CLAUDE.md` imports `AGENTS.md` and the guide, so Claude Code loads both
  without having to follow a pointer.

`hono-preact`'s `prepack` generates `llms-full.txt`, so a pack without the docs
text fails.

## Commitments

- `hono-preact/agents/guide.md` is a permanent path: generated apps name it.
  Every other file is reached through relative links from the guide and can move.
- No export, option, or CLI flag is added.

## Size

The `hono-preact` download grows from about 505 KB to 685 KB. None of it reaches
an app's build output.

## Approaches

- **Ship the guide, recipes, and docs text (chosen).** The docs match the
  installed version and work offline.
- **Ship the guide and recipes only.** About 7 KB, but the online docs describe
  the latest release, not the installed one.
