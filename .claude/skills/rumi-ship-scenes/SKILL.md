---
name: rumi-ship-scenes
description: 把一張去背的彩色船照片做成 SLAB 首頁的三個分鏡（1 海面與浪花、2 白色格線背景、3 即時 ASCII）：先擬批次計畫，再依批次實作、驗證、記錄。使用者要換船的照片、重做船舶動畫，或要照原本的開發流程重來時使用
---

# /rumi-ship-scenes

專案專用（SLAB-Website-202612）。目標：給一張**去背的彩色船照片**，做出三個分鏡，並放進首頁。這份流程來自原本的開發歷程（浪花調整之前的做法），已實際做過一輪；換照片時照順序重做，不要跳過校準。

## 三個分鏡是什麼

| 分鏡 | 畫面 | 重點 |
|---|---|---|
| 1 | 擬真海面（WebGL）＋彩色船＋貼著水線的浪花 | 船極大、像躺著的摩天大樓或浮標：慢、穩、浪花貼著船舷，沒有游艇式的長尾流；浪花每 20 秒首尾相接 |
| 2 | 白色格線背景從下緣往上滑入蓋住海面（海面本身不動） | 浪花留著、跟著船，**浪花維持白色**（不要染色）；船仍輕輕浮動 |
| 3 | ASCII 畫面從下緣往上滑入，蓋住彩色船與浪花 | 即時取樣（約 12 fps）；船仍浮動；海浪邊有固定位置的閃爍點（字元會換、只出現在海面、不出現在船體） |

首頁的操作：每滾一格換一個分鏡（`src/home/home-scenes.js`）；demo 頁 `ship-demo.html` 是同一套舞台的測試頁。

## 檔案地圖（路徑相對於專案根目錄）

| 檔案 | 負責什麼 | 換照片要不要動 |
|---|---|---|
| `public/assets/hero/藍紅船身彩色貨櫃船-2R.png` | 去背船照片（透明底） | 換成新照片，記得同步 `src/ship/ship-stage.js` 的 `shipUrl` |
| `public/assets/hero/…-ascii.txt` | 設計好的 ASCII 字格（目前 190 欄 × 103 列，字元只能用 `inkRamp`） | 用 `ascii-converter.html` 重轉，同步 `asciiUrl` |
| `public/assets/hero/fleet-voyage.jpg` | 海面照片，只給 WebGL 失效時的 2D 退路 | 一般不動 |
| `src/ship/ship-stage.js` | 舞台：三層畫布、轉場進度、即時 ASCII、閃爍點、手機 lite | 只改網址與必要的版面參數 |
| `src/ship/ship-stage.scss` | 三層畫布樣式、首頁固定舞台 | 不動 |
| `src/ship/ship-demo-ocean.js` | WebGL 相機（兩個消失點）、尾流幾何 | **要校準**：`vanishingAxis`、`vanishingCross` |
| `src/ship/ship-demo-ocean.frag` | 海面與浪花著色器（`applyWake()`、`paperColor()`、`uSeaFade`、`uInk`） | 浪花尺寸以「船長」為單位，通常不動；形狀有問題才調 |
| `src/ship/ship-demo-water.js` | `wakePoint()`：水線曲線（船舷線）；2D 退路畫法 | **要校準**：水線曲線的係數 |
| `src/ship/ship-demo-motion.js` | 浮動、下沉、`waterlineClip()`（水線以下裁掉）、`wakeEdgePoints()` | 一般不動；裁切形狀不對才調 |
| `src/ship/ship-demo-ascii.js` | 取樣、字元表、`drawAscii()`、閃爍點挑選 | 不動 |
| `src/home/home-scenes.js`、`src/home/storyboard.js`、`src/home/corporate.scss`、`index.html` | 首頁的換場景、文字面板、導覽列、船的位置 | 船的位置（`shipPlacement`）與文字位置要依新照片構圖調 |

## 流程（每個階段是一個批次；先擬計畫再動手）

