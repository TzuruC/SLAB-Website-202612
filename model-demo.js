import {
  WebGLRenderer, Scene, PerspectiveCamera, AmbientLight, DirectionalLight,
  Group, Box3, Vector3, MathUtils,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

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
const yawRangeDegrees = { min: -20, max: -8 };     // 左右
const pitchRangeDegrees = { min: -15, max: 0 };    // 上下
// 滑鼠在正中間時的初始角度（超出範圍時會自動被拉回範圍內）
const startYawDegrees = MathUtils.clamp(-9, yawRangeDegrees.min, yawRangeDegrees.max);
const startPitchDegrees = MathUtils.clamp(0, pitchRangeDegrees.min, pitchRangeDegrees.max);
const downExtraYawDegrees = 0; // 滑鼠往下走到底時，船再多轉這麼多度（加完仍會被限制在左右範圍內）
// 滑鼠的反應區域：以畫面正中間為中心的長方形，大小用畫面高度的倍數表示（船的大小也跟著畫面高度）
// 滑鼠在區域內才會慢慢轉，走到區域邊緣就轉到上限，超出區域視同最上、最下、最左、最右
const reactHalfWidthRatio = 0.165;   // 區域左右各延伸：畫面高度 × 0.165
const reactHalfHeightRatio = 0.11;   // 區域上下各延伸：畫面高度 × 0.11
const followSpeed = 4;                           // 數字越大，越快跟上滑鼠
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
const mouse = { x: 0, y: 0 };
// 起點直接放在初始角度，載入時才不會從範圍外慢慢轉進來
const current = { yaw: MathUtils.degToRad(startYawDegrees), pitch: MathUtils.degToRad(startPitchDegrees) };

function updateMouse(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const halfWidth = rect.height * reactHalfWidthRatio;
  const halfHeight = rect.height * reactHalfHeightRatio;
  // 換算成以區域邊緣為 1 的位置：區域中心 (0, 0)，區域邊緣是 ±1，超出區域就停在 ±1
  mouse.x = MathUtils.clamp((clientX - (rect.left + rect.width / 2)) / halfWidth, -1, 1);
  mouse.y = MathUtils.clamp(-(clientY - (rect.top + rect.height / 2)) / halfHeight, -1, 1);
}
window.addEventListener('pointermove', event => updateMouse(event.clientX, event.clientY));
// 滑鼠移出視窗時回到正中間
document.addEventListener('pointerleave', () => { mouse.x = 0; mouse.y = 0; });

function resize() {
  const { clientWidth, clientHeight } = canvas;
  renderer.setSize(clientWidth, clientHeight, false);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/**
 * 把模型縮放到固定大小並移到原點，這樣轉動時才會繞著船的中心轉
 * @param {Group} model 載入完成的模型
 */
function centerAndFit(model) {
  const box = new Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const scale = 3.4 / Math.max(size.x, size.y, size.z);
  model.scale.setScalar(scale);
  model.position.copy(center.multiplyScalar(-scale));
}

new GLTFLoader().load(
  modelUrl,
  gltf => {
    centerAndFit(gltf.scene);
    pivot.add(gltf.scene);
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

  pivot.rotation.set(current.pitch, current.yaw, 0, 'XYZ');
  renderer.render(scene, camera);
});
