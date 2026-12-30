/**
 * @param {string[]} argv
 * @param {import('./layers.mjs').Layers} layers
 * @returns {import('./args.mjs').ParsedArgs}
 */
export function parseArgs(argv, layers) {
  if (argv[0] === 'add-agents') {
    let force = false;
    for (const arg of argv.slice(1)) {
      if (arg === '--force') force = true;
      else return { kind: 'error', message: `unknown flag: ${arg}` };
    }
    return { kind: 'add-agents', force };
  }

  let targetDir;
  /** @type {string | undefined} */
  let adapter;
  /** @type {string[] | undefined} */
  let features;
  /** @type {boolean | undefined} */
  let install;
  /** @type {boolean | undefined} */
  let git;
  let yes = false;
  let hints = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { kind: 'help' };
    if (arg === '--version' || arg === '-v') return { kind: 'version' };
    if (arg === '--yes' || arg === '-y') {
      yes = true;
    } else if (arg === '--no-hints') {
      hints = false;
    } else if (arg === '--no-install') {
      install = false;
    } else if (arg === '--no-git') {
      git = false;
    } else if (/^--(adapter|with)(=|$)/.test(arg)) {
      const [flag, inline] = arg.split(/=(.*)/s);
      // Space form: the next token is the value. A missing value or a
      // flag-looking token is an error, not something to swallow.
      const value = inline ?? argv[++i];
      const [kind, choices] =
        flag === '--adapter'
          ? ['adapter', layers.adapters]
          : ['feature', layers.features];
      const names = choices.map((c) => c.name);
      if (!value || value.startsWith('-')) {
        return {
          kind: 'error',
          message: `${flag} requires a value (${names.join(', ')})`,
        };
      }
      if (!names.includes(value)) {
        return {
          kind: 'error',
          message: `unknown ${kind}: ${value} (expected ${names.join(', ')})`,
        };
      }
      if (kind === 'adapter') adapter = value;
      else features = [...new Set([...(features ?? []), value])];
    } else if (arg.startsWith('-')) {
      return { kind: 'error', message: `unknown flag: ${arg}` };
    } else if (targetDir === undefined) {
      targetDir = arg;
    } else {
      return {
        kind: 'error',
        message: `unexpected positional argument: ${arg}`,
      };
    }
  }

  return {
    kind: 'scaffold',
    targetDir,
    adapter,
    features,
    install,
    git,
    yes,
    hints,
  };
}
