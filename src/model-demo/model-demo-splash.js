import { BufferAttribute, BufferGeometry, Color, MathUtils, Points, ShaderMaterial, Vector3 } from 'three';

// 船身兩側的水花：一次畫完全部粒子（一個 Points、一次 draw call），粒子數量固定，不會越跑越多
// 每顆水花是「蕾絲狀泡沫」的小圓點：大小、濃度、顏色、旋轉都不一樣，飛行時有空氣阻力與左右亂流

const maxParticles = 160;         // 同時最多幾顆水花（粒子池大小）
const particlesPerSecond = 80;    // 每秒噴出幾顆
const foamTint = '#ffffff';       // 泡沫顏色（最亮）
const waterTint = '#9cc3d6';      // 泡沫的暗部顏色：頁面背景接近白色，所以每顆要有深淺差，才看得見
const peakAlphaRange = { min: 0.45, max: 0.95 };  // 每顆最濃時的不透明度
const lifetimeRange = { min: 0.6, max: 1.3 };     // 每顆水花存活幾秒
const sideSpeedRange = { min: 0.15, max: 0.7 };   // 往船身外側噴出的速度（世界單位／秒）
const upSpeedRange = { min: 0.5, max: 1.3 };      // 往上噴的速度
const backSpeedRange = { min: -0.2, max: 0.3 };   // 前後方向的速度（正數往船頭、負數往船尾）
const gravity = 2.2;                              // 往下拉的力
const drag = 1.6;                                 // 空氣阻力：數字越大，水平速度衰減得越快
const turbulenceStrength = 0.35;                  // 亂流的力道：水珠不會走直線（只沿著船舷的切線方向擺動，不會往船身裡鑽）
const sizeRange = { min: 0.05, max: 0.2 };        // 水花從出生到消失，大小（世界單位）從 min 長到 max
const sizeVariation = { min: 0.5, max: 1.8 };     // 每顆再乘上這個隨機倍率：大顆小顆混在一起
const bowBias = 1.6;                              // 大於 1：越多水花集中在船頭附近（船頭破浪最明顯）

const vertexShader = `
  attribute float size;
  attribute float alpha;
  attribute float seed;
  uniform float pixelScale;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vAlpha = alpha;
    vSeed = seed;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * pixelScale / -viewPosition.z;
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const fragmentShader = `
  uniform vec3 foamColor;
  uniform vec3 waterColor;
  varying float vAlpha;
  varying float vSeed;

  float hash(vec2 point) {
    point = fract(point * vec2(123.34, 456.21));
    point += dot(point, point + 45.32);
    return fract(point.x * point.y);
  }
  float valueNoise(vec2 point) {
    vec2 cell = floor(point);
    vec2 local = fract(point);
    vec2 blend = local * local * (3.0 - 2.0 * local);
    return mix(
      mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), blend.x),
      blend.y);
  }

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    // 每顆的泡沫紋路都轉不同角度、取不同位置，看起來才不會是同一張貼圖複製貼上
    float angle = vSeed * 6.2832;
    mat2 turn = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
    vec2 rotated = turn * centered;
    float radius = length(centered) * 2.0;

    // 蕾絲狀：兩層脊狀雜訊，把圓點的邊緣撕成不規則的泡沫團
    float laceA = 1.0 - abs(2.0 * valueNoise(rotated * 5.0 + vSeed * 31.0) - 1.0);
    float laceB = 1.0 - abs(2.0 * valueNoise(rotated * 11.0 + vSeed * 17.0) - 1.0);
    float lace = laceA * 0.65 + laceB * 0.35;
    float body = 1.0 - smoothstep(0.3, 1.0, radius + (0.55 - lace) * 0.7);

    // 泡沫的亮處是白色、暗處帶一點水色，每顆的亮暗比例也不同
    float brightness = clamp(lace * (0.7 + 0.6 * vSeed), 0.0, 1.0);
    vec3 color = mix(waterColor, foamColor, brightness);
    float alpha = vAlpha * body;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

/**
 * 在船身兩側持續噴出水花
 * @param {object} options
 * @param {import('three').Scene} options.scene 要加進去的場景
 * @param {import('three').Object3D} options.pivot 船的轉動軸心：水花從它的座標系裡的船身兩側出生，之後在世界座標裡自己飛
 * @param {import('three').WebGLRenderer} options.renderer 用來換算粒子的畫面大小
 * @param {import('three').PerspectiveCamera} options.camera 用來換算粒子的畫面大小
 * @param {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}, waterY: number}} options.hull 水線輪廓（measureWaterline 的結果）加上水面高度 waterY
 * @returns {{update: function(number, boolean): void}} update(經過秒數, 是否減少動態)：每一幀呼叫一次
 */
