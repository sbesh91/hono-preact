export function scaffold(
  targetDir: string,
  options: { adapter: string; features: string[]; version: string },
  templatesRoot: string
): Promise<void>;
