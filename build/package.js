#!/usr/bin/env node
// 跨平台打包入口:node build/package.js <platform> <arch>
//
// 直接呼叫 @electron/packager 的 API,不經過 shell —— --ignore 的 regex 含有
// "(" 與 "|",在 Windows 的 cmd.exe 下會被當成語法字元,指令列形式一定會壞。
const { packager } = require('@electron/packager');
const fs = require('fs');
const path = require('path');

const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');

fs.rmSync(out, { recursive: true, force: true });

const options = {
  dir: root,
  out,
  overwrite: true,
  platform,
  arch,
  ignore: [/\/\.claude/, /\/\.git/, /\/\.github/, /\/test($|\/)/, /\/SampleVault/]
};
// Info.plist 的 Markdown 檔案關聯只有 macOS 用得到。
if (platform === 'darwin') options.extendInfo = path.join(__dirname, 'extend-info.plist');

packager(options).then(
  (paths) => console.log(`Wrote new app to: ${paths.join(', ')}`),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
