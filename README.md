# 帳篷候選清單｜原廠規格查證與比較網頁

本專案將 Google Sheet「帳篷候選清單」中所有候選帳篷重新整理，**逐一對照原廠官方網站、官方尺寸圖與說明書進行查證**，並提供互動式網頁版（含 2–4 頂並列比較、尺寸二／三視圖放大檢視、篩選排序、原廠查證修正紀錄）與 Google Sheet 雙向同步腳本。

## 專案結構

- `site/index.html` — 網頁版主程式（可直接雙擊開啟，或用本機伺服器預覽）
- `site/styles.css`, `site/app.js` — 樣式與互動邏輯（卡片總覽、2–4 頂並列比較、完整規格總表、原廠查證修正紀錄）
- `site/data/tents.json` / `site/data/tents.js` — 標準化帳篷規格資料
- `site/images/` — 已下載至本機的官方外觀圖、官方二／三視圖尺寸圖與實拍參考圖
- `research/*.json` — 各帳篷原廠官網查證完整紀錄與來源網址
- `scripts/sync.py` — Google Sheet（`規格總表` 分頁）與網頁版的雙向同步工具

## 如何開啟網頁版

- **方式一（最簡單）**：直接用瀏覽器打開 `site/index.html`。
- **方式二（本機預覽伺服器）**：
  ```bash
  cd site
  python3 -m http.server 8765
  ```
  接著用瀏覽器開啟 `http://localhost:8765`。

## 如何新增帳篷並持續同步 Sheet 與網頁版

1. **在 Google Sheet 新增**：打開 [帳篷候選清單](https://docs.google.com/spreadsheets/d/1m70tKo_2osDbo6wXB76OhYi_QmuyEuz2pEHmoNC97ow/edit) 的 **`規格總表`** 分頁，在最下方新增一列（填入品牌、型號、規格、原廠連結與圖片網址；若貼了 `外觀圖網址` / `尺寸圖網址`，可複製上一列的 `H:J` 公式即可自動預覽圖片）。
2. **一鍵同步到網頁版**：
   ```bash
   python3 scripts/sync.py pull
   git add site/ && git commit -m "Sync tents from Google Sheet" && git push
   ```
   腳本會自動讀取最新 Google Sheet、下載新帳篷的尺寸圖與外觀圖至 `site/images/`，並更新 `site/data/tents.json` 與 `site/data/tents.js`。
3. **反向推送（本機改 JSON → 推回 Sheet）**：
   ```bash
   python3 scripts/sync.py push
   ```
4. **或直接請 AI 代勞**：把新帳篷型號或網址貼給 Antigravity，請它「查證原廠官網規格與尺寸圖，同步更新 Google Sheet 與網頁版」即可。
