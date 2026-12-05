import { loadImage, loadAsciiGrid, fitLayout, drawAscii } from './ship-demo-ascii.js';
import { createWater, wakePoint } from './ship-demo-water.js';
import { createOcean } from './ship-demo-ocean.js';

const scene = document.querySelector('.SLABShip_Scene');
const stage = document.querySelector('.SLABShip_Stage');
const oceanCanvas = document.querySelector('.SLABShip_Ocean');
const frontCanvas = document.querySelector('.SLABShip_Front');
const ocean = createOcean(oceanCanvas);   // 不支援 WebGL2 時為 null，退回 2D 海面
const frontFoam = ocean ? createOcean(frontCanvas, true) : null;   // 船前白沫圖層，蓋住水線切邊
const context = stage.getContext('2d');
const asciiLayer = document.createElement('canvas');
const asciiContext = asciiLayer.getContext('2d');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const shipUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R.png');
const asciiUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R-ascii.txt');
const seaUrl = import.meta.env.BASE_URL + 'assets/hero/fleet-voyage.jpg';
const cycleSeconds = 20;
const transitionMs = 1200;   // 每一個 scroll tick（一步）的動畫時間

// 一個循環內有兩次「下沉」：先緩緩抬起，再加速下沉，接近最低點時被水的浮力平順托住，最後緩緩浮回
// 整段位移的速度是連續的（起點、最低點、終點速度都是 0），不會有撞到再彈起的感覺
const plungeStarts = [1.0, 11.0];
const liftSeconds = 1.8;
const fallSeconds = 1.8;
const recoverSeconds = 4.0;
// 浪花直接由船身下沉的深度推出：船壓進水越深、浪花越濃，浮起來就退去
// 水被推開要時間，所以浪花比船身晚一點（延遲）才到最濃，也晚一點才退完
const foamLagSeconds = 1.4;

let picture;
let grid;
let layout;
let water;
let width;
let height;
let pixelRatio;
let phase = 0;
let seaTime = 0;
let progress = 0;
let target = 0;
let previousTime;
let frameId;
let touchStartY;

const clamp = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const limited = clamp(value);
  return limited * limited * (3 - 2 * limited);
};
const easeInOut = value => smooth(value);

// Stable intervals are flat. Each swell returns to neutral with zero velocity.
function swell(time, start, duration) {
  const t = clamp((time - start) / duration);
  return Math.sin(Math.PI * t) ** 2 * Math.sin(2 * Math.PI * t);
}

/**
 * 船身垂直位移（單位：1 = 下沉的最深處），負值是抬起，正值是下沉
 * 抬起與浮回用 ease-in-out；下沉先加速（時間軸取 1.5 次方，前慢後快），再平順減速到最低點
 * @param {number} time 循環內的秒數
 * @param {number} start 這次起伏的開始秒數
 * @returns {number} 位移比例
 */
function plunge(time, start) {
  const liftRatio = 0.35;
  const local = time - start;
  if (local <= 0 || local >= liftSeconds + fallSeconds + recoverSeconds) return 0;
  if (local < liftSeconds) return -liftRatio * easeInOut(local / liftSeconds);
  if (local < liftSeconds + fallSeconds) {
    const fall = (local - liftSeconds) / fallSeconds;
    return -liftRatio + (liftRatio + 1) * easeInOut(fall ** 1.5);
  }
  return 1 - easeInOut((local - liftSeconds - fallSeconds) / recoverSeconds);
}

/**
 * 水線裁切：水線以下的船底看不見。把照片船裁在水線以上；船身下沉時水線不跟著下去，被遮住的船底就變多
 * @param {number} depth 裁切量，0 到 1（轉場時隨浪花淡出而收掉）
 * @returns {Path2D} 保留船身的區域
 */
function waterlineClip(left, top, shipWidth, shipHeight, driftX, driftY, depth) {
  const path = new Path2D();
  const points = [];
  for (let step = 0; step <= 24; step++) {
    // 船鼻艏（船首一帶）的球鼻與紅色船底要完整露出來，水線的裁切從船首往船尾才逐漸加深
    const inset = -0.02 * depth * smooth((step / 24 - 0.04) / 0.4);
    const [pointX, pointY] = wakePoint(step / 24, false, inset, driftX / shipWidth, driftY / shipHeight);
    points.push([left + pointX * shipWidth, top + pointY * shipHeight]);
  }
  const first = points[0];
  const last = points[points.length - 1];
  path.moveTo(left - shipWidth, first[1]);
  path.lineTo(first[0], first[1]);
  for (const [pointX, pointY] of points) path.lineTo(pointX, pointY);
  path.lineTo(last[0] + shipWidth, last[1]);
  path.lineTo(last[0] + shipWidth, top - shipHeight);
  path.lineTo(left - shipWidth, top - shipHeight);
  path.closePath();
  return path;
}

