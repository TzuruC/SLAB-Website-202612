#version 300 es
// 擬真海面：深青綠底色、流動的脊狀波紋、太陽亮點，並以斜視相機投影，與船的透視方向一致（批次 1）
// 對照 shipwave.gif：深青綠海面、細密波紋、零星亮點
precision highp float;

uniform vec2 uResolution;   // 畫布像素尺寸
uniform float uTime;        // 秒，單調增加
uniform float uCurrentSpeed; // 海流速度：每秒移動幾個波紋單位（畫面中央 1 單位 = uWaveScale 像素）
uniform float uWaveScale;   // 畫面正中央一個最低頻波紋的像素寬度
uniform vec2 uCenter;       // 透視中心（船的中心）在畫布上的位置，像素，原點在左下
uniform float uUnit;        // 一個「船高」等於幾個畫布像素
uniform float uFocal;       // 相機焦距，單位是船高
uniform vec3 uAxis;         // 船身方向（朝船尾）在相機座標系的單位向量
uniform vec3 uCross;        // 橫向（與船身垂直、貼著水面）的單位向量
uniform vec3 uNormal;       // 水面法線，指向水面（相機座標系：x 右、y 下、z 前）
uniform vec2 uWakeOrigin;   // 船首在水面上的位置（沿船身 a、橫向 b）
uniform float uWakeLength;  // 船首到船尾的水面長度，尾流的距離都以它為單位
uniform vec2 uEdge[9];      // 近側船舷線：每點是（離船首的距離 s、橫向偏移 l），單位都是船長
uniform float uWakeOpacity; // 尾流濃度，轉場時淡出
uniform float uBurst;
uniform float uSeaFade;
uniform float uLoopSeconds;   // 泡沫循環一圈的秒數（等於船的循環 20 秒）
uniform float uInk;   // 1 = 給 ASCII 取樣用：白沫畫成中灰色（背景是近白），才會被換成字元
uniform float uGridPitch;   // 經緯線格距（畫布像素），對應 CSS 的 48px
// 背景底色：冷白底加上經緯線，與 ship-demo.scss 的 body 背景一致
vec3 paperColor() {
  float cssPixel = uGridPitch / 48.0;
  float fromTop = uResolution.y - gl_FragCoord.y;
  float onLine = max(step(mod(gl_FragCoord.x, uGridPitch), cssPixel - 0.001), step(mod(fromTop, uGridPitch), cssPixel - 0.001));
  return mix(vec3(0.980, 0.984, 0.988), vec3(0.890, 0.910, 0.929), onLine * (1.0 - uInk));   // 取樣用的版本不要格線，不然格線會被換成字元
}
// ===== 水線細邊參數（可自行調整；單位「像素」都是 CSS 像素）=====
#define RIM_SHIFT -1.0           // 細邊整條往船身側(正)或海面側(負)移動；負越大越往海面
#define RIM_HALF_WIDTH 6.0       // 細邊寬度的一半；總寬 = 2 倍（6 = 12px）
#define RIM_BOW_EXTRA 8.0        // 船首一帶額外往海面側加寬的像素（內緣位置不變）
#define RIM_ALPHA 0.9            // 細邊濃度（船中以後）；船首一帶固定 1.0
#define RIM_EDGE_NOISE 7.0       // 邊緣被雜訊推擠的像素；越大越不規則
#define RIM_BOW_EXTRA_START 0.03 // 船首額外加寬從這裡（船長倍數）才開始淡入；調大，船首最尖端不加寬，前方的角會變小，但側邊紅線可能再露出
#define RIM_START -0.002         // 細邊從船首起算的位置（船長倍數）；越大，正前方缺口越大
float gLateralPerPixel = 0.0;   // 畫面一個像素在水面橫向佔幾倍船長（算細邊用）
float gCover = 0.0;   // 這個像素是否已被白色背景蓋住（0 到 1）   // 0 = 海面完整，1 = 海面全透明（只剩跟著船的白沫）
uniform float uFront;       // 1 = 船前白沫圖層：只畫水線邊的白沫，輸出帶透明度，蓋在船的前面       // 0 到 1，落水瞬間尾流變寬變濃
out vec4 outColor;

