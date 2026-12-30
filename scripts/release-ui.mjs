#!/usr/bin/env node
// Independent release driver for hono-preact-ui.
//
// ui is a standalone library that versions on its own line (it is NOT part of
// the hono-preact umbrella and does not track the framework version), so it has
// its own one-shot driver and its own tag namespace (`hono-preact-ui@x.y.z`).
// Run this before `pnpm release` when both ship in the same cycle:
// create-hono-preact pins the ui, so it has to be on npm first. Keeping it a
// separate command is deliberate, so the two version lines never re-couple.
//
// Usage:
//   node scripts/release-ui.mjs --dry-run    # preview, no upload, no tag
//   node scripts/release-ui.mjs              # real publish + tag
//   node scripts/release-ui.mjs --skip-tag   # publish only (e.g. re-running after partial failure)
//   node scripts/release-ui.mjs --otp 123456  # supply a 2FA one-time password
//
// 2FA: an account with two-factor auth set to `auth-and-writes` must pass
// `--otp`. `pnpm publish` prompts only when npm answers `401 EOTP`; a
// web-login session token gets a bare `404 Not Found - PUT` instead, which
// pnpm cannot interpret, so the code has to come in on the command line:
//   pnpm release:ui -- --otp=123456
//
// Verification: a publish that reports success is confirmed against the
// registry before anything is tagged. `pnpm publish` can exit 0 having
// uploaded nothing, so its exit code is not evidence.
//
// Idempotency: if the version is already on the npm registry, the publish is
// skipped with a note. Lets you re-run after a partial failure.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseOtp,
  buildPublishArgs,
  otpFailureHint,
  sleepSync,
  classifyViewResult,
  verifyPublished,
  missingAfterPublishMessage,
  unconfirmedAfterPublishMessage,
} from './release-args.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const skipTag = args.has('--skip-tag');
let otp;
try {
  otp = parseOtp(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const readPkg = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

const pkgDir = 'packages/ui';
const pkg = readPkg(`${pkgDir}/package.json`);
const { name, version } = pkg;

if (pkg.private) {
  console.error(`Release blocked — ${name} is still marked "private". Remove it before publishing.`);
  process.exit(1);
}

const [major, minor] = version.split('.');

console.log(`Releasing ${name}@${version}${dryRun ? ' (dry-run)' : ''}`);

// One registry probe, three outcomes. `npm view` already revalidates against
// the registry rather than answering from the local cache, so no cache flag is
// needed here.
const probeRegistry = (name, ver) => {
  const r = spawnSync('npm', ['view', `${name}@${ver}`, 'version'], {
    encoding: 'utf8',
  });
  return classifyViewResult({
    status: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    version: ver,
  });
};

// Skip only on a positive answer. An unreachable registry must not be read as
// "not published yet" here either, but the safe fallback differs: attempt the
// publish and let npm reject a duplicate, rather than silently skipping one
// that never happened.
const alreadyPublished = (name, ver) => probeRegistry(name, ver) === 'published';

const publish = (name, pkgDir) => {
  if (alreadyPublished(name, version)) {
    console.log(`  ${name}@${version} already on registry, skipping`);
    return;
  }
  console.log(`  publishing ${name}@${version}...`);
  const pnpmArgs = buildPublishArgs({ dryRun, otp });
  const result = spawnSync('pnpm', pnpmArgs, {
    cwd: join(ROOT, pkgDir),
    stdio: 'inherit',
  });
  if (result.status === 0 && !dryRun) {
    // The exit code is not evidence; ask the registry. See verifyPublished.
    console.log('  waiting for npm to show it (up to 5 minutes)...');
    const verdict = verifyPublished({
      probe: () => probeRegistry(name, version),
      sleep: sleepSync,
    });
    if (verdict !== 'published') {
      console.error('');
      console.error(
        verdict === 'absent'
          ? missingAfterPublishMessage(name, version, pkgDir)
          : unconfirmedAfterPublishMessage(name, version)
      );
      process.exit(1);
    }
    console.log(`  ${name}@${version} confirmed on the registry`);
  }
  if (result.status !== 0) {
    console.error(`  ${name} publish failed (exit ${result.status})`);
    if (!otp) console.error(otpFailureHint('pnpm release:ui'));
    process.exit(result.status ?? 1);
  }
};

publish(name, pkgDir);

const tagName = `${name}@${version}`;
if (dryRun) {
  console.log(`Dry-run: would tag ${tagName} and push.`);
} else if (skipTag) {
  console.log(`Skipping tag (--skip-tag). Tag manually with: git tag '${tagName}' && git push origin '${tagName}'`);
} else {
  console.log(`Tagging ${tagName}...`);
  const tagResult = spawnSync('git', ['tag', tagName], { cwd: ROOT, stdio: 'inherit' });
  if (tagResult.status !== 0) {
    console.error(`git tag ${tagName} failed. Tag may already exist; push it with: git push origin '${tagName}'`);
    process.exit(tagResult.status ?? 1);
  }
  const pushResult = spawnSync('git', ['push', 'origin', tagName], { cwd: ROOT, stdio: 'inherit' });
  if (pushResult.status !== 0) {
    console.error(`git push origin ${tagName} failed. Push manually.`);
    process.exit(pushResult.status ?? 1);
  }
}

const findReleaseNotes = () => {
  const specsDir = join(ROOT, 'docs/superpowers/specs');
  try {
    // Anchored to ui's own notes shape: `<date>-ui-vX.Y-release-notes.md`.
    // Mirrors the umbrella's matcher in release.mjs so neither script can grab
    // the other's notes file (see the note there).
    const notesRe = new RegExp(
      `^\\d{4}-\\d{2}-\\d{2}-ui-v${major}\\.${minor}-release-notes\\.md$`,
    );
    const match = readdirSync(specsDir).find((f) => notesRe.test(f));
    return match ? `docs/superpowers/specs/${match}` : null;
  } catch {
    return null;
  }
};

const notes = findReleaseNotes();
console.log('');
console.log(`Released ${name}@${version}. Create the GitHub release:`);
// --latest=false is REQUIRED, not optional: `gh release create` defaults to
// "automatic" latest (newest by date wins), so omitting the flag lets a ui
// release steal the repo's "latest" badge from the framework. Force it off.
if (notes) {
  console.log(`  gh release create '${tagName}' -F ${notes} --title '${name}@${version}' --latest=false`);
} else {
  console.log(`  gh release create '${tagName}' -F <path-to-release-notes.md> --title '${name}@${version}' --latest=false`);
  console.log(`  (no release notes file found in docs/superpowers/specs/ matching ui-v${major}.${minor})`);
}
