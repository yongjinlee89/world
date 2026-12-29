'use strict';

/**
 * 3D 세계: 지형(높이맵 + 절차적 셰이더), 바다·강, 도로와 자동차, 숲, 도시 건물, 불가사의, 영토 색.
 *  서버가 보낸 타일·경로·소유권만으로 브라우저에서 전부 만든다 — 텍스처 파일도, 추가 트래픽도 없다.
 *  좌표계: x = 타일 x, z = 타일 y, y = 높이. 타일 중심이 정수 좌표이고 해수면은 y = 0.
 */
(function () {
const T = window.THREE;
if (!T) return;
const GL = window.HG_GL = window.HG_GL || {};

/* ---------------------------------------------------------------- 공용 수학 */
function hash(x, y, s) {
  let h = Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(s | 0, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
GL.math = { hash, vnoise, lerp, clamp01, smooth, hexRgb };

// 차이킨 곡선 (칸 단위 경로 → 매끈한 선)
function chaikin(pts, it) {
  let p = pts;
  for (let k = 0; k < it && p.length > 2; k++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1];
      q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}
const toPts = (flat, jit, s) => { const o = []; for (let k = 0; k < flat.length; k += 2) { const e = k === 0 || k === flat.length - 2; o.push([flat[k] + (e ? 0 : (hash(flat[k], flat[k + 1], s) - 0.5) * jit), flat[k + 1] + (e ? 0 : (hash(flat[k], flat[k + 1], s + 1) - 0.5) * jit)]); } return o; };

// 모든 셰이더가 함께 쓰는 값
const U = GL.uniforms = {
  uTime: { value: 0 }, uNight: { value: 0 }, uSun: { value: new T.Vector3(0.5, 0.8, 0.3) }, uSunCol: { value: new T.Color(1, 1, 1) },
  uSky: { value: new T.Color(0.6, 0.75, 0.9) }, uNoise: { value: null }, uFogCol: { value: new T.Color(0.6, 0.7, 0.8) }, uFog: { value: new T.Vector2(60, 160) },
};

// 반복 무늬 노이즈 텍스처 (rgba 네 채널이 서로 다른 노이즈)
function noiseTexture() {
  const N = 256, d = new Uint8Array(N * N * 4);
  const tile = (x, y, f, s) => { // 이음매 없는 값 노이즈
    const xi = Math.floor(x * f), yi = Math.floor(y * f), fx = x * f - xi, fy = y * f - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const h = (a, b) => hash(((a % f) + f) % f, ((b % f) + f) % f, s);
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    for (let c = 0; c < 4; c++) {
      let v = 0, a = 0.5, f = 4 << (c & 1);
      for (let o = 0; o < 5; o++) { v += a * tile(x / N, y / N, f, c * 31 + o); a *= 0.55; f *= 2; }
      d[i + c] = Math.max(0, Math.min(255, (v / 0.95 - 0.12) * 330));
    }
  }
  const t = new T.DataTexture(d, N, N, T.RGBAFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/* ================================================================== 높이맵 */
const BASE = { plain: 0.17, road: 0.17, forest: 0.21, hill: 0.48, mountain: 1.05, peak: 1.85, river: 0.12, urban: 0.2 };
const ROUGH = { hill: 0.24, mountain: 0.85, peak: 1.25, forest: 0.05, plain: 0.035 };

function buildHeight(map, res) {
  const { w, h, tiles } = map;
  // 물 깊이: 육지에서 멀수록 깊다
  const dist = new Int16Array(w * h).fill(99), q = [];
  for (let i = 0; i < w * h; i++) if (tiles[i] !== 'water') { dist[i] = 0; q.push(i); }
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % w, y = (i - x) / w;
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + ox, ny = y + oy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const j = ny * w + nx; if (dist[j] > dist[i] + 1) { dist[j] = dist[i] + 1; q.push(j); } }
  }
  const E = new Float32Array(w * h), Rg = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const t = tiles[i];
    E[i] = t === 'water' ? -0.2 - Math.min(5, dist[i]) * 0.26 : BASE[t] ?? 0.17;
    Rg[i] = t === 'water' ? 0.05 : ROUGH[t] || 0.02;
  }
  const at = (A, x, y) => (x < 0 || y < 0 || x >= w || y >= h ? (A === E ? -1.6 : 0.05) : A[y * w + x]);
  // 3차 B-스플라인: 칸 경계가 보이지 않는 매끈한 보간
  const spline = (A, fx, fy) => {
    const xi = Math.floor(fx), yi = Math.floor(fy), tx = fx - xi, ty = fy - yi;
    const W = (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
    const wx = W(tx), wy = W(ty);
    let s = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += wx[i] * wy[j] * at(A, xi - 1 + i, yi - 1 + j);
    return s;
  };
  const cols = w * res + 1, rows = h * res + 1;
  const H = new Float32Array(cols * rows), Bare = new Float32Array(cols * rows);
  const flat = new Float32Array(cols * rows), chan = new Float32Array(cols * rows), lvl = new Float32Array(cols * rows).fill(9);
  const stamp = (px, py, r, fn) => {
    const cx = (px + 0.5) * res, cy = (py + 0.5) * res, rr = Math.ceil(r * res);
    for (let y = Math.max(0, Math.floor(cy - rr)); y <= Math.min(rows - 1, cy + rr); y++) for (let x = Math.max(0, Math.floor(cx - rr)); x <= Math.min(cols - 1, cx + rr); x++) {
      const d = Math.hypot(x - cx, y - cy) / res;
      if (d <= r) fn(y * cols + x, d);
    }
  };
  const roads = (map.roads || []).map((r) => chaikin(toPts(r, 0, 0), 3));
  for (const r of roads) for (const [x, y] of r) stamp(x, y, 0.75, (i, d) => { flat[i] = Math.max(flat[i], 1 - smooth(0.25, 0.75, d)); });
  for (const c of map.cityList) { const R = 0.95 + c.size * 0.32; stamp(c.x, c.y, R + 0.6, (i, d) => { flat[i] = Math.max(flat[i], 1 - smooth(R - 0.2, R + 0.6, d)); }); }

  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const fx = x / res - 0.5, fy = y / res - 0.5, i = y * cols + x;
    const e = spline(E, fx, fy), r = spline(Rg, fx, fy) * (1 - flat[i] * 0.96);
    // 산은 능선 노이즈, 평지는 잔물결
    let ridge = 0, a = 0.55, f = 0.55;
    if (r > 0.08) for (let o = 0; o < 4; o++) { const n = 1 - Math.abs(vnoise(fx * f, fy * f, 11 + o) * 2 - 1); ridge += a * n * n; a *= 0.5; f *= 2.05; }
    const soft = (vnoise(fx * 0.8, fy * 0.8, 5) - 0.5) + (vnoise(fx * 2.1, fy * 2.1, 6) - 0.5) * 0.5;
    H[i] = Bare[i] = e + (r > 0.08 ? (ridge - 0.42) * r : 0) + soft * Math.min(0.09, r + 0.02);
    // 도시·도로 터는 절대 물에 잠기지 않는다
    if (flat[i] > 0.3 && e > -0.12) H[i] = Bare[i] = Math.max(H[i], 0.1 * flat[i] + 0.02);
  }
  const grid = { cols, rows, res, w, h, H, Bare };
  const get = (A, x, y) => {
    const fx = Math.max(0, Math.min(cols - 1.001, (x + 0.5) * res)), fy = Math.max(0, Math.min(rows - 1.001, (y + 0.5) * res));
    const xi = fx | 0, yi = fy | 0, tx = fx - xi, ty = fy - yi, i = yi * cols + xi;
    return (A[i] * (1 - tx) + A[i + 1] * tx) * (1 - ty) + (A[i + cols] * (1 - tx) + A[i + cols + 1] * tx) * ty;
  };
  // 강: 하류로 갈수록 낮아지는 수면을 정하고 그 아래로 골짜기를 판다
  const rivers = (map.rivers || []).map((flatP, ri) => {
    const p = chaikin(toPts(flatP, 0.4, 70 + ri), 3), n = p.length;
    let L = Infinity;
    const lv = p.map(([x, y]) => (L = Math.min(L, Math.max(0.015, get(Bare, x, y) - 0.07))));
    const wd = p.map((_, i) => 0.1 + 0.22 * Math.pow(i / (n - 1), 0.8));
    p.forEach(([x, y], i) => stamp(x, y, wd[i] + 0.55, (k, d) => {
      const c = 1 - smooth(wd[i] * 0.55, wd[i] + 0.5, d);
      if (c > chan[k]) chan[k] = c;
      if (lv[i] < lvl[k]) lvl[k] = lv[i];
    }));
    return { p, lv, wd };
  });
  for (let i = 0; i < H.length; i++) if (chan[i] > 0) H[i] = Math.min(H[i], lerp(H[i], lvl[i] - 0.13, chan[i]));
  grid.at = (x, y) => get(H, x, y);
  grid.bare = (x, y) => get(Bare, x, y);
  grid.ground = (x, y) => Math.max(0, get(H, x, y)); // 물 위에서는 해수면
  grid.roads = roads; grid.rivers = rivers; grid.flat = flat; grid.tiles = tiles;
  return grid;
}

/* ================================================================== 지형 메시 */
function buildTerrain(world, map, G) {
  const { cols, rows, res, H } = G, { w, h, tiles } = map;
  const N = cols * rows, pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), mix = new Float32Array(N * 4);
  const cityD = new Float32Array(w * h).fill(99);
  for (const c of map.cityList) for (let y = Math.max(0, c.y - 5); y <= Math.min(h - 1, c.y + 5); y++) for (let x = Math.max(0, c.x - 5); x <= Math.min(w - 1, c.x + 5); x++) cityD[y * w + x] = Math.min(cityD[y * w + x], Math.hypot(x - c.x, y - c.y) - c.size * 0.35);
  const tw = (k, x, y) => { // 칸 종류의 부드러운 가중치 (이중선형)
    const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi;
    const v = (a, b) => (a < 0 || b < 0 || a >= w || b >= h ? 0 : k(b * w + a));
    return lerp(lerp(v(xi, yi), v(xi + 1, yi), tx), lerp(v(xi, yi + 1), v(xi + 1, yi + 1), tx), ty);
  };
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x, fx = x / res - 0.5, fy = y / res - 0.5;
    pos[i * 3] = fx; pos[i * 3 + 1] = H[i]; pos[i * 3 + 2] = fy;
    const l = H[x > 0 ? i - 1 : i], r = H[x < cols - 1 ? i + 1 : i], u = H[y > 0 ? i - cols : i], d = H[y < rows - 1 ? i + cols : i];
    const nx = (l - r) * res * 0.5, nz = (u - d) * res * 0.5, L = Math.hypot(nx, 1, nz);
    nor[i * 3] = nx / L; nor[i * 3 + 1] = 1 / L; nor[i * 3 + 2] = nz / L;
    mix[i * 4] = tw((k) => (tiles[k] === 'forest' ? 1 : 0), fx, fy);
    mix[i * 4 + 1] = tw((k) => (tiles[k] === 'hill' ? 0.6 : tiles[k] === 'mountain' || tiles[k] === 'peak' ? 1 : 0), fx, fy);
    mix[i * 4 + 3] = tw((k) => (tiles[k] === 'plain' || tiles[k] === 'road' ? smooth(4.2, 1.2, cityD[k]) : 0), fx, fy); // 농경지
  }
  for (const c of map.cityList) { // 도심 포장
    const R = 0.62 + c.size * 0.3;
    const x0 = Math.floor((c.x + 0.5 - R - 0.5) * res), x1 = Math.ceil((c.x + 0.5 + R + 0.5) * res), y0 = Math.floor((c.y + 0.5 - R - 0.5) * res), y1 = Math.ceil((c.y + 0.5 + R + 0.5) * res);
    for (let y = Math.max(0, y0); y <= Math.min(rows - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(cols - 1, x1); x++) {
      const d = Math.hypot(x / res - 0.5 - c.x, y / res - 0.5 - c.y), i = y * cols + x;
      mix[i * 4 + 2] = Math.max(mix[i * 4 + 2], 1 - smooth(R - 0.25, R + 0.2, d));
    }
  }
  const idx = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let k = 0;
  for (let y = 0; y < rows - 1; y++) for (let x = 0; x < cols - 1; x++) { const a = y * cols + x, b = a + 1, c = a + cols, d = c + 1; if ((x + y) & 1) { idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d; } else { idx[k++] = a; idx[k++] = c; idx[k++] = d; idx[k++] = a; idx[k++] = d; idx[k++] = b; } }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3)); geo.setAttribute('aMix', new T.BufferAttribute(mix, 4));
  geo.setIndex(new T.BufferAttribute(idx, 1));
  const tu = world.terrU = { uTerrA: { value: null }, uTerrB: { value: null }, uTerrK: { value: 1 }, uMap: { value: new T.Vector2(w, h) }, uFocus: { value: new T.Vector4(0, 0, 0, 0) } };
  const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, tu, { uNoise: U.uNoise, uNight: U.uNight, uTime: U.uTime });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMix; varying vec4 vMix; varying vec3 vW; varying vec3 vN2;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMix = aMix; vW = position; vN2 = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vMix; varying vec3 vW; varying vec3 vN2;
      uniform sampler2D uNoise, uTerrA, uTerrB; uniform float uTerrK, uNight, uTime; uniform vec2 uMap; uniform vec4 uFocus;
      vec3 S(float r, float g, float b) { return pow(vec3(r, g, b), vec3(2.2)); }
      vec4 terrAt() { vec2 uv = (vW.xz + 0.5) / uMap; return mix(texture2D(uTerrA, uv), texture2D(uTerrB, uv), uTerrK); }
      vec4 gTerr;`)
      .replace('#include <map_fragment>', `
      vec2 p = vW.xz; float hgt = vW.y; float slope = 1.0 - vN2.y;
      vec4 n0 = texture2D(uNoise, p * 0.021), n1 = texture2D(uNoise, p * 0.11 + 0.3), n2 = texture2D(uNoise, p * 0.55), n3 = texture2D(uNoise, p * 2.3);
      vec3 grass = mix(S(0.36,0.47,0.20), S(0.52,0.58,0.27), smoothstep(0.25, 0.8, n0.r * 0.6 + n1.g * 0.4));
      grass = mix(grass, S(0.60,0.57,0.33), smoothstep(0.55, 0.95, n0.b * 0.7 + n2.r * 0.3) * 0.75);
      grass *= 0.78 + 0.44 * n3.g;
      // 농경지: 조각조각 다른 작물, 이랑 무늬
      vec2 fr = mat2(0.86, -0.5, 0.5, 0.86) * p * 1.55; vec2 fc = floor(fr); vec2 ff = fract(fr);
      float fh = fract(sin(dot(fc, vec2(12.98, 78.23))) * 43758.5);
      vec3 crop = fh < 0.3 ? S(0.66,0.62,0.32) : fh < 0.55 ? S(0.44,0.57,0.25) : fh < 0.8 ? S(0.55,0.60,0.30) : S(0.52,0.45,0.30);
      float row = sin((fh < 0.5 ? ff.x : ff.y) * 50.0) * 0.5 + 0.5; crop *= 0.86 + 0.2 * row;
      float hedge = smoothstep(0.0, 0.05, min(min(ff.x, ff.y), min(1.0 - ff.x, 1.0 - ff.y)));
      crop = mix(S(0.28,0.38,0.16), crop, hedge);
      float farm = smoothstep(0.45, 0.8, vMix.w + (n1.r - 0.5) * 0.9) * (1.0 - vMix.y) * step(fract(fh * 7.3), 0.78);
      vec3 col = mix(grass, crop, farm * 0.92);
      col = mix(col, S(0.20,0.31,0.14) * (0.8 + 0.5 * n3.r), smoothstep(0.2, 0.8, vMix.x));
      vec3 rock = mix(S(0.44,0.41,0.37), S(0.60,0.56,0.50), n2.g) * (0.72 + 0.5 * n3.b);
      rock = mix(rock, S(0.50,0.43,0.33), n1.a * 0.5);
      float rk = clamp(smoothstep(0.16, 0.42, slope + (n2.b - 0.5) * 0.25) * (0.35 + vMix.y) + smoothstep(0.75, 1.25, hgt + n2.r * 0.35) * vMix.y, 0.0, 1.0);
      col = mix(col, rock, rk);
      float sn = smoothstep(1.35, 1.75, hgt + (n2.a - 0.5) * 0.7 - slope * 0.55);
      col = mix(col, S(0.93,0.95,0.99), sn);
      float beach = smoothstep(0.13, 0.05, hgt + (n2.r - 0.5) * 0.05) * (1.0 - vMix.z);
      col = mix(col, S(0.84,0.77,0.58) * (0.86 + 0.22 * n3.r), beach);
      col = mix(col, S(0.42,0.52,0.50), smoothstep(-0.02, -0.25, hgt));
      // 도심: 포장과 격자 도로
      vec2 cg = fract(p * 3.2 + 0.5); float street = smoothstep(0.10, 0.05, min(cg.x, cg.y));
      vec3 pave = mix(S(0.55,0.56,0.58), S(0.27,0.28,0.31), street) * (0.85 + 0.25 * n3.g);
      col = mix(col, pave, smoothstep(0.35, 0.75, vMix.z));
      // 영토 색과 국경
      gTerr = terrAt(); gTerr.a *= smoothstep(-0.12, 0.02, hgt);
      float line = smoothstep(0.80, 0.94, gTerr.a), fillA = gTerr.a * (1.0 - line);
      vec3 tc = pow(gTerr.rgb, vec3(2.2)); float lum = dot(col, vec3(0.3, 0.59, 0.11));
      col = mix(col, col * (0.30 + tc * 1.9) + tc * 0.10, clamp(fillA * 1.35, 0.0, 0.85));
      col = mix(col, tc, line * 0.9);
      if (uFocus.w > 0.0) { float fd = distance(p, uFocus.xy); col += S(0.9,0.95,1.0) * 0.10 * uFocus.w * smoothstep(uFocus.z, 0.0, fd); }
      diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.97, 0.55, sn * 0.6 + beach * 0.15);')
      .replace('#include <emissivemap_fragment>', `
      totalEmissiveRadiance += pow(gTerr.rgb, vec3(2.2)) * line * (0.28 + 0.75 * uNight);
      totalEmissiveRadiance += S(1.0,0.72,0.38) * smoothstep(0.35, 0.75, vMix.z) * uNight * (0.10 + 0.55 * street * step(0.55, n3.a));`);
  };
  const m = new T.Mesh(geo, mat);
  m.receiveShadow = true; m.castShadow = false; m.frustumCulled = false;
  return m;
}

