import {
  WebGLRenderer, Scene, PerspectiveCamera, AmbientLight, DirectionalLight,
  Group, Box3, Vector3, Plane, MathUtils,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createSplash } from './model-demo-splash.js';
import { createWaterlineFoam, measureWaterline } from './model-demo-foam.js';
import { createWaterSurface } from './model-demo-water.js';

// 單獨的測試頁：3D 無人船模型會隨滑鼠（或手指）位置轉動方向
const canvas = document.querySelector('.SLABModel_Stage');
const hint = document.querySelector('.SLABModel_Hint');
const errorMessage = document.querySelector('.SLABModel_Error');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// 轉動角度（單位：度，都是船相對於預設朝向的絕對角度，預設朝向是船頭正對鏡頭）
// 左右：負數是船頭往畫面左邊轉，正數往右邊轉
// 上下：負數是看到比較平的側面，正數是從更高的地方往下看
// 每個方向都是「最小／最大角度」，船的角度任何時候都不會超出這個範圍
// 滑鼠在區域最左／最上邊緣時轉到 min，最右／最下邊緣時轉到 max
const yawRangeDegrees = { min: -12, max: -8 };     // 左右
const pitchRangeDegrees = { min: -10, max: -6 };    // 上下
// 滑鼠在正中間時的初始角度（超出範圍時會自動被拉回範圍內）
const startYawDegrees = MathUtils.clamp(-9, yawRangeDegrees.min, yawRangeDegrees.max);
const startPitchDegrees = MathUtils.clamp(0, pitchRangeDegrees.min, pitchRangeDegrees.max);
const downExtraYawDegrees = 0; // 滑鼠往下走到底時，船再多轉這麼多度（加完仍會被限制在左右範圍內）
// 滑鼠的反應區域：以畫面正中間為中心的長方形，大小用畫面高度的倍數表示（船的大小也跟著畫面高度）
// 滑鼠在區域內才會慢慢轉，走到區域邊緣就轉到上限，超出區域視同最上、最下、最左、最右
const reactHalfWidthRatio = 0.165;   // 區域左右各延伸：畫面高度 × 0.165
const reactHalfHeightRatio = 0.11;   // 區域上下各延伸：畫面高度 × 0.11
// 滑鼠超出區域左右邊緣後，角度不再變化，改成讓船在畫面上左右平移（往滑鼠的方向）
const maxShiftPixels = 80;           // 船最多平移幾個畫面像素
const shiftFollowSpeed = 0.8;        // 平移跟上目標的速度，比轉角度的 followSpeed 慢很多，所以追得很慢、很有拖曳感
const shiftRampWidthRatio = 2.5;    // 滑鼠超出區域邊緣多遠才平移到最大：區域半寬 × 2.5（數字越大，靈敏度越低，要走越遠才到最大）
// 轉動中心在船身長度上的位置：從船尾算起的比例，0 是船尾，0.5 是正中間，1 是船頭
const pivotFromSternRatio = 2 / 5;
// 水花噴出的水面高度：從船底往上算，佔船身總高度的比例（0 是船底，1 是最高處）
const waterlineHeightRatio = 0.2;
// 船在平靜水面上的晃動：就算水很平，船還是會輕輕上下起伏、微微前後點頭與左右搖晃
// 用兩個週期不同的正弦波疊在一起，看起來才不會是機械式的來回
const bobHeight = 0.028;            // 上下起伏的幅度（世界單位，約 5 個畫面像素）
const bobPitchDegrees = 0.7;        // 前後點頭的幅度（度）
const bobRollDegrees = 1.0;         // 左右搖晃的幅度（度）
const bobPeriodSeconds = 3.6;       // 主要起伏的週期（秒）
const followSpeed = 4;                         // 數字越大，越快跟上滑鼠
const modelUrl = import.meta.env.BASE_URL + 'assets/models/magura_v3_usv/scene.gltf';

const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new Scene();
const camera = new PerspectiveCamera(35, 1, 0.1, 100);
camera.position.set(0, 1.2, 6);
camera.lookAt(0, 0, 0);

scene.add(new AmbientLight(0xffffff, 1.6));
const keyLight = new DirectionalLight(0xffffff, 2.4);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);

// pivot 是轉動的軸心：滑鼠只轉它，模型本身先置中放在裡面
const pivot = new Group();
scene.add(pivot);

