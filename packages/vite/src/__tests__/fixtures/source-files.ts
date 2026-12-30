import * as fs from 'node:fs';
import * as path from 'node:path';

/** Write the two files every app must have, so the plugins accept `root`. */
export function writeRequiredFiles(root: string): void {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const file of ['Layout.tsx', 'routes.ts']) {
    fs.writeFileSync(path.join(root, 'src', file), 'export default {};\n');
  }
}
