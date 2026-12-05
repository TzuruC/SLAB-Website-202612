import { createShipStage } from './ship-stage.js';

// 單獨的測試頁：滾輪、方向鍵、觸控每一個 tick 走一步，轉場用動畫播放
const scene = document.querySelector('.SLABShip_Scene');
const hint = document.querySelector('.SLABShip_Hint');
const errorMessage = document.querySelector('.SLABShip_Error');
let touchStartY;

const shipStage = createShipStage(scene, {
  onFrame: ({ settled }) => scene.style.setProperty('--hint-opacity', settled ? '1' : '0'),
  onError: () => {
    errorMessage.hidden = false;
    hint.hidden = true;
  },
});

const stepHints = [
  '向下滾一格：白色背景蓋住海面',
  '再滾一格：切換為 ASCII（向上滾回上一步）',
  '向上滾一格回到上一步',
];

/**
 * 轉場往前或往回一步。每個 scroll tick 只走一步：0 航行 → 1 白色背景從下往上蓋住海面 → 2 ASCII 從下往上蓋住彩色船與浪花
 * @param {number} direction 1 往前一步、-1 退回一步
 */
function stepScene(direction) {
  const current = shipStage.getTarget();
  const next = Math.max(0, Math.min(2, current + direction));
  if (next === current) return;
  shipStage.goTo(next);
  hint.textContent = stepHints[next];
}

// 一次滾動（滾輪、慣性捲動、按住按鍵）只算一個 tick：走完一步後要先安靜一小段時間，下一次才算新的 tick
let tickLockedUntil = 0;
function acceptTick(direction) {
  const now = performance.now();
  const locked = now < tickLockedUntil;
  // 接受一個 tick 後，鎖到轉場動畫播完（1200 毫秒）；鎖定期間每次滾動再延長 300 毫秒，慣性捲動或連續滾輪停下來之後才算新的 tick
  tickLockedUntil = Math.max(tickLockedUntil, now + (locked ? 300 : 1200));
  if (locked) return;
  stepScene(direction);
}

window.addEventListener('wheel', event => {
  if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  acceptTick(event.deltaY > 0 ? 1 : -1);
}, { passive: true });
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'ArrowDown' || event.key === 'PageDown') acceptTick(1);
  if (event.key === 'ArrowUp' || event.key === 'PageUp') acceptTick(-1);
});
scene.addEventListener('touchstart', event => {
  touchStartY = event.touches.length === 1 ? event.touches[0].clientY : undefined;
}, { passive: true });
scene.addEventListener('touchend', event => {
  if (touchStartY === undefined || event.touches.length) return;
  const distance = touchStartY - event.changedTouches[0].clientY;
  touchStartY = undefined;
  if (Math.abs(distance) >= 30) acceptTick(distance > 0 ? 1 : -1);
}, { passive: true });
scene.addEventListener('touchcancel', () => { touchStartY = undefined; });
