// Validates devvit.json with the same parser the installed Devvit CLI uses
// (@devvit/shared-types parseAppConfig), and checks the server entry exists.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAppConfig } from '@devvit/shared-types/schemas/config-file.v1.js';

try {
  const config = parseAppConfig(readFileSync('devvit.json', 'utf8'), false);
  if (config.server) {
    const entry = path.join(config.server.dir, config.server.entry);
    if (!existsSync(entry)) {
      console.warn(
        `devvit.json is valid, but ${entry} is missing. Run "npm run build".`
      );
    }
  }
  console.log('devvit.json is valid.');
} catch (error) {
  console.error(
    'devvit.json is INVALID:',
    error instanceof Error ? error.message : error
  );
  process.exit(1);
}
