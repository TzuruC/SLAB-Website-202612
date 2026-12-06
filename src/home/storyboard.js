import { createShipStage } from '../ship/ship-stage.js';
import { setupHomeScenes } from './home-scenes.js';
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
if (voyage && shipScene && siteHeader) {
  const shipStage = createShipStage(shipScene, {
    // 圖片載入完成並畫出第一幀後，才拿掉載入中的深海色底（避免白色標題先疊在近白的底上）
    onReady: () => requestAnimationFrame(() => requestAnimationFrame(() => shipScene.classList.remove('SLABIsLoading'))),
    onError: () => shipScene.classList.remove('SLABIsLoading'),
    // 寬螢幕：船縮小並移到右邊（中心在寬度 70% 處），左邊留給文字；窄螢幕維持置中
    shipPlacement: width => (width >= 900 ? { scale: 0.84, centerX: 0.7 } : { scale: 1, centerX: 0.5 }),
  });
  setupHomeScenes({ shipStage, siteHeader, cargoIntro: document.querySelector('.SLABCargoIntro'), reducedMotion: motion });
  // 減少動態設定改變時，場景切換與靜態排列的做法不同，重新載入最單純
  motion.addEventListener('change', () => location.reload());
}

// 開發用：網址加 ?fps 顯示效能量測面板（ship-fps.js），量完可以整段刪掉
if (new URLSearchParams(location.search).has('fps')) {
  import('../ship/ship-fps.js').then(({ startFpsMeter }) => {
    startFpsMeter(() => `場景 ${document.body.dataset.scene ?? '-'}，捲動 ${Math.round(scrollY)}px`);
  });
}
