import type { Layers } from './layers.mjs';
import type { PromptAdapter } from './prompts.mjs';

export interface ResolvedOptions {
  targetDir: string;
  adapter: string;
  features: string[];
  install: boolean;
  git: boolean;
  hints: boolean;
}

/** What the flags said; an absent field is prompted for or defaulted. */
export type ScaffoldFlags = {
  [K in keyof ResolvedOptions]?: ResolvedOptions[K] | undefined;
};

export function checkTargetDir(dest: string, name: string): string | undefined;

export function validateDirName(value: string, cwd: string): string | undefined;

export function validateProjectName(name: string): string | undefined;

export function resolveOptions(
  parsed: ScaffoldFlags,
  ctx: {
    interactive: boolean;
    prompts: PromptAdapter;
    cwd: string;
    layers: Layers;
  }
): Promise<ResolvedOptions>;
