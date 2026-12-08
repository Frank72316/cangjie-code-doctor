import { copyFile, mkdir, mkdtemp, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXAMPLE_IDS } from './native-bridge.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const publicFiles = [
  ...EXAMPLE_IDS.map(id => `examples/${id}.cj`),
  'data/cases/catalog.json',
  'data/docs/manifest.json', 'data/docs/cangjie-1.0.5.json',
  'data/docs/COPYRIGHT.txt', 'data/docs/LICENSE-CC-BY-4.0.txt'
];

// Native commands resolve their inputs and runs/ relative to the same directory.
// Seed only their public inputs. Web assets and the core stay in the installation.
export async function createStudentWorkspace(parent) {
  await mkdir(parent, { recursive:true, mode:0o700 });
  const workspace = await mkdtemp(join(await realpath(parent), 'session-'));
  for (const file of publicFiles) {
    const target = join(workspace, file);
    await mkdir(dirname(target), { recursive:true });
    await copyFile(join(repository, file), target);
  }
  return workspace;
}