function drawFrame(progress) {
  if (!water) return;
  // progress 0 到 2：0→1 海面變全透明（浪花留著、跟著船）；1→2 ASCII 畫面從下緣往上滑入（slideInUp），蓋住彩色船與浪花
  const seaOut = smooth(progress);
  const shipOut = smooth(progress - 1);

  // 船身位移與落水狀態（海面的尾流也要用，所以先算）
  const hasLayout = Boolean(layout);
  const shipWidth = hasLayout ? layout.width : 0;
  const shipHeight = hasLayout ? layout.height : 0;
  const settle = reducedMotion.matches ? 0 : 1 - smooth(shipOut / 0.4);
  const amplitude = Math.min(1, shipWidth / 570);
  const plungeDepth = plungeStarts.reduce((sum, start) => sum + plunge(phase, start), 0);
  // 下沉時船體往右下稍微偏一點，浮起來時再回到原位
  // 航行中的側向漂移：被風與水流緩緩推著左右移動，週期 20 秒與 10 秒疊加，起點與終點接得上；
  // 方向沿橫向透視線（畫面上幾乎水平、略往右下），所以漂移量的一小部分也帶垂直位移
  const phaseTurn = phase / cycleSeconds * 2 * Math.PI;
  const sway = Math.sin(phaseTurn) + 0.35 * Math.sin(2 * phaseTurn + 1.1);
  const shiftX = amplitude * settle * (3 * (swell(phase, 1.3, 5.6) + swell(phase, 11.3, 5.8) + plungeDepth) + 7 * sway);
  const shiftY = amplitude * settle * (3 * plungeDepth + 1.2 * sway);
  const wakeOpacity = 1;
  // 第二步像 slideInUp：ASCII 畫面從下緣往上滑入，蓋住彩色船與浪花（分界線以下是 ASCII）
  const wipeY = height * (1 - shipOut);
  // 浪花濃度 = 延遲一小段時間之後的下沉深度（只取壓進水的部分，抬起時不產生浪花）
  const burst = reducedMotion.matches ? 0
    : clamp(plungeStarts.reduce((sum, start) => sum + plunge(phase - foamLagSeconds, start), 0));

  const oceanReady = ocean && !ocean.isLost();   // WebGL 掉了就退回 2D 海面
  // 第一步白色背景在著色器裡從下往上蓋住海面（浪花留著）；第二步分界線以下的浪花圖層也被 ASCII 蓋掉
  for (const canvas of [oceanCanvas, frontCanvas]) {
    canvas.style.clipPath = `inset(0 0 ${height - wipeY}px 0)`;
  }
  if (oceanReady) {
    context.clearRect(0, 0, width, height);
    if (shipOut < 1) {
      // 近側船舷線：船首跟著船身位移，船尾端留在水裡
      const edgePoints = hasLayout
        ? Array.from({ length: 9 }, (_, index) => {
          const [pointX, pointY] = wakePoint(index / 8, false, 0, shiftX / shipWidth, shiftY / shipHeight);
          return [layout.left + pointX * shipWidth, layout.top + pointY * shipHeight];
        })
        : null;
      const wake = hasLayout ? { edgePoints, opacity: wakeOpacity, burst } : null;
      ocean.draw(seaTime, layout, wake, seaOut);
      if (frontFoam) frontFoam.draw(seaTime, layout, wake, seaOut);
    } else if (frontFoam) {
      frontFoam.draw(seaTime, null, null);
    }
  } else {
    if (frontFoam) frontFoam.draw(seaTime, null, null);   // 清掉船前白沫圖層
    water.drawSea(context, width, height, seaTime);
  }
  const paper = oceanReady ? 0 : seaOut;   // 2D 退路沒有獨立的海面畫布，用底色蓋掉模擬淡出
  context.fillStyle = `rgba(250, 251, 252, ${paper})`;
  context.fillRect(0, 0, width, height);
  if (!hasLayout) return;

  const { left, top } = layout;

  // 彩色船只畫在分界線以上；ASCII 船固定在原位，只畫在分界線以下
  if (shipOut < 1) {
    context.save();
    context.beginPath();
    context.rect(0, 0, width, wipeY);
    context.clip();
    context.clip(waterlineClip(left, top, shipWidth, shipHeight, shiftX, shiftY, wakeOpacity));
    context.drawImage(picture, left + shiftX, top + shiftY, shipWidth, shipHeight);
    context.restore();
  }
  if (shipOut > 0) {
    context.save();
    context.beginPath();
    context.rect(0, wipeY, width, height - wipeY);
    context.clip();
    context.drawImage(asciiLayer, left, top, shipWidth, shipHeight);
    context.restore();
  }
  // 浪花畫在船的前面，蓋住被水線切掉的船底邊緣
  // WebGL 尾流已經畫在海面層；只有退回 2D 海面時才用舊的 2D 浪花
  if (!oceanReady && wakeOpacity > 0) water.drawWake(context, layout, phase, cycleSeconds, shiftX, shiftY, wakeOpacity, burst);
}

