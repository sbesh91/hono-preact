# The scaffolder reads its adapters and features from the template folders

Items 2.1, 2.2 and 2.3 of #455.

## Goal

Adding an adapter or a feature to `create-hono-preact` adds a folder and nothing
else: no flag, prompt, type or default.

## Design

- Each folder in `templates/adapter/` and `templates/feature/` is one choice. Its
  `template.json` holds a `label` and is not copied into the app.
- `--with <feature>` turns a feature on and can be repeated. Leaving it out means
  no features. There is no negative form.
- `--adapter <name>` accepts the adapter folders. The default is `cloudflare`.
- The wizard asks for the adapter with a select and for features with one
  multi-select. `--yes`, or a flag for that choice, skips the prompt.
- Validation, prompts and `--help` all read the same list.
- Every boolean flag turns off a step that is on by default and is spelled
  `--no-<step>`: `--no-install`, `--no-git`, `--no-hints`.
- `--ui`, `--no-ui` and `--skip-hints` are unknown flags.

## Constraints

- Features cannot ship the same file, apart from `package.json`, which merges.
  A test enforces it, so any set of features composes without testing each
  combination.

## Approaches

- **A (chosen): one `--with` flag filled from the folders.** The CLI surface stays
  the same size however many features exist.
- **B: keep a flag pair per feature.** Each feature adds two flags, a prompt and a
  default to support for years.
- **C: A, with `--ui` and `--skip-hints` as aliases.** Old commands keep working,
  at the cost of two spellings for each choice.

## Tests

- Unit: discovery, flag parsing against the discovered names, prompt skipping,
  help text, features sharing no file, no `template.json` in a generated app.
- The scaffold integration test installs and builds an app made with `--with ui`.
