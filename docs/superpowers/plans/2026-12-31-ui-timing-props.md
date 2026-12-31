# Timing Props Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One name per timing setting, and exit animations of any length.

**Spec:** `docs/superpowers/specs/2026-12-31-ui-timing-props-design.md`

## Global Constraints

- Component props and all default values stay the same.
- No casts. Docs describe the end state only.

## Review Focus

- An exit longer than 3 seconds plays to its end (Task 1 test).
- A stuck long animation still closes (Task 1 test).
- An infinite duration does not close at once (Task 1 test).
- No leftover use of an old name in code, tests or docs (Task 2 search).

### Task 1: `usePresence` takes its limit from the animation

**Files:** `packages/ui/src/use-presence.ts`, its test, `use-presence.mdx`

- [ ] Add tests: an animation with `endTime: 5000` is still present at 4900 ms
      and gone after 5200 ms when it never resolves; one with
      `endTime: Infinity` is present at 2900 ms and gone after 3100 ms.
- [ ] Run them. Expected: the 5000 ms test fails.
- [ ] Remove `timeoutCap`; `exitTimeout(animations: Animation[]): number`
      follows the spec's two rules.
- [ ] Run them. Expected: pass. Update the docs page. Commit.

### Task 2: the renames

**Files:** `use-safe-area.ts`, `use-typeahead.ts`, `tooltip.tsx`,
`submenu.tsx`, both hooks' tests, `use-safe-area.mdx`, `use-typeahead.mdx`

- [ ] Rename in the two hook tests. Run `pnpm typecheck:tests` for the package.
      Expected: unknown property errors.
- [ ] Rename in the source and docs. Expected: typecheck and tests pass.
- [ ] `git grep -E "graceMs|idleMs|timeoutCap" -- packages apps` finds nothing.
      Regenerate `api.md`. Commit.
