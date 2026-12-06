import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, ShaderMaterial, Vector3,
} from 'three';
import { buildRoosterTail, engineOffsetRatio } from './model-demo-rooster.js';

// 快艇的水痕：貼著水線的白沫帶、船首往兩側斜斜張開的 V 形水幕、船尾往後拉得又寬又長的航跡
// 都是水平躺在水面上的網格，用著色器畫「淡藍的水色暈開」加上「流動的蕾絲狀泡沫」
// 整組只有 5 個網格（開啟雞尾巴水柱時是 7 個）、1 種材質，成本很低

const segmentCount = 48;                       // 每條船舷白沫帶沿著船身切幾段
const insetWidth = 0.03;                       // 白沫帶往船身內縮多少（蓋住水線切邊，不讓船身和白沫之間露出空隙）
const sideWidthRange = { min: 0.05, max: 0.1 };    // 貼著船舷的白沫帶往外的寬度：船首窄、船尾寬（快艇的白沫帶比貨輪細，主角是下面的 V 形水幕）
// 船首 V 形水幕：從船首沿著船舷往後，再逐漸往兩側斜斜張開
const bowWaveStartFromBow = 0.4;               // 水幕從船體的哪裡開始：從船首算起的比例（0 是船首，0.4 是船體 2/5 處）；起點之前只有貼船舷的白沫帶
const bowWaveLength = 1.5;                     // 水幕從起點往船尾後方拉多長（世界單位）
const bowWaveSpread = 0.45;                    // 到水幕尾端時，離船舷多遠（往兩側張開的程度）
const bowWaveWidthRange = { min: 0.06, max: 0.2 };  // 水幕本身的寬度：船首窄，越往後越寬
const wakeLength = 1.8;                        // 航跡往船尾後方拉多長
const wakeWidthRange = { min: 1.0, max: 1.8 };     // 航跡寬度：船尾處是船尾寬度的 1 倍，尾端是 3.4 倍
const waterColor = '#6aa8c2';                  // 白沫周圍的水色暈（背景接近白色，沒有它白沫會看不見）
const foamColor = '#ffffff';
const overallOpacity = 0.6;                    // 整組水痕的整體淡化倍率：參考平靜水面的作業船，水痕要很淡
const waterAlpha = 0.45;                       // 水色暈最濃時的不透明度
const foamScale = 14;                          // 泡沫紋路的粗細：數字越大越細碎
const roosterTailEnabled = true;               // 船尾兩顆動力各噴一小撮低矮的水花（參考 Heron 雙體船）；不想要就改成 false
const flowSpeed = 0.35;                        // 泡沫往船尾流動的速度

const vertexShader = `
  attribute vec2 flow;        // x：沿著船身往船尾的距離，y：往外的距離（單位：世界座標）
  attribute float strength;   // 0 ~ 1：這個位置的白沫濃度基準（尾流越往後越淡）
  varying vec2 vFlow;
  varying float vStrength;
  varying float vOutward;
  attribute float outward;    // 0 ~ 1：0 是貼著船身（最濃），1 是最外緣（淡出）
  attribute float lift;       // 0 ~ 1：離水面越高值越大（只有雞尾巴水柱有），讓水柱隨時間起伏
  uniform float time;
  void main() {
    vFlow = flow;
    vStrength = strength;
    vOutward = outward;
    vec3 shaken = position;
    shaken.y *= 1.0 + lift * 0.18 * sin(time * 7.0 + position.z * 9.0 + position.x * 4.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(shaken, 1.0);
  }
`;

