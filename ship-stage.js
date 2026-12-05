import { loadImage, loadAsciiGrid, fitLayout, drawAscii, glyphForLight, hashCell, sparkleGlyphs, pickSparkleCells } from './ship-demo-ascii.js';
import { createWater } from './ship-demo-water.js';
import { cycleSeconds, clamp, smooth, waterlineClip, shipMotion, wakeEdgePoints } from './ship-demo-motion.js';
import { createOcean } from './ship-demo-ocean.js';

/**
 * 建立船舶舞台：WebGL 海面、彩色船、白色格線滑入、即時 ASCII 船。
 * 轉場由外部驅動：setProgress() 直接設定進度（捲動連動用），goTo() 則用動畫走到指定進度（滾輪逐格用）
 * @param {HTMLElement} scene 內含 .SLABShip_Ocean、.SLABShip_Stage、.SLABShip_Front 三個畫布的容器
 * @param {{onFrame?: Function, onReady?: Function, onError?: Function, shipPlacement?: Function}} [options] onFrame 每畫一幀呼叫一次；onReady 在圖片載入完成、第一幀排入畫面時呼叫；onError 在圖片載入失敗時呼叫；shipPlacement(width, height) 回傳 {scale, centerX}：船的縮放與水平中心（佔寬度的比例）
 * @returns {{setProgress: Function, goTo: Function, getTarget: Function, setPaused: Function, destroy: Function}} 舞台控制物件
 */