export function createSplash({ scene, pivot, renderer, camera, hull }) {
  const positions = new Float32Array(maxParticles * 3);
  const velocities = new Float32Array(maxParticles * 3);
  const ages = new Float32Array(maxParticles).fill(Infinity);   // 一開始都是「已經消失」，等著被重新使用
  const lifetimes = new Float32Array(maxParticles).fill(1);
  const floors = new Float32Array(maxParticles);                // 掉到這個高度以下就消失（回到水面）
  const seeds = new Float32Array(maxParticles);                 // 0 ~ 1：每顆固定的隨機值（紋路、亮暗、亂流相位）
  const sizeScales = new Float32Array(maxParticles).fill(1);    // 每顆的大小倍率
  const peakAlphas = new Float32Array(maxParticles).fill(1);    // 每顆最濃時的不透明度
  const tangents = new Float32Array(maxParticles * 2);          // 每顆的亂流方向（世界座標 x、z）：沿著船舷的切線，也就是船自己的前後方向
  const sizes = new Float32Array(maxParticles);
  const alphas = new Float32Array(maxParticles);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('size', new BufferAttribute(sizes, 1));
  geometry.setAttribute('alpha', new BufferAttribute(alphas, 1));
  geometry.setAttribute('seed', new BufferAttribute(seeds, 1));

  const material = new ShaderMaterial({
    uniforms: {
      foamColor: { value: new Color(foamTint) },
      waterColor: { value: new Color(waterTint) },
      pixelScale: { value: 1 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;   // 粒子的範圍一直在變，不要讓它被誤判成在畫面外
  points.renderOrder = 2;         // 最後畫，疊在白沫帶上面
  scene.add(points);

  let nextSlot = 0;
  let emitCarry = 0;   // 每幀噴出的顆數不一定是整數，剩下的小數留到下一幀

  const spawnPoint = new Vector3();
  const launchDirection = new Vector3();   // 噴出的水平方向（船自己的左右＋前後，轉成世界座標）
  const tangentDirection = new Vector3();  // 船自己的前後方向（轉成世界座標）
  const segmentCount = hull.halfWidths.left.length - 1;

  function randomBetween(range) {
    return MathUtils.randFloat(range.min, range.max);
  }

  /** 在船身某一側、沿水線輪廓隨機的位置噴出一顆水花 */
  function spawn() {
    const slot = nextSlot;
    nextSlot = (nextSlot + 1) % maxParticles;

    const side = Math.random() < 0.5 ? -1 : 1;
    // 越靠近船頭（fromBow 接近 0）機率越高
    const fromBow = Math.random() ** bowBias;
    const widths = side < 0 ? hull.halfWidths.left : hull.halfWidths.right;
    const halfWidth = widths[Math.round(fromBow * segmentCount)];
    spawnPoint.set(side * halfWidth, hull.waterY, hull.bowZ + (hull.sternZ - hull.bowZ) * fromBow);
    pivot.localToWorld(spawnPoint);

    // 往外的方向要用「船自己的」左右方向：船轉了角度之後，世界座標的 x 軸不再垂直於船舷，直接用會讓一側的水花往船身裡鑽
    launchDirection.set(side * randomBetween(sideSpeedRange), 0, randomBetween(backSpeedRange)).applyQuaternion(pivot.quaternion);
    tangentDirection.set(0, 0, 1).applyQuaternion(pivot.quaternion);
    tangents.set([tangentDirection.x, tangentDirection.z], slot * 2);

    positions.set([spawnPoint.x, spawnPoint.y, spawnPoint.z], slot * 3);
    velocities.set([launchDirection.x, randomBetween(upSpeedRange), launchDirection.z], slot * 3);
    ages[slot] = 0;
    lifetimes[slot] = randomBetween(lifetimeRange);
    floors[slot] = spawnPoint.y - 0.03;
    seeds[slot] = Math.random();
    sizeScales[slot] = randomBetween(sizeVariation);
    peakAlphas[slot] = randomBetween(peakAlphaRange);
  }

  return {
    /**
     * 每一幀呼叫：噴出新水花、移動所有水花、更新大小與淡出
     * @param {number} deltaSeconds 距離上一幀經過的秒數
     * @param {boolean} still true = 減少動態：不再噴出新水花，現有的飛完就消失
     */
    update(deltaSeconds, still) {
      // 讓水花在畫面上的大小換算成像素：世界單位 × 這個數字 ÷ 離鏡頭的距離
      const heightInPixels = renderer.domElement.height;
      material.uniforms.pixelScale.value = heightInPixels / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)));

      if (!still) {
        emitCarry += particlesPerSecond * deltaSeconds;
        while (emitCarry >= 1) {
          spawn();
          emitCarry -= 1;
        }
      }

      const dragFactor = Math.exp(-drag * deltaSeconds);
      for (let slot = 0; slot < maxParticles; slot++) {
        if (ages[slot] === Infinity) continue;   // 已經消失、還沒被重新使用的位置，不用算
        const age = ages[slot] + deltaSeconds;
        ages[slot] = age;
        const progress = age / lifetimes[slot];

        const index = slot * 3;
        // 水平方向受空氣阻力，越飛越慢；左右再加一點來回的亂流
        const wobble = Math.sin(age * 9 + seeds[slot] * 40) * turbulenceStrength * deltaSeconds;
        velocities[index] = velocities[index] * dragFactor + tangents[slot * 2] * wobble;
        velocities[index + 2] = velocities[index + 2] * dragFactor + tangents[slot * 2 + 1] * wobble;
        velocities[index + 1] -= gravity * deltaSeconds;
        positions[index] += velocities[index] * deltaSeconds;
        positions[index + 1] += velocities[index + 1] * deltaSeconds;
        positions[index + 2] += velocities[index + 2] * deltaSeconds;

        const gone = progress >= 1 || positions[index + 1] < floors[slot];
        if (gone) {
          alphas[slot] = 0;
          sizes[slot] = 0;
          ages[slot] = Infinity;
          continue;
        }
        // 剛出生很快變濃，之後慢慢淡出；大小從小長到大
        const fadeIn = Math.min(progress / 0.08, 1);
        alphas[slot] = peakAlphas[slot] * fadeIn * (1 - progress) ** 1.4;
        sizes[slot] = MathUtils.lerp(sizeRange.min, sizeRange.max, progress) * sizeScales[slot];
      }

      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.size.needsUpdate = true;
      geometry.attributes.alpha.needsUpdate = true;
      geometry.attributes.seed.needsUpdate = true;
    },
  };
}
