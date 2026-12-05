// 船身動作：上下起伏、左右飄移、下沉激起的浪花濃度、水線裁切
// 分鏡 2、滑入過場、分鏡 3 與離線錄製影格都用這一份，船的位置才會處處對齊
import { wakePoint } from './ship-demo-water.js';

export const cycleSeconds = 20;
// 一個循環內有兩次「下沉」：先緩緩抬起，再加速下沉，接近最低點時被水的浮力平順托住，最後緩緩浮回
// 整段位移的速度是連續的（起點、最低點、終點速度都是 0），不會有撞到再彈起的感覺
export const plungeStarts = [1.0, 11.0];
const liftSeconds = 1.8;
const fallSeconds = 1.8;
const recoverSeconds = 4.0;
// 浪花直接由船身下沉的深度推出：船壓進水越深、浪花越濃，浮起來就退去
// 水被推開要時間，所以浪花比船身晚一點（延遲）才到最濃，也晚一點才退完
export const foamLagSeconds = 1.4;

export const clamp = value => Math.max(0, Math.min(1, value));
export const smooth = value => {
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
export function waterlineClip(left, top, shipWidth, shipHeight, driftX, driftY, depth) {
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

/**
 * 某個時間點的船身位移與浪花濃度
 * @param {number} phase 循環內的秒數（0 到 cycleSeconds）
 * @param {number} shipWidth 船圖在畫面上的寬度（CSS 像素），用來換算位移幅度
 * @param {boolean} still true = 減少動態：不位移、沒有下沉浪花
 * @returns {{shiftX: number, shiftY: number, burst: number}} 位移（CSS 像素）與浪花濃度（0 到 1）
 */
export function shipMotion(phase, shipWidth, still) {
  if (still) return { shiftX: 0, shiftY: 0, burst: 0 };
  const amplitude = Math.min(1, shipWidth / 570);
  const plungeDepth = plungeStarts.reduce((sum, start) => sum + plunge(phase, start), 0);
  // 航行中的側向漂移：被風與水流緩緩推著左右移動，週期 20 秒與 10 秒疊加，起點與終點接得上；
  // 方向沿橫向透視線（畫面上幾乎水平、略往右下），所以漂移量的一小部分也帶垂直位移
  const phaseTurn = phase / cycleSeconds * 2 * Math.PI;
  const sway = Math.sin(phaseTurn) + 0.35 * Math.sin(2 * phaseTurn + 1.1);
  return {
    shiftX: amplitude * (3 * (swell(phase, 1.3, 5.6) + swell(phase, 11.3, 5.8) + plungeDepth) + 7 * sway),
    shiftY: amplitude * (3 * plungeDepth + 1.2 * sway),
    // 浪花濃度 = 延遲一小段時間之後的下沉深度（只取壓進水的部分，抬起時不產生浪花）
    burst: clamp(plungeStarts.reduce((sum, start) => sum + plunge(phase - foamLagSeconds, start), 0)),
  };
}

/**
 * 近側船舷線（9 個點，由船首到船尾）：船首跟著船身位移，船尾端留在水裡
 * @param {{left: number, top: number, width: number, height: number}} layout 船圖位置
 * @param {number} shiftX 船身左右位移
 * @param {number} shiftY 船身上下位移
 * @returns {number[][]} 畫面上的點（CSS 像素）
 */
export function wakeEdgePoints(layout, shiftX, shiftY) {
  return Array.from({ length: 9 }, (_, index) => {
    const [pointX, pointY] = wakePoint(index / 8, false, 0, shiftX / layout.width, shiftY / layout.height);
    return [layout.left + pointX * layout.width, layout.top + pointY * layout.height];
  });
}