/* ---------------------------------------------------------------- 영토 텍스처: 매끈하게 번진 국경 */
function territoryTexture(g, q) {
  const { w, h, tiles, prov } = g.map, W = w * q, HH = h * q;
  const d = new Uint8Array(W * HH * 4), cols = g.nations.map((n) => hexRgb(n.color));
  const acc = new Float32Array(g.nations.length + 1);
  for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) {
    const fx = (x + 0.5) / q - 0.5, fy = (y + 0.5) / q - 0.5, cx = Math.round(fx), cy = Math.round(fy);
    acc.fill(0);
    let sum = 0, p0 = -9, p1 = -9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const tx = cx + ox, ty = cy + oy;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const i = ty * w + tx;
      if (tiles[i] === 'water') continue;
      const k = 1.55 - Math.hypot(tx - fx, ty - fy);
      if (k <= 0) continue;
      const kk = k * k; acc[g.terr[i] + 1] += kk; sum += kk;
      if (k > 1.0) { if (p0 === -9) p0 = prov[i]; else if (prov[i] !== p0) p1 = prov[i]; }
    }
    if (!sum) continue;
    let b = 0, bi = 0, s2 = 0;
    for (let o = 0; o < acc.length; o++) if (acc[o] > b) { s2 = b; b = acc[o]; bi = o; } else if (acc[o] > s2) s2 = acc[o];
    const m = (b - s2) / sum, i4 = (y * W + x) * 4; // 0 = 경계 한가운데
    if (bi === 0) { if (p1 !== -9) { d[i4] = d[i4 + 1] = d[i4 + 2] = 225; d[i4 + 3] = 42; } continue; }
    const c = cols[bi - 1];
    d[i4] = c[0] * 255; d[i4 + 1] = c[1] * 255; d[i4 + 2] = c[2] * 255;
    let a = 0.3 + 0.36 * (1 - smooth(0.05, 0.75, m));
    if (p1 !== -9) a += 0.1;
    if (m < 0.27) a = 0.95;
    d[i4 + 3] = a * 255;
  }
  const t = new T.DataTexture(d, W, HH, T.RGBAFormat);
  t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true;
  return t;
}

