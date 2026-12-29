'use strict';

/**
 * 3D 화면 총괄: 카메라, 해·달과 밤낮, 그림자, 빛 번짐(bloom), 화질 자동 조절.
 *  #gl 캔버스에 3D 를 그리고, 그 위의 투명한 #map 캔버스에 이름표·체력바를 renderer.js 가 그린다.
 *  WebGL 을 못 쓰거나 너무 느린 기기는 HG.gl.on 이 false 가 되어 기존 2D 화면으로 돌아간다.
 */
(function () {
const T = window.THREE, HG = window.HG, GL = window.HG_GL;
const canvas = document.getElementById('gl');
const api = HG.gl = { on: false, level: '2d', build() {}, frame() {}, set() {}, levels: ['auto', 'high', 'medium', 'low', '2d'] };
let pref = 'auto';
try { pref = localStorage.getItem('hg:gfx') || 'auto'; } catch (e) { /* 저장소를 못 쓰면 자동 */ }
api.pref = pref;
const save = (v) => { api.pref = v; try { localStorage.setItem('hg:gfx', v); } catch (e) { /* 무시 */ } };
api.set = (v) => { save(v); location.reload(); };
if (!T || !GL || !GL.World || !canvas || pref === '2d') { if (canvas) canvas.style.display = 'none'; return; }

const phone = window.innerWidth < 900 || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const PRESET = {
  high: { dpr: 2, res: 5, trees: 7, shadows: 2048, bloom: true, lights: 3, fx: 3600, cars: 130, shots: 240, terr: 7, aa: true },
  medium: { dpr: 1.6, res: 4, trees: 4, shadows: 1024, bloom: false, lights: 1, fx: 1700, cars: 50, shots: 110, terr: 5, aa: true },
  low: { dpr: 1, res: 3, trees: 2, shadows: 0, bloom: false, lights: 0, fx: 700, cars: 16, shots: 60, terr: 4, aa: false },
};
const level = PRESET[pref] ? pref : phone ? 'medium' : 'high', Q = PRESET[level];
let R;
try {
  R = new T.WebGLRenderer({ canvas, antialias: Q.aa && !Q.bloom, powerPreference: 'high-performance', stencil: false });
} catch (e) { canvas.style.display = 'none'; return; }
R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.12; R.outputColorSpace = T.SRGBColorSpace;
R.shadowMap.enabled = !!Q.shadows; R.shadowMap.type = T.PCFSoftShadowMap;
api.on = true; api.level = level; api.info = R.info;

const FOV = 38, TAN = Math.tan((FOV * Math.PI) / 360);
const cam = new T.PerspectiveCamera(FOV, 1, 0.5, 400), U = GL.uniforms;
let world = null, units = null, fx = null, composer = null, bloom = null, sun = null, hemi = null, W = 1, H = 1, dpr = 1, camKey = '';
const vp = new T.Matrix4(), inv = new T.Matrix4(), v = new T.Vector3(), shakeV = new T.Vector3();
let shaking = 0;

function resize() {
  W = window.innerWidth; H = window.innerHeight;
  R.setPixelRatio(dpr); R.setSize(W, H, false); canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  if (composer) { composer.setPixelRatio(dpr); composer.setSize(W, H); }
  cam.aspect = W / H; cam.updateProjectionMatrix(); camKey = '';
}
dpr = Math.min(Q.dpr, window.devicePixelRatio || 1);
window.addEventListener('resize', resize);

/* ---------------------------------------------------------------- 카메라 */
// HG.camera.zoom 은 "화면 중심에서 타일 하나가 몇 픽셀인가". 멀면 위에서, 가까우면 비스듬히 본다.
function syncCam() {
  const c = HG.camera, k = c.x + ',' + c.y + ',' + c.zoom + ',' + shaking;
  if (k === camKey) return;
  camKey = k;
  const t = Math.max(0, Math.min(1, Math.log(c.zoom / 7) / Math.log(9.2))), tilt = ((66 - 27 * t) * Math.PI) / 180, d = H / (2 * TAN * c.zoom);
  cam.position.set(c.x, 0.2 + Math.sin(tilt) * d, c.y + Math.cos(tilt) * d).add(shakeV);
  v.set(c.x, 0.2, c.y); cam.lookAt(v); cam.near = Math.max(0.2, d * 0.12); cam.far = d * 5 + 90; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); inv.copy(vp).invert();
  U.uFog.value.set(d * 1.7, d * 4.2 + 50); api.dist = d;
}
api.toScreen = (x, y, h) => {
  syncCam();
  const e = vp.elements, z = h === undefined ? (world ? world.G.ground(x, y) : 0) : h;
  const w = e[3] * x + e[7] * z + e[11] * y + e[15];
  if (w <= 0) return { x: -9999, y: -9999, w: 1 };
  return { x: ((e[0] * x + e[4] * z + e[8] * y + e[12]) / w * 0.5 + 0.5) * W, y: (0.5 - (e[1] * x + e[5] * z + e[9] * y + e[13]) / w * 0.5) * H, w };
};
// 화면 → 땅. flat 이면 평면(끌기·확대 기준점용), 아니면 언덕 높이까지 따진다
api.toTile = (sx, sy, flat) => {
  syncCam();
  v.set((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).applyMatrix4(inv);
  const o = cam.position, dx = v.x - o.x, dy = Math.min(-1e-3, v.y - o.y), dz = v.z - o.z;
  let h = 0.2, x = 0, y = 0;
  for (let i = 0; i < (flat ? 1 : 5); i++) { const k = Math.min(500, (h - o.y) / dy); x = o.x + dx * k; y = o.z + dz * k; if (!flat && world) h = world.G.ground(x, y); }
  return { x, y };
};
// 화면 한 점에서 타일 하나의 픽셀 크기
api.scaleAt = (w) => H / (2 * TAN) / w;

/* ---------------------------------------------------------------- 하늘과 빛 */
const mixC = (a, b, t) => a.clone().lerp(b, t);
const C = (h) => new T.Color(h);
const SKY = { day: C(0x9cc4e4), dusk: C(0xd98f68), night: C(0x0c1626) }, SUN = { day: C(0xfff2dc), dusk: C(0xff9a55), moon: C(0x8fb0e8) }, GROUND = C(0x5a5240);
let phase0 = 0.12;
function light(now) {
  const p = (phase0 + now / 1000 / 330) % 1; // 5분 30초에 하루
  const day = p < 0.72, k = day ? p / 0.72 : (p - 0.72) / 0.28;
  const S = GL.math.smooth, dusk = day ? Math.max(1 - S(0, 0.16, k), S(0.82, 1, k)) : 0;
  const night = day ? S(0.9, 1, k) * 0.5 + (1 - S(0, 0.1, k)) * 0.5 : 0.5 + 0.5 * Math.min(S(0, 0.2, k), 1 - S(0.8, 1, k));
  const az = day ? -1.15 + k * 2.3 : 0.7 - k * 1.4, el = day ? 0.42 + Math.sin(k * Math.PI) * 0.62 : 0.85;
  U.uSun.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el) * 0.6 + 0.35).normalize();
  U.uNight.value = night;
  const edge = day ? Math.min(1, Math.min(k / 0.06, (1 - k) / 0.06)) : Math.min(1, Math.min(k / 0.12, (1 - k) / 0.12)); // 해와 달이 바뀔 때 빛을 줄여 튀지 않게
  sun.color.copy(day ? mixC(SUN.day, SUN.dusk, dusk) : SUN.moon); sun.intensity = (day ? 3.1 - dusk * 0.9 : 1.6) * (0.15 + 0.85 * edge);
  const sky = mixC(mixC(SKY.day, SKY.dusk, dusk * (day ? 0.75 : 0)), SKY.night, night * 0.95);
  hemi.color.copy(mixC(C(0xcfe3f7), C(0x5a78b0), night)); hemi.groundColor.copy(GROUND); hemi.intensity = 1.25 - night * 0.2;
  U.uSky.value.copy(sky); U.uFogCol.value.copy(sky); world.scene.fog.color.copy(sky); R.setClearColor(sky);
  U.uSunCol.value.copy(sun.color).multiplyScalar(day ? 1 : 0.2);
  // 그림자 카메라는 보는 곳만 따라다닌다
  const c = HG.camera, r = Math.min(44, Math.max(7, (Math.max(W, H * 1.35) / c.zoom) * 0.62));
  if (Q.shadows) {
    const s = sun.shadow.camera; if (Math.abs(s.right - r) > 0.5) { s.left = s.bottom = -r; s.right = s.top = r; s.updateProjectionMatrix(); }
    const g = (r * 2) / Q.shadows * 8, tx = Math.round(c.x / g) * g, tz = Math.round((c.y - 1) / g) * g;
    sun.target.position.set(tx, 0, tz); sun.position.copy(U.uSun.value).multiplyScalar(60).add(sun.target.position); sun.target.updateMatrixWorld();
  } else sun.position.copy(U.uSun.value).multiplyScalar(60);
}

