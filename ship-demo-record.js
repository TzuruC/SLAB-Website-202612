// 開發用：離線錄製分鏡 3 的 ASCII 影格。不進正式建置（沒有加進 vite.config.js 的入口）
// 用法：npm run dev 之後，用無頭瀏覽器開 /ship-demo-record.html，頁面會把結果以 JSON 放進 <pre id="result">
// 船的位移、浪花濃度與正式頁面共用 ship-demo-motion.js，取樣方式與正式頁面的即時取樣相同
import { loadImage, loadAsciiGrid, fitLayout, glyphForLight } from './ship-demo-ascii.js';
import { createOcean } from './ship-demo-ocean.js';
import { cycleSeconds, shipMotion, waterlineClip, wakeEdgePoints } from './ship-demo-motion.js';

const referenceWidth = 1440;     // 錄製時的虛擬畫面大小（浪花的形狀依這個大小算）
const referenceHeight = 900;
const framesPerSecond = 4;       // 每秒 4 張，20 秒共 80 張
const cellSamples = 4;           // 取樣小圖每格用 4×4 像素，縮成一格時才平滑
const sparkleGlyphs = ['.', '.', ':', '*'];   // 海浪閃爍的單點字元（只用字元表裡的字）
const sparkleReach = 7;          // 離浪花最遠幾格以內還會冒出單點
const sparkleChance = 0.16;      // 緊貼浪花處每一格每一張冒出單點的機率，離越遠越低

const shipUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R.png');
const asciiUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R-ascii.txt');

/**
 * 固定種子的雜訊：同樣的格子與影格一定得到同樣的值
 * @param {number} cell 格子編號
 * @param {number} frame 影格編號
 * @returns {number} 0 到 1 之間的數字
 */
