import { readFileSync } from 'node:fs';
import { spawn as realSpawn } from 'node:child_process';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import pc from 'picocolors';
import { parseArgs } from './args.mjs';
import { detectPackageManager, runPrefix } from './detect-pm.mjs';
import { copyAgentGuidance } from './template.mjs';
import { scaffold } from './scaffold.mjs';
import { listLayers } from './layers.mjs';
import {
  resolveOptions,
  checkTargetDir,
  validateProjectName,
} from './resolve.mjs';
import { nodeVersionError } from './node-version.mjs';
import { clackPrompts, brandBanner } from './prompts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const templatesRoot = resolve(here, '..', 'templates');
const { version } = JSON.parse(
  readFileSync(resolve(here, '..', 'package.json'), 'utf8')
);
const layers = {
  adapters: listLayers(join(templatesRoot, 'adapter')),
  features: listLayers(join(templatesRoot, 'feature')),
};

/**
 * @param {{
 *   argv: string[],
 *   cwd: string,
 *   env: Record<string, string | undefined>,
 *   isTTY?: boolean,
 *   prompts?: import('./prompts.mjs').PromptAdapter,
 *   spawnFn?: typeof realSpawn,
 *   stdin?: import('node:stream').Readable & { isTTY?: boolean },
 *   platform?: NodeJS.Platform,
 *   nodeVersion?: string,
 * }} opts
 * @returns {Promise<number>} exit code (0 on success)
 */
