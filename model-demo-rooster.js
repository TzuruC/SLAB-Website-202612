// 船尾的雞尾巴水柱（rooster tail）：快艇高速時，螺旋槳把水拋起，在船尾後方劃出一道拱起再落下的水弧
// 這裡只負責組出水弧的網格資料；材質（泡沫著色器）與其他水痕共用，由 model-demo-foam.js 提供

const columnCount = 14;                        // 水弧橫向（左右）切幾段
const rowCount = 18;                           // 水弧縱向（船尾往後）切幾段
// 雙動力：船尾左右各一道水柱，各自從一顆螺旋槳噴出來
export const engineOffsetRatio = 0.6;          // 每道水柱離船尾中線多遠：船尾半寬的幾倍（0 是正中間，1 是船舷邊）
const roosterLength = 0.9;                     // 水弧從船尾往後拉多長：要夠長，才像水被拋到後方，而不是豎在船尾的一片牆
const roosterHeight = 0.06;                   // 水弧最高處離水面多高：低而長，從鏡頭看才不會像豎起來的鰭
const startWidthRatio = 0.1;                  // 每道水弧起點（船尾）的寬度：船尾半寬的幾倍，起點窄，像從螺旋槳處噴出來
const endWidthRatio = 0.3;                     // 每道水弧尾端的寬度：船尾半寬的幾倍，往後張開成扇形
const peakPosition = 0.4;                      // 最高處在水弧全長的哪裡（0 是船尾，1 是尾端）

/**
 * 水弧的高度曲線：從水面升起，在 peakPosition 最高，再落回水面（不對稱的拱形）
 * @param {number} progress 0 在船尾，1 是尾端
 * @returns {number} 0 ~ 1
 */
function archHeight(progress) {
  const rise = Math.min(progress / peakPosition, 1);
  const fall = Math.max((progress - peakPosition) / (1 - peakPosition), 0);
  // 上升用 ease-out（一下子拋高），下降用 ease-in（愈接近水面愈快落下）
  return progress < peakPosition ? Math.sin(rise * Math.PI / 2) : Math.cos(fall * Math.PI / 2) ** 1.4;
}

/**
 * 組出雞尾巴水柱的網格資料
 * @param {{bowZ: number, sternZ: number}} outline 水線輪廓
 * @param {number} sternHalfWidth 船尾處的半寬
 * @param {number} centerX 這道水弧的中線在左右方向的位置（雙動力：左右各呼叫一次，傳入正負值）
 * @returns {{positions: number[], flows: number[], strengths: number[], outwards: number[], lifts: number[], indices: number[]}} 頂點與三角形資料（lifts 是 0 ~ 1：越高的點，著色器讓它晃得越明顯）
 */
export function buildRoosterTail(outline, sternHalfWidth, centerX) {
  const positions = [];
  const flows = [];
  const strengths = [];
  const outwards = [];
  const lifts = [];
  const indices = [];

  for (let row = 0; row <= rowCount; row++) {
    const progress = row / rowCount;
    const height = archHeight(progress);
    const z = outline.sternZ - roosterLength * progress;
    // 起點窄、往後張開成扇形
    const spread = sternHalfWidth * (startWidthRatio + (endWidthRatio - startWidthRatio) * progress);
    // 頭尾兩端要淡出，不然水弧的切邊會很明顯
    const fade = Math.sin(Math.PI * Math.min(Math.max(progress, 0.04), 0.96)) ** 0.7;
    for (let column = 0; column <= columnCount; column++) {
      const across = (column / columnCount) * 2 - 1;   // -1 左緣、0 中線、1 右緣
      // 中間最高，兩側往下收，像一個拱起的水幕
      const roundness = (1 - across * across) ** 0.6;
      positions.push(centerX + across * spread, roosterHeight * height * roundness, z);
      flows.push(Math.abs(z - outline.bowZ), centerX + across * spread + height * 2);
      strengths.push(fade * 0.95);
      outwards.push(Math.abs(across));
      lifts.push(height * roundness);
      if (row < rowCount && column < columnCount) {
        const base = row * (columnCount + 1) + column;
        indices.push(base, base + 1, base + columnCount + 1, base + 1, base + columnCount + 2, base + columnCount + 1);
      }
    }
  }
  return { positions, flows, strengths, outwards, lifts, indices };
}
