# SLAB Loading Screen 掛載套件

黑底 SLAB logo 的全螢幕載入畫面，純前端、不依賴任何函式庫。

## 內容物

```
slab-loading/
├─ slab-loading.css   樣式（logo 以 data URI 內嵌，不需另外的圖檔）
├─ slab-loading.js    掛載與階段控制
├─ demo.html          掛載範例（直接開啟即可預覽）
└─ README.md
```

## 快速開始

1. 把 `slab-loading` 資料夾放進網站，例如 `/assets/slab-loading/`。
2. 在 `<head>` 引用 CSS：

   ```html
   <link rel="stylesheet" href="/assets/slab-loading/slab-loading.css">
   ```

3. 在 `<body>` 的**第一行**引用 JS（要放在最前面，畫面才會在頁面其他內容出現前就蓋住）：

   ```html
   <body>
   <script src="/assets/slab-loading/slab-loading.js"></script>
   ...頁面內容...
   ```

這樣就完成了。
預設行為：頁面一載入就顯示入場動畫，`window.onload` 之後自動進入完成與退場。

## 自己決定「載入完成」的時機

若頁面載入後還要等 API 或初始化，關閉自動完成，改成手動呼叫：

```html
<script src="/assets/slab-loading/slab-loading.js" data-auto-finish="false"></script>
<script>
    loadPageData().then(function () {
        SlabLoading.finish();
    });
</script>
```

- 入場動畫還沒播完就呼叫 `finish()`，會等入場播完再進入完成階段，不會被截斷。
- 因此畫面至少會顯示一次入場動畫的時間（預設 2.2 秒）。

## `<script>` 屬性

| 屬性 | 預設 | 說明 |
|---|---|---|
| `data-auto-finish` | 開啟 | 設成 `"false"` 關閉 `window.onload` 自動完成 |
| `data-loading-text` | `LOADING` | loading 階段的文字（後面的三個點固定保留） |
| `data-done-text` | `COMPLETE` | 完成階段的文字 |

## JavaScript API

| 呼叫 | 說明 |
|---|---|
| `SlabLoading.finish()` | 通知載入完成，開始完成與退場動畫。回傳 Promise，退場結束時 resolve |
| `SlabLoading.start()` | 重新播放（再次顯示並從入場開始） |
| `document` 事件 `slab-loading-end` | 退場結束、畫面隱藏時觸發 |

```js
SlabLoading.finish().then(function () {
    // 畫面已完全退場
});

document.addEventListener("slab-loading-end", function () { /* 同上 */ });
```

## 客製化

覆寫 CSS 變數即可，在引用 `slab-loading.css` 之後加入：

```css
.slab-loading {
    --slab-loading-bg: #000;               /* 背景色 */
    --slab-loading-logo-dim: #3a3a3a;      /* logo 底色 */
    --slab-loading-logo-bright: #f0f0f0;   /* logo 完成後的亮色 */
    --slab-loading-text-color: #8a8a8a;    /* 文字顏色 */
    --slab-loading-logo-size: 200px;       /* logo 寬度 */
    --slab-loading-z-index: 99999;         /* 蓋在其他元素之上的層級 */
    --slab-loading-enter-ms: 1600;         /* 入場時間，同時是雷達每圈時間 */
    --slab-loading-done-ms: 900;           /* 完成動畫時間 */
    --slab-loading-exit-ms: 700;           /* 退場時間 */
}
```

時間變數是毫秒、**不帶單位**。

## 注意事項

- **瀏覽器**：雷達顯現與完成掃滿使用 CSS `@property`，Chrome / Edge 85+、Safari 16.4+、Firefox 128+ 完整支援。較舊的瀏覽器仍可正常載入與退場，但入場與完成的「掃過」效果會變成瞬間切換。
- **內容安全政策（CSP）**：logo 以 `data:` URI 內嵌在 CSS，若網站有設定 `img-src`，需要允許 `data:`。
- **減少動態**：使用者系統開啟「減少動態」（`prefers-reduced-motion: reduce`）時，不顯示遮罩、不鎖捲動，直接視為已結束（`finish()` 的 Promise 會 resolve）。
- **捲動**：顯示期間會在 `<html>` 加上 `slab-loading-lock` 鎖住捲動，退場結束後移除。
- **命名**：所有 class、CSS 變數、keyframes 都以 `slab-loading` 開頭，不會干擾宿主網站的樣式。
- **畫面由 JS 注入**：遮罩的 HTML 由 `slab-loading.js` 在 `<body>` 開頭插入，宿主頁面不需要自己寫任何標記。
- **無障礙**：遮罩帶有 `role="status"` 與 `aria-live="polite"`。
