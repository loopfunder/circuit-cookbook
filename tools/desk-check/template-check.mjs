// The local wrapper and the workflow use the same circuit checker. Only
// the local wrapper omits the exact slot being checked from its copy scan.
import { basename, join } from 'node:path';
import { checkFile } from './circuit.mjs';

export async function runTemplateCheck({ text, itemId, path, root, publishing = false }) {
  return checkFile({
    text, itemId, publishing, specsDir: join(root, 'desk', 'items'),
    existingDir: join(root, 'circuits'), skipName: basename(path),
  });
}