/* ================================================================== 바다 · 강 */
const WATER_FRAG = `
  uniform float uTime, uNight; uniform vec3 uSun, uSunCol, uSky, uFogCol; uniform vec2 uFog; uniform sampler2D uNoise, uHeight; uniform vec2 uMap;
  varying vec3 vP; varying vec2 vUv2;
  void main() {
    #ifdef RIVER
      float depth = 0.35; vec2 f1 = vec2(vUv2.x * 2.0, vUv2.y * 0.55 - uTime * 0.16); vec2 f2 = vec2(vUv2.x * 1.3 + 0.4, vUv2.y * 0.9 - uTime * 0.24);
    #else
      vec2 huv = (vP.xz + 0.5) / uMap; float inside = step(0.0, huv.x) * step(0.0, huv.y) * step(huv.x, 1.0) * step(huv.y, 1.0);
      vec2 eb = min(huv, 1.0 - huv) * uMap; float depth = mix(1.5, -(texture2D(uHeight, clamp(huv, 0.0, 1.0)).r * 4.0 - 2.0), inside * smoothstep(0.0, 4.0, min(eb.x, eb.y)));
      vec2 f1 = vP.xz * 0.16 + uTime * vec2(0.012, 0.008); vec2 f2 = vP.xz * 0.37 - uTime * vec2(0.010, 0.017);
    #endif
    vec4 a = texture2D(uNoise, f1), b = texture2D(uNoise, f2), c = texture2D(uNoise, f2 * 2.7 + a.xy * 0.1);
    vec3 n = normalize(vec3((a.r + b.g + c.b * 0.6 - 1.3) * 0.34, 1.0, (a.b + b.r + c.g * 0.6 - 1.3) * 0.34));
    vec3 v = normalize(cameraPosition - vP);
    float fr = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
    vec3 shallow = vec3(0.045, 0.42, 0.42), mid = vec3(0.012, 0.16, 0.27), deep = vec3(0.006, 0.045, 0.115);
    vec3 col = mix(shallow, mid, smoothstep(0.02, 0.45, depth)); col = mix(col, deep, smoothstep(0.4, 1.35, depth));
    float light = 0.25 + 0.85 * (1.0 - uNight);
    col *= light * (0.85 + 0.3 * a.g);
    col = mix(col, uSky * (0.65 + 0.35 * light), fr * 0.62);
    vec3 r = reflect(-v, n); float sp = pow(max(dot(r, uSun), 0.0), 220.0) * 2.2 + pow(max(dot(r, uSun), 0.0), 32.0) * 0.16;
    col += uSunCol * sp;
    #ifdef RIVER
      float edge = smoothstep(0.62, 0.98, abs(vUv2.x * 2.0 - 1.0)); col = mix(col, vec3(0.65, 0.78, 0.80) * light, edge * 0.45 * smoothstep(0.35, 0.7, b.a)); float alpha = 0.92 * (1.0 - smoothstep(0.9, 1.0, abs(vUv2.x * 2.0 - 1.0)));
    #else
      float wave = sin(depth * 34.0 + uTime * 1.3 + a.r * 7.0) * 0.5 + 0.5;
      float foam = smoothstep(0.16, 0.0, depth) * smoothstep(0.35, 0.75, wave * 0.6 + c.r * 0.55) + smoothstep(0.045, 0.0, depth) * 0.8;
      col = mix(col, vec3(0.92, 0.97, 1.0) * light, clamp(foam, 0.0, 1.0) * 0.85);
      float cap = smoothstep(0.80, 0.93, a.r * 0.5 + b.b * 0.5) * smoothstep(0.5, 1.2, depth); col += cap * 0.10 * light;
      float alpha = mix(0.35, 0.97, smoothstep(0.0, 0.4, depth)); alpha = max(alpha, foam * 0.9);
    #endif
    float fd = smoothstep(uFog.x, uFog.y, distance(cameraPosition, vP));
    gl_FragColor = vec4(mix(col, uFogCol, fd), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
function waterMaterial(world, river) {
  return new T.ShaderMaterial({
    uniforms: { ...{ uTime: U.uTime, uNight: U.uNight, uSun: U.uSun, uSunCol: U.uSunCol, uSky: U.uSky, uNoise: U.uNoise, uFogCol: U.uFogCol, uFog: U.uFog }, uHeight: { value: world.heightTex }, uMap: { value: new T.Vector2(world.w, world.h) } },
    vertexShader: 'varying vec3 vP; varying vec2 vUv2; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; vUv2 = uv; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: (river ? '#define RIVER\n' : '') + WATER_FRAG, transparent: true, depthWrite: false,
  });
}
function heightTexture(G) {
  const d = new Uint8Array(G.H.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(255, ((G.H[i] + 2) / 4) * 255));
  const t = new T.DataTexture(d, G.cols, G.rows, T.RedFormat);
  t.unpackAlignment = 1; t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true;
  return t;
}
// 길을 따라 폭이 있는 띠
function ribbon(paths, yFn, wFn, vScale) {
  const pos = [], uv = [], idx = [];
  for (const path of paths) {
    const p = path.p; let len = 0; const base = pos.length / 3;
    for (let i = 0; i < p.length; i++) {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, wd = wFn(path, i), nx = -dy / L * wd, ny = dx / L * wd;
      if (i) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      const lx = p[i][0] + nx, ly = p[i][1] + ny, rx = p[i][0] - nx, ry = p[i][1] - ny;
      pos.push(lx, yFn(path, i, lx, ly), ly, rx, yFn(path, i, rx, ry), ry);
      uv.push(0, len * vScale, 1, len * vScale);
      if (i) { const k = base + i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(new T.BufferAttribute(new Uint32Array(idx), 1));
  const n = new Float32Array(pos.length); for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new T.BufferAttribute(n, 3));
  return g;
}
function roadTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#8f8a78'; x.fillRect(0, 0, 64, 128); x.fillStyle = '#34363c'; x.fillRect(6, 0, 52, 128);
  for (let i = 0; i < 500; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},0.05)`; x.fillRect(6 + Math.random() * 52, Math.random() * 128, 2, 2); }
  x.fillStyle = 'rgba(235,238,245,0.75)'; x.fillRect(10, 0, 2, 128); x.fillRect(52, 0, 2, 128);
  x.fillStyle = '#e8c04a'; x.fillRect(30.5, 0, 3, 64);
  const t = new T.CanvasTexture(c); t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/* ================================================================== 모양 조립기 */
