import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_PATCH_OPTIONS,
  generateUbuntuScript,
  generateUnifiedPatch,
} from '../src/lib/patchGenerator.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const scriptsDir = path.join(rootDir, 'scripts');
const patchesDir = path.join(rootDir, 'patches');

fs.mkdirSync(scriptsDir, { recursive: true });
fs.mkdirSync(patchesDir, { recursive: true });

const scriptPath = path.join(scriptsDir, 'koharu-low-vram-patcher.sh');
const patchPath = path.join(patchesDir, 'koharu-low-vram.patch');

fs.writeFileSync(scriptPath, generateUbuntuScript(DEFAULT_PATCH_OPTIONS), 'utf8');
fs.chmodSync(scriptPath, 0o755);

fs.writeFileSync(patchPath, generateUnifiedPatch(DEFAULT_PATCH_OPTIONS), 'utf8');

console.log(`Generated:\n- ${path.relative(rootDir, scriptPath)}\n- ${path.relative(rootDir, patchPath)}`);
