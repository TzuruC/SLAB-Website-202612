import { createShipStage } from './ship-stage.js';
const strip = document.querySelector('.SLABField_Strip');
const sequence = strip.querySelector('.SLABField_Sequence');
const copy = sequence.cloneNode(true);
copy.setAttribute('aria-hidden', 'true');
sequence.after(copy);
strip.querySelectorAll('img').forEach(image => { image.draggable = false; });

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let hover = strip.matches(':hover');
let pointer = null;
let lastX = 0;
let frame = 0;
let previousTime = 0;
let remainder = 0;

function scrollByLoop(distance) {
  const width = sequence.getBoundingClientRect().width;
  if (!width) return;
  const next = ((strip.scrollLeft + distance + remainder) % width + width) % width;
  strip.scrollLeft = next;
  remainder = next - strip.scrollLeft;
}
function advance(time) {
  if (previousTime) scrollByLoop(Math.min(time - previousTime, 64) * .034);
  previousTime = time;
  frame = requestAnimationFrame(advance);
}
function updatePlayback() {
  cancelAnimationFrame(frame);
  previousTime = 0;
  if (!hover && pointer === null && !motion.matches && !document.hidden) {
    frame = requestAnimationFrame(advance);
  }
}
strip.addEventListener('pointerenter', event => {
  if (event.pointerType === 'mouse') { hover = true; updatePlayback(); }
});
strip.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') { hover = false; updatePlayback(); }
});
strip.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  pointer = event.pointerId;
  lastX = event.clientX;
  if (event.pointerType === 'mouse') {
    strip.setPointerCapture(pointer);
    strip.classList.add('SLABIsDragging');
  }
  updatePlayback();
});
strip.addEventListener('pointermove', event => {
  if (pointer !== event.pointerId || event.pointerType !== 'mouse') return;
  scrollByLoop(lastX - event.clientX);
  lastX = event.clientX;
});
function finishDrag(event) {
  if (pointer !== event.pointerId) return;
  pointer = null;
  strip.classList.remove('SLABIsDragging');
  hover = event.pointerType === 'mouse' && strip.contains(document.elementFromPoint(event.clientX, event.clientY));
  updatePlayback();
}
window.addEventListener('pointerup', finishDrag);
window.addEventListener('pointercancel', finishDrag);
strip.addEventListener('lostpointercapture', finishDrag);
document.addEventListener('visibilitychange', updatePlayback);
motion.addEventListener('change', updatePlayback);
updatePlayback();

const voyage = document.querySelector('.SLABVoyage');
const shipScene = document.querySelector('.SLABShip_Scene');
const siteHeader = document.querySelector('.SLABSiteHeader');
if (voyage && shipScene) {
  const frame = voyage.querySelector('.SLABVoyage_Frame');
  const title = frame.querySelector('.SLABTitle');
  const operations = frame.querySelector('.SLABVoyage_Operations');
  const alerts = frame.querySelector('.SLABVoyage_Alerts');
  const cargoIntro = document.querySelector('.SLABCargoIntro');
  // 寬螢幕：船縮小並移到右邊（中心在寬度 70% 處），左邊留給文字；窄螢幕維持置中
  const shipStage = createShipStage(shipScene, {
    // 圖片載入完成並畫出第一幀後，才拿掉載入中的深海色底（避免白色標題先疊在近白的底上）
    onReady: () => requestAnimationFrame(() => requestAnimationFrame(() => shipScene.classList.remove('SLABIsLoading'))),
    onError: () => shipScene.classList.remove('SLABIsLoading'),
    shipPlacement: width => (width >= 900 ? { scale: 0.84, centerX: 0.7 } : { scale: 1, centerX: 0.5 }),
  });
  const range = (progress, start, end) => Math.min(1, Math.max(0, (progress - start) / (end - start)));
  // 捲動比例 0 到 1 的時間軸：
  //   0 到 0.12      場景 1：海面與標題
  //   0.12 到 0.32   進入場景 2：標題退場（fadeOutUpBig）、白色格線背景滑入
  //   0.30 到 0.42   船隊戰情室淡入，停到 0.52
  //   0.52 到 0.72   進入場景 3：船隊戰情室退場、ASCII 滑入
  //   0.70 到 0.82   警報數據分析淡入，停到結束
  const timeline = {
    titleOut: [0.12, 0.32], whiteIn: [0.12, 0.32],
    operationsIn: [0.30, 0.42], operationsOut: [0.52, 0.62], asciiIn: [0.52, 0.72],
    alertsIn: [0.70, 0.82],
  };
  /** 面板的淡入淡出：淡入時從下方 6svh 升上來，退場時往上 12svh 淡出 */
  function setPanel(panel, enterAmount, exitAmount) {
    panel.style.setProperty('--panel-opacity', enterAmount * (1 - exitAmount));
    panel.style.setProperty('--panel-shift', (1 - enterAmount) * 6 - exitAmount * 12);
    panel.classList.toggle('SLABIsActive', enterAmount * (1 - exitAmount) > 0.6);
  }
  function updateVoyage() {
    const distance = voyage.offsetHeight - frame.offsetHeight;
    const progress = !motion.matches && distance > 0 ? Math.min(1, Math.max(0, -voyage.getBoundingClientRect().top / distance)) : 0;
    const lift = range(progress, ...timeline.titleOut);
    document.body.style.setProperty('--lift', lift);
    title.style.setProperty('--copy', 1 - lift);
    title.inert = lift >= 1;
    if (!motion.matches) {
      setPanel(operations, range(progress, ...timeline.operationsIn), range(progress, ...timeline.operationsOut));
      setPanel(alerts, range(progress, ...timeline.alertsIn), 0);
    }
    // 減少動態時不播轉場，直接停在 ASCII 畫面；一般情況白色滑入是進度 0 到 1，ASCII 滑入是進度 1 到 2
    shipStage.setProgress(motion.matches ? 2 : range(progress, ...timeline.whiteIn) + range(progress, ...timeline.asciiIn));
    // 白色的「從甲板到貨艙」區塊蓋滿視窗之後，後面的舞台看不到了，暫停繪製
    shipStage.setPaused(cargoIntro ? cargoIntro.getBoundingClientRect().top <= 0 : false);
  }
  window.addEventListener('scroll', updateVoyage, { passive: true });
  window.addEventListener('resize', updateVoyage);
  motion.addEventListener('change', updateVoyage);
  updateVoyage();
}
// 首頁導覽列：捲離最上方後才有底色
if (siteHeader && shipScene) {
  const updateHeader = () => siteHeader.classList.toggle('SLABIsSolid', window.scrollY > 24);
  window.addEventListener('scroll', updateHeader, { passive: true });
  updateHeader();
}

// 開發用：網址加 ?fps 顯示效能量測面板（ship-fps.js），量完可以整段刪掉
if (new URLSearchParams(location.search).has('fps')) {
  import('./ship-fps.js').then(({ startFpsMeter }) => {
    startFpsMeter(() => {
      const voyageDistance = voyage ? voyage.offsetHeight - innerHeight : 1;
      return `捲動 ${(scrollY / voyageDistance * 100).toFixed(0)}%（開場區）`;
    });
  });
}
