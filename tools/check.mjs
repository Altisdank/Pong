import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('Expected manifest version 3');
if (!manifest.background.scripts.includes('background.js')) throw new Error('Background missing');
if (!manifest.background.scripts.includes('shared.js')) throw new Error('shared.js missing in background');
if (manifest.background.scripts[0] !== 'compat.js' || manifest.content_scripts[0].js[0] !== 'compat.js') throw new Error('compat.js must load first');
const hosts = ['https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://claude.ai/*'];
if (manifest.host_permissions.some(h => !hosts.includes(h))) throw new Error('Unexpected host permission');
if (manifest.permissions.some(p => !['storage', 'tabs', 'scripting'].includes(p))) throw new Error('Unexpected permission');
for (const file of ['extension/compat.js', 'extension/background.js', 'extension/shared.js', 'extension/license.js', 'extension/content.js', 'extension/popup.js']) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
}
for (const file of ['docs/index.html', 'docs/assets/system.css', 'docs/favicon.svg', 'extension/popup.css', 'extension/popup.html']) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`${file} missing`);
}
console.log('✓ Manifest, permissions, JavaScript syntax and project structure verified.');
