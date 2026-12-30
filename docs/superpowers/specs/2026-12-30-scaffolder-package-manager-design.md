# Package-manager files in a generated app

Issue #455, item 1.6.

## Goal

A generated app holds only files and commands that fit the package manager that
created it.

## Design

- **Files.** `templates/pm/<manager>/` is copied when `detectPackageManager`
  returns that manager. pnpm is the only one with a folder; it holds
  `pnpm-workspace.yaml`, without which `pnpm install` fails on any dependency
  with an unapproved build script (`esbuild` and `workerd` in a Cloudflare app).
- **README commands.** Adapter READMEs write `{{run}} dev`, filled in as `pnpm`,
  `yarn`, `npm run` or `bun run`. The CLI's "Next steps" note uses the same
  prefix. bun needs `run` because `bun build` is its bundler.
- **Detection.** pnpm is the result when no manager can be detected, so an app
  created that way gets the pnpm file.

## Approaches

- **A folder per manager (chosen).** The setting stays with the manager that
  reads it, for both adapters.
- **The file in the Cloudflare adapter.** npm, yarn and bun apps still get it, and
  a Node app on pnpm fails to install once it adds a dependency with a build
  script.
