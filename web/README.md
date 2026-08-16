# MyObsidian Web

在放著 Vault 的那台 Mac（例如 Mac mini）上跑一個小伺服器，用瀏覽器就能編輯同一份筆記——iPhone、iPad、公司電腦都行，不必安裝任何東西。

跟 Mac App 共用同一份前端程式碼（`src/renderer.js`）與同一套 Markdown 渲染核心（`lib/markdown.js`），所以兩邊的預覽與匯出結果一致。

## 快速開始

```bash
cd /path/to/my_obsidian
npm install                 # 只需一次
./web/start.sh ~/Obsidian   # 前景執行,Ctrl+C 結束
```

啟動時會印出帶 token 的網址：

```
MyObsidian Web listening on port 8898
  vault:  /Users/you/Obsidian
  local:  http://127.0.0.1:8898/?token=…
  tailnet: http://100.x.x.x:8898/?token=…
  lan: http://192.168.x.x:8898/?token=…
```

用 `tailnet` 那條網址在手機上開啟一次，token 會存進 cookie，之後直接開 `http://100.x.x.x:8898/` 就好。iOS Safari 可以「加入主畫面」，用起來跟原生 App 幾乎一樣。

## 常駐執行

```bash
./web/install-launchd.sh --vault ~/Obsidian     # 開機自動啟動 + 崩潰自動重啟
./web/install-launchd.sh --vault ~/Obsidian --port 9000
./web/install-launchd.sh --uninstall
```

紀錄在 `~/Library/Logs/myobsidian-web.log`，帶 token 的網址也在裡面。

## 對外連線

**建議走 Tailscale。** 伺服器本身是純 HTTP，加密交給 Tailscale／WireGuard 的連線層；`100.64.0.0/10` 的位址從任何登入同一個 tailnet 的裝置都連得到，不用在路由器開 port、不用固定 IP、不用網域。

不要把這個 port 直接暴露在公開網際網路上。

## 驗證

預設開啟 token 驗證。24 bytes 隨機 token 存在 `~/Library/Application Support/MyObsidian/web_token`（權限 0600），三種帶法都接受：網址的 `?token=`、`myob_token` cookie、`Authorization: Bearer`。比對用 `timingSafeEqual`。

`--no-auth` / `MYOB_WEB_NO_AUTH=1` 會完全關掉驗證——**連得上這個 port 的人就能讀寫你全部的筆記**，只在完全信任的網路（私人 tailnet／無訪客的家用網路）使用。

路徑一律經過 vault 邊界檢查，`..` 之類的穿越會被擋掉（回 400）。

## 環境變數

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `MYOB_VAULT` | `~/Obsidian` | Vault 資料夾（必填，不存在會直接退出） |
| `MYOB_WEB_PORT` | `8898` | 監聽的 port |
| `MYOB_WEB_BIND` | `0.0.0.0` | 監聽的位址；只要本機可設 `127.0.0.1` |
| `MYOB_WEB_NO_AUTH` | — | 設 `1` 關閉 token 驗證 |

## 跟 Mac App 的差異

網頁版沒有本機檔案系統，以下幾點不同：

| | Mac App | 網頁版 |
| --- | --- | --- |
| Vault 選擇 | 自己挑資料夾 | 由伺服器的 `MYOB_VAULT` 決定 |
| 拖入外部 .md（暫存區） | ✅ | ➖ 沒有本機路徑可存 |
| 在 Finder 顯示 | ✅ | ➖ |
| 刪除 | 系統垃圾桶 | Vault 內的 `.trash/` 資料夾 |
| 匯出 PDF | 主行程直接產生 | 開新分頁交給瀏覽器「另存 PDF」 |
| 匯出整個 Vault | 資料夾，mermaid 內嵌成圖 | `.zip` 下載，mermaid 保留為程式碼區塊 |
| 預覽渲染 | 本機即時 | 伺服器渲染（多一次往返，debounce 後感覺不出來） |

其餘功能（編輯、自動存檔、雙向連結、⌘F 搜尋、排序、拖曳排序、mermaid、主題切換、Claude 記憶同步）兩邊一致。

## 多台機器

每台放著 Vault 的主機各跑一份，各自服務自己的筆記；用不同 port 就能同時開著。