// 부품 목록으로 하나의 기하를 만든다. part: { g: 기하, p: 위치, r: 회전, c: 색, team: 국가색 비율, part: 움직임 종류, piv: 회전축, e: 발광 }
const col = new T.Color();
function assemble(parts) {
  const P = [], Nn = [], C = [], A = [], V = [], I = [];
  const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), s1 = new T.Vector3(1, 1, 1);
  for (const pt of parts) {
    const g = pt.g.index ? pt.g : pt.g, pos = g.attributes.position, nor = g.attributes.normal, base = P.length / 3;
    e.set(...(pt.r || [0, 0, 0])); q.setFromEuler(e); m.compose(v.set(...(pt.p || [0, 0, 0])), q, pt.s ? new T.Vector3(...pt.s) : s1);
    const nm = new T.Matrix4().makeRotationFromQuaternion(q);
    col.set(pt.c === undefined ? 0x888888 : pt.c);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m); P.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, i).applyMatrix4(nm); Nn.push(v.x, v.y, v.z);
      C.push(col.r, col.g, col.b, pt.team || 0);
      A.push(pt.part || 0, pt.e || 0); const pv = pt.piv || [0, 0, 0]; V.push(pv[0], pv[1], pv[2]);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) I.push(base + g.index.getX(i)); else for (let i = 0; i < pos.count; i++) I.push(base + i);
  }
  const o = new T.BufferGeometry();
  o.setAttribute('position', new T.BufferAttribute(new Float32Array(P), 3)); o.setAttribute('normal', new T.BufferAttribute(new Float32Array(Nn), 3));
  o.setAttribute('aCol', new T.BufferAttribute(new Float32Array(C), 4)); o.setAttribute('aPart', new T.BufferAttribute(new Float32Array(A), 2)); o.setAttribute('aPiv', new T.BufferAttribute(new Float32Array(V), 3));
  o.setIndex(new T.BufferAttribute(new Uint32Array(I), 1));
  return o;
}
GL.box = (x, y, z) => new T.BoxGeometry(x, y, z);
GL.cyl = (a, b, h, n = 8) => new T.CylinderGeometry(a, b, h, n);
GL.cone = (r, h, n = 8) => new T.ConeGeometry(r, h, n);
GL.sph = (r, n = 1) => new T.IcosahedronGeometry(r, n);
GL.assemble = assemble;
/**
 * 조립 모형용 재질. 인스턴스마다 국가색(aTint)과 움직임(aAnim: 위상, 이동 0~1, 발사 0~1)을 받는다.
 *  aPart.x: 1·2 = 좌우 다리, 3 = 프로펠러(y축), 4 = 포신 반동, 5 = 펌프 끄덕임, 6 = 회전(x축: 바퀴·관람차), aPart.y: 발광 세기
 */
