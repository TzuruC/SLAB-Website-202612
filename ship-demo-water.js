// 擬真海面、貼舷浪花與落水水花（Canvas 2D）
// 海面用 fleet-voyage.jpg 左側的真實海面照片；浪花與水花用柔邊氣泡貼圖疊出泡沫質感

const clamp = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const limited = clamp(value);
  return limited * limited * (3 - 2 * limited);
};

/**
 * 固定種子的雜訊：同樣的輸入一定得到同樣的值，泡沫位置才不會每幀亂跳
 * @param {number} first 第一個輸入值
 * @param {number} second 第二個輸入值
 * @returns {number} 0 到 1 之間的數字
 */
function hashNumber(first, second) {
  let value = (first * 374761393 + second * 668265263) | 0;
  value = (value ^ (value >>> 13)) * 1274126177 | 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/**
 * 浪花中心線上的一點，座標以船圖的寬高為 1（與船圖同一個座標系）
 * @param {number} progress 沿路徑的位置，0 是船首，1 是路徑盡頭
 * @param {boolean} isTail 是否為船尾浪（否則為船首貼舷浪）
 * @param {number} offset 垂直於路徑方向的偏移
 * @param {number} driftX 船身左右位移（以船圖寬為 1）
 * @param {number} driftY 船身上下位移（以船圖高為 1）
 * @returns {number[]} [x, y]
 */
export function wakePoint(progress, isTail, offset, driftX, driftY) {
  if (isTail) {
    return [0.985 + 0.38 * progress + offset * 0.62, 0.40 - 0.28 * progress + offset];
  }
  const follow = 1 - progress;
  return [0.115 + 0.87 * progress + offset * 0.55 + driftX * follow,
    1.003 - 0.23 * progress - 0.37 * progress * progress + offset + driftY * follow];
}

/**
 * 建立不規則的泡沫團貼圖：一團大小不一的柔邊氣泡，做幾種變化，疊起來才不會看到重複的圓點
 * @returns {HTMLCanvasElement[]} 四張貼圖
 */
function buildFoamSprites() {
  const size = 64;
  return Array.from({ length: 4 }, (_, variant) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const spriteContext = canvas.getContext('2d');
    for (let bubble = 0; bubble < 16; bubble++) {
      const reach = (size / 2 - 10) * Math.sqrt(hashNumber(bubble, variant + 20));
      const angle = hashNumber(bubble, variant + 40) * Math.PI * 2;
      const centerX = size / 2 + Math.cos(angle) * reach;
      const centerY = size / 2 + Math.sin(angle) * reach;
      const radius = 3 + hashNumber(bubble, variant + 60) * 9;
      const gradient = spriteContext.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
      gradient.addColorStop(0.5, 'rgba(238,250,252,0.5)');
      gradient.addColorStop(1, 'rgba(225,244,248,0)');
      spriteContext.fillStyle = gradient;
      spriteContext.fillRect(centerX - radius, centerY - radius, radius * 2, radius * 2);
    }
    return canvas;
  });
}

const boundStreaks = Array.from({ length: 1500 }, (_, index) => ({
  phase: (index * 0.61803398875) % 1,
  offset: (index * 0.41421356237) % 1 - 0.5,
  size: 0.008 + (index % 7) * 0.004,
  tail: index % 4 === 0,
  variant: index % 4,
}));