const fragmentShader = `
  uniform float time;
  uniform float flowSpeed;
  uniform float foamScale;
  uniform float waterAlpha;
  uniform float overallOpacity;
  uniform vec3 waterColor;
  uniform vec3 foamColor;
  varying vec2 vFlow;
  varying float vStrength;
  varying float vOutward;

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
  // 蕾絲狀泡沫：三層脊狀雜訊疊加
  float lace(vec2 point) {
    float total = 0.0;
    float amplitude = 0.55;
    for (int layer = 0; layer < 3; layer++) {
      float noiseValue = valueNoise(point);
      total += (1.0 - abs(2.0 * noiseValue - 1.0)) * amplitude;
      point = point * 2.1 + vec2(11.7, 5.3);
      amplitude *= 0.5;
    }
    return total / 0.96;
  }

  void main() {
    // 泡沫往船尾（flow.x 變大的方向）流動：取樣位置往反方向退
    vec2 samplePoint = vec2(vFlow.x - time * flowSpeed, vFlow.y) * foamScale;
    float laceValue = lace(samplePoint);

    // 越靠近船身越濃，越往外越被雜訊撕開、越淡
    float closeness = 1.0 - vOutward;
    float density = closeness * closeness * vStrength;
    float foam = smoothstep(0.5, 0.8, laceValue + (density - 0.6) * 0.9) * density * 1.4;
    float water = waterAlpha * density;

    float alpha = clamp(max(water, foam), 0.0, 1.0) * overallOpacity;
    vec3 color = mix(waterColor, foamColor, clamp(foam * 1.3, 0.0, 1.0));
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

/**
 * 量出模型在水面高度的真實輪廓：把所有三角形用水平面切一刀，收集切出來的點，再依船身長度切成
 * segmentCount + 1 個位置，每個位置記下左右兩舷離中線最遠的距離
 * 呼叫時模型必須在軸心座標系（軸心還沒轉、沒位移），這樣量到的座標才是軸心座標
 * @param {import('three').Object3D} model 載入並定位好的模型
 * @param {number} waterY 水面高度（軸心座標系）
 * @returns {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}}} 輪廓：船首與船尾的 z，以及由船首到船尾每個位置的左右半寬
 */
export function measureWaterline(model, waterY) {
  model.updateMatrixWorld(true);
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  const slicePoints = [];   // 水平面切出來的點 { x, z }

  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position;
    const index = mesh.geometry.index;
    const triangleCount = (index ? index.count : position.count) / 3;
    for (let triangle = 0; triangle < triangleCount; triangle++) {
      for (let corner = 0; corner < 3; corner++) {
        const vertexIndex = index ? index.getX(triangle * 3 + corner) : triangle * 3 + corner;
        corners[corner].fromBufferAttribute(position, vertexIndex).applyMatrix4(mesh.matrixWorld);
      }
      // 三條邊裡，哪幾條橫跨水面，就在那條邊上取交點
      for (let edge = 0; edge < 3; edge++) {
        const start = corners[edge];
        const end = corners[(edge + 1) % 3];
        const startSide = start.y - waterY;
        const endSide = end.y - waterY;
        if (startSide * endSide >= 0) continue;
        const ratio = startSide / (startSide - endSide);
        slicePoints.push({ x: start.x + (end.x - start.x) * ratio, z: start.z + (end.z - start.z) * ratio });
      }
    }
  });

  const zValues = slicePoints.map(point => point.z);
  const bowZ = Math.max(...zValues);    // 船頭朝向鏡頭（+z）
  const sternZ = Math.min(...zValues);
  const windowSize = (bowZ - sternZ) / segmentCount;
  const halfWidthAt = (side, targetZ) => {
    let widest = 0;
    slicePoints.forEach(point => {
      if (point.x * side > 0 && Math.abs(point.z - targetZ) <= windowSize) widest = Math.max(widest, Math.abs(point.x));
    });
    return widest;
  };
  const halfWidths = { left: [], right: [] };
  for (let index = 0; index <= segmentCount; index++) {
    const targetZ = bowZ + (sternZ - bowZ) * (index / segmentCount);
    halfWidths.left.push(halfWidthAt(-1, targetZ));
    halfWidths.right.push(halfWidthAt(1, targetZ));
  }
  return { bowZ, sternZ, halfWidths };
}

/**
 * 用位置、流動座標、濃度、離船身的距離四種資料組一個網格
 * @param {number[]} positions 每個頂點的 x, y, z
 * @param {number[]} flows 每個頂點的流動座標（沿船身、往外）
 * @param {number[]} strengths 每個頂點的濃度
 * @param {number[]} outwards 每個頂點離船身的距離，0 ~ 1
 * @param {number[]} indices 三角形的頂點編號
 * @param {number[]} [lifts] 每個頂點的起伏程度（只有雞尾巴水柱需要），不給就全部是 0
 * @returns {BufferGeometry} 組好的網格
 */
function buildGeometry(positions, flows, strengths, outwards, indices, lifts) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('lift', new BufferAttribute(new Float32Array(lifts || new Array(strengths.length).fill(0)), 1));
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('flow', new BufferAttribute(new Float32Array(flows), 2));
  geometry.setAttribute('strength', new BufferAttribute(new Float32Array(strengths), 1));
  geometry.setAttribute('outward', new BufferAttribute(new Float32Array(outwards), 1));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * 水線輪廓在某個位置的半寬（量到的只有整數位置，位置之間用線性內插）
 * @param {{halfWidths: {left: number[], right: number[]}}} outline 水線輪廓
 * @param {number} side -1 是左舷，1 是右舷
 * @param {number} fromBow 0 是船首，1 是船尾；超過 1 時維持船尾的半寬
 * @returns {number} 半寬
 */
function halfWidthAt(outline, side, fromBow) {
  const widths = side < 0 ? outline.halfWidths.left : outline.halfWidths.right;
  const exact = Math.min(Math.max(fromBow, 0), 1) * segmentCount;
  const lower = Math.floor(exact);
  const upper = Math.min(lower + 1, segmentCount);
  return widths[lower] + (widths[upper] - widths[lower]) * (exact - lower);
}

/**
 * 一側船舷的白沫帶：沿著船舷由船首到船尾，每一段有「貼著船身」和「最外緣」兩個頂點
 * @param {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}}} outline 水線輪廓
 * @param {number} side -1 是左舷，1 是右舷
 * @returns {BufferGeometry} 這一側的網格
 */
function buildSideStrip(outline, side) {
  const positions = [];
  const flows = [];
  const strengths = [];
  const outwards = [];
  const indices = [];
  const hullPoint = fromBow => ({
    x: side * halfWidthAt(outline, side, fromBow),
    z: outline.bowZ + (outline.sternZ - outline.bowZ) * fromBow,
  });

  for (let index = 0; index <= segmentCount; index++) {
    const fromBow = index / segmentCount;
    const point = hullPoint(fromBow);
    // 船舷的切線（沿船身方向）轉 90 度就是往外的方向
    const before = hullPoint(Math.max(fromBow - 0.01, 0));
    const after = hullPoint(Math.min(fromBow + 0.01, 1));
    let normalX = after.z - before.z;
    let normalZ = -(after.x - before.x);
    const normalLength = Math.hypot(normalX, normalZ) || 1;
    normalX /= normalLength;
    normalZ /= normalLength;
    if (normalX * side < 0) {   // 一定要朝向船身外側
      normalX = -normalX;
      normalZ = -normalZ;
    }
    const width = sideWidthRange.min + (sideWidthRange.max - sideWidthRange.min) * fromBow;
    const alongDistance = Math.abs(point.z - outline.bowZ);
    // 貼著船身的頂點
    positions.push(point.x - normalX * insetWidth, 0, point.z - normalZ * insetWidth);
    flows.push(alongDistance, 0);
    strengths.push(1);
    outwards.push(0);
    // 最外緣的頂點
    positions.push(point.x + normalX * width, 0, point.z + normalZ * width);
    flows.push(alongDistance, width);
    strengths.push(1);
    outwards.push(1);
    if (index < segmentCount) {
      const base = index * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  return buildGeometry(positions, flows, strengths, outwards, indices);
}

/**
 * 船首 V 形水幕：從船體 2/5 處（bowWaveStartFromBow）沿著船舷往後，逐漸往兩側斜斜張開；起點最濃，往後慢慢淡掉
 * @param {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}}} outline 水線輪廓
 * @param {number} side -1 是左舷，1 是右舷
 * @returns {BufferGeometry} 這一側的水幕網格
 */
function buildBowWave(outline, side) {
  const positions = [];
  const flows = [];
  const strengths = [];
  const outwards = [];
  const indices = [];
  const hullLength = outline.bowZ - outline.sternZ;

  for (let index = 0; index <= segmentCount; index++) {
    const progress = index / segmentCount;             // 0 在水幕起點，1 是水幕尾端
    const behindBow = hullLength * bowWaveStartFromBow + bowWaveLength * progress;   // 離船首往後多遠
    const z = outline.bowZ - behindBow;
    // 先貼著船舷，過了船尾之後半寬就維持船尾的值；再加上往兩側張開的距離（前面慢、後面快，像 V 字的外緣）
    const hullHalf = halfWidthAt(outline, side, behindBow / hullLength);
    const centerX = side * (hullHalf + bowWaveSpread * progress ** 1.3);
    const width = bowWaveWidthRange.min + (bowWaveWidthRange.max - bowWaveWidthRange.min) * progress;
    const fade = (1 - progress) ** 0.9;                // 船首最濃，往後淡出
    // 貼著船身（內緣）的頂點：船首附近要蓋住船舷，越往後越往內縮到水幕本身
    positions.push(centerX - side * insetWidth, 0, z);
    flows.push(behindBow, 0);
    strengths.push(fade);
    outwards.push(0);
    // 外緣的頂點
    positions.push(centerX + side * width, 0, z);
    flows.push(behindBow, width);
    strengths.push(fade);
    outwards.push(1);
    if (index < segmentCount) {
      const base = index * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  return buildGeometry(positions, flows, strengths, outwards, indices);
}

/**
 * 船尾之後的尾流：從船尾往後拉長，越後面越寬、越淡；中線最濃，兩側往外淡出
 * @param {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}}} outline 水線輪廓
 * @returns {BufferGeometry} 尾流網格
 */
function buildWake(outline) {
  // 船尾處的半寬：船尾端（最後幾個位置）左右舷的平均
  const sternHalfWidth = (outline.halfWidths.left[segmentCount] + outline.halfWidths.right[segmentCount]) / 2;
  const rowCount = 16;
  const columnCount = 10;
  const positions = [];
  const flows = [];
  const strengths = [];
  const outwards = [];
  const indices = [];
  for (let row = 0; row <= rowCount; row++) {
    const behind = row / rowCount;                       // 0 在船尾，1 是尾流尾端
    const halfWake = sternHalfWidth * (wakeWidthRange.min + (wakeWidthRange.max - wakeWidthRange.min) * behind);
    const fade = (1 - behind) ** 1.6;                    // 越往後越淡
    const z = outline.sternZ - wakeLength * behind;
    for (let column = 0; column <= columnCount; column++) {
      const across = (column / columnCount) * 2 - 1;     // -1 左緣、0 中線、1 右緣
      positions.push(across * halfWake, 0, z);
      flows.push(Math.abs(z - outline.bowZ), across * halfWake);
      strengths.push(fade * 0.8);
      outwards.push(Math.abs(across));
      if (row < rowCount && column < columnCount) {
        const base = row * (columnCount + 1) + column;
        indices.push(base, base + 1, base + columnCount + 1, base + 1, base + columnCount + 2, base + columnCount + 1);
      }
    }
  }
  return buildGeometry(positions, flows, strengths, outwards, indices);
}

/**
 * 建立快艇的水痕：貼著水線的白沫帶、船首 V 形水幕、 船尾航跡與左右雙動力的雞尾巴水柱
 * @param {object} options
 * @param {import('three').Scene} options.scene 要加進去的場景
 * @param {{bowZ: number, sternZ: number, halfWidths: {left: number[], right: number[]}, waterY: number}} options.hull 水線輪廓（measureWaterline 的結果）加上水面高度 waterY
 * @returns {{update: function(number, number, number): void}} update(秒數, 軸心 x 位置, 船的左右轉角)：每一幀呼叫一次
 */
export function createWaterlineFoam({ scene, hull }) {
  const material = new ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      flowSpeed: { value: flowSpeed },
      foamScale: { value: foamScale },
      waterAlpha: { value: waterAlpha },
      overallOpacity: { value: overallOpacity },
      waterColor: { value: new Color(waterColor) },
      foamColor: { value: new Color(foamColor) },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });

  // 整組放在一個 group 裡：位置跟著船的軸心 x，只跟著左右轉，高度固定在水面
  const group = new Group();
  group.position.y = hull.waterY;
  group.renderOrder = 1;   // 在船之後畫，白沫才能疊在船身的水線邊上
  [buildSideStrip(hull, -1), buildSideStrip(hull, 1), buildBowWave(hull, -1), buildBowWave(hull, 1), buildWake(hull)].forEach(geometry => {
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    group.add(mesh);
  });
  // 船尾的雞尾巴水柱：雙動力，左右各一道
  const sternHalfWidth = (hull.halfWidths.left[segmentCount] + hull.halfWidths.right[segmentCount]) / 2;
  (roosterTailEnabled ? [-1, 1] : []).forEach(side => {
    const rooster = buildRoosterTail(hull, sternHalfWidth, side * sternHalfWidth * engineOffsetRatio);
    const roosterMesh = new Mesh(
      buildGeometry(rooster.positions, rooster.flows, rooster.strengths, rooster.outwards, rooster.indices, rooster.lifts),
      material,
    );
    roosterMesh.frustumCulled = false;
    roosterMesh.renderOrder = 1;
    group.add(roosterMesh);
  });
  scene.add(group);

  return {
    /**
     * 每一幀呼叫：更新白沫的流動與位置
     * @param {number} seconds 時間（秒），減少動態時固定傳 0
     * @param {number} pivotX 船的軸心 x 位置（滑鼠超出區域時的平移）
     * @param {number} yaw 船的左右轉角（弧度）
     */
    update(seconds, pivotX, yaw) {
      material.uniforms.time.value = seconds;
      group.position.x = pivotX;
      group.rotation.y = yaw;
    },
  };
}
