# MyObsidian

本地 Markdown 知識庫 App(類 Obsidian):編輯、即時預覽、`[[雙向連結]]`,並支援 **MD → HTML 匯出**,方便離線閱讀與分享。

以 Electron 打造,所有筆記都是你磁碟上的純 `.md` 檔案,沒有任何鎖定格式。macOS 與 Windows 皆可執行。

## 下載

到 [Releases](https://github.com/Lance70176/my_obsidian/releases/latest) 下載對應平台的 zip:

| 檔案 | 平台 | 安裝方式 |
| --- | --- | --- |
| `MyObsidian-darwin-universal.zip` | macOS(Intel / Apple Silicon 通用) | 解壓後把 `MyObsidian.app` 拖進 `/Applications` |
| `MyObsidian-win32-x64.zip` | Windows 10 / 11(x64) | 解壓到任一資料夾,執行 `MyObsidian.exe`,免安裝 |

兩個版本都沒有做程式碼簽章,首次開啟需要手動放行:macOS 在「系統設定 → 隱私權與安全性」按「仍要打開」,Windows 的 SmartScreen 警告選「其他資訊 → 仍要執行」。

## 快速開始(從原始碼執行)

```bash
npm install
npm start
```

啟動後點「📂 開啟 Vault」選擇任一資料夾(可先選專案內附的 `SampleVault` 體驗)。

## 功能

### 編輯與閱讀
- 檔案樹側邊欄:瀏覽、搜尋、新增 / 重新命名 / 刪除筆記與資料夾(右鍵選單;刪除會移到垃圾桶)
- 三種模式:**編輯**(⌘1)/ **分割**(⌘2)/ **預覽**(⌘3)
- 自動儲存(停止輸入 0.7 秒後),⌘S 立即儲存,⌘N 新筆記
- 文件內搜尋(⌘F):編輯區與預覽區同時標亮所有符合,Enter / ⇧Enter 前後跳轉,Esc 關閉
- Windows 上所有 ⌘ 快捷鍵一律改用 `Ctrl`(介面提示會自動換成 `Ctrl+`)
- GFM 支援:表格、任務清單、刪除線;程式碼區塊由 highlight.js 上色
- YAML frontmatter 自動隱藏(不會出現在預覽與匯出中)

### 從 Finder / 檔案總管開檔
- macOS:把 `.md` 拖到 **Dock / Finder 裡的 App 圖示**上即可開啟;Finder 右鍵「打開方式」也找得到 MyObsidian
- 也支援指令列:`open -a MyObsidian 筆記.md`、`MyObsidian 筆記.md`、Windows 的 `MyObsidian.exe 筆記.md`
- Windows:對 `.md` 右鍵「開啟檔案 → 選擇其他應用程式」指到 `MyObsidian.exe` 即可(免安裝版沒有安裝程式,系統不會自動註冊副檔名)
- Vault 內的檔案直接開;Vault 外的檔案比照拖進視窗,先進側欄暫存區(右鍵可複製進 Vault)
- App 已經開著時不會另開一個實例,檔案會送進現有視窗
- 註:macOS 的檔案關聯寫在 `build/extend-info.plist`,打包時併進 `Info.plist`,**要用打包後的 App 才有作用**(`npm start` 的開發模式沒有)

### 雙向連結(Obsidian 風格)
- `[[筆記名稱]]`、`[[筆記名稱|別名]]`、`[[資料夾/筆記]]`
- 不存在的連結顯示為虛線,點擊即可建立該筆記
- `![[圖片.png]]` 嵌入圖片

### Claude Code 記憶同步(分類版)
- 工具列「🧠 Claude 記憶」:把本機 `~/.claude` 的記憶彙整進 Vault 的 `Claude 記憶/<主機名>/` 資料夾,**依專案群組分類**:
  - `總記憶.md` — 共同事項:全域 CLAUDE.md、`~/projects` 根目錄記憶、各分類的 wikilink 索引
  - `<群組>.md` — 每個公司/群組一份(如 `yc.md`、`fq.md`、`mac_app.md`),在側邊欄各自獨立
- 分組依據 `/Users/<user>/projects`(Windows 為 `C:\Users\<user>\projects`)下的實際資料夾做最長前綴比對(正確處理 `_` 被編碼成 `-` 的情況)
- 開啟 Vault 時自動更新(`Claude 記憶` 資料夾已存在才會;首次需手動點按鈕)
- 同步時會清掉過期的自動產生筆記(含舊版單檔格式),但**絕不動使用者手寫的筆記**(以 frontmatter `type: claude-code-memory` 辨識)
- 資料夾以主機名區隔,多台裝置同步 Vault 不互相覆蓋;群組內容相同的專案索引自動去重

### MD → HTML 匯出
- **匯出 HTML(單篇)**:產生一個完全自包含的 `.html` — CSS 內嵌、本地圖片轉 base64 內嵌、自動跟隨系統淺色 / 深色主題,單檔即可離線閱讀或傳給別人
- **匯出 Vault(整庫)**:把所有筆記轉成靜態 HTML 網站 — 保留資料夾結構、`[[wikilink]]` 與 `.md` 連結自動改寫成 `.html`、附件一併複製、自動產生 `index.html` 總覽頁

## 網頁版(手機 / 平板 / 其他電腦)

在放著 Vault 的那台 Mac(例如 Mac mini)上跑一個小伺服器,用瀏覽器就能編輯同一份筆記——
不必安裝任何東西,Vault 也只有一份,不用煩惱同步。

```bash
npm run web -- ~/Obsidian        # 前景試跑
./web/install-launchd.sh --vault ~/Obsidian   # 開機自動啟動
```

啟動時會印出帶 token 的網址;建議走 **Tailscale**(`100.x.x.x` 那條),不必在路由器開 port。
iOS Safari 可以「加入主畫面」,用起來跟原生 App 幾乎一樣。

設定、驗證方式與跟 Mac App 的功能差異見 [web/README.md](web/README.md)。

## 打包

```bash
npm run package            # macOS(Apple Silicon)
npm run package:universal  # macOS(Intel + Apple Silicon 通用)
npm run package:win        # Windows x64
npm run package:win-arm64  # Windows ARM64
```

成品在 `dist/`。Windows 版可以直接在 macOS 上交叉打包(純 JS 相依,不需要 Windows 機器),產出的
`dist/MyObsidian-win32-x64/MyObsidian.exe` 是免安裝的可攜版,整個資料夾複製到 Windows 就能跑。

### 用 GitHub Actions 出包(不必自己有 Windows)

`.github/workflows/build.yml` 會在 GitHub 的機器上跑測試並打包 Windows 與 macOS 版:

- **手動出包**:GitHub 專案頁 → Actions → build → Run workflow,跑完在該次執行頁面下載 `MyObsidian-win32-x64.zip`
- **正式發佈**:推一個 `v*` tag(例如 `git tag v0.2.0 && git push origin v0.2.0`),打包完會自動建立 Release 並附上各平台 zip

Windows 版沒有做程式碼簽章,首次執行 SmartScreen 會跳警告,選「其他資訊 → 仍要執行」即可。

## 專案結構

```
main.js            Electron 主程序(視窗、系統對話框、從 Finder / 檔案總管開檔)
build/             打包設定與跨平台打包腳本(package.js、extend-info.plist:macOS 檔案關聯)
.github/workflows/ GitHub Actions:測試 + Windows / macOS 出包
lib/markdown.js    Markdown 渲染核心(App 預覽與匯出共用)
lib/exporter.js    HTML 匯出(單檔自包含 / 整個 Vault)
lib/vault.js       Vault 檔案操作(Mac App 與網頁版伺服器共用)
lib/note-index.js  [[wikilink]] 解析索引(Node 與瀏覽器共用)
src/               App 介面(index.html / styles.css / renderer.js)
src/api.js         Mac App 與網頁版的分界:同一組介面,兩種實作
web/               網頁版伺服器與部署腳本(見 web/README.md)
test/              渲染與匯出測試(npm test)
SampleVault/       範例筆記庫
```

`src/renderer.js` 兩邊共用一份:所有檔案存取都經過 `src/api.js`,
Mac App 走本機 fs + IPC,網頁版走 HTTP 打到 `web/server.js`。

## 測試

```bash
npm test
```