function hashCell(cell, frame) {
  let value = (cell * 374761393 + frame * 668265263) | 0;
  value = (value ^ (value >>> 13)) * 1274126177 | 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/**
 * 這一格離最近的浪花有幾格（0 = 這格本身就有淡淡的浪花）；超過 sparkleReach 就回傳 sparkleReach + 1
 * @param {Float32Array} foamLight 只有浪花版本的每格亮度
 * @param {number} column 欄
 * @param {number} row 列
 * @param {number} columns 總欄數
 * @param {number} rows 總列數
 * @returns {number} 格數
 */
function foamDistance(foamLight, column, row, columns, rows) {
  let nearest = sparkleReach + 1;
  for (let rowOffset = -sparkleReach; rowOffset <= sparkleReach; rowOffset++) {
    const otherRow = row + rowOffset;
    if (otherRow < 0 || otherRow >= rows) continue;
    for (let columnOffset = -sparkleReach; columnOffset <= sparkleReach; columnOffset++) {
      const otherColumn = column + columnOffset;
      if (otherColumn < 0 || otherColumn >= columns) continue;
      const distance = Math.max(Math.abs(rowOffset), Math.abs(columnOffset));
      if (distance < nearest && foamLight[otherRow * columns + otherColumn] < 0.9) nearest = distance;
    }
  }
  return nearest;
}

async function record() {
  const [picture, grid] = await Promise.all([loadImage(shipUrl), loadAsciiGrid(asciiUrl)]);
  const oceanCanvas = document.createElement('canvas');
  const frontCanvas = document.createElement('canvas');
  const ocean = createOcean(oceanCanvas);
  const frontFoam = ocean ? createOcean(frontCanvas, true) : null;
  if (!ocean || !frontFoam) throw new Error('WebGL2 is required for recording.');
  ocean.resize(referenceWidth, referenceHeight);
  frontFoam.resize(referenceWidth, referenceHeight);

  const fit = fitLayout(grid, referenceWidth * 0.72, referenceHeight * 0.79);
  const shipWidth = fit.cellWidth * grid.columns;
  const shipHeight = fit.cellHeight * grid.rows;
  const layout = { left: (referenceWidth - shipWidth) / 2, top: (referenceHeight - shipHeight) / 2, width: shipWidth, height: shipHeight };

  const source = document.createElement('canvas');
  source.width = grid.columns * cellSamples;
  source.height = grid.rows * cellSamples;
  const sourceContext = source.getContext('2d');
  const small = document.createElement('canvas');
  small.width = grid.columns;
  small.height = grid.rows;
  const smallContext = small.getContext('2d', { willReadFrequently: true });
  const scaleX = source.width / layout.width;
  const scaleY = source.height / layout.height;

  const copyLayer = canvas => {
    const ratio = canvas.width / referenceWidth;
    sourceContext.drawImage(canvas, layout.left * ratio, layout.top * ratio, layout.width * ratio, layout.height * ratio,
      0, 0, source.width, source.height);
  };
  const readLight = () => {
    smallContext.imageSmoothingQuality = 'high';
    smallContext.drawImage(source, 0, 0, small.width, small.height);
    const pixels = smallContext.getImageData(0, 0, small.width, small.height).data;
    const light = new Float32Array(small.width * small.height);
    for (let cell = 0; cell < light.length; cell++) {
      const offset = cell * 4;
      light[cell] = (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) / 255;
    }
    return light;
  };

  // 船身的剪影：單點閃爍只能出現在海面上，船身（含水線以上的所有船體）所佔的字格一律不放
  const hullCanvas = document.createElement('canvas');
  hullCanvas.width = source.width;
  hullCanvas.height = source.height;
  const hullContext = hullCanvas.getContext('2d');
  const hullSmall = document.createElement('canvas');
  hullSmall.width = small.width;
  hullSmall.height = small.height;
  const hullSmallContext = hullSmall.getContext('2d', { willReadFrequently: true });

  const frameCount = cycleSeconds * framesPerSecond;
  const frames = [];
  for (let frame = 0; frame < frameCount; frame++) {
    const phase = frame * cycleSeconds / frameCount;   // seaTime 與 phase 同步，seaTime 取循環內的秒數即可
    const { shiftX, shiftY, burst } = shipMotion(phase, layout.width, false);
    const wake = { edgePoints: wakeEdgePoints(layout, shiftX, shiftY), opacity: 1, burst };
    ocean.draw(phase, layout, wake, 1, 1);
    frontFoam.draw(phase, layout, wake, 1, 1);

    // 只有浪花的版本：用來找出浪邊緣的字格
    sourceContext.setTransform(1, 0, 0, 1, 0, 0);
    sourceContext.fillStyle = '#fafbfc';
    sourceContext.fillRect(0, 0, source.width, source.height);
    copyLayer(oceanCanvas);
    copyLayer(frontCanvas);
    const foamLight = readLight();

    // 完整版本：海面灰白沫 → 彩色船 → 船前白沫
    sourceContext.fillRect(0, 0, source.width, source.height);
    copyLayer(oceanCanvas);
    sourceContext.save();
    sourceContext.setTransform(scaleX, 0, 0, scaleY, -layout.left * scaleX, -layout.top * scaleY);
    sourceContext.clip(waterlineClip(layout.left, layout.top, layout.width, layout.height, shiftX, shiftY, 1));
    sourceContext.drawImage(picture, layout.left + shiftX, layout.top + shiftY, layout.width, layout.height);
    sourceContext.restore();
    copyLayer(frontCanvas);
    const light = readLight();

    // 船身剪影：畫出彩色船（同樣的位移與水線裁切），縮成字格後有任何一點透明度就算船身
    hullContext.setTransform(1, 0, 0, 1, 0, 0);
    hullContext.clearRect(0, 0, hullCanvas.width, hullCanvas.height);
    hullContext.setTransform(scaleX, 0, 0, scaleY, -layout.left * scaleX, -layout.top * scaleY);
    hullContext.save();
    hullContext.clip(waterlineClip(layout.left, layout.top, layout.width, layout.height, shiftX, shiftY, 1));
    hullContext.drawImage(picture, layout.left + shiftX, layout.top + shiftY, layout.width, layout.height);
    hullContext.restore();
    hullSmallContext.clearRect(0, 0, hullSmall.width, hullSmall.height);
    hullSmallContext.imageSmoothingQuality = 'high';
    hullSmallContext.drawImage(hullCanvas, 0, 0, hullSmall.width, hullSmall.height);
    const hullPixels = hullSmallContext.getImageData(0, 0, hullSmall.width, hullSmall.height).data;

    const columns = grid.columns;
    const rows = grid.rows;
    const lines = [];
    for (let row = 0; row < rows; row++) {
      let line = '';
      for (let column = 0; column < columns; column++) {
        const cell = row * columns + column;
        let glyph = glyphForLight(light[cell]);
        // 海浪的單點閃爍：浪花附近的空白海面隨機冒出小點，離浪花越遠機率越低，每一張的位置都不同
        // 只放在海面：船身剪影有任何一點覆蓋的字格不放
        const onHull = hullPixels[cell * 4 + 3] > 8;
        if (glyph === ' ' && !onHull) {
          const distance = foamDistance(foamLight, column, row, columns, rows);
          if (distance <= sparkleReach) {
            const chance = distance === 0 ? 0.5 : sparkleChance * Math.exp(-(distance - 1) / 2.5);
            if (hashCell(cell, frame) < chance) {
              glyph = sparkleGlyphs[Math.floor(hashCell(cell, frame + 1000) * sparkleGlyphs.length)];
            }
          }
        }
        line += glyph;
      }
      lines.push(line);
    }
    frames.push(lines.join('\n'));
  }
  return { columns: grid.columns, rows: grid.rows, framesPerSecond, cycleSeconds, frames };
}

record().then(result => {
  document.getElementById('result').textContent = JSON.stringify(result);
  document.title = 'done';
}).catch(error => {
  document.getElementById('result').textContent = `ERROR: ${error.message}`;
  document.title = 'error';
});