float hash(vec2 point) {
  point = fract(point * vec2(123.34, 456.21));
  point += dot(point, point + 45.32);
  return fract(point.x * point.y);
}

float valueNoise(vec2 point) {
  vec2 cell = floor(point);
  vec2 local = fract(point);
  vec2 blend = local * local * local * (local * (local * 6.0 - 15.0) + 10.0);   // 五次曲線，避免方格痕跡
  return mix(
    mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x),
    mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), blend.x),
    blend.y);
}

// 波高：五層「脊狀」雜訊疊加，每層頻率加倍、振幅減半、漂移速度不同，波峰才會有銳利的線條感
// footprint：一個畫面像素在波紋座標上的寬度；細到比像素還小的層會淡出，避免遠處閃爍
float waveHeight(vec2 point, float time, float footprint) {
  float height = 0.0;
  float amplitude = 0.5;
  float frequency = 1.0;
  mat2 turn = mat2(0.454, -0.891, 0.891, 0.454);   // 每層轉約 63 度，讓各層的格線方向互相錯開
  // 海流：整片水往船尾（畫面右上）緩慢流動。波紋圖樣往 + 方向移動，所以參數取負；各層速度只差一點點，看起來才是同一條海流
  vec2 drift = vec2(-1.0, 0.0);
  for (int layer = 0; layer < 5; layer++) {
    float noiseValue = valueNoise(point * frequency + drift * time * uCurrentSpeed * (1.0 + 0.15 * float(layer)) + float(layer) * 17.3);
    float visible = 1.0 - smoothstep(0.55, 1.1, footprint * frequency);
    height += (1.0 - abs(2.0 * noiseValue - 1.0)) * amplitude * visible;
    point = turn * point;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return height;
}

// 近側船舷在距離 s 處的橫向偏移，由 uEdge 的折線內插；船尾之後沿最後一段的趨勢延伸
float edgeLateral(float distanceBehind) {
  if (distanceBehind <= uEdge[0].x) return uEdge[0].y;
  for (int segment = 0; segment < 8; segment++) {
    if (distanceBehind <= uEdge[segment + 1].x) {
      float span = max(uEdge[segment + 1].x - uEdge[segment].x, 0.0001);
      return mix(uEdge[segment].y, uEdge[segment + 1].y, (distanceBehind - uEdge[segment].x) / span);
    }
  }
  float slope = (uEdge[8].y - uEdge[7].y) / max(uEdge[8].x - uEdge[7].x, 0.0001);
  return uEdge[8].y + (distanceBehind - uEdge[8].x) * clamp(slope, -0.2, 0.2);
}

// 蕾絲狀泡沫用的雜訊：三層疊加，數值越高越有泡沫
float foamNoise(vec2 point) {
  float total = 0.0;
  float amplitude = 0.55;
  for (int layer = 0; layer < 4; layer++) {
    float noiseValue = valueNoise(point);
    float ridged = 1.0 - abs(2.0 * noiseValue - 1.0);       // 脊狀：細絲
    total += mix(noiseValue, ridged, 0.5) * amplitude;
    point = point * 2.15 + vec2(11.7, 5.3);
    amplitude *= 0.5;
  }
  return total / 0.94;
}

// 所有白沫的最高不透明度（不會有完全不透明的純白）
const float foamMaxAlpha = 0.9;

// 尾流：沿兩舷往後拉開的兩條白沫帶，帶青綠色光暈；兩帶之間偏暗，只有稀疏的細泡沫
// 可循環的泡沫雜訊：每 uLoopSeconds 秒（與船的 20 秒循環一致）回到完全相同的畫面
// 做法：同一張雜訊取「現在的位置」與「晚一個循環的位置」兩份，依循環進度交叉混合；
// 進度 0 時只有第一份，進度 1 時只有第二份，而第二份在進度 1 的位置恰好等於第一份在進度 0 的位置
float foamLoop(float distanceBehind, float lateral, vec2 scale, float time, float foamFlow) {
  float loopTime = mod(time, uLoopSeconds);
  float weight = loopTime / uLoopSeconds;
  float current = foamNoise(vec2((distanceBehind - foamFlow * loopTime) * scale.x, lateral * scale.y));
  float next = foamNoise(vec2((distanceBehind - foamFlow * (loopTime - uLoopSeconds)) * scale.x, lateral * scale.y));
  // 兩份混合會讓對比變低，用變異數補回，泡沫的疏密在循環中段才不會變淡
  float mean = 0.45;
  float norm = inversesqrt((1.0 - weight) * (1.0 - weight) + weight * weight);
  return mean + (mix(current, next, weight) - mean) * norm;
}

vec3 applyWake(vec3 color, vec2 ground, float time, float foamFlow) {
  float distanceBehind = (ground.x - uWakeOrigin.x) / uWakeLength;
  float lateral = (ground.y - uWakeOrigin.y) / uWakeLength;
  if (distanceBehind < -0.16 || uWakeOpacity <= 0.0) return color;
  float behind = max(distanceBehind, 0.0);
  float halfBeam = abs(edgeLateral(behind));
  float fromCenter = abs(lateral);

  // 白沫帶的中心離船舷一點點，隨距離往外擴；帶寬也隨距離變寬。落水時帶寬只略增，主要是船底周邊變濃（下面的 hug）
  float widen = 1.0 + 0.1 * uBurst;
  // 船中以後再更貼近船身；船首一帶船舷寬度接近 0，中心不能往內縮成負的，否則船鼻艏上方的白沫會出現破洞
  float bandCenter = max(halfBeam - 0.009 - 0.005 * smoothstep(0.25, 0.7, behind), 0.006);
  // 船艏附近的白線比船側寬 1/3，往船尾漸漸收回船側的寬度
  float bowWider = 1.0 + 0.3333 * (1.0 - smoothstep(0.0, 0.35, behind));
  float bandWidth = (0.012 + 0.009 * behind) * widen * bowWider;
  // 效能：離浪花帶很遠的像素，白沫、光暈、軌跡、亂流都已經小到看不見，不必再算那幾組雜訊（每個像素最花時間的部分）
  // 船尾之後（0.8 以後）才有亂流與軌跡，範圍要放寬到軌跡的寬度
  float reach = bandCenter + 10.0 * bandWidth;
  if (distanceBehind > 0.8) reach = max(reach, 3.2 * (halfBeam * 1.2 + 0.07 * max(distanceBehind - 1.0, 0.0)));
  if (fromCenter > reach) return color;
  // 船前白沫圖層只留近側（靠相機那一舷）水線邊的一圈，遠側與其他位置的結果一定是全透明，直接跳過
  if (uFront > 0.5 && lateral * sign(edgeLateral(behind)) <= -0.008) return color;
  // 白沫帶的邊緣用雜訊撕開，輪廓才不會是一條乾淨的曲線
  float bandTear = foamLoop(distanceBehind, lateral, vec2(26.0, 80.0), time, foamFlow) - 0.5;
  float offset = (fromCenter - bandCenter) / bandWidth + bandTear * 0.9;
  float band = exp(-offset * offset);
  // 船體極大、從遠處看，像浮標一樣只在水線邊有一圈白沫，船尾之後迅速消失，不拖長長的尾巴
  float fade = smoothstep(-0.015, 0.025, distanceBehind) * exp(-max(behind - 0.1, 0.0) * 0.5) * (1.0 - smoothstep(1.1, 1.3, behind));

  // 蕾絲狀：高頻雜訊沿水流往船尾移動，帶的中心泡沫密、邊緣只剩破碎的亮點
  // 船體極大：泡沫的紋理要粗、要大塊，跟著水緩緩漂，不要細碎快速的游艇式泡沫
  float lace = foamLoop(distanceBehind, lateral, vec2(18.0, 58.0), time, foamFlow);
  // 落水時，緊貼船舷的一圈窄帶變濃，不往外擴散
  float hugOffset = (fromCenter - (halfBeam - 0.002)) / 0.013;
  // 沿整條船舷都有（船腹到船尾也要），只從船首起漸入、船尾端稍減，不吃上面 fade 的快速衰減
  float hugAlong = smoothstep(-0.03, 0.05, distanceBehind) * (1.0 - 0.4 * smoothstep(0.6, 1.0, behind)) * (1.0 - smoothstep(1.1, 1.25, behind));
  // 下沉激起的額外白沫：船首到船中全量，船中以後只留一半，貼著船身，不往外散；航行中的白沫不受影響，下沉時也不會被減弱
  float hug = exp(-hugOffset * hugOffset) * hugAlong * uBurst * (1.0 - 0.5 * smoothstep(0.2, 0.3, behind)) * (1.0 - smoothstep(0.97, 1.1, behind));   // 船尾之後的白沫不是下沉激起的，是海水慣性帶出來的，不吃下沉加濃
  // 落水時，最白的只有緊貼船舷的那一圈；外側較寬的白沫帶反而降低濃度，不能比它白
  // 船艏一帶白沫要連續不能有破洞：額外加濃，讓蕾絲雜訊的缺口補起來
  float bowSolid = 1.0 - smoothstep(0.0, 0.3, behind);
  float density = band * fade + hug * 1.3 + 0.55 * bowSolid * band * fade;   // 要乘 fade，否則船首前方的水面也會長出白沫條紋
  float foam = smoothstep(0.48, 0.74, lace + (density - 0.75) * 0.8);
  // 水線細邊：沿整條船舷（球鼻艏兩側到船尾；球鼻艏正前方刻意不接，要有缺口）貼著船底邊緣，固定約 16 個 CSS 像素寬的淡色浪，不隨距離變寬、不斷開
  float rimPixel = gLateralPerPixel * (uGridPitch / 48.0);
  // 船首一帶（bowSolid）細邊往海面側多加寬，蓋住船底裁切邊外多出來的一條細紅線；內緣位置不變
  float rimHalf = RIM_HALF_WIDTH + RIM_BOW_EXTRA * bowSolid * smoothstep(RIM_BOW_EXTRA_START - 0.03, RIM_BOW_EXTRA_START + 0.03, distanceBehind);
  float rimOffset = (fromCenter - bandCenter) / max(rimPixel, 0.00001) + RIM_SHIFT - (rimHalf - RIM_HALF_WIDTH);
  float rimAlong = smoothstep(RIM_START, RIM_START + 0.016, distanceBehind) * (1.0 - smoothstep(1.0, 1.1, behind));
  float rim = (1.0 - smoothstep(rimHalf - 4.0, rimHalf, abs(rimOffset + bandTear * RIM_EDGE_NOISE + (lace - 0.45) * 5.0))) * rimAlong * mix(0.15 + 0.85 * smoothstep(0.35, 0.65, lace), 1.0, bowSolid);
  foam = max(foam, rim * mix(RIM_ALPHA, 1.0, bowSolid));

  // 青綠色光暈：白沫周圍較寬的充氣海水
  float halo = exp(-pow((fromCenter - bandCenter) / (bandWidth * 3.2), 2.0)) * fade * (0.45 + 0.9 * lace);
  color = mix(color, vec3(0.08, 0.50, 0.46), clamp(halo * 0.6, 0.0, 1.0) * uWakeOpacity * (1.0 - uFront) * (1.0 - gCover));

  // 兩帶之間（船尾之後）：偏暗的亂流，只有稀疏的細泡沫
  float wash = 0.4 * smoothstep(0.8, 1.05, distanceBehind) * (1.0 - smoothstep(1.05, 1.3, distanceBehind)) * (1.0 - smoothstep(halfBeam * 0.7, halfBeam * 1.5, fromCenter)) * exp(-max(distanceBehind - 1.0, 0.0) * 1.3);
  color *= 1.0 - 0.3 * wash * uWakeOpacity * (1.0 - uFront) * (1.0 - gCover);
  float streaks = foamLoop(distanceBehind, lateral, vec2(22.0, 68.0), time, foamFlow);
  foam = max(foam, wash * smoothstep(0.62, 0.8, streaks) * 0.7);

  // 泡沫的色澤：稀薄處偏青綠，濃密處才是純白；再乘上一點雜訊，不要整片一樣亮
  float thickness = smoothstep(0.55, 1.15, density * 0.9 + lace * 0.6);
  // 船尾之後的遠處尾流：越遠越透明、越偏青綠，不要太白
  float farWake = smoothstep(0.8, 1.5, distanceBehind);
  thickness *= 1.0 - 0.75 * farWake;
  foam *= 1.0 - 0.45 * farWake;
  // 船尾後方的浪花是海水慣性造成：形狀保留，但透明度壓到約 0.5，不能白到像高速航行
  float sternSoft = smoothstep(0.97, 1.12, behind);
  foam *= 1.0 - 0.5 * sternSoft;
  thickness *= 1.0 - 0.6 * sternSoft;
  // 船前白沫圖層：只留水線邊緣一圈（蓋住照片被水線切掉的邊），往船身內、往海面都很快淡掉
  // 只留近側（靠相機這一舷），遠側的白沫在船的另一邊，不能蓋到船身上
  float nearSide = smoothstep(-0.008, 0.01, lateral * sign(edgeLateral(behind)));
  float frontMask = exp(-pow((fromCenter - bandCenter) / 0.034, 2.0)) * nearSide;   // 中心與白沫帶一致，避免銜接處出現破洞
  foam = mix(foam, clamp(foam * 1.15, 0.0, 1.0) * frontMask, uFront);
  vec3 foamColor = mix(vec3(0.45, 0.80, 0.77), vec3(0.88, 0.97, 0.96), thickness * 0.8) * (0.9 + 0.1 * lace);
  // 海面淡成透明（紙色）後，白沫底下的青綠也跟著變成背景的純白
  foamColor = mix(foamColor, paperColor(), gCover);
  foamColor = mix(foamColor, vec3(0.58) * (0.85 + 0.15 * lace), uInk);
  // 白底分鏡的船首一帶：浪花完全不透明，不讓底下紅色船底透出來
  float foamAlphaCap = mix(foamMaxAlpha, 1.0, gCover * bowSolid);
  color = mix(color, foamColor, clamp(foam, 0.0, 1.0) * uWakeOpacity * foamAlphaCap);

  // 船尾之後的行駛軌跡：很淡、很長，沿航向慢慢變寬變透明，只有稀疏的細碎泡沫與一點淡青色
  float sternDistance = max(distanceBehind - 1.0, 0.0);
  // 軌跡只拖到船尾後約 0.2 倍船長
  float trailEnd = 1.3;
  float trailWidth = halfBeam * 1.2 + 0.07 * sternDistance;
  float trailAcross = exp(-pow(lateral / trailWidth, 2.0));
  float trailAlong = smoothstep(0.9, 1.15, distanceBehind) * (1.0 - smoothstep(1.0, trailEnd, distanceBehind));
  float trailNoise = foamLoop(distanceBehind, lateral, vec2(12.0, 38.0), time, foamFlow);
  float trail = trailAcross * trailAlong * (1.0 - uFront) * (1.0 - gCover);   // 海面透明後，船尾軌跡的海色也要一起退掉
  color = mix(color, vec3(0.10, 0.52, 0.48), trail * 0.4 * uWakeOpacity);
  color = mix(color, vec3(0.80, 0.95, 0.94), trail * smoothstep(0.5, 0.8, trailNoise) * 0.5 * uWakeOpacity);


  return color;
}

void main() {
  // 海面退場像 animate.css 的 slideInUp：白色背景從畫面下緣往上滑入蓋住海面（海面本身不動），白沫留在船邊
  float edge = mix(-4.0, uResolution.y + 4.0, uSeaFade);
  gCover = 1.0 - smoothstep(edge - 2.0, edge + 2.0, gl_FragCoord.y);
  // 斜視投影：沿用船圖的兩點透視。畫面像素 -> 射線 -> 水面上的位置（沿船身 a、橫向 b）
  vec2 offset = vec2(gl_FragCoord.x - uCenter.x, uCenter.y - gl_FragCoord.y) / uUnit;   // y 轉成向下
  vec3 ray = vec3(offset, uFocal);
  float facing = max(dot(ray, uNormal), 0.02);
  float distanceToWater = 1.0 / facing;
  vec3 hit = ray * distanceToWater;
  vec2 ground = vec2(dot(hit, uAxis), dot(hit, uCross));
  gLateralPerPixel = length(vec2(dFdx(ground.y), dFdy(ground.y))) / uWakeLength;

  // 畫面中心一個像素在水面上的長度，使中心的波紋大小等於 uWaveScale 個像素
  float centerDistance = 1.0 / (uFocal * uNormal.z);
  // 水面上一個波紋單位有多長，換算成尾流的流速（尾流跟著水一起漂，所以速度與海流同步）
  float groundPerWaveUnit = centerDistance * uWaveScale / uUnit;
  float foamFlow = uCurrentSpeed * 1.15 * groundPerWaveUnit / uWakeLength;

  // 船前白沫圖層：分別在全黑與全白的底上算一次，由差值還原出透明度與預乘顏色
  if (uFront > 0.5) {
    vec3 onBlack = applyWake(vec3(0.0), ground, uTime, foamFlow);
    vec3 onWhite = applyWake(vec3(1.0), ground, uTime, foamFlow);
    float alpha = clamp(1.0 - (onWhite.g - onBlack.g), 0.0, 1.0);
    outColor = vec4(onBlack, alpha);
    return;
  }
  // 白色背景已經完全蓋住海面（分鏡 2、3）：不必算海面的波浪，只畫白沫。
  // 用 uniform 判斷，同一張畫面的每個像素走同一條路，不影響後面的偏微分運算
  if (uSeaFade >= 0.999) {
    outColor = vec4(applyWake(paperColor(), ground, uTime, foamFlow), 1.0);
    return;
  }
  vec2 point = ground * uUnit / (centerDistance * uWaveScale);
  vec2 footprintVector = fwidth(point);
  float footprint = max(footprintVector.x, footprintVector.y);
  float step = 1.0 / uWaveScale;

  float center = waveHeight(point, uTime, footprint);
  float alongHeight = waveHeight(point + vec2(step, 0.0), uTime, footprint);
  float acrossHeight = waveHeight(point + vec2(0.0, step), uTime, footprint);
  vec2 slope = vec2(alongHeight - center, acrossHeight - center) / step;
  // 水面法線：垂直於水面的向量（朝相機），再依坡度往船身、橫向兩個方向傾斜
  vec3 up = -uNormal;
  vec3 normal = normalize(up - uAxis * slope.x * 0.34 - uCross * slope.y * 0.34);
  vec3 viewDirection = -normalize(ray);

  // 底色：深處偏黑青，波峰與迎光面偏亮青；另加大範圍的明暗起伏，避免整片太均勻
  float broad = valueNoise(point / 9.0 + uTime * 0.01);
  vec3 deep = vec3(0.016, 0.115, 0.135);
  vec3 shallow = vec3(0.04, 0.25, 0.27);
  float lift = smoothstep(0.35, 1.25, center) * 0.55 + clamp(slope.x * 0.05 + slope.y * 0.04 + 0.2, 0.0, 0.45);
  vec3 color = mix(deep, shallow, clamp(lift, 0.0, 1.0));
  color *= 0.78 + 0.45 * broad;

  // 越遠、視線越貼近水面，反射的天光越多，遠處海面略微泛亮，加強縱深
  float fresnel = pow(1.0 - max(dot(normal, viewDirection), 0.0), 4.0);
  color += vec3(0.10, 0.22, 0.24) * fresnel * 0.6;

  // 太陽高光：只有朝向太陽的小面才會亮，形成零星的亮點
  vec3 sun = normalize(up * 0.75 - uAxis * 0.35 + uCross * 0.3);
  vec3 halfway = normalize(sun + viewDirection);
  float glint = pow(max(dot(normal, halfway), 0.0), 260.0);
  color += vec3(0.85, 0.97, 0.95) * glint * 0.9;

  color = mix(color, paperColor(), gCover);
  color = applyWake(color, ground, uTime, foamFlow);

  outColor = vec4(color, 1.0);
}
