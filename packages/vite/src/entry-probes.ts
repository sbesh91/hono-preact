import * as path from 'node:path';
import type { ViteDevServer } from 'vite';
import type { SourceFile } from './source-files.js';

/**
 * What the `config` hook's existence probes found, in the shape the dev-server
 * watcher needs to detect a later flip.
 *
 * This exists as one record because the two hooks that share it run minutes
 * apart: `config` writes it, `configureServer` reads it. Carrying it as a
 * single value keeps that cross-hook protocol visible at the plugin's top
 * level and lets the flip rule below be tested without booting a dev server.
 */
export interface EntryProbes {
  layout: SourceFile;
  routes: SourceFile;
  api: SourceFile;
  appConfig: SourceFile;
  /**
   * The blessed server-registry folder. Only its existence at config time
   * matters, hence a boolean rather than a resolved path.
   */
  serverDir: { abs: string; existed: boolean };
}

/**
 * True when a watcher event would change what the `config` hook generates, so
 * the generated core app is now stale and only a restart can fix it.
 */
export function flipsGeneratedEntry(
  probes: EntryProbes,
  event: 'add' | 'unlink',
  file: string
): boolean {
  const abs = path.resolve(file);
  const { layout, routes, api, appConfig } = probes;
  const known = [layout, routes, api, appConfig].find((f) =>
    f.candidates.includes(abs)
  );
  if (known) {
    return event === 'add' ? abs !== known.resolved : abs === known.resolved;
  }
  // When src/server existed at startup, the emitted import.meta.glob is
  // live in dev and picks up new modules itself. When it was absent,
  // the generated entry has no glob at all, so only a restart can add
  // one.
  return (
    event === 'add' &&
    !probes.serverDir.existed &&
    abs.startsWith(probes.serverDir.abs + path.sep)
  );
}

/**
 * Restart the dev server when an existence probe's answer flips mid-session.
 *
 * The existence probes run only in the `config` hook, so creating, deleting or
 * renaming one of the app's files (or adding the first module under a src/server folder
 * that was absent at startup) would otherwise change nothing until a manual
 * restart. The restart re-runs `config`, which regenerates the core app module
 * against the new file reality.
 *
 * Deliberately NOT addWatchFile: under Vite 8 it doubles as an import
 * registration, and watching an absent file 500s the module that "imports" it
 * (see route-server-autodiscovery.ts for the same trade).
 *
 * `readProbes` is a getter rather than a value because `configureServer` runs
 * after `config` but the watcher callbacks fire later still, and a restart
 * re-runs `config` with fresh probes. Reading through the getter on each event
 * keeps the rule evaluating against the current answers rather than a snapshot
 * taken at wiring time.
 */
export function watchProbeFlips(
  server: ViteDevServer,
  readProbes: () => EntryProbes | undefined
): void {
  const restartOn = (event: 'add' | 'unlink') => (file: string) => {
    const probes = readProbes();
    if (!probes) return;
    if (!flipsGeneratedEntry(probes, event, file)) return;
    void server.restart();
  };
  server.watcher.on('add', restartOn('add'));
  server.watcher.on('unlink', restartOn('unlink'));
}