export function createWater(seaPicture) {
  const foamSprites = buildFoamSprites();
  // 只取左側純海面的範圍，避免把照片裡的船切進來
  const crop = { x: 0, y: 0, width: 580, height: 1000 };
  let tileWidth = 1;
  let tileHeight = 1;

  function resize(stageWidth, stageHeight) {
    // 一塊海面貼圖至少要蓋住舞台高度；寬度用鏡射連接，接縫看不出來
    const scale = Math.max(stageHeight / crop.height, 1.05);
    tileWidth = crop.width * scale;
    tileHeight = crop.height * scale;
  }

  function drawSeaLayer(context, stageWidth, stageHeight, shiftX, shiftY, opacity) {
    context.save();
    context.globalAlpha = opacity;
    const period = tileWidth * 2;
    const wrappedShift = ((shiftX % period) + period) % period;
    const firstIndex = Math.floor(wrappedShift / tileWidth);          // 第一塊是第幾塊（決定要不要鏡射）
    const startX = -(wrappedShift - firstIndex * tileWidth);
    const startY = -(((shiftY % tileHeight) + tileHeight) % tileHeight);
    for (let tileX = startX, index = firstIndex; tileX < stageWidth; tileX += tileWidth, index++) {
      for (let tileY = startY; tileY < stageHeight; tileY += tileHeight) {
        context.save();
        // 每隔一塊水平鏡射，左右邊緣的海面就能無縫相接
        if (index % 2 === 1) {
          context.translate(tileX + tileWidth, tileY);
          context.scale(-1, 1);
        } else {
          context.translate(tileX, tileY);
        }
        context.drawImage(seaPicture, crop.x, crop.y, crop.width, crop.height, 0, 0, tileWidth + 1, tileHeight + 1);
        context.restore();
      }
    }
    context.restore();
  }

  /**
   * 畫海面照片（WebGL 不可用時的退路）。兩層海面往右上方以不同速度漂移，產生水流的視差
   * @param {CanvasRenderingContext2D} context 畫布
   * @param {number} stageWidth 舞台寬
   * @param {number} stageHeight 舞台高
   * @param {number} seaTime 秒，單調增加
   */
  function drawSea(context, stageWidth, stageHeight, seaTime) {
    context.fillStyle = '#0d2e40';
    context.fillRect(0, 0, stageWidth, stageHeight);
    drawSeaLayer(context, stageWidth, stageHeight, -seaTime * 14, seaTime * 6, 1);
    drawSeaLayer(context, stageWidth, stageHeight, -seaTime * 29 + tileWidth * 0.5, seaTime * 12 + tileHeight * 0.37, 0.35);
  }

  /**
   * 畫貼舷浪花與船尾尾流
   * @param {number} burst 0 到 1，落水瞬間浪花變寬變濃
   */
  function drawWake(context, layout, phase, cycleSeconds, driftX, driftY, opacity, burst) {
    const { left, top, width: shipWidth, height: shipHeight } = layout;
    context.save();
    context.translate(left, top);
    const relativeDriftX = driftX / shipWidth;
    const relativeDriftY = driftY / shipHeight;
    context.lineCap = 'round';
    const widen = 1 + 0.1 * burst;
    // 船體極大，像浮標一樣只在船舷水線邊有白沫，不畫拖長的船尾尾流
    // 底層：沿船側連續的半透明白沫帶
    for (const isTail of [false]) {
      const [startX, startY] = wakePoint(0, isTail, 0, relativeDriftX, relativeDriftY);
      const [endX, endY] = wakePoint(1, isTail, 0, relativeDriftX, relativeDriftY);
      const wash = context.createLinearGradient(startX * shipWidth, startY * shipHeight, endX * shipWidth, endY * shipHeight);
      wash.addColorStop(0, isTail ? 'rgba(207,233,233,0.41)' : 'rgba(222,244,244,0.72)');
      wash.addColorStop(0.55, isTail ? 'rgba(207,233,233,0.17)' : 'rgba(222,244,244,0.5)');
      wash.addColorStop(1, isTail ? 'rgba(207,233,233,0)' : 'rgba(222,244,244,0.2)');
      context.strokeStyle = wash;
      for (let layer = 0; layer < 5; layer++) {
        context.globalAlpha = opacity * (layer === 4 ? 0.28 : 0.1);
        context.lineWidth = shipWidth * (0.04 - layer * 0.007) * (isTail ? 0.72 : 1) * widen;
        context.beginPath();
        for (let point = 0; point <= 32; point++) {
          const progress = point / 32;
          const ripple = Math.sin(22 * progress - (phase / cycleSeconds) * Math.PI * 8 + layer) * 0.003 * Math.sin(Math.PI * progress);
          const [pointX, pointY] = wakePoint(progress, isTail, ripple + (isTail ? 0 : 0.009), relativeDriftX, relativeDriftY);
          if (point === 0) context.moveTo(pointX * shipWidth, pointY * shipHeight);
          else context.lineTo(pointX * shipWidth, pointY * shipHeight);
        }
        context.stroke();
      }
    }
    // 上層：大量柔邊氣泡沿路徑往後流；船首浪每循環 2 圈、船尾浪 1 圈，接點無縫
    const loops = (phase / cycleSeconds);
    for (const streak of boundStreaks) {
      if (streak.tail) continue;
      const progress = (streak.phase + loops * (streak.tail ? 1 : 2)) % 1;
      const spread = streak.offset * (streak.tail ? 0.045 + 0.13 * progress : 0.036 + 0.029 * progress) * widen;
      const [pointX, pointY] = wakePoint(progress, streak.tail, spread, relativeDriftX, relativeDriftY);
      const envelope = smooth(progress / 0.12) * smooth((1 - progress) / 0.28);
      const size = shipWidth * streak.size * (1 + progress * (streak.tail ? 1.8 : 0.8));
      context.globalAlpha = opacity * envelope * (streak.tail ? 0.35 : 0.6);
      context.drawImage(foamSprites[streak.variant], pointX * shipWidth - size / 2, pointY * shipHeight - size / 2, size, size);
    }
    context.restore();
  }

  return { resize, drawSea, drawWake };
}
