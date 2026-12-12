import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEndpoints } from 'json-api-builder-create-endpoints';

const root = fileURLToPath(new URL('../', import.meta.url));
const outputRoot = join(root, 'output');

// The upstream generator overwrites its target data file with the seed.
// Refuse to regenerate once any output exists, rather than risking data loss.
if (existsSync(outputRoot)) {
  console.error('Output already exists. Do not regenerate over patient data.');
  console.error('For a deliberate rebuild, stop the server and back up output first.');
  process.exit(1);
}

try {
  const result = createEndpoints({ clientRoot: root, outputRoot, style: 'individual' });
  console.log('Generated:', result.generated);
  console.log('JSON storage:', join(outputRoot, 'data', 'appointments.json'));
} catch (error) {
  // Only remove incomplete output newly created during this first-time build.
  rmSync(outputRoot, { recursive: true, force: true });
  throw error;
}