/* ---------------------------------------------------------------- 세계 만들기 */
api.build = (g) => {
  if (world) { world.dispose(); world = null; }
  world = new GL.World(g, Q); const sc = world.scene;
  sc.fog = new T.Fog(0x9cc4e4, 60, 200);
  hemi = new T.HemisphereLight(0xcfe3f7, 0x5a5240, 1.2); sun = new T.DirectionalLight(0xffffff, 3); sc.add(hemi, sun, sun.target);
  if (Q.shadows) { sun.castShadow = true; sun.shadow.mapSize.set(Q.shadows, Q.shadows); sun.shadow.camera.near = 5; sun.shadow.camera.far = 130; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3; }
  units = new GL.Units(world); fx = new GL.Fx(world, units, Q);
  api.world = world; api.fx = fx; api.units = units;
  composer = null;
  if (Q.bloom) {
    const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
    composer = new T.EffectComposer(R, rt); composer.addPass(new T.RenderPass(sc, cam));
    bloom = new T.UnrealBloomPass(new T.Vector2(W / 2, H / 2), 0.42, 0.55, 0.92); composer.addPass(bloom); composer.addPass(new T.OutputPass());
  }
  phase0 = 0.12 - (performance.now() / 1000 / 330) % 1; if (phase0 < 0) phase0 += 1; // 새 판은 아침에 시작
  resize();
};
api.territory = (g) => { if (world) world.setTerritory(g, false); };