// 滑鼠位置換成 -1 ~ 1：左上 (-1, 1)、右下 (1, -1)，中心是 (0, 0)
// shiftX：超出區域後的平移量，-1 ~ 1（0 是沒超出，±1 是平移到最大）
const mouse = { x: 0, y: 0, shiftX: 0 };
// 起點直接放在初始角度，載入時才不會從範圍外慢慢轉進來
const current = { yaw: MathUtils.degToRad(startYawDegrees), pitch: MathUtils.degToRad(startPitchDegrees), shiftX: 0 };

function updateMouse(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const halfWidth = rect.height * reactHalfWidthRatio;
  const halfHeight = rect.height * reactHalfHeightRatio;
  // 換算成以區域邊緣為 1 的位置：區域中心 (0, 0)，區域邊緣是 ±1，超出區域就停在 ±1
  const rawX = (clientX - (rect.left + rect.width / 2)) / halfWidth;
  mouse.x = MathUtils.clamp(rawX, -1, 1);
  // 超出區域的部分換成平移量：剛好在邊緣是 0，再多走一段（shiftRampWidthRatio）就到 ±1
  const overshoot = Math.max(Math.abs(rawX) - 1, 0) / shiftRampWidthRatio;
  // smoothstep 是慢－快－慢的 ease 曲線：剛開始平移和快到最大時都比較慢，中間比較快
  mouse.shiftX = Math.sign(rawX) * MathUtils.smoothstep(overshoot, 0, 1);
  mouse.y = MathUtils.clamp(-(clientY - (rect.top + rect.height / 2)) / halfHeight, -1, 1);
}
window.addEventListener('pointermove', event => updateMouse(event.clientX, event.clientY));
// 滑鼠移出視窗時回到正中間
document.addEventListener('pointerleave', () => { mouse.x = 0; mouse.y = 0; mouse.shiftX = 0; });