先用 `/rumi-make-plan` 擬計畫（全域規則：表格要有「新增的檔案」完整路徑、會順手修改的既有檔案另列），問要不要建 plan 檔（存 `開發歷程\plan\`，檔名格式 `yyyy-mm-dd_hh-mm_[SLAB官網]_中文名稱.md`，台北時間，建檔前先 `date`）。計畫確認前不動程式。

### 批次 0：素材與基準
- 確認照片：透明底、船的長軸方向（用來決定相機）、近側船舷的水線是否清楚。
- 記下照片的長寬比與船在畫布中的範圍（左右上下留白），之後版面與 ASCII 都會用到。
- 量好「換之前」的基準截圖（桌機 1440 與手機 390），之後對照。
- 驗收：素材放進 `public/assets/hero/`，基準截圖存好。

### 批次 1：ASCII 字格（設計稿）
- 用 `ascii-converter.html` 轉出 txt（欄數、墨色密度、不透明度要與舊稿風格一致），放進 `public/assets/hero/`，更新 `src/ship/ship-stage.js` 的 `asciiUrl`。
- `loadAsciiGrid()` 會檢查字元都在 `inkRamp` 內，欄寬列數由檔案決定，不必另外設定。
- 驗收：靜態 ASCII 與舊稿並排，船艏、櫃列間隙、尾部都看得出來。

### 批次 2：校準水線與相機（最容易做錯的一步）
- **水線曲線**：量出近側船舷水線由船首到船尾的位置（以船圖寬高為 1），改 `src/ship/ship-demo-water.js` 的 `wakePoint()`（目前船首約 x 0.115、y 1.003，往右上走到船尾）。`wakeEdgePoints()` 會取其中 9 點給著色器。
- **相機**：在照片上畫兩組透視線（船身長軸方向、橫向），求兩個消失點（以船高為單位、原點在船中心、x 向右 y 向下），填進 `src/ship/ship-demo-ocean.js` 的 `vanishingAxis`、`vanishingCross`。兩點必須互相垂直（程式由此算焦距與水面法線）。
- **水線裁切**：`waterlineClip()` 沿水線把船底切掉；船首的球鼻艏要保留（見下方「不能做的事」）。
- 驗收：放大截圖（船首、船中、船尾各一張），浪花貼著水線、海面透視與船的角度吻合。

### 批次 3：分鏡 1（海面與浪花）
- 海面著色器已通用；重點是浪花寬度與船首包覆（`bowWider`、`fade` 起點），以及船尾之後迅速消失。
- 浪花循環必須首尾相接：`src/ship/ship-demo-ocean.js` 的 `loopSeconds` 與 `src/ship/ship-demo-motion.js` 的 `cycleSeconds` 都是 20，兩邊要同步。
- 驗收：連續 20 秒循環接點看不出跳動；船首浪花包住球鼻艏。

### 批次 4：分鏡 2（白色格線背景滑入）
- 白色蓋住海面由著色器的 `uSeaFade`／`gCover` 處理，格線格距 48 CSS 像素，要與 `src/ship/ship-demo.scss` 的 `$grid-pitch`、`$grid-line` 一致。
- 浪花顏色用 `paperColor()`（白色）；不要染成別的顏色。
- 驗收：白色由下往上滑入，海面不動，浪花留著；白底上船首沒有突兀的切邊。

### 批次 5：分鏡 3（即時 ASCII）
- 取樣小圖用字格比例（9:16）而不是船圖比例，橫向與縱向縮放要分開算。
- 浪花以中灰色（`uInk`）參與取樣；閃爍點在載入後分 8 小步在背景挑好，避免同一幀卡頓。
- 驗收：ASCII 船與分鏡 2 的船位置完全對齊；閃爍點只在海面；字元不要放大（試過，被否決）。

### 批次 6：首頁整合
- 船的位置：`src/home/storyboard.js` 的 `shipPlacement`（寬螢幕 `scale: 0.84`、`centerX: 0.7`），依新照片構圖調，左邊留給文字。
- 文字面板位置與導覽列透明／實心（`SLABIsSolid`）要在三個分鏡都清楚可讀。
- 驗收：桌機與手機各走完 0→1→2→往下捲→回頁頂倒退。

### 批次 7：效能與檢測
- 標準：桌機 1440 三個分鏡平均 55 fps 以上、最低 45 以上；手機靜止時不排幀。
- 檢測：一般、減少動態、WebGL 失效三種情境 console 都不能有新的錯誤；`vite build` 要成功。
- 記錄寫進 `progress.md` 與 `開發歷程\` 的驗收記錄。

## 已定案、不要違背的設計決定

- 球鼻艏不能去掉。曾試過把船首浪花加寬（`bowWider` 0.9、`fade` 起點 -0.06）來包住球鼻艏，使用者比較喜歡原本的樣式，已還原：`bowWider` 維持 0.3333、`fade` 起點維持 -0.015。
- 第 2 分鏡的浪花維持白色。
- 分鏡 3 是即時取樣的 ASCII；預錄影格播放試過，不流暢，已放棄。
- 閃爍點位置固定、字元會變、只在海面不在船體；字元放大試過，被否決。
- 手機（寬度 767 以下且觸控）用靜態 lite 模式，只在換分鏡時播滑入動畫。
- 減少動態：不鎖捲動，直接停在 ASCII，文字面板排成一般區塊。

## 驗證與量測的做法

- 用 headless Chrome 搭配 DevTools 協定：截圖、派送 `WheelEvent`、收集 console 問題。暫存腳本放在 scratchpad 目錄，不放進專案。
- 放大看細節：用 `Page.captureScreenshot` 的 `clip` 加 `scale` 截船首區域。
- 量 fps：**軟體 GPU（SwiftShader）只有 1 到 2 fps，量不出真實數字**；用本機真 GPU（不要加 swiftshader 旗標），而且要等載入畫面收掉（至少等 16 秒）再量，否則會量到載入中的低 fps。
- 比對改動前後的畫面：需要固定時間。暫時加 `?still` 之類的參數讓時間不前進，截圖逐像素比對，**用完要還原**。
- 使用者自己量：網址加 `?fps`（`src/ship/ship-fps.js`）看面板。
- **測試完要確認瀏覽器行程都關了**：測試腳本逾時被中止時，headless Chrome 會留在背景持續渲染（軟體 GPU 吃 CPU），會讓使用者的機器變卡、也會污染量測。不要在腳本外面套逾時；真的要套，之後要檢查並清掉殘留的 chrome 行程。

## 做事規則（沿用專案慣例）

- 每個改動都記進 `progress.md`；新的計畫存 `開發歷程\plan\`。
- 只有使用者說 commit 才 commit，格式用 `/rumi-auto-commit`；commit 前先看 `git status`，只加自己改的檔案（不要 `git add -A`，工作區可能有使用者另外放的素材）。
- 命名不要用單一字母；中文語句標點用全形。
- 不能確定的設計取捨（例如構圖、顏色）先做出對照圖給使用者選，不要自己拍板。
