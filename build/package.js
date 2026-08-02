#!/usr/bin/env node
// 跨平台打包入口:node build/package.js <platform> <arch>
//
// 用 spawn 帶參數陣列而不是把長指令塞進 npm script,是因為 --ignore 的
// regex 含有 Windows cmd.exe 不會剝除的單引號,寫在 script 裡換平台就會壞。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');

fs.rmSync(out, { recursive: true, force: true });

const args = [
  '--yes', '@electron/packager', '.',
  '--overwrite',
  `--out=${out}`,
  `--platform=${platform}`,
  `--arch=${arch}`,
  '--ignore=/\\.claude',
  '--ignore=/\\.git',
  '--ignore=/\\.github',
  '--ignore=/test($|/)',
  '--ignore=/SampleVault'
];
// Info.plist 的 Markdown 檔案關聯只有 macOS 用得到。
if (platform === 'darwin') args.push('--extend-info=build/extend-info.plist');

const result = spawnSync('npx', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status === null ? 1 : result.status);