export function createShipStage(scene, options = {}) {
  const stage = scene.querySelector('.SLABShip_Stage');
  const oceanCanvas = scene.querySelector('.SLABShip_Ocean');
  const frontCanvas = scene.querySelector('.SLABShip_Front');
  const ocean = createOcean(oceanCanvas);   // 不支援 WebGL2 時為 null，退回 2D 海面
  const frontFoam = ocean ? createOcean(frontCanvas, true) : null;   // 船前白沫圖層，蓋住水線切邊
  const context = stage.getContext('2d');
  const asciiLayer = document.createElement('canvas');
  const asciiContext = asciiLayer.getContext('2d');
  // 即時 ASCII：把「彩色船＋浪花（畫成中灰色）」每隔一小段時間縮成字格，逐格換成字元
  const liveSource = document.createElement('canvas');
  const liveSourceContext = liveSource.getContext('2d');
  const liveSmall = document.createElement('canvas');
  const liveSmallContext = liveSmall.getContext('2d', { willReadFrequently: true });
  const liveIntervalMs = 83;   // 約 12 fps，字元重畫很吃效能，不必每幀都更新
  let asciiFit;
  let asciiIsLive = false;
  let lastLiveTime = -Infinity;
  let sparkleCells = null;   // 固定的閃爍點（格子編號）；尺寸改變後作廢，下次取樣前重新挑
  const sparkleSteps = 8;   // 挑閃爍點時要疊幾個時間點的浪花
  const sparkleTickSeconds = 0.25;   // 閃爍點的字元每隔幾秒換一次
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // 手機版（窄螢幕＋觸控）：為了效能只放靜態畫面，船、浪花、海面都不持續動，也不做即時 ASCII，
  // 只有滾動換分鏡的那一段滑入動畫會播。桌機與平板仍是完整動畫
  const liteQuery = window.matchMedia('(max-width: 767px) and (pointer: coarse)');
  const isStill = () => reducedMotion.matches || liteQuery.matches;
  const shipUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R.png');
  const asciiUrl = import.meta.env.BASE_URL + encodeURI('assets/hero/藍紅船身彩色貨櫃船-2R-ascii.txt');
  const seaUrl = import.meta.env.BASE_URL + 'assets/hero/fleet-voyage.jpg';
  const transitionMs = 1200;   // 每一個 scroll tick（一步）的動畫時間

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
  let paused = false;

  function drawFrame(progress) {
    if (!water) return;
    // progress 0 到 2：0→1 海面變全透明（浪花留著、跟著船）；1→2 ASCII 畫面從下緣往上滑入（slideInUp），蓋住彩色船與浪花
    const seaOut = smooth(progress);
    const shipOut = smooth(progress - 1);

    // 船身位移與落水狀態（海面的尾流也要用，所以先算）
    const hasLayout = Boolean(layout);
    const shipWidth = hasLayout ? layout.width : 0;
    const shipHeight = hasLayout ? layout.height : 0;
    const { shiftX, shiftY, burst } = shipMotion(phase, shipWidth, isStill());   // 三個分鏡船都持續輕輕浮動；ASCII 船用同一組位移，才會和彩色船對齊
    const wakeOpacity = 1;
    // 第二步像 slideInUp：ASCII 畫面從下緣往上滑入，蓋住彩色船與浪花（分界線以下是 ASCII）
    const wipeY = height * (1 - shipOut);

    const oceanReady = ocean && !ocean.isLost();   // WebGL 掉了就退回 2D 海面
    // 第一步白色背景在著色器裡從下往上蓋住海面（浪花留著）；第二步分界線以下的浪花圖層也被 ASCII 蓋掉
    for (const canvas of [oceanCanvas, frontCanvas]) {
      canvas.style.clipPath = `inset(0 0 ${height - wipeY}px 0)`;
    }
    if (oceanReady) {
      context.clearRect(0, 0, width, height);
      {
        // 近側船舷線：船首跟著船身位移，船尾端留在水裡
        const edgePoints = hasLayout ? wakeEdgePoints(layout, shiftX, shiftY) : null;
        const wake = hasLayout ? { edgePoints, opacity: wakeOpacity, burst } : null;
        // ASCII 階段（分界線以下看得到字元）：先用「灰白沫」版本畫一次取樣，再畫回一般版本
        const now = performance.now();
        if (hasLayout && frontFoam && shipOut > 0 && !isStill() && now - lastLiveTime >= liveIntervalMs) {
          lastLiveTime = now;
          renderLiveAscii(wake, shiftX, shiftY);
        }
        if (shipOut < 1 || !hasLayout) {
          ocean.draw(seaTime, layout, wake, seaOut);
          if (frontFoam) frontFoam.draw(seaTime, layout, wake, seaOut);
        }
      }
    } else {
      if (frontFoam) frontFoam.draw(seaTime, null, null);   // 清掉船前白沫圖層
      water.drawSea(context, width, height, seaTime);
    }
    if (!oceanReady && seaOut > 0) {
      // 2D 退路沒有獨立的海面畫布：像 WebGL 版一樣，白色格線背景從下緣往上滑入蓋住海面
      const coverTop = height * (1 - seaOut);
      context.fillStyle = '#fafbfc';
      context.fillRect(0, coverTop, width, height - coverTop);
      context.fillStyle = '#e3e8ed';   // 與 ship-demo.scss 的 $grid-line、$grid-pitch 相同
      for (let lineX = 0; lineX < width; lineX += 48) context.fillRect(lineX, coverTop, 1, height - coverTop);
      for (let lineY = Math.ceil(coverTop / 48) * 48; lineY < height; lineY += 48) context.fillRect(0, lineY, width, 1);
    }
    if (!hasLayout) return;
    if (asciiIsLive && (!oceanReady || isStill())) drawStaticAscii();   // 退路：沒有即時取樣時回到定案的靜態 ASCII

    const { left, top } = layout;

    // 彩色船只畫在分界線以上；ASCII 船跟彩色船同樣位移，只畫在分界線以下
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
      // 靜態版用與彩色船同樣的位移；即時版位移已畫進字元裡
      context.drawImage(asciiLayer, left + (asciiIsLive ? 0 : shiftX), top + (asciiIsLive ? 0 : shiftY), shipWidth, shipHeight);
      context.restore();
    }
    // 浪花畫在船的前面，蓋住被水線切掉的船底邊緣
    // WebGL 尾流已經畫在海面層；只有退回 2D 海面時才用舊的 2D 浪花
    if (!oceanReady && shipOut < 1) {
      // 只畫在彩色船那一側（分界線以上），不能蓋到分界線以下的 ASCII 船
      context.save();
      context.beginPath();
      context.rect(0, 0, width, wipeY);
      context.clip();
      water.drawWake(context, layout, phase, cycleSeconds, shiftX, shiftY, wakeOpacity, burst);
      context.restore();
    }
  }

  function drawStaticAscii() {
    asciiContext.clearRect(0, 0, asciiLayer.width, asciiLayer.height);
    drawAscii(asciiContext, grid, asciiFit);
    asciiIsLive = false;
  }

  /**
   * 即時 ASCII：把「海面層（只有灰白沫）→ 彩色船 → 船前白沫層」疊在一張小圖上，
   * 縮成「欄 × 列」，每格依亮度換成字元。小圖與船圖同一個範圍，字格才會對齊；
   * 船身位移已經畫進小圖，所以即時版的 ASCII 層不必再位移
   * @param {object} wake 尾流資料
   * @param {number} shiftX 船身左右位移
   * @param {number} shiftY 船身上下位移
   */
  function renderLiveAscii(wake, shiftX, shiftY) {
    if (!sparkleCells) sparkleCells = findSparkleCells();
    composeLiveSource(seaTime, wake, shiftX, shiftY, true);
    const light = readLiveLight();
    // 逐格換成字元；固定的閃爍點只出現在空白的海面格，字元每隔一小段時間換一個
    const tick = Math.floor(seaTime / sparkleTickSeconds);
    const glyphs = Array.from(light, value => glyphForLight(value));
    for (const cell of sparkleCells) {
      if (glyphs[cell] === ' ' && light[cell] > 0.93) glyphs[cell] = sparkleGlyphs[Math.floor(hashCell(cell, tick + 1000) * sparkleGlyphs.length)];
    }
    const lines = [];
    for (let row = 0; row < liveSmall.height; row++) lines.push(glyphs.slice(row * liveSmall.width, (row + 1) * liveSmall.width).join(''));
    asciiContext.clearRect(0, 0, asciiLayer.width, asciiLayer.height);
    drawAscii(asciiContext, { columns: liveSmall.width, rows: liveSmall.height, lines }, asciiFit);
    asciiIsLive = true;
  }

  /**
   * 把「海面層（灰白沫）→ 彩色船 → 船前白沫層」疊在取樣小圖上；withShip = false 時只疊浪花
   * 取樣小圖的長寬比與字格相同（9:16），和船圖不同，橫向與縱向要分開算縮放
   */
  function composeLiveSource(time, wake, shiftX, shiftY, withShip) {
    const scaleX = liveSource.width / layout.width;
    const scaleY = liveSource.height / layout.height;
    liveSourceContext.setTransform(1, 0, 0, 1, 0, 0);
    liveSourceContext.fillStyle = '#fafbfc';
    liveSourceContext.fillRect(0, 0, liveSource.width, liveSource.height);
    const copyLayer = canvas => {
      const ratio = canvas.width / width;
      liveSourceContext.drawImage(canvas, layout.left * ratio, layout.top * ratio, layout.width * ratio, layout.height * ratio,
        0, 0, liveSource.width, liveSource.height);
    };
    ocean.draw(time, layout, wake, 1, 1);
    copyLayer(oceanCanvas);
    if (withShip) {
      liveSourceContext.save();
      liveSourceContext.setTransform(scaleX, 0, 0, scaleY, -layout.left * scaleX, -layout.top * scaleY);
      liveSourceContext.clip(waterlineClip(layout.left, layout.top, layout.width, layout.height, shiftX, shiftY, 1));
      liveSourceContext.drawImage(picture, layout.left + shiftX, layout.top + shiftY, layout.width, layout.height);
      liveSourceContext.restore();
    }
    frontFoam.draw(time, layout, wake, 1, 1);
    copyLayer(frontCanvas);
  }

  function readLiveLight() {
    liveSmallContext.imageSmoothingQuality = 'high';
    liveSmallContext.drawImage(liveSource, 0, 0, liveSmall.width, liveSmall.height);
    const pixels = liveSmallContext.getImageData(0, 0, liveSmall.width, liveSmall.height).data;
    const light = new Float32Array(liveSmall.width * liveSmall.height);
    for (let cell = 0; cell < light.length; cell++) {
      const offset = cell * 4;
      light[cell] = (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) / 255;
    }
    return light;
  }

  /**
   * 挑出固定的閃爍點：把一個循環裡幾個時間點的浪花疊起來，取浪花出現過的位置，
   * 再避開船身（船不位移時所佔的字格），只在海面上挑
   * @returns {number[]} 格子編號
   */
  function findSparkleCells() {
    const foamEver = new Float32Array(liveSmall.width * liveSmall.height).fill(1);
    for (let step = 0; step < sparkleSteps; step++) collectFoamStep(step, foamEver);
    return finishSparkleCells(foamEver);
  }

  /** 疊其中一個時間點的浪花（單獨一步，方便在背景分散到不同的影格去做） */
  function collectFoamStep(step, foamEver) {
    const time = step * cycleSeconds / sparkleSteps;
    const wake = { edgePoints: wakeEdgePoints(layout, 0, 0), opacity: 1, burst: shipMotion(time, layout.width, false).burst };
    composeLiveSource(time, wake, 0, 0, false);
    const light = readLiveLight();
    for (let cell = 0; cell < foamEver.length; cell++) foamEver[cell] = Math.min(foamEver[cell], light[cell]);
  }

  /** 疊完浪花之後：算出船身剪影，再挑出固定的閃爍點 */
  function finishSparkleCells(foamEver) {
    const cellCount = foamEver.length;
    // 船身剪影：沒有位移的彩色船縮成字格，有任何一點覆蓋就算船身
    const scaleX = liveSource.width / layout.width;
    const scaleY = liveSource.height / layout.height;
    liveSourceContext.setTransform(1, 0, 0, 1, 0, 0);
    liveSourceContext.clearRect(0, 0, liveSource.width, liveSource.height);
    liveSourceContext.setTransform(scaleX, 0, 0, scaleY, -layout.left * scaleX, -layout.top * scaleY);
    liveSourceContext.save();
    liveSourceContext.clip(waterlineClip(layout.left, layout.top, layout.width, layout.height, 0, 0, 1));
    liveSourceContext.drawImage(picture, layout.left, layout.top, layout.width, layout.height);
    liveSourceContext.restore();
    liveSmallContext.clearRect(0, 0, liveSmall.width, liveSmall.height);
    liveSmallContext.drawImage(liveSource, 0, 0, liveSmall.width, liveSmall.height);
    const alpha = liveSmallContext.getImageData(0, 0, liveSmall.width, liveSmall.height).data;
    const onHull = new Uint8Array(cellCount);
    for (let cell = 0; cell < cellCount; cell++) onHull[cell] = alpha[cell * 4 + 3] > 8 ? 1 : 0;
    return pickSparkleCells(foamEver, onHull, liveSmall.width, liveSmall.height);
  }

  /**
   * 事先在背景挑好閃爍點，不要等到第一次畫即時 ASCII 才算（那一幀要多畫 8 次浪花，會明顯卡一下）
   * 每一小步各自排在不同的時間點，不集中在同一幀；中途縮放視窗就整批作廢
   */
  let sparkleTimer;
  let sparkleGeneration = 0;
  function scheduleSparkleCells() {
    clearTimeout(sparkleTimer);
    const generation = ++sparkleGeneration;
    let foamEver;   // 第一步才配置：呼叫時取樣小圖的尺寸可能還沒定好
    const run = step => {
      if (generation !== sparkleGeneration || sparkleCells || !layout || !picture || !ocean || ocean.isLost() || !frontFoam || isStill()) return;
      if (step < sparkleSteps) {
        if (!foamEver) foamEver = new Float32Array(liveSmall.width * liveSmall.height).fill(1);
        collectFoamStep(step, foamEver);
        sparkleTimer = setTimeout(() => run(step + 1), 120);
      } else {
        sparkleCells = finishSparkleCells(foamEver);
      }
    };
    sparkleTimer = setTimeout(() => run(0), 800);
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
      // 船的位置：預設置中；首頁在寬螢幕把船縮小並移到右邊，左邊留給文字
      const placement = options.shipPlacement ? options.shipPlacement(width, height) : { scale: 1, centerX: 0.5 };
      const fit = fitLayout(grid, width * 0.72 * placement.scale, height * 0.79 * placement.scale);
      const shipWidth = fit.cellWidth * grid.columns;
      const shipHeight = fit.cellHeight * grid.rows;
      layout = { left: width * placement.centerX - shipWidth / 2, top: (height - shipHeight) / 2, width: shipWidth, height: shipHeight };
      asciiLayer.width = Math.max(1, Math.round(shipWidth * pixelRatio));
      asciiLayer.height = Math.max(1, Math.round(shipHeight * pixelRatio));
      asciiContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      asciiFit = { ...fit, left: 0, top: 0 };
      sparkleCells = null;
      scheduleSparkleCells();
      drawStaticAscii();
      liveSource.width = grid.columns * 4;
      liveSource.height = grid.rows * 4;
      liveSmall.width = grid.columns;
      liveSmall.height = grid.rows;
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
        if (!isStill()) {   // 三個分鏡都持續播放（海面透明、ASCII 階段船仍輕輕浮動）；手機版時間不前進，畫面是靜態的
          phase = (phase + elapsed / 1000) % cycleSeconds;
          seaTime += elapsed / 1000;
        }
        progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
      }
    }
    const playing = picture && !paused && !reducedMotion.matches && (!isStill() || progress !== target);   // 手機版只有換分鏡的過程才需要持續畫
    previousTime = playing ? time : undefined;
    if (options.onFrame) options.onFrame({ progress, target, settled: progress === target });
    drawFrame(progress);
    if (playing) requestFrame();
  }

  function requestFrame() {
    if (paused) return;
    if (frameId === undefined) frameId = requestAnimationFrame(animate);
  }


  const onResize = () => resizeStage();
  const onVisibility = () => { previousTime = undefined; };
  window.addEventListener('resize', onResize);
  reducedMotion.addEventListener('change', requestFrame);
  liteQuery.addEventListener('change', requestFrame);
  document.addEventListener('visibilitychange', onVisibility);
  resizeStage();

  Promise.all([loadImage(shipUrl), loadAsciiGrid(asciiUrl), loadImage(seaUrl)]).then(([image, artwork, seaImage]) => {
    picture = image;
    grid = artwork;
    water = createWater(seaImage);
    resizeStage();
    if (options.onReady) options.onReady();
  }).catch(error => {
    console.error('Ship stage could not load its artwork.', error);
    if (options.onError) options.onError(error);
  });

  return {
    /** 直接設定進度（0 到 2），不做緩動 */
    setProgress(value) {
      progress = target = Math.max(0, Math.min(2, value));
      requestFrame();
    },
    /** 用動畫走到指定進度（0 到 2） */
    goTo(value) {
      target = Math.max(0, Math.min(2, value));
      requestFrame();
    },
    getTarget: () => target,
    /** 舞台被其他內容完全蓋住時暫停，省下 GPU 與 CPU */
    setPaused(value) {
      if (paused === value) return;
      paused = value;
      previousTime = undefined;
      if (!paused) requestFrame();
    },
    destroy() {
      paused = true;
      clearTimeout(sparkleTimer);
      sparkleGeneration++;
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
      reducedMotion.removeEventListener('change', requestFrame);
      liteQuery.removeEventListener('change', requestFrame);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
