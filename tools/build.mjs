import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
const extensionZip = path.join(dist, `pong-firefox-${version}.zip`);
const projectZip = path.join(dist, `pong-github-project-${version}.zip`);
try { fs.rmSync(extensionZip, { force: true }); fs.rmSync(projectZip, { force: true }); } catch {}
execFileSync('zip', ['-qr', extensionZip, '.'], { cwd: path.join(root, 'extension') });
const siteDownload = path.join(root, 'docs/download');
fs.mkdirSync(siteDownload, { recursive: true });
fs.copyFileSync(extensionZip, path.join(siteDownload, `pong-firefox-${version}.zip`));
execFileSync('zip', ['-qr', projectZip, 'extension', 'docs', 'tests', 'tools', '.github', '.gitignore', 'LICENSE', 'README.md', 'SECURITY.md', 'CONTRIBUTING.md', 'package.json'], { cwd: root });
console.log(`✓ ${extensionZip}\n✓ ${projectZip}`);
