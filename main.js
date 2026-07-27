const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

let mainWindow = null;

// Isolated profile for automated tests (test/e2e.js).
if (process.env.MYOB_USER_DATA) {
  app.setPath('userData', process.env.MYOB_USER_DATA);
} else {
  // 0.1 版 app 名稱是 my_obsidian;改名 MyObsidian 後搬舊使用者資料,保留設定。
  const newData = app.getPath('userData');
  const oldData = path.join(path.dirname(newData), 'my_obsidian');
  if (!fs.existsSync(newData) && fs.existsSync(oldData)) {
    fs.cpSync(oldData, newData, { recursive: true });
  }
}

/* ---- 從外部開檔:拖到 Dock 圖示、Finder「打開方式」、指令列傳路徑 ---- */

// 只認得 Markdown;其餘一律忽略,免得 Dock 圖示收下開不了的檔案。
const isMarkdownFile = (p) => {
  try {
    return /\.(md|markdown|mdown|mkd)$/i.test(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const markdownArgs = (argv) => argv.slice(1).filter(isMarkdownFile);

// open-file 可能早在視窗(甚至 app ready)之前就送到,先排隊,等 renderer 開口要。
let pendingFiles = [];
let rendererReady = false;

function deliverFiles(paths) {
  const files = paths.filter(isMarkdownFile);
  if (!files.length) return;
  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('open-files', files);
  } else {
    pendingFiles.push(...files);
    // macOS 上視窗全關但 app 還在的情況:拖檔到 Dock 要能把視窗叫回來。
    if (app.isReady() && (!mainWindow || mainWindow.isDestroyed())) createWindow();
  }
}

// macOS 專屬:Dock 拖放與 LaunchServices 開檔都走這裡。必須在 app ready 前就掛好。
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  deliverFiles([filePath]);
});

ipcMain.handle('take-pending-files', () => {
  rendererReady = true;
  const files = pendingFiles;
  pendingFiles = [];
  return files;
});

// 第二次啟動(例如 `open -a MyObsidian note.md`)不開新視窗,把檔案交給現有視窗。
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => deliverFiles(markdownArgs(argv)));
  deliverFiles(markdownArgs(process.argv));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 760,
    minHeight: 480,
    title: 'MyObsidian',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#1e1e2e',
    webPreferences: {
      // Local personal tool: the renderer needs direct fs access to the vault.
      nodeIntegration: true,
      contextIsolation: false,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Open target="_blank" / external navigations in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (/^https?:/i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
}

ipcMain.handle('choose-vault', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '選擇 Vault 資料夾',
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('choose-save-file', async (_event, { title, defaultName, filters }) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title,
    defaultPath: defaultName,
    filters
  });
  return result.canceled ? null : result.filePath;
});

// Render a standalone HTML file in a hidden window and print it to PDF.
ipcMain.handle('export-pdf', async (_event, { htmlPath, outPath }) => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await win.loadFile(htmlPath);
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.55, right: 0.55 }
    });
    fs.writeFileSync(outPath, pdf);
    return outPath;
  } finally {
    win.destroy();
  }
});

ipcMain.handle('choose-export-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '選擇匯出目的地資料夾',
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('reveal-in-finder', (_event, targetPath) => {
  shell.showItemInFolder(targetPath);
});

ipcMain.handle('trash-item', (_event, targetPath) => shell.trashItem(targetPath));

ipcMain.handle('open-external', (_event, url) => {
  if (/^https?:/i.test(url)) shell.openExternal(url);
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
