// WebGL2 全螢幕著色器：擬真海面與尾流
// 不支援 WebGL2 或著色器編譯失敗時回傳 null，呼叫端退回 2D 畫法
import fragmentSource from './ship-demo-ocean.frag?raw';

const vertexSource = `#version 300 es
// 一個蓋滿畫面的大三角形，不需要頂點資料
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * 編譯一支著色器，失敗時丟出錯誤
 * @param {WebGL2RenderingContext} gl WebGL 環境
 * @param {number} type 著色器種類
 * @param {string} source 著色器原始碼
 * @returns {WebGLShader} 編譯好的著色器
 */
function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || 'Shader compile failed.');
  }
  return shader;
}

// 相機：用船圖上畫出的兩組透視線反推。座標以「船高」為單位，原點在船的中心，x 向右、y 向下
// 船身方向（朝船尾）的消失點在右上遠處；橫向的消失點在左上更遠處；水平線在畫面上緣之上
// 兩個消失點互相垂直，由此可算出焦距與水面法線（結果的俯角約 20 度，很貼近水面）
const vanishingAxis = [1.645, -1.127];
const vanishingCross = [-6.055, -0.835];

/**
 * 由兩個消失點算出相機：焦距、船身方向、橫向、水面法線（相機座標系：x 右、y 下、z 前）
 * @returns {{focal: number, axis: number[], cross: number[], normal: number[]}} 相機參數
 */
function buildCamera() {
  const focal = Math.sqrt(-(vanishingAxis[0] * vanishingCross[0] + vanishingAxis[1] * vanishingCross[1]));
  const normalize = vector => {
    const length = Math.hypot(...vector);
    return vector.map(value => value / length);
  };
  const axis = normalize([vanishingAxis[0], vanishingAxis[1], focal]);
  const cross = normalize([vanishingCross[0], vanishingCross[1], focal]);
  let normal = normalize([
    axis[1] * cross[2] - axis[2] * cross[1],
    axis[2] * cross[0] - axis[0] * cross[2],
    axis[0] * cross[1] - axis[1] * cross[0],
  ]);
  if (normal[2] < 0) normal = normal.map(value => -value);   // 法線要朝向水面（往相機前方）
  return { focal, axis, cross, normal };
}
const camera = buildCamera();

// 海流速度（波紋單位／秒）。畫面中央約等於 1.0 × 24 = 24 像素／秒，越遠因透視看起來越慢
const currentSpeed = 1.0;
// 浪花循環一圈的秒數：必須與 ship-demo.js 的 cycleSeconds 相同，影格才能首尾相接
const loopSeconds = 20;

/**
 * 畫面上的一點（CSS 像素）換算成水面上的位置，與著色器的投影相同
 * @param {number} screenX 畫面 x
 * @param {number} screenY 畫面 y（向下）
 * @param {number} centerX 透視中心 x
 * @param {number} centerY 透視中心 y
 * @param {number} unit 一個船高等於幾個像素
 * @returns {number[]} [沿船身, 橫向]
 */
function groundFromScreen(screenX, screenY, centerX, centerY, unit) {
  const ray = [(screenX - centerX) / unit, (screenY - centerY) / unit, camera.focal];
  const dot = (first, second) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
  const facing = Math.max(dot(ray, camera.normal), 0.02);
  const hit = ray.map(value => value / facing);
  return [dot(hit, camera.axis), dot(hit, camera.cross)];
}

/**
 * 把近側船舷線換算成著色器用的尾流幾何：船首位置、船長，以及每點的（距離、橫向偏移）
 * @param {number[][]} edgePoints 船舷線在畫面上的點（CSS 像素）
 * @param {number} centerX 透視中心 x
 * @param {number} centerY 透視中心 y
 * @param {number} unit 一個船高等於幾個像素
 * @returns {{origin: number[], length: number, edge: Float32Array}|null} 尾流幾何；點不足或方向反了時回傳 null
 */
function buildWakeGeometry(edgePoints, centerX, centerY, unit) {
  if (!edgePoints || edgePoints.length !== 9) return null;
  const grounds = edgePoints.map(point => groundFromScreen(point[0], point[1], centerX, centerY, unit));
  const origin = grounds[0];
  const length = grounds[8][0] - origin[0];
  if (length <= 0.0001) return null;
  const edge = new Float32Array(18);
  grounds.forEach((ground, index) => {
    edge[index * 2] = (ground[0] - origin[0]) / length;
    edge[index * 2 + 1] = (ground[1] - origin[1]) / length;
  });
  return { origin, length, edge };
}

/**
 * 建立 WebGL2 海面。不支援 WebGL2 或著色器編譯失敗時回傳 null，呼叫端退回 2D 畫法
 * @param {HTMLCanvasElement} canvas 海面專用的畫布
 * @param {boolean} [front] true = 船前白沫圖層：透明底，只畫水線邊的白沫，疊在船的上面
 * @returns {{isLost: Function, resize: Function, draw: Function}|null} 海面控制物件
 */
export function createOcean(canvas, front = false) {
  const gl = canvas.getContext('webgl2', { alpha: front, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'Shader link failed.');
    }
  } catch (error) {
    console.warn('Ocean shader unavailable, falling back to 2D.', error);
    return null;
  }
  gl.useProgram(program);
  const uniforms = {
    resolution: gl.getUniformLocation(program, 'uResolution'),
    time: gl.getUniformLocation(program, 'uTime'),
    waveScale: gl.getUniformLocation(program, 'uWaveScale'),
    currentSpeed: gl.getUniformLocation(program, 'uCurrentSpeed'),
    center: gl.getUniformLocation(program, 'uCenter'),
    unit: gl.getUniformLocation(program, 'uUnit'),
    focal: gl.getUniformLocation(program, 'uFocal'),
    axis: gl.getUniformLocation(program, 'uAxis'),
    cross: gl.getUniformLocation(program, 'uCross'),
    normal: gl.getUniformLocation(program, 'uNormal'),
    wakeOrigin: gl.getUniformLocation(program, 'uWakeOrigin'),
    wakeLength: gl.getUniformLocation(program, 'uWakeLength'),
    edge: gl.getUniformLocation(program, 'uEdge'),
    wakeOpacity: gl.getUniformLocation(program, 'uWakeOpacity'),
    burst: gl.getUniformLocation(program, 'uBurst'),
    front: gl.getUniformLocation(program, 'uFront'),
    seaFade: gl.getUniformLocation(program, 'uSeaFade'),
    ink: gl.getUniformLocation(program, 'uInk'),
    loopSeconds: gl.getUniformLocation(program, 'uLoopSeconds'),
    gridPitch: gl.getUniformLocation(program, 'uGridPitch'),
  };
  const vertexArray = gl.createVertexArray();
  let renderRatio = 1;
  let lost = false;
  // GPU 重置或被系統回收時不再嘗試繪製，呼叫端改用 2D 畫法
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
  });

  return {
    isLost: () => lost,
    // 海面細節很柔，渲染解析度上限 1.25 倍就夠，省下手機的 GPU 負擔
    resize(width, height) {
      renderRatio = Math.min(window.devicePixelRatio || 1, 1.25);
      canvas.width = Math.max(1, Math.round(width * renderRatio));
      canvas.height = Math.max(1, Math.round(height * renderRatio));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    /**
     * 畫海面與尾流
     * @param {number} seaTime 秒，單調增加
     * @param {{left: number, top: number, width: number, height: number}} layout 船圖在畫面上的位置（CSS 像素）；透視以船的中心與船高為基準，海面才會和船貼合
     * @param {{edgePoints: number[][], opacity: number, burst: number}} [wake] 尾流：edgePoints 是近側船舷線在畫面上的 9 個點（CSS 像素，由船首到船尾）
     */
    draw(seaTime, layout, wake, seaFade = 0, ink = 0) {
      if (lost) return;
      const centerX = layout ? layout.left + layout.width / 2 : canvas.width / renderRatio / 2;
      const centerY = layout ? layout.top + layout.height / 2 : canvas.height / renderRatio / 2;
      const unit = layout ? layout.height : canvas.height / renderRatio * 0.79;
      gl.bindVertexArray(vertexArray);
      gl.uniform1f(uniforms.front, front ? 1 : 0);
      gl.uniform1f(uniforms.seaFade, seaFade);
      gl.uniform1f(uniforms.ink, ink);
      gl.uniform1f(uniforms.loopSeconds, loopSeconds);
      gl.uniform1f(uniforms.gridPitch, 48 * renderRatio);
      if (front) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (!layout || !wake) return;
      }
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.time, seaTime);
      gl.uniform1f(uniforms.waveScale, 24 * renderRatio);
      gl.uniform1f(uniforms.currentSpeed, currentSpeed);
      gl.uniform2f(uniforms.center, centerX * renderRatio, canvas.height - centerY * renderRatio);
      gl.uniform1f(uniforms.unit, unit * renderRatio);
      gl.uniform1f(uniforms.focal, camera.focal);
      gl.uniform3fv(uniforms.axis, camera.axis);
      gl.uniform3fv(uniforms.cross, camera.cross);
      gl.uniform3fv(uniforms.normal, camera.normal);
      const wakeGeometry = layout && wake ? buildWakeGeometry(wake.edgePoints, centerX, centerY, unit) : null;
      if (wakeGeometry) {
        gl.uniform2f(uniforms.wakeOrigin, wakeGeometry.origin[0], wakeGeometry.origin[1]);
        gl.uniform1f(uniforms.wakeLength, wakeGeometry.length);
        gl.uniform2fv(uniforms.edge, wakeGeometry.edge);
      }
      gl.uniform1f(uniforms.wakeOpacity, wakeGeometry ? wake.opacity : 0);
      gl.uniform1f(uniforms.burst, wake ? wake.burst : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