function resize() {
  const { clientWidth, clientHeight } = canvas;
  renderer.setSize(clientWidth, clientHeight, false);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/**
 * 把模型縮放到固定大小，並把轉動中心移到原點，這樣轉動時才會繞著指定位置轉
 * @param {Group} model 載入完成的模型
 * @returns {{halfWidth: number, sternZ: number, bowZ: number, waterY: number}} 船身尺寸（轉動軸心座標系），水花用來決定從哪裡噴出
 */
function centerAndFit(model) {
  const box = new Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const scale = 3.4 / Math.max(size.x, size.y, size.z);
  // 船身的長度方向是 z 軸，船頭朝向鏡頭（+z），船尾在 -z；轉動中心沿著長度從船尾往船頭算
  center.z = box.min.z + size.z * pivotFromSternRatio;
  model.scale.setScalar(scale);
  model.position.copy(center.clone().multiplyScalar(-scale));
  return {
    halfWidth: (size.x / 2) * scale,
    sternZ: (box.min.z - center.z) * scale,
    bowZ: (box.max.z - center.z) * scale,
    waterY: (box.min.y + size.y * waterlineHeightRatio - center.y) * scale,
  };
}

// 粒子水花：目前關掉（粒子會穿進船身），改用快艇水痕（waterlineFoam）。想看粒子水花就改成 true
const splashEnabled = false;
let splash = null;          // 模型載入完成後才建立
let waterlineFoam = null;   // 同上
let waterSurface = null;    // 同上

new GLTFLoader().load(
  modelUrl,
  gltf => {
    const hull = centerAndFit(gltf.scene);
    pivot.add(gltf.scene);
    // 白沫貼的是模型在水面高度的真實輪廓（不是外框盒子），要在軸心還沒轉動前量
    const waterline = measureWaterline(gltf.scene, hull.waterY);
    const waterlineHull = { ...waterline, waterY: hull.waterY };
    waterSurface = createWaterSurface({ scene, waterY: hull.waterY });
    waterlineFoam = createWaterlineFoam({ scene, hull: waterlineHull });
    if (splashEnabled) splash = createSplash({ scene, pivot, renderer, camera, hull: waterlineHull });
    // 水線以下的船身切掉，船看起來是浮在水面上；水面高度和白沫的水線是同一個高度
    renderer.localClippingEnabled = true;
    renderer.clippingPlanes = [new Plane(new Vector3(0, 1, 0), -hull.waterY)];
  },
  undefined,
  () => {
    errorMessage.hidden = false;
    hint.hidden = true;
  },
);

/**
 * 滑鼠位置換成角度：0 是初始角度，-1 是負方向的上限，1 是正方向的上限
 * @param {number} position -1 ~ 1 的滑鼠位置（0 是正中間）
 * @param {number} startDegrees 初始角度
 * @param {{min: number, max: number}} range 角度範圍：位置 -1 轉到 min，位置 1 轉到 max
 * @param {number} extraDegrees 另外加上去的角度（加完仍會限制在範圍內）
 * @returns {number} 目標角度（度），一定在 min ~ max 之間
 */
function angleFromMouse(position, startDegrees, range, extraDegrees = 0) {
  const clamped = MathUtils.clamp(position, -1, 1);
  const limit = clamped < 0 ? range.min : range.max;
  const angle = startDegrees + (limit - startDegrees) * Math.abs(clamped) + extraDegrees;
  return MathUtils.clamp(angle, range.min, range.max);
}

let lastTime = performance.now();
renderer.setAnimationLoop(now => {
  const deltaSeconds = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  // 減少動態設定開啟時，不跟著滑鼠轉，維持固定角度
  const still = reducedMotion.matches;
  const downAmount = MathUtils.clamp(-mouse.y, 0, 1);
  const targetYaw = MathUtils.degToRad(still ? startYawDegrees : angleFromMouse(mouse.x, startYawDegrees, yawRangeDegrees, downExtraYawDegrees * downAmount));
  const targetPitch = MathUtils.degToRad(still ? startPitchDegrees : angleFromMouse(-mouse.y, startPitchDegrees, pitchRangeDegrees));
  // 每一幀只走一部分距離，轉動才會有慢慢跟上的緩動感，與畫面更新率無關
  const blend = 1 - Math.exp(-followSpeed * deltaSeconds);
  current.yaw += (targetYaw - current.yaw) * blend;
  current.pitch += (targetPitch - current.pitch) * blend;

  // 晃動：每個方向的相位錯開一點，才不會全部同時到最高點；減少動態時不晃
  const bobTime = still ? 0 : now / 1000;
  const bobPhase = (bobTime / bobPeriodSeconds) * Math.PI * 2;
  const bobWave = (offset, speed) => Math.sin(bobPhase * speed + offset) + 0.4 * Math.sin(bobPhase * speed * 2.1 + offset * 1.7);
  pivot.position.y = bobHeight * bobWave(0, 1);
  const bobPitch = MathUtils.degToRad(bobPitchDegrees) * bobWave(1.3, 0.9);
  const bobRoll = MathUtils.degToRad(bobRollDegrees) * bobWave(2.6, 1.15);
  pivot.rotation.set(current.pitch + bobPitch, current.yaw, bobRoll, 'XYZ');

  // 平移：把「畫面像素」換算成軸心位置（離鏡頭的距離）上的世界座標長度，再沿著畫面左右方向（x 軸）移動
  const targetShiftX = still ? 0 : mouse.shiftX;
  const shiftBlend = 1 - Math.exp(-shiftFollowSpeed * deltaSeconds);
  current.shiftX += (targetShiftX - current.shiftX) * shiftBlend;
  const pivotDistance = camera.position.length();
  const visibleHeight = 2 * pivotDistance * Math.tan(MathUtils.degToRad(camera.fov / 2));
  const worldPerPixel = visibleHeight / canvas.clientHeight;
  pivot.position.x = current.shiftX * maxShiftPixels * worldPerPixel;

  // 水花要用這一幀最新的船身位置來決定從哪裡噴出，所以先更新矩陣
  pivot.updateMatrixWorld();
  if (splash) splash.update(deltaSeconds, still);
  // 水線白沫帶：只跟著船的左右轉向與平移，不跟著上下傾斜，才會一直貼著水平的水面；減少動態時時間固定，白沫不流動
  if (waterSurface) waterSurface.update(still ? 0 : now / 1000, pivot.position.x);
  if (waterlineFoam) waterlineFoam.update(still ? 0 : now / 1000, pivot.position.x, current.yaw);
  renderer.render(scene, camera);
});
