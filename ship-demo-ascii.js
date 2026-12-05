// 船舶 ASCII 取樣與繪製（純函式，之後可直接搬進首頁）
// 取樣方式與參數對齊 ascii-converter.html，才能跟定案的 ASCII 船比對

export const inkRamp = ' .:-=+*#%@';       // 由亮到暗
export const cellRatio = 9 / 16;           // 字格寬 / 高，與定案圖相同
const inkColor = '#414c57';                // 藍墨色
const inkOpacity = 0.8;
const inkDensity = 1.4;                    // 140%：與定案圖逐格比對後，字元分布最接近的值
const fontScale = 15 / 16;                 // 字體大小 / 字格高

export function loadImage(url) {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image);
}

export async function loadAsciiGrid(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`ASCII image returned HTTP ${response.status}.`);
  // Preserve leading and trailing spaces because they position the ship and wake.
  const lines = (await response.text()).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const columns = Math.max(...lines.map(line => line.length));
  if (!columns || lines.some(line => [...line].some(glyph => !inkRamp.includes(glyph)))) {
    throw new Error('Invalid ship ASCII image.');
  }
  return { columns, rows: lines.length, lines };
}

// 把圖縮成「欄 × 列」，每一格記錄亮度與顏色（透明處視為白底，與定案圖一致）
export function sampleGrid(image, columns) {
  const rows = Math.max(1, Math.round(columns * cellRatio * image.height / image.width));
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = columns;
  sampleCanvas.height = rows;
  const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true });
  sampleContext.fillStyle = 'white';
  sampleContext.fillRect(0, 0, columns, rows);
  sampleContext.imageSmoothingQuality = 'high';
  sampleContext.drawImage(image, 0, 0, columns, rows);
  const pixels = sampleContext.getImageData(0, 0, columns, rows).data;

  const cellCount = columns * rows;
  const light = new Float32Array(cellCount);
  for (let cell = 0; cell < cellCount; cell++) {
    const offset = cell * 4;
    light[cell] = (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) / 255;
  }
  return { columns, rows, light, pixels };
}

export function glyphForLight(light) {
  const ink = Math.min(1, (1 - light) * inkDensity);
  return inkRamp[Math.round(ink * (inkRamp.length - 1))];
}

// 把整個字格置中、等比縮放放進舞台（contain）
export function fitLayout(grid, stageWidth, stageHeight) {
  const cellWidth = Math.min(stageWidth / grid.columns, stageHeight * cellRatio / grid.rows);
  const cellHeight = cellWidth / cellRatio;
  return {
    cellWidth,
    cellHeight,
    left: (stageWidth - cellWidth * grid.columns) / 2,
    top: (stageHeight - cellHeight * grid.rows) / 2,
  };
}

export function drawAscii(context, grid, layout) {
  const { cellWidth, cellHeight, left, top } = layout;
  context.save();
  context.font = `${cellHeight * fontScale}px Consolas, monospace`;
  context.textBaseline = 'middle';
  context.fillStyle = inkColor;
  context.globalAlpha = inkOpacity;
  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      const glyph = grid.lines
        ? (grid.lines[row][column] ?? ' ')
        : glyphForLight(grid.light[row * grid.columns + column]);
      if (glyph === ' ') continue;
      const cellLeft = left + column * cellWidth;
      const cellTop = top + row * cellHeight;
      if (glyph === '=') {
        // 等號畫成連續的兩條線，相鄰等號會接起來（對齊定案圖的 join 效果）
        const lineHeight = Math.max(1, cellHeight / 16);
        context.fillRect(cellLeft, cellTop + cellHeight * 6 / 16, cellWidth, lineHeight);
        context.fillRect(cellLeft, cellTop + cellHeight * 10 / 16, cellWidth, lineHeight);
      } else {
        context.fillText(glyph, cellLeft, cellTop + cellHeight / 2);
      }
    }
  }
  context.restore();
}

// ---- 海浪邊的固定閃爍點 ----
// 浪花周圍的空白海面有幾個「固定位置」的點，位置不變，只有字元會隨時間換，像海面上零星的反光
export const sparkleGlyphs = ['.', '.', ':', '*', '+'];   // 只用字元表裡的字
export const sparkleReach = 6;       // 離浪花最遠幾格以內會有閃爍點
export const sparkleChance = 0.07;   // 緊貼浪花處的格子成為閃爍點的機率，離越遠越低

/**
 * 固定種子的雜訊：同樣的格子與時間一定得到同樣的值
 * @param {number} cell 格子編號
 * @param {number} tick 時間格（字元每換一次加 1）
 * @returns {number} 0 到 1 之間的數字
 */
export function hashCell(cell, tick) {
  let value = (cell * 374761393 + tick * 668265263) | 0;
  value = (value ^ (value >>> 13)) * 1274126177 | 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/**
 * 挑出固定的閃爍點：浪花「曾經出現過」的位置附近，避開船身
 * @param {Float32Array} foamEver 每格曾經出現過的最暗亮度（越小代表越常有浪花）
 * @param {Uint8Array} onHull 1 = 這格被船身蓋到
 * @param {number} columns 欄數
 * @param {number} rows 列數
 * @returns {number[]} 閃爍點的格子編號
 */
export function pickSparkleCells(foamEver, onHull, columns, rows) {
  const cells = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const cell = row * columns + column;
      if (onHull[cell]) continue;
      let nearest = sparkleReach + 1;
      for (let rowOffset = -sparkleReach; rowOffset <= sparkleReach; rowOffset++) {
        const otherRow = row + rowOffset;
        if (otherRow < 0 || otherRow >= rows) continue;
        for (let columnOffset = -sparkleReach; columnOffset <= sparkleReach; columnOffset++) {
          const otherColumn = column + columnOffset;
          if (otherColumn < 0 || otherColumn >= columns) continue;
          const distance = Math.max(Math.abs(rowOffset), Math.abs(columnOffset));
          if (distance < nearest && foamEver[otherRow * columns + otherColumn] < 0.9) nearest = distance;
        }
      }
      if (nearest <= sparkleReach && hashCell(cell, 0) < sparkleChance * Math.exp(-nearest / 2.5)) cells.push(cell);
    }
  }
  return cells;
}
