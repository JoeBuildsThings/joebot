// Loads .env before any other module reads process.env. Import it first:
// ES modules run all imports before the importing file's own code, so
// loading .env in the entry file's body would be too late for modules such
// as config/models.js that read settings when they load.
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');

if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

// no-color.org: a non empty NO_COLOR turns colour off. chalk does not check
// it and reads the environment when Ink first loads, so set it here.
if (process.env.NO_COLOR) {
  process.env.FORCE_COLOR = '0';
}
