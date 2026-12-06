import { CircleGeometry, Color, Mesh, ShaderMaterial } from 'three';

// 船周圍的一圈淡藍色水面：躺在水面高度的圓盤，中間較濃、往外慢慢暈開到完全透明
// 圓盤從低角度看過去會變成一個橢圓，像船浮在一小片水上；邊緣用雜訊稍微扭一下，不是一個死板的圓

const surfaceRadius = 2.3;                 // 水面圓盤的半徑（世界單位）；船長約 3.4，所以大約比船身再多出一圈
const waterColor = '#86bad1';              // 水面顏色（背景接近白色，所以用淡藍）
const waterAlpha = 0.42;                   // 最濃處的不透明度
const solidRatio = 0.3;                    // 從圓心算起，這個比例以內維持最濃，再往外才開始暈開
const edgeWobble = 0.14;                   // 邊緣被雜訊扭動的程度（0 是正圓）
const shimmerSpeed = 0.25;                 // 水色慢慢起伏的速度

const vertexShader = `
  varying vec2 vDisc;       // 圓盤上的位置，圓心是 (0, 0)，邊緣是半徑 1
  varying vec2 vWorld;
  uniform float surfaceRadius;
  void main() {
    vDisc = position.xy / surfaceRadius;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const fragmentShader = `
  uniform float time;
  uniform float waterAlpha;
  uniform float solidRatio;
  uniform float edgeWobble;
  uniform float shimmerSpeed;
  uniform vec3 waterColor;
  varying vec2 vDisc;
  varying vec2 vWorld;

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
    float radius = length(vDisc);
    // 邊緣用角度方向的低頻雜訊扭一下，暈開的範圍才不是正圓
    float angle = atan(vDisc.y, vDisc.x);
    float wobble = valueNoise(vec2(cos(angle), sin(angle)) * 1.6 + time * shimmerSpeed * 0.3) - 0.5;
    float wobbledRadius = radius + wobble * edgeWobble * 2.0;

    // 中間維持最濃，往外用平滑曲線暈開到 0
    float falloff = 1.0 - smoothstep(solidRatio, 1.0, wobbledRadius);
    falloff = falloff * falloff;

    // 水色本身有緩緩起伏的濃淡，像水面的光影在動（幅度很小）
    float shimmer = 0.85 + 0.3 * valueNoise(vWorld * 1.3 + vec2(time * shimmerSpeed, time * shimmerSpeed * 0.6));

    float alpha = falloff * waterAlpha * shimmer;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(waterColor, alpha);
  }
`;

/**
 * 建立船周圍的一圈淡藍色水面
 * @param {object} options
 * @param {import('three').Scene} options.scene 要加進去的場景
 * @param {number} options.waterY 水面高度（世界座標）
 * @returns {{update: function(number, number): void}} update(秒數, 軸心 x 位置)：每一幀呼叫一次
 */
export function createWaterSurface({ scene, waterY }) {
  const material = new ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      surfaceRadius: { value: surfaceRadius },
      waterAlpha: { value: waterAlpha },
      solidRatio: { value: solidRatio },
      edgeWobble: { value: edgeWobble },
      shimmerSpeed: { value: shimmerSpeed },
      waterColor: { value: new Color(waterColor) },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new Mesh(new CircleGeometry(surfaceRadius, 64), material);
  mesh.rotation.x = -Math.PI / 2;   // 躺平成水平的水面
  mesh.position.y = waterY - 0.004;
  mesh.renderOrder = 0;             // 在白沫帶之前畫
  mesh.frustumCulled = false;
  scene.add(mesh);

  return {
    /**
     * 每一幀呼叫：更新水色的起伏，圓盤跟著船的位置
     * @param {number} seconds 時間（秒），減少動態時固定傳 0
     * @param {number} pivotX 船的軸心 x 位置
     */
    update(seconds, pivotX) {
      material.uniforms.time.value = seconds;
      mesh.position.x = pivotX;
    },
  };
}
