import type { Layers } from './layers.mjs';

export interface ParsedArgs {
  kind: 'help' | 'version' | 'error' | 'scaffold' | 'add-agents';
  targetDir?: string | undefined;
  adapter?: string | undefined;
  features?: string[] | undefined;
  install?: boolean | undefined;
  git?: boolean | undefined;
  yes?: boolean;
  hints?: boolean;
  message?: string;
  force?: boolean;
}

export function parseArgs(argv: string[], layers: Layers): ParsedArgs;