export async function run({
  argv,
  cwd,
  env,
  isTTY = false,
  prompts = clackPrompts,
  spawnFn = realSpawn,
  stdin = process.stdin,
  platform = process.platform,
  nodeVersion = process.version,
}) {
  const parsed = parseArgs(argv, layers);

  if (parsed.kind === 'help') {
    printHelp();
    return 0;
  }
  if (parsed.kind === 'version') {
    console.log(`create-hono-preact ${version}`);
    return 0;
  }
  if (parsed.kind === 'add-agents') {
    const agentsDir = join(templatesRoot, 'agents');
    const results = await copyAgentGuidance(agentsDir, cwd, {
      force: parsed.force,
    });
    for (const { file, action } of results) {
      if (action === 'skipped') {
        console.error(
          `skip: ${file} already exists (use --force to overwrite)`
        );
      } else {
        console.log(
          `${action === 'overwritten' ? 'overwrote' : 'created'} ${file}`
        );
      }
    }
    return results.every((r) => r.action === 'skipped') ? 1 : 0;
  }
  if (parsed.kind === 'error') {
    console.error(parsed.message);
    printHelp();
    return 2;
  }

  // Help, version, and add-agents work on any Node; scaffolding does not.
  // Refuse before prompting or touching the filesystem.
  const versionError = nodeVersionError(nodeVersion);
  if (versionError) {
    console.error(`error: ${versionError}`);
    return 1;
  }

  const interactive = Boolean(isTTY) && !parsed.yes;
  if (interactive) prompts.intro(brandBanner);

  // Non-interactive with a piped stdin and no positional dir: read the project
  // directory from stdin (preserves `printf 'name' | npm create hono-preact`).
  let targetDirArg = parsed.targetDir;
  if (
    targetDirArg === undefined &&
    !interactive &&
    stdin &&
    stdin.isTTY === false
  ) {
    const line = (await readFirstLine(stdin)).trim();
    if (line) targetDirArg = line;
  }

  // Validate a known target dir (positional or stdin) before prompting for
  // anything else, so a wizard's worth of answers is never collected and then
  // discarded. A prompted dir is validated inline by resolveOptions instead.
  // The project-name check runs first: the name is substituted into
  // package.json / shell scripts, so a hostile name must be rejected before any
  // filesystem work (checkTargetDir) or scaffolding runs.
  if (targetDirArg !== undefined) {
    const targetPath = resolve(cwd, targetDirArg);
    const reason =
      validateProjectName(basename(targetPath)) ??
      checkTargetDir(targetPath, targetDirArg);
    if (reason) {
      if (interactive) prompts.cancel(reason);
      else console.error(`error: ${reason}`);
      return 1;
    }
  }

  /** @type {import('./resolve.mjs').ResolvedOptions} */
  let options;
  try {
    options = await resolveOptions(
      { ...parsed, targetDir: targetDirArg },
      { interactive, prompts, cwd, layers }
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
  const { targetDir, adapter, features, install, git, hints } = options;

  const targetPath = resolve(cwd, targetDir);
  const pm = detectPackageManager(env);

  const spin = interactive ? prompts.spinner() : null;
  spin?.start('Scaffolding project...');
  await scaffold(targetPath, { adapter, features, pm, version }, templatesRoot);
  spin?.stop('Project scaffolded');

  if (install) {
    spin?.start('Installing dependencies...');
    // Interactive mode hides the child behind a spinner, so capture its output
    // and surface it on failure; non-interactive inherits the terminal.
    const { code, output } = await runChild(
      spawnFn,
      pm,
      ['install'],
      targetPath,
      interactive ? 'capture' : 'inherit',
      platform
    );
    if (code !== 0) {
      if (interactive) {
        // clack status code 2 renders the error glyph (1 is the cancel glyph).
        spin?.stop('Dependency install failed', 2);
        const captured = output.trim();
        if (captured) console.error(captured);
      }
      console.error(`error: '${pm} install' failed in ${targetDir}.`);
      // The project itself scaffolded fine; leave the user with the
      // commands that finish setup instead of a dead end.
      const lines = setupCommands(targetDir, pm, false);
      if (interactive) {
        prompts.note(
          lines.map((l) => `  ${l}`).join('\n'),
          'To finish setup manually'
        );
      } else {
        console.log('');
        console.log('The project was scaffolded. To finish setup manually:');
        console.log('');
        for (const l of lines) console.log(`  ${l}`);
        console.log('');
      }
      return 1;
    }
    spin?.stop('Dependencies installed');
  }

  if (git) {
    const { code } = await runChild(
      spawnFn,
      'git',
      ['init'],
      targetPath,
      interactive ? 'ignore' : 'inherit',
      platform
    );
    if (code !== 0) {
      console.warn(
        'warning: git init failed (is git installed?); continuing without git'
      );
    }
  }

  if (hints) {
    if (interactive) {
      const lines = setupCommands(targetDir, pm, install);
      prompts.note(lines.map((l) => `  ${l}`).join('\n'), 'Next steps');
    } else {
      printNextSteps(targetDir, pm, install);
    }
  }

  if (interactive) prompts.outro(pc.green("You're all set!"));
  return 0;
}

/**
 * Run a child process. `mode` is 'inherit' (child writes to the terminal),
 * 'ignore' (discard output), or 'capture' (collect stdout+stderr and return it
 * in `output`). Resolves with the exit code and any captured output. A child
 * terminated by a signal (close code null) is reported as a non-zero exit.
 *
 * On Windows, package managers and git are `.cmd`/`.bat` shims, which recent
 * Node refuses to spawn without a shell (surfacing as ENOENT). `shell: true`
 * routes the launch through cmd.exe so the shim resolves. The args here are
 * fixed literals (`install`, `init`), so there is nothing to shell-escape.
 *
 * @param {typeof realSpawn} spawnFn
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 * @param {'inherit' | 'ignore' | 'capture'} [mode]
 * @param {NodeJS.Platform} [platform]
 * @returns {Promise<{ code: number, output: string }>}
 */
function runChild(
  spawnFn,
  cmd,
  args,
  cwd,
  mode = 'inherit',
  platform = process.platform
) {
  const stdio = mode === 'capture' ? ['ignore', 'pipe', 'pipe'] : mode;
  return new Promise((res) => {
    const child = spawnFn(cmd, args, {
      cwd,
      stdio,
      shell: platform === 'win32',
    });
    let output = '';
    const collect = (/** @type {Buffer} */ chunk) => {
      output += chunk.toString();
    };
    child.stdout?.on?.('data', collect);
    child.stderr?.on?.('data', collect);
    let settled = false;
    const settle = (/** @type {number} */ code) => {
      if (settled) return;
      settled = true;
      res({ code, output });
    };
    // A signal kill gives (null, signal); treat that as a failure, not success.
    child.on('close', (code, signal) => settle(code ?? (signal ? 1 : 0)));
    // 'error' fires when the binary isn't found on PATH (ENOENT) etc.
    // Without this listener the Promise would hang and 'close' would never fire.
    child.on('error', (err) => {
      console.error(`error: failed to run '${cmd}': ${err.message}`);
      settle(127);
    });
  });
}

/**
 * Read the first line from a stream (used to accept a project directory from a
 * piped stdin in non-interactive mode). Resolves with the line without its
 * trailing newline, or whatever was buffered at end-of-stream.
 *
 * @param {import('node:stream').Readable & { off?: Function }} stream
 * @returns {Promise<string>}
 */
function readFirstLine(stream) {
  return new Promise((res) => {
    let buf = '';
    const done = (/** @type {string} */ value) => {
      stream.off?.('data', onData);
      stream.off?.('end', onEnd);
      stream.off?.('error', onEnd);
      res(value);
    };
    const onData = (/** @type {Buffer} */ chunk) => {
      buf += chunk.toString();
      const nl = buf.indexOf('\n');
      if (nl !== -1) done(buf.slice(0, nl));
    };
    const onEnd = () => done(buf);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onEnd);
  });
}

/**
 * Shell commands that take the user from a fresh checkout of the scaffolded
 * directory to a running dev server: cd in, install (unless dependencies are
 * already installed), start dev.
 *
 * @param {string} targetDir
 * @param {import('./detect-pm.mjs').PackageManager} pm
 * @param {boolean} installed
 * @returns {string[]}
 */
function setupCommands(targetDir, pm, installed) {
  const lines = [`cd ${targetDir}`];
  if (!installed) {
    lines.push(`${pm} install`);
  }
  lines.push(`${runPrefix(pm)} dev`);
  return lines;
}

/**
 * @param {string} targetDir
 * @param {import('./detect-pm.mjs').PackageManager} pm
 * @param {boolean} installed
 */
function printNextSteps(targetDir, pm, installed) {
  console.log('');
  console.log(pc.green(pc.bold('Done!')) + ' Next steps:');
  console.log('');
  for (const line of setupCommands(targetDir, pm, installed)) {
    console.log(`  ${line}`);
  }
  console.log('');
}

/** @param {import('./layers.mjs').Layer[]} choices */
function helpChoices(choices) {
  return choices
    .map((c) => `${' '.repeat(34)}${c.name}: ${c.label}`)
    .join('\n');
}

function printHelp() {
  console.log(`Usage: create-hono-preact <target-dir> [options]
       create-hono-preact add-agents [--force]

Scaffold a new hono-preact app.

Commands:
  add-agents [--force]          Add AGENTS.md and CLAUDE.md to an existing project

Options:
  --adapter <name>              pick the deployment target (default: cloudflare)
${helpChoices(layers.adapters)}
  --with <feature>              add a feature; repeat for more
${helpChoices(layers.features)}
  --no-install                  skip dependency install
  --no-git                      skip 'git init'
  --no-hints                    skip the "Next steps" note
  -y, --yes                     accept defaults for anything not specified
  -h, --help                    show this help
  -v, --version                 show version`);
}
