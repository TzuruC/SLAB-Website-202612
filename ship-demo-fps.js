// 開發用：效能量測小工具。網址加上 ?fps 才會載入，畫面右上角顯示每秒張數與最慢的一幀
// 量完可以整支刪掉，同時移除 ship-demo.js 裡 fpsMeter 相關的幾行
export function createFpsMeter(getLabel) {
  const panel = document.createElement('pre');
  panel.style.cssText = 'position:fixed;top:8px;right:8px;margin:0;padding:6px 8px;background:rgba(0,0,0,.72);color:#9f9;font:12px/1.4 monospace;z-index:9;pointer-events:none;white-space:pre';
  document.body.appendChild(panel);
  let windowStart = performance.now();
  let frames = 0;
  let previous = windowStart;
  let worst = 0;
  const history = [];   // 每秒一筆 [fps, 最慢的一幀]，用來算整體平均與最差
  return function tick(time) {
    frames++;
    worst = Math.max(worst, time - previous);
    previous = time;
    if (time - windowStart < 1000) return;
    const fps = frames * 1000 / (time - windowStart);
    history.push([fps, worst]);
    if (history.length > 30) history.shift();
    const average = history.reduce((sum, item) => sum + item[0], 0) / history.length;
    const lowest = Math.min(...history.map(item => item[0]));
    panel.textContent = `${getLabel()}\nfps ${fps.toFixed(0)}（近 30 秒平均 ${average.toFixed(0)}，最低 ${lowest.toFixed(0)}）\n最慢一幀 ${worst.toFixed(0)} ms（近 30 秒最慢 ${Math.max(...history.map(item => item[1])).toFixed(0)} ms）`;
    windowStart = time;
    frames = 0;
    worst = 0;
  };
}