/* ---------------------------------------------------------------- 한 프레임 + 자동 화질 */
let acc = 0, cnt = 0, bad = 0, step = 0;
function adapt(dt) {
  if (api.pref !== 'auto' || document.hidden) return;
  acc += dt; cnt++;
  if (acc < 2.5) return;
  const ms = (acc / cnt) * 1000; acc = 0; cnt = 0;
  if (ms < 27) { bad = 0; return; }
  if (++bad < 2) return; // 5초 연속 느릴 때만 한 단계 내린다
  bad = 0; step++;
  if (step === 1) dpr = Math.max(0.9, dpr * 0.75);
  else if (step === 2 && composer) { composer = null; }
  else if (step === 3 && Q.shadows) { sun.castShadow = false; }
  else if (step === 4) dpr = Math.max(0.7, dpr * 0.75);
  else if (step >= 6 && ms > 95) { save('low'); location.reload(); return; }
  resize();
}
api.frame = (g, now, dt, gt) => {
  U.uTime.value = (now / 1000) % 3600;
  if (fx.shake > 0) { shaking = fx.shake; const a = fx.shake * 0.22 * Math.min(2, (api.dist || 20) / 18); shakeV.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a); camKey = ''; } else if (shaking) { shaking = 0; shakeV.set(0, 0, 0); }
  syncCam(); light(now);
  world.update(g, dt); units.update(g, now, HG.camera.zoom); fx.update(g, now, dt, gt);
  const sc = (H * dpr) / (2 * TAN); fx.fire.mat.uniforms.uScale.value = sc; fx.smoke.mat.uniforms.uScale.value = sc;
  world.scene.fog.near = U.uFog.value.x; world.scene.fog.far = U.uFog.value.y;
  if (composer) composer.render(dt); else R.render(world.scene, cam);
  adapt(dt);
};
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); api.on = false; canvas.style.display = 'none'; HG.terrDirty = true; if (HG.toast) HG.toast('그래픽 장치가 끊겨 2D 화면으로 바꿉니다', true); });
resize();
})();
