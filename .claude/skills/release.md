---
name: release
description: Use for every release of hono-preact, create-hono-preact or hono-preact-ui ("cut a release", "ship it", "publish", a version bump). One fixed sequence, one fixed split of who does what, one fixed final report.
---

# Release

Every release runs these steps in this order. The agent does everything except
the two publish commands, which need the user's npm login in a terminal.

## Who does what

| Step | Owner |
|---|---|
| 1. Decide versions | agent |
| 2. Bump, write notes, verify notes against source | agent |
| 3. Release PR, review, green CI with `run-smoke` | agent |
| 4. Merge, sync `main`, dry runs, auth check | agent |
| 5. `pnpm release:ui` and `pnpm release` | **user** |
| 6. GitHub releases | agent |
| 7. Verify registry, deploys, site | agent |
| 8. Final report | agent |

Asking to cut a release authorizes steps 1 to 4 and 6 to 8, including the
commit, push, PR and squash merge. Do not stop for confirmation between them.
Stop only at step 5, and resume when the user says the publish is done or
pastes its output.

## 1. Decide versions

List `git log --oneline <last v* tag>..HEAD` and
`git log --oneline <last hono-preact-ui@* tag>..HEAD -- packages/ui`.

- `hono-preact` and `create-hono-preact` always carry the same version.
  `scripts/release.mjs` refuses to run otherwise.
- A `feat`, a behavior change or a breaking change makes it a minor. Fixes and
  perf only make it a patch.
- `hono-preact-ui` has its own version line. It is released only when
  `packages/ui` changed since its last tag (a `package.json` peer range counts).

State the chosen versions and the reason in one line each, then continue.

## 2. Bump and write notes

Work on a branch named `release/vX.Y.Z` in a worktree that has had
`pnpm wt:setup`.

Files for a minor:

1. `packages/hono-preact/package.json`
2. `packages/create-hono-preact/package.json`
3. `README.md` Status line
4. `docs/superpowers/specs/<date>-vX.Y-release-notes.md`

A patch changes 1, 2 and 3, and names its notes `<date>-vX.Y.Z-release-notes.md`.

When the ui is released, also:

5. `packages/ui/package.json`
6. `docs/superpowers/specs/<date>-ui-vX.Y-release-notes.md` for a minor,
   `<date>-ui-vX.Y.Z-release-notes.md` for a patch
7. `packages/create-hono-preact/templates/feature/ui/package.json`:
   `"hono-preact-ui": "^X.Y.0"`, on a ui minor only

Notes rules:

- Follow the shape of the most recent notes of the same kind: summary
  paragraph, Versions table (minor only), behavior or breaking changes first,
  then features, fixes, and an Upgrading section. Cite the PR number on every
  item.
- Read the shipped source for every claim. Commit messages get superseded by
  later commits in the same PR.
- Read the public API diff, then check for changes it cannot show:
  `git diff <tag>..HEAD -- 'packages/*/api.md'` and
  `git log <tag>..HEAD --format=%B | grep -i breaking`. A changed status code,
  output file or default is a behavior change and leads the notes.

## 3. Release PR

1. Run the ten pre-push steps from `CLAUDE.md` in order. All must pass.
2. Commit as `Release vX.Y.Z` (add `and hono-preact-ui vA.B.C` when it ships),
   push, and open the PR with `--label run-smoke`.
3. Review it against `REVIEW.md`.
4. Wait for every check, including `Page render smoke` and both
   `Scaffold smoke` jobs.

## 4. Merge and pre-flight

1. `gh pr merge <N> --squash`, then delete the branch with
   `gh api -X DELETE repos/:owner/:repo/git/refs/heads/release/vX.Y.Z`
   (`--delete-branch` fails from a worktree).
2. `git fetch origin && git switch main && git merge --ff-only origin/main`.
3. `pnpm release:dry`, and `pnpm release:ui:dry` when the ui ships. Both must
   print the expected versions. `release:dry` notes that the new ui is not on
   npm yet when the ui ships; that is expected here.
4. Check that the stored npm token is live, without printing it:

   ```sh
   T=$(pnpm config get "//registry.npmjs.org/:_authToken")
   curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $T" \
     https://registry.npmjs.org/-/npm/v1/user
   ```

   Anything but `200` means the user runs `pnpm login` first.

## 5. Hand off the publish

Give the user exactly this, with the lines that do not apply removed:

```sh
pnpm login          # only if the auth check was not 200
pnpm release:ui     # only if the ui ships; must come first
pnpm release
```

Run from `main` at the merge commit, on Node `^22.18.0 || >=24.11.0`. npm asks
for a browser confirmation during each publish. The scripts verify each version
on the registry before tagging and push the tags themselves.

Tell the user to ignore the `gh release create` line each script prints: the
agent creates the releases, and the ui script suggests the wrong notes file for
a patch.

## 6. GitHub releases

After the user confirms, check the tags exist on the remote
(`git ls-remote --tags origin`), then:

```sh
gh release create vX.Y.Z --verify-tag --latest \
  -F docs/superpowers/specs/<framework notes>

gh release create 'hono-preact-ui@A.B.C' --verify-tag --latest=false \
  --title 'hono-preact-ui@A.B.C' \
  -F docs/superpowers/specs/<ui notes>
```

The framework release is always Latest. The ui release never is. If a release
already exists for a tag, leave it and say so.

## 7. Verify

Ask the registry and the site, not the tools that reported success:

- `npm view <pkg> dist-tags --json` for each published package: `latest` is the
  new version.
- `gh run list --workflow deploy-docs.yml --limit 3`: one successful run per
  pushed tag. Wait for runs still in progress.
- `curl` `https://framework.sbesh.com/`: status 200 and the new version string
  in the body.
- `gh release list --limit 3`: the framework release is marked Latest.

## 8. Final report

End with this table and nothing else but failures and follow-ups:

| | Version | npm `latest` | Tag | GitHub release | Docs deploy |
|---|---|---|---|---|---|
| `hono-preact` | | | | | |
| `create-hono-preact` | | | | n/a | n/a |
| `hono-preact-ui` | | | | | |

Then one line for the site check, and one line per step that failed or was
skipped. Omit the ui row when it did not ship.

## Recovering from a partial publish

Both scripts skip a version that is already on the registry, so re-running
`pnpm release` or `pnpm release:ui` after a failure is safe. If a package
published but the tag did not push, re-run the same command. Never tag by hand
before the registry shows the version.