function resizeStage() {
  width = stage.clientWidth;
  height = stage.clientHeight;
  if (!width || !height) return;
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  stage.width = Math.round(width * pixelRatio);
  stage.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  if (water) water.resize(width, height);
  if (ocean) ocean.resize(width, height);
  if (frontFoam) frontFoam.resize(width, height);

  if (grid) {
    const fit = fitLayout(grid, width * 0.72, height * 0.79);
    const shipWidth = fit.cellWidth * grid.columns;
    const shipHeight = fit.cellHeight * grid.rows;
    layout = { left: (width - shipWidth) / 2, top: (height - shipHeight) / 2, width: shipWidth, height: shipHeight };
    asciiLayer.width = Math.max(1, Math.round(shipWidth * pixelRatio));
    asciiLayer.height = Math.max(1, Math.round(shipHeight * pixelRatio));
    asciiContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawAscii(asciiContext, grid, { ...fit, left: 0, top: 0 });
  }
  requestFrame();
}

function animate(time) {
  frameId = undefined;
  if (!width || !height) return;
  const elapsed = previousTime === undefined ? 0 : Math.min(50, time - previousTime);
  if (picture) {
    if (reducedMotion.matches) {
      progress = target;
    } else {
      const step = elapsed / transitionMs;
      if (progress < 2 || target < 2) {   // 彩色船還在就持續動（海面變透明後浪花與船的動畫照舊）
        phase = (phase + elapsed / 1000) % cycleSeconds;
        seaTime += elapsed / 1000;
      }
      progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
    }
  }
  const playing = picture && !reducedMotion.matches && (progress < 2 || target < 2 || progress !== target);
  previousTime = playing ? time : undefined;
  scene.style.setProperty('--hint-opacity', progress === target ? '1' : '0');
  drawFrame(progress);
  if (playing) requestFrame();
}

function requestFrame() {
  if (frameId === undefined) frameId = requestAnimationFrame(animate);
}

const stepHints = [
  '向下滾一格：海面淡出',
  '再滾一格：彩色船淡出，轉為 ASCII（向上滾回上一步）',
  '向上滾一格回到上一步',
];

/**
 * 轉場往前或往回一步。每個 scroll tick 只走一步：0 航行 → 1 海面淡出 → 2 彩色船淡出、ASCII 浮現
 * @param {number} direction 1 往前一步、-1 退回一步
 */
function stepScene(direction) {
  const next = Math.max(0, Math.min(2, target + direction));
  if (next === target) return;
  target = next;
  document.querySelector('.SLABShip_Hint').textContent = stepHints[target];
  requestFrame();
}

// 一次滾動（滾輪、慣性捲動、按住按鍵）只算一個 tick：走完一步後要先安靜一小段時間，下一次才算新的 tick
let tickLockedUntil = 0;
function acceptTick(direction) {
  const now = performance.now();
  const locked = now < tickLockedUntil;
  tickLockedUntil = Math.max(tickLockedUntil, now + (locked ? 140 : 380));
  if (locked) return;
  stepScene(direction);
}

window.addEventListener('resize', resizeStage);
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
reducedMotion.addEventListener('change', requestFrame);
document.addEventListener('visibilitychange', () => { previousTime = undefined; });
resizeStage();

Promise.all([loadImage(shipUrl), loadAsciiGrid(asciiUrl), loadImage(seaUrl)]).then(([image, artwork, seaImage]) => {
  picture = image;
  grid = artwork;
  water = createWater(seaImage);
  resizeStage();
}).catch(error => {
  document.querySelector('.SLABShip_Error').hidden = false;
  document.querySelector('.SLABShip_Hint').hidden = true;
  console.error('Ship demo could not load its artwork.', error);
});