GL.modelMaterial = function (opts = {}) {
  const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: opts.rough ?? 0.62, metalness: opts.metal ?? 0.18, flatShading: !!opts.flat });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uTime: U.uTime, uNight: U.uNight });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aCol; attribute vec2 aPart; attribute vec3 aPiv; attribute vec3 aTint; attribute vec3 aAnim; uniform float uTime; varying vec4 vC; varying float vE;
      vec3 rotX(vec3 p, float a) { float s = sin(a), c = cos(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
      vec3 rotY(vec3 p, float a) { float s = sin(a), c = cos(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
      vec3 rotZ(vec3 p, float a) { float s = sin(a), c = cos(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
      vec3 hgAnim(vec3 p, float w) {
        float k = aPart.x; vec3 q = p - aPiv * w;
        if (k > 0.5 && k < 1.5) q = rotZ(q, sin(uTime * 7.0 + aAnim.x) * 0.6 * aAnim.y);
        else if (k > 1.5 && k < 2.5) q = rotZ(q, -sin(uTime * 7.0 + aAnim.x) * 0.6 * aAnim.y);
        else if (k > 2.5 && k < 3.5) q = rotY(q, uTime * 38.0 + aAnim.x);
        else if (k > 3.5 && k < 4.5) q.x -= w * aAnim.z * 0.06 * pow(max(0.0, sin(uTime * 5.0 + aAnim.x)), 12.0);
        else if (k > 4.5 && k < 5.5) q = rotZ(q, sin(uTime * 1.6 + aAnim.x) * 0.28);
        else if (k > 5.5) q = rotZ(q, uTime * 0.5 + aAnim.x);
        return q + aPiv * w;
      }`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = hgAnim(objectNormal, 0.0);')
      .replace('#include <begin_vertex>', 'vec3 transformed = hgAnim(position, 1.0);\nvC = vec4(mix(aCol.rgb, aTint, aCol.a), 1.0); vE = aPart.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vC; varying float vE; uniform float uNight;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vC.rgb;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vC.rgb * vE * (0.35 + 1.9 * uNight);');
  };
  return mat;
};
// 인스턴스 묶음: begin() → add(...) 반복 → end()
class Batch {
  constructor(geo, mat, max, shadow) {
    this.max = max; this.n = 0;
    this.geo = geo.clone ? geo.clone() : geo;
    this.tint = new T.InstancedBufferAttribute(new Float32Array(max * 3), 3); this.anim = new T.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.geo.setAttribute('aTint', this.tint); this.geo.setAttribute('aAnim', this.anim);
    this.mesh = new T.InstancedMesh(this.geo, mat, max);
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage); this.tint.setUsage(T.DynamicDrawUsage); this.anim.setUsage(T.DynamicDrawUsage);
    this.mesh.castShadow = !!shadow; this.mesh.receiveShadow = false; this.mesh.frustumCulled = false; this.mesh.count = 0;
  }
  begin() { this.n = 0; }
  // 위치, 방향(yaw), 크기, 색[r,g,b 선형], 움직임, 기울임(pitch·roll)
  add(x, y, z, yaw, sx, sy, sz, c, ph = 0, mv = 0, fr = 0, pitch = 0, roll = 0) {
    if (this.n >= this.max) return;
    const i = this.n++, a = this.mesh.instanceMatrix.array, o = i * 16;
    const cy = Math.cos(yaw), sy2 = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    // R = Ry(-yaw) · Rz(pitch) · Rx(roll). 모형의 앞은 +x
    const m00 = cy * cp, m01 = -cy * sp * cr - sy2 * sr, m02 = cy * sp * sr - sy2 * cr;
    const m10 = sp, m11 = cp * cr, m12 = -cp * sr;
    const m20 = sy2 * cp, m21 = -sy2 * sp * cr + cy * sr, m22 = sy2 * sp * sr + cy * cr;
    a[o] = m00 * sx; a[o + 1] = m10 * sx; a[o + 2] = m20 * sx; a[o + 3] = 0;
    a[o + 4] = m01 * sy; a[o + 5] = m11 * sy; a[o + 6] = m21 * sy; a[o + 7] = 0;
    a[o + 8] = m02 * sz; a[o + 9] = m12 * sz; a[o + 10] = m22 * sz; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    this.tint.array.set(c, i * 3); this.anim.array[i * 3] = ph; this.anim.array[i * 3 + 1] = mv; this.anim.array[i * 3 + 2] = fr;
  }
  end() { this.mesh.count = this.n; this.mesh.visible = this.n > 0; if (!this.n) return; this.mesh.instanceMatrix.needsUpdate = this.tint.needsUpdate = this.anim.needsUpdate = true; }
  dispose() { this.geo.dispose(); this.mesh.dispose(); }
}
GL.Batch = Batch;
const linCache = new Map();
GL.lin = (hex) => { let c = linCache.get(hex); if (!c) { col.set(hex); c = [col.r, col.g, col.b]; linCache.set(hex, c); } return c; };

/* ================================================================== 숲 */
function buildTrees(world, map, G, density) {
  const { w, h, tiles } = map, { box, cyl, cone, sph } = GL;
  const conifer = assemble([{ g: cyl(0.018, 0.026, 0.1, 5), p: [0, 0.05, 0], c: 0x5b4330 }, { g: cone(0.1, 0.17, 7), p: [0, 0.16, 0], c: 0x3f6b3a }, { g: cone(0.078, 0.15, 7), p: [0, 0.25, 0], c: 0x4a7a42 }, { g: cone(0.05, 0.12, 7), p: [0, 0.335, 0], c: 0x5a8c4d }]);
  const leafy = assemble([{ g: cyl(0.016, 0.024, 0.12, 5), p: [0, 0.06, 0], c: 0x6a4e36 }, { g: sph(0.1, 1), p: [0, 0.18, 0], s: [1, 0.85, 1], c: 0x5d8a3c }, { g: sph(0.07, 1), p: [0.05, 0.235, 0.03], c: 0x6f9c48 }, { g: sph(0.065, 1), p: [-0.05, 0.22, -0.03], c: 0x537d36 }]);
  const spots = [[], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = tiles[y * w + x];
    const n = t === 'forest' ? density : t === 'hill' ? density * 0.22 : t === 'plain' ? (hash(x, y, 91) < 0.3 ? density * 0.3 : 0) : t === 'mountain' ? density * 0.12 : 0;
    for (let i = 0; i < n; i++) {
      const px = x + hash(x * 7 + i, y, 92) - 0.5, py = y + hash(x, y * 7 + i, 93) - 0.5;
      const fi = Math.round((py + 0.5) * G.res) * G.cols + Math.round((px + 0.5) * G.res);
      if (G.flat[fi] > 0.35) continue;
      const hy = G.at(px, py);
      if (hy < 0.07 || hy > 1.35) continue;
      const kind = hash(x >> 2, y >> 2, 95) + (hy - 0.2) * 0.8 + hash(i, x + y, 96) * 0.3 > 0.72 ? 0 : 1;
      spots[kind].push([px, hy - 0.012, py, hash(i, x * 31 + y, 97)]);
    }
  }
  const mat = GL.modelMaterial({ rough: 0.95, metal: 0, flat: true });
  const inner = mat.onBeforeCompile;
  mat.onBeforeCompile = (s) => { inner(s); s.vertexShader = s.vertexShader.replace('vE = aPart.y;', 'vE = aPart.y; float sw = position.y * position.y * 0.55; vec3 wp = vec3(instanceMatrix[3]); transformed.x += sin(uTime * 1.4 + wp.x * 1.7 + wp.z) * sw; transformed.z += cos(uTime * 1.1 + wp.z * 1.9) * sw;'); };
  const out = [];
  [conifer, leafy].forEach((geo, k) => {
    const L = spots[k]; if (!L.length) return;
    const b = new Batch(geo, mat, L.length, world.shadows);
    for (const [x, y, z, r] of L) { const s = 0.75 + r * 0.75, sh = 0.8 + ((r * 977) % 1) * 0.45; b.add(x, y, z, r * 6.28, s, s * (0.9 + r * 0.3), s, [0, 0, 0]); void sh; }
    b.end(); b.mesh.receiveShadow = true; out.push(b);
  });
  return out;
}

/* ================================================================== 도시 */
// 고층 건물 재질: 층마다 창문이 있고 밤이면 군데군데 불이 켜진다
function towerMaterial() {
  const mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.25 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uNight: U.uNight });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aTint; attribute vec3 aAnim; varying vec3 vL; varying vec3 vLN; varying vec3 vTi; varying float vSeed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vL = position * sc; vLN = normal; vTi = aTint; vSeed = aAnim.x;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vLN; varying vec3 vTi; varying float vSeed; uniform float uNight; float hWin;')
      .replace('#include <color_fragment>', `
        vec2 wuv = abs(vLN.x) > 0.5 ? vL.zy : vL.xy; vec2 wc = wuv * vec2(26.0, 24.0); vec2 wi = floor(wc), wf = fract(wc);
        float side = 1.0 - step(0.5, abs(vLN.y)); float win = side * step(0.18, wf.x) * step(wf.x, 0.82) * step(0.25, wf.y) * step(wf.y, 0.80);
        float rnd = fract(sin(dot(wi, vec2(12.9, 78.2)) + vSeed * 17.0) * 43758.5);
        vec3 wall = vTi * (0.88 + 0.12 * step(0.5, fract(vSeed * 3.7 + wi.y * 0.5)));
        diffuseColor.rgb = mix(wall, vec3(0.13, 0.22, 0.32) + vec3(0.16, 0.24, 0.30) * rnd, win * 0.8);
        hWin = win * step(0.45, rnd);`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += mix(vec3(1.0, 0.72, 0.36), vec3(0.65, 0.85, 1.0), step(0.86, fract(vSeed * 5.3))) * hWin * uNight * 1.5;');
  };
  return mat;
}
const PALETTE = ['#eceff3', '#cfd8e2', '#efe3cf', '#a9bdd2', '#d9bfa0', '#bcd3e6', '#ffffff', '#c98f73', '#9fb4c8', '#e6d3b8'];

function kindGeometry() {
  const { box, cyl, cone, sph } = GL, H = Math.PI / 2;
  const tor = (R, r) => new T.TorusGeometry(R, r, 5, 22);
  return {
    factory: assemble([{ g: box(0.4, 0.12, 0.24), p: [0, 0.06, 0], c: 0x9b8f84 }, { g: box(0.4, 0.05, 0.07), p: [0, 0.14, -0.08], r: [0.5, 0, 0], c: 0x5e6b78 }, { g: box(0.4, 0.05, 0.07), p: [0, 0.14, 0.0], r: [0.5, 0, 0], c: 0x5e6b78 }, { g: box(0.4, 0.05, 0.07), p: [0, 0.14, 0.08], r: [0.5, 0, 0], c: 0x5e6b78 }, { g: cyl(0.028, 0.036, 0.34, 8), p: [0.24, 0.17, 0.07], c: 0xb8503c }, { g: cyl(0.028, 0.036, 0.4, 8), p: [0.24, 0.2, -0.07], c: 0xb8503c }, { g: cyl(0.031, 0.031, 0.03, 8), p: [0.24, 0.36, -0.07], c: 0xf0f0f0 }, { g: box(0.02, 0.06, 0.18), p: [-0.205, 0.05, 0], team: 1 }]),
    mine: assemble([{ g: cone(0.16, 0.12, 7), p: [-0.08, 0.05, 0.08], c: 0x4a4038 }, { g: cone(0.11, 0.09, 7), p: [0.12, 0.04, 0.1], c: 0x7a4a34 }, { g: box(0.03, 0.36, 0.03), p: [0.02, 0.17, -0.1], r: [0, 0, 0.22], c: 0x7b7f86 }, { g: box(0.03, 0.36, 0.03), p: [0.13, 0.17, -0.1], r: [0, 0, -0.22], c: 0x7b7f86 }, { g: tor(0.055, 0.012), p: [0.075, 0.34, -0.1], c: 0xd8a13a, part: 6, piv: [0.075, 0.34, -0.1] }]),
    oilwell: assemble([{ g: box(0.24, 0.03, 0.12), p: [0, 0.015, 0], c: 0x5a5f66 }, { g: box(0.03, 0.18, 0.03), p: [0, 0.11, 0], c: 0xc94f35 }, { g: box(0.32, 0.035, 0.035), p: [0, 0.21, 0], c: 0xd9b13c, part: 5, piv: [0, 0.21, 0] }, { g: box(0.05, 0.09, 0.05), p: [0.15, 0.18, 0], c: 0x2f343b, part: 5, piv: [0, 0.21, 0] }, { g: cyl(0.06, 0.06, 0.1, 10), p: [-0.05, 0.05, 0.14], c: 0xe6e8ec }]),
    farm: assemble([{ g: box(0.16, 0.1, 0.12), p: [0.1, 0.05, 0], c: 0xa8412f }, { g: box(0.17, 0.02, 0.09), p: [0.1, 0.115, 0.035], r: [0.6, 0, 0], c: 0x59483d }, { g: box(0.17, 0.02, 0.09), p: [0.1, 0.115, -0.035], r: [-0.6, 0, 0], c: 0x59483d }, { g: cyl(0.04, 0.04, 0.18, 10), p: [-0.05, 0.09, 0.05], c: 0xd5d8dc }, { g: sph(0.041, 1), p: [-0.05, 0.18, 0.05], c: 0xb9c1c9 }]),
    lab: assemble([{ g: cyl(0.15, 0.16, 0.08, 16), p: [0, 0.04, 0], c: 0xe9ecf1 }, { g: sph(0.13, 2), p: [0, 0.08, 0], c: 0x7fd6e8, e: 0.35 }, { g: cyl(0.006, 0.006, 0.2, 5), p: [0.13, 0.16, 0.1], c: 0xcccccc }, { g: cone(0.06, 0.04, 12), p: [0.13, 0.26, 0.1], r: [0.8, 0, 0.5], c: 0xffffff }]),
    exchange: assemble([{ g: box(0.13, 0.62, 0.13), p: [0, 0.31, 0], c: 0x2f6f8f, e: 0.1 }, { g: box(0.09, 0.2, 0.09), p: [0, 0.7, 0], c: 0x3f8faf, e: 0.2 }, { g: cone(0.03, 0.2, 6), p: [0, 0.9, 0], c: 0xe8c65a, e: 0.7 }]),
    barracks: assemble([{ g: cyl(0.09, 0.09, 0.3, 12), p: [0, 0, 0], r: [H, 0, 0], c: 0x68765a }, { g: cyl(0.09, 0.09, 0.3, 12), p: [0.21, 0, 0], r: [H, 0, 0], c: 0x68765a }, { g: cyl(0.007, 0.007, 0.34, 5), p: [-0.15, 0.17, 0.1], c: 0xd8d8d8 }, { g: box(0.11, 0.07, 0.008), p: [-0.09, 0.3, 0.1], team: 1, e: 0.15 }]),
    bunker: assemble([{ g: cyl(0.12, 0.17, 0.1, 6), p: [0, 0.05, 0], c: 0x8b8d86 }, { g: cyl(0.07, 0.09, 0.05, 8), p: [0, 0.12, 0], c: 0x6d7068 }, { g: cyl(0.012, 0.012, 0.2, 6), p: [0.12, 0.13, 0], r: [0, 0, H], c: 0x3a3d3a }]),
    aa: assemble([{ g: box(0.18, 0.05, 0.14), p: [0, 0.03, 0], c: 0x5c6750 }, { g: cyl(0.04, 0.05, 0.05, 8), p: [0, 0.08, 0], c: 0x444c3d }, ...[-0.045, -0.015, 0.015, 0.045].map((z) => ({ g: cyl(0.013, 0.013, 0.22, 6), p: [0.05, 0.17, z], r: [0, 0, -0.75], c: 0xf1f3f5 })), { g: box(0.02, 0.09, 0.12), p: [-0.1, 0.14, 0], r: [0, 0, 0.3], c: 0x9aa58a }]),
    port: assemble([{ g: box(0.6, 0.05, 0.14), p: [0.22, 0.05, 0], c: 0x8c8478 }, { g: box(0.03, 0.34, 0.03), p: [0.1, 0.22, 0.05], c: 0xe0572f }, { g: box(0.03, 0.34, 0.03), p: [0.1, 0.22, -0.05], c: 0xe0572f }, { g: box(0.42, 0.03, 0.04), p: [0.22, 0.39, 0], c: 0xe0572f }, { g: box(0.09, 0.05, 0.05), p: [0.0, 0.1, 0.03], c: 0x2f7fbf }, { g: box(0.09, 0.05, 0.05), p: [0.0, 0.1, -0.035], c: 0x4caf50 }, { g: box(0.09, 0.05, 0.05), p: [0.01, 0.15, 0.0], c: 0xe0b23f }]),
  };
}
function wonderGeometry() {
  const { box, cyl, cone, sph } = GL, H = Math.PI / 2, G2 = 0xffd773;
  const tor = (R, r, n = 28) => new T.TorusGeometry(R, r, 6, n);
  const spokes = []; for (let i = 0; i < 6; i++) spokes.push({ g: box(0.6, 0.012, 0.012), p: [0, 0.42, 0], r: [0, 0, (i * Math.PI) / 6], c: 0xffffff, part: 6, piv: [0, 0.42, 0] });
  const pods = []; for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; pods.push({ g: box(0.045, 0.045, 0.05), p: [Math.cos(a) * 0.3, 0.42 + Math.sin(a) * 0.3, 0], c: [0xff6b6b, 0xffd166, 0x4dd4ac, 0x5aa9ff][i % 4], e: 0.5, part: 6, piv: [0, 0.42, 0] }); }
  return {
    expo: assemble([{ g: tor(0.3, 0.014), p: [0, 0.42, 0], c: 0xffffff, e: 0.4, part: 6, piv: [0, 0.42, 0] }, ...spokes, ...pods, { g: box(0.03, 0.48, 0.03), p: [-0.1, 0.21, 0.05], r: [0, 0, -0.24], c: 0xdfe4ea }, { g: box(0.03, 0.48, 0.03), p: [0.1, 0.21, 0.05], r: [0, 0, 0.24], c: 0xdfe4ea }]),
    peace: assemble([{ g: cyl(0.2, 0.24, 0.06, 20), p: [0, 0.03, 0], c: 0xf2efe6 }, { g: box(0.09, 0.62, 0.09), p: [0, 0.36, 0], c: 0xf7f4ea }, { g: cone(0.065, 0.13, 4), p: [0, 0.73, 0], r: [0, 0.785, 0], c: G2, e: 0.8 }, { g: tor(0.16, 0.012), p: [0, 0.1, 0], r: [H, 0, 0], c: 0x8fe3ff, e: 0.7 }]),
    hub: assemble([{ g: box(0.14, 0.95, 0.14), p: [-0.12, 0.47, 0], c: 0x37698c, e: 0.12 }, { g: box(0.14, 0.95, 0.14), p: [0.12, 0.47, 0], c: 0x37698c, e: 0.12 }, { g: box(0.3, 0.04, 0.08), p: [0, 0.6, 0], c: G2, e: 0.6 }, { g: cone(0.05, 0.22, 8), p: [-0.12, 1.05, 0], c: G2, e: 0.8 }, { g: cone(0.05, 0.22, 8), p: [0.12, 1.05, 0], c: G2, e: 0.8 }]),
    canal: assemble([{ g: box(0.1, 0.5, 0.12), p: [-0.24, 0.25, 0], c: 0xc9c2b2 }, { g: box(0.1, 0.5, 0.12), p: [0.24, 0.25, 0], c: 0xc9c2b2 }, { g: box(0.62, 0.08, 0.14), p: [0, 0.52, 0], c: 0xddd6c6 }, { g: box(0.36, 0.05, 0.1), p: [0, 0.2, 0], c: 0x2fa3c7, e: 0.4 }, { g: sph(0.06, 1), p: [0, 0.61, 0], c: G2, e: 0.8 }]),
    station: assemble([{ g: cyl(0.24, 0.26, 0.04, 20), p: [0, 0.02, 0], c: 0x777d86 }, { g: cyl(0.055, 0.06, 0.6, 12), p: [0, 0.36, 0], c: 0xf5f7fa }, { g: cone(0.055, 0.16, 12), p: [0, 0.74, 0], c: 0xe0463c }, { g: cyl(0.03, 0.03, 0.36, 8), p: [0.085, 0.22, 0], c: 0xe8ecf0 }, { g: cyl(0.03, 0.03, 0.36, 8), p: [-0.085, 0.22, 0], c: 0xe8ecf0 }, { g: box(0.03, 0.72, 0.03), p: [0, 0.36, -0.15], c: 0xd05a3a }, { g: tor(0.13, 0.012), p: [0, 0.52, 0], r: [H, 0, 0], c: 0x7fe0ff, e: 0.9 }]),
    reactor: assemble([{ g: new T.LatheGeometry([[0.17, 0], [0.13, 0.12], [0.105, 0.26], [0.125, 0.42]].map((a) => new T.Vector2(a[0], a[1])), 18), p: [-0.16, 0, 0], c: 0xe4e6e9 }, { g: new T.LatheGeometry([[0.17, 0], [0.13, 0.12], [0.105, 0.26], [0.125, 0.42]].map((a) => new T.Vector2(a[0], a[1])), 18), p: [0.18, 0, 0.05], c: 0xe4e6e9 }, { g: sph(0.13, 2), p: [0.02, 0.06, -0.2], c: 0x74f0ff, e: 1.1 }, { g: tor(0.17, 0.02), p: [0.02, 0.07, -0.2], r: [H, 0, 0], c: G2, e: 0.7 }]),
  };
}

class Cities {
  constructor(world, scene) {
    this.world = world; this.scene = scene; this.sig = '';
    const { box, cyl } = GL;
    const max = 2600, sh = world.shadows, tm = towerMaterial();
    const plain = box(1, 1, 1); plain.translate(0, 0.5, 0);
    this.tower = new Batch(plain, tm, max, sh);
    const disc = assemble([{ g: new T.TorusGeometry(1.03, 0.03, 6, 56), p: [0, 0.0, 0], r: [Math.PI / 2, 0, 0], team: 1, e: 0.8 }]);
    this.mat = GL.modelMaterial({ rough: 0.6 });
    this.base = new Batch(disc, this.mat, 90, false); this.base.mesh.receiveShadow = true;
    this.kinds = Object.fromEntries(Object.entries(kindGeometry()).map(([k, g]) => [k, new Batch(g, this.mat, k === 'port' ? 60 : 100, sh)]));
    this.wonders = Object.fromEntries(Object.entries(wonderGeometry()).map(([k, g]) => [k, new Batch(g, this.mat, 2, sh)]));
    // 불가사의 빛기둥
    const bg = new T.CylinderGeometry(0.16, 0.3, 7, 18, 1, true); bg.translate(0, 3.5, 0);
    this.beamMat = new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { uTime: U.uTime, uNight: U.uNight }, vertexShader: 'varying float h; varying vec2 vU; void main(){ h = position.y / 7.0; vU = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }', fragmentShader: 'varying float h; varying vec2 vU; uniform float uTime, uNight; void main(){ float a = pow(1.0 - h, 2.0) * (0.16 + 0.24 * uNight) * (0.8 + 0.2 * sin(uTime * 2.0 + h * 9.0)); gl_FragColor = vec4(vec3(1.0, 0.82, 0.42) * a, a); }' });
    this.beams = new T.InstancedMesh(bg, this.beamMat, 12); this.beams.count = 0; this.beams.frustumCulled = false;
    for (const b of this.all()) scene.add(b.mesh);
    scene.add(this.beams);
    this.smoke = []; // 굴뚝 위치 [x, y, z]
  }
  all() { return [this.tower, this.base, ...Object.values(this.kinds), ...Object.values(this.wonders)]; }
  update(g) {
    let sig = '';
    for (const c of g.cities) { sig += c.o + ',' + c.size; for (const k in c.b) sig += c.b[k]; }
    for (const id in g.projects) sig += g.projects[id].d ? id + g.projects[id].c : '';
    if (sig === this.sig) return;
    this.sig = sig;
    const G = this.world.G, K = Object.keys(this.kinds);
    for (const b of this.all()) b.begin();
    this.smoke.length = 0;
    const capital = new Set(g.nations.filter((n) => n.alive).map((n) => n.capital));
    g.cities.forEach((c, ci) => {
      const n = c.o >= 0 ? g.nations[c.o] : null, tc = GL.lin(n ? n.color : '#9aa3b2');
      const lv = Object.values(c.b).reduce((a, b) => a + b, 0), R = 0.5 + c.size * 0.2;
      const y0 = G.at(c.x, c.y);
      this.base.add(c.x, y0 + 0.02, c.y, 0, R + 0.16, 0.8, R + 0.16, tc);
      const cnt = Math.min(34, 7 + c.size * 5 + Math.floor(lv * 0.8)), boom = capital.has(c.id) ? 1.35 : 1;
      for (let i = 0; i < cnt; i++) {
        const a = i * 2.39996 + hash(ci, i, 21) * 0.5, r = R * Math.sqrt((i + 0.4) / cnt) * 0.98;
        const x = c.x + Math.cos(a) * r, z = c.y + Math.sin(a) * r, cen = 1 - r / R;
        const hgt = 1.25 * (0.12 + hash(ci, i, 22) * 0.18 + cen * cen * (0.25 + c.size * 0.17 + Math.min(0.5, lv * 0.018)) * (0.6 + hash(i, ci, 23) * 0.8)) * boom;
        const wd = 0.1 + hash(ci, i, 24) * 0.085, wz = 0.1 + hash(i, ci, 25) * 0.085, pc = GL.lin(PALETTE[(hash(ci, i, 26) * PALETTE.length) | 0]), yaw = Math.round(hash(ci, 0, 27) * 4) * 0.39;
        this.tower.add(x, y0, z, yaw, wd, hgt, wz, pc, hash(i, ci, 28) * 10);
        if (hgt > 0.45) this.tower.add(x, y0 + hgt, z, yaw, wd * 0.62, hgt * 0.28, wz * 0.62, pc, hash(i, ci, 29) * 10);
      }
      // 시설: 도시 둘레에 종류별로
      const have = K.filter((k) => c.b[k] > 0);
      have.forEach((k, i) => {
        let a = (i / Math.max(6, have.length)) * Math.PI * 2 + hash(ci, 3, 31) * 6, rr = R + 0.42;
        if (k === 'port') { const s = this.world.shore(c); if (!s) return; a = Math.atan2(s.y - c.y, s.x - c.x); rr = Math.max(R + 0.3, Math.hypot(s.x - c.x, s.y - c.y) - 0.75); }
        else for (let t = 0; t < 8 && G.at(c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr) < 0.08; t++) a += 0.7;
        const x = c.x + Math.cos(a) * rr, z = c.y + Math.sin(a) * rr, s = 1.25 + c.b[k] * 0.12, y = k === 'port' ? 0.0 : Math.max(0.03, G.at(x, z)) - 0.01;
        const yaw = k === 'port' ? a : a + Math.PI / 2;
        this.kinds[k].add(x, y, z, yaw, s, s * (1 + c.b[k] * 0.04), s, tc, ci);
        if (k === 'factory') { const fx = Math.cos(yaw) * 0.24 * s, fz = Math.sin(yaw) * 0.24 * s; this.smoke.push([x + fx, y + 0.42 * s, z + fz, c.b[k]]); }
      });
    });
    // 불가사의
    let bi = 0; const m4 = new T.Matrix4();
    for (const [id, p] of Object.entries(g.projects || {})) {
      if (!p.d || !this.wonders[id]) continue;
      const c = g.cities.find((x) => x.id === p.c); if (!c) continue;
      let a = 0.6 + bi * 1.25, rr = 1.5 + c.size * 0.12;
      for (let t = 0; t < 10 && G.at(c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr) < 0.1; t++) a += 0.6;
      const x = c.x + Math.cos(a) * rr, z = c.y + Math.sin(a) * rr, y = Math.max(0.05, G.at(x, z));
      this.wonders[id].add(x, y, z, 0.4, 1.7, 1.7, 1.7, [1, 1, 1], bi);
      m4.makeTranslation(x, y, z); if (bi < 12) this.beams.setMatrixAt(bi, m4);
      bi++;
    }
    this.beams.count = Math.min(12, bi); this.beams.instanceMatrix.needsUpdate = true;
    for (const b of this.all()) b.end();
  }
}

/* ================================================================== 자동차 */
class Cars {
  constructor(world, scene, count) {
    const { box } = GL;
    const geo = assemble([{ g: box(0.07, 0.024, 0.034), p: [0, 0.016, 0], team: 1 }, { g: box(0.036, 0.018, 0.03), p: [-0.004, 0.035, 0], c: 0x1f2730 }, { g: box(0.006, 0.01, 0.028), p: [0.036, 0.016, 0], c: 0xfff2c8, e: 1.6 }, { g: box(0.006, 0.01, 0.028), p: [-0.036, 0.016, 0], c: 0xff3a2a, e: 0.9 }]);
    this.b = new Batch(geo, GL.modelMaterial({ rough: 0.4, metal: 0.4 }), count, false);
    this.roads = world.G.roads.filter((r) => r.length > 6); this.G = world.G; this.list = [];
    const cols = ['#e8e8ea', '#30343b', '#c0392b', '#2f6db5', '#d9a441', '#6f7a86'];
    for (let i = 0; i < count && this.roads.length; i++) this.list.push({ r: this.roads[(hash(i, 1, 41) * this.roads.length) | 0], t: hash(i, 2, 42) * 100, d: i & 1 ? 1 : -1, v: 0.25 + hash(i, 3, 43) * 0.25, c: GL.lin(cols[i % cols.length]) });
    scene.add(this.b.mesh);
  }
  update(dt) {
    this.b.begin();
    for (const c of this.list) {
      const L = c.r.length - 1; c.t += c.v * dt * 6 * c.d;
      if (c.t >= L || c.t < 0) { c.d *= -1; c.t = Math.max(0, Math.min(L - 0.001, c.t)); }
      const i = c.t | 0, f = c.t - i, a = c.r[i], b = c.r[Math.min(L, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ox = (-dy / l) * 0.055 * c.d, oy = (dx / l) * 0.055 * c.d;
      const x = a[0] + dx * f + ox, z = a[1] + dy * f + oy;
      this.b.add(x, Math.max(0.05, this.G.bare(x, z)) + 0.03, z, Math.atan2(dy, dx) + (c.d < 0 ? Math.PI : 0), 1, 1, 1, c.c);
    }
    this.b.end();
  }
}

/* ================================================================== 세계 조립 */
GL.World = class {
  constructor(g, q) {
    this.w = g.map.w; this.h = g.map.h; this.shadows = q.shadows;
    this.scene = new T.Scene();
    if (!U.uNoise.value) U.uNoise.value = noiseTexture();
    const map = { ...g.map, cityList: g.cities.map((c) => ({ x: c.x, y: c.y, size: c.size })) };
    this.map = map;
    const G = this.G = buildHeight(map, q.res);
    this.heightTex = heightTexture(G);
    this.terrain = buildTerrain(this, map, G); this.scene.add(this.terrain);
    // 바다
    const sea = new T.PlaneGeometry(this.w * 5, this.h * 6, 1, 1); sea.rotateX(-Math.PI / 2); sea.translate(this.w / 2, 0, this.h / 2);
    this.sea = new T.Mesh(sea, waterMaterial(this, false)); this.sea.renderOrder = 2; this.scene.add(this.sea);
    const floor = new T.PlaneGeometry(this.w * 5, this.h * 6); floor.rotateX(-Math.PI / 2); floor.translate(this.w / 2, -1.75, this.h / 2);
    this.floor = new T.Mesh(floor, new T.MeshBasicMaterial({ color: 0x06182c })); this.scene.add(this.floor);
    // 강 · 도로
    if (G.rivers.length) { const r = new T.Mesh(ribbon(G.rivers, (p, i) => p.lv[i], (p, i) => p.wd[i] + 0.1, 1), waterMaterial(this, true)); r.renderOrder = 1; this.scene.add(r); this.river = r; }
    if (G.roads.length) {
      const rm = new T.MeshStandardMaterial({ map: roadTexture(), roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const geo = ribbon(G.roads.map((p) => ({ p })), (p, i, x, y) => Math.max(0.05, G.bare(x, y)) + 0.022, () => 0.125, 2.2);
      this.road = new T.Mesh(geo, rm); this.road.receiveShadow = true; this.scene.add(this.road);
    }
    this.trees = buildTrees(this, map, G, q.trees); for (const t of this.trees) this.scene.add(t.mesh);
    this.cities = new Cities(this, this.scene);
    this.cars = q.cars ? new Cars(this, this.scene, q.cars) : null;
    this.terrRes = q.terr;
    this.setTerritory(g, true);
  }
  shore(c) { // 도시에서 가장 가까운 바다 칸
    let best = null, bd = 4.5;
    for (let y = c.y - 4; y <= c.y + 4; y++) for (let x = c.x - 4; x <= c.x + 4; x++) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h || this.map.tiles[y * this.w + x] !== 'water') continue;
      const d = Math.hypot(x - c.x, y - c.y); if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
  }
  setTerritory(g, now) {
    const t = territoryTexture(g, this.terrRes), u = this.terrU;
    if (u.uTerrA.value && u.uTerrA.value !== u.uTerrB.value) u.uTerrA.value.dispose();
    u.uTerrA.value = now ? t : u.uTerrB.value; u.uTerrB.value = t; u.uTerrK.value = now ? 1 : 0;
  }
  update(g, dt) {
    const u = this.terrU; if (u.uTerrK.value < 1) u.uTerrK.value = Math.min(1, u.uTerrK.value + dt * 1.2); // 국경이 스르르 번진다
    this.cities.update(g);
    if (this.cars) this.cars.update(dt);
  }
  dispose() {
    this.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) for (const m of [].concat(o.material)) { if (m.map) m.map.dispose(); m.dispose(); } });
    this.heightTex.dispose(); for (const k of ['uTerrA', 'uTerrB']) if (this.terrU[k].value) this.terrU[k].value.dispose();
  }
};
})();
