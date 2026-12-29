'use strict';

/**
 * 3D 병종: 부품을 조립한 모형을 병종별로 한 번에 그린다(인스턴싱). 병력이 줄면 편대 수가 줄고,
 *  다리·프로펠러·포신 반동은 셰이더가 움직인다. 바다 위 지상군은 수송선에 올라탄다.
 */
(function () {
const T = window.THREE;
if (!T) return;
const GL = window.HG_GL, HG = window.HG;
const { box, cyl, cone, sph, assemble, Batch, lin } = GL;
const { hash } = GL.math, H = Math.PI / 2;

// 앞은 +x. team: 1 이면 국가색
function models() {
  const steel = 0x5f6872, dark = 0x2b3036, olive = 0x5d6650, tan = 0x9a8f74, glass = 0x1c2c3a;
  const tracks = (l, w, y = 0.035) => [{ g: box(l, 0.06, 0.05), p: [0, y, w], c: dark }, { g: box(l, 0.06, 0.05), p: [0, y, -w], c: dark }, { g: box(l * 0.94, 0.025, 0.056), p: [0, y + 0.035, w], c: steel }, { g: box(l * 0.94, 0.025, 0.056), p: [0, y + 0.035, -w], c: steel }];
  const M = {};
  M.inf = assemble([
    { g: box(0.028, 0.055, 0.02), p: [0, 0.028, 0.015], c: olive, part: 1, piv: [0, 0.055, 0.015] }, { g: box(0.028, 0.055, 0.02), p: [0, 0.028, -0.015], c: olive, part: 2, piv: [0, 0.055, -0.015] },
    { g: box(0.036, 0.055, 0.056), p: [0, 0.083, 0], team: 0.85, c: olive }, { g: box(0.022, 0.045, 0.04), p: [-0.026, 0.085, 0], c: 0x46503c },
    { g: sph(0.021, 1), p: [0.002, 0.128, 0], c: 0xd9a883 }, { g: sph(0.0245, 1), p: [0, 0.134, 0], s: [1.05, 0.72, 1.05], c: 0x4d5a42 }, { g: box(0.09, 0.009, 0.009), p: [0.04, 0.088, 0.024], c: dark, part: 4 }]);
  M.armor = assemble([...tracks(0.3, 0.085), { g: box(0.27, 0.055, 0.14), p: [0, 0.075, 0], team: 0.55, c: olive }, { g: box(0.06, 0.03, 0.13), p: [0.14, 0.075, 0], r: [0, 0, -0.5], team: 0.55, c: olive },
    { g: cyl(0.062, 0.078, 0.05, 10), p: [-0.02, 0.126, 0], team: 0.8, c: olive }, { g: box(0.06, 0.035, 0.07), p: [-0.075, 0.124, 0], c: steel }, { g: cyl(0.0105, 0.013, 0.24, 8), p: [0.14, 0.13, 0], r: [0, 0, H], c: dark, part: 4 }, { g: cyl(0.016, 0.016, 0.035, 8), p: [0.235, 0.13, 0], r: [0, 0, H], c: dark, part: 4 }, { g: cyl(0.003, 0.003, 0.12, 4), p: [-0.08, 0.2, 0.03], c: 0x111111 }]);
  M.arty = assemble([...tracks(0.28, 0.08), { g: box(0.25, 0.06, 0.14), p: [-0.01, 0.08, 0], team: 0.55, c: tan }, { g: box(0.13, 0.085, 0.13), p: [-0.05, 0.145, 0], team: 0.8, c: tan }, { g: cyl(0.013, 0.018, 0.36, 8), p: [0.13, 0.225, 0], r: [0, 0, H - 0.52], c: dark, part: 4 }, { g: cyl(0.02, 0.02, 0.04, 8), p: [0.275, 0.31, 0], r: [0, 0, H - 0.52], c: dark, part: 4 }]);
  M.missile = assemble([{ g: box(0.36, 0.045, 0.12), p: [0, 0.07, 0], c: olive }, { g: box(0.075, 0.09, 0.12), p: [0.17, 0.115, 0], team: 0.85, c: olive }, { g: box(0.01, 0.035, 0.1), p: [0.209, 0.13, 0], c: glass },
    ...[-0.12, -0.03, 0.06, 0.14].flatMap((x) => [{ g: cyl(0.032, 0.032, 0.02, 10), p: [x, 0.034, 0.062], r: [H, 0, 0], c: 0x15181b }, { g: cyl(0.032, 0.032, 0.02, 10), p: [x, 0.034, -0.062], r: [H, 0, 0], c: 0x15181b }]),
    ...[-0.034, 0.034].flatMap((z) => [{ g: cyl(0.022, 0.022, 0.26, 10), p: [-0.05, 0.19, z], r: [0, 0, H - 0.6], c: 0xf0f2f5 }, { g: cone(0.022, 0.06, 10), p: [0.082, 0.28, z], r: [0, 0, -(H - 0.6 + 0)], c: 0xe0452f, e: 0.25 }]), { g: box(0.16, 0.02, 0.1), p: [-0.06, 0.15, 0], r: [0, 0, 0.6], c: steel }]);
  M.robot = assemble([{ g: box(0.045, 0.13, 0.045), p: [0, 0.07, 0.05], c: steel, part: 1, piv: [0, 0.14, 0.05] }, { g: box(0.045, 0.13, 0.045), p: [0, 0.07, -0.05], c: steel, part: 2, piv: [0, 0.14, -0.05] }, { g: box(0.075, 0.018, 0.05), p: [0.014, 0.01, 0.05], c: dark, part: 1, piv: [0, 0.14, 0.05] }, { g: box(0.075, 0.018, 0.05), p: [0.014, 0.01, -0.05], c: dark, part: 2, piv: [0, 0.14, -0.05] },
    { g: box(0.1, 0.11, 0.14), p: [0, 0.205, 0], team: 0.8, c: steel }, { g: box(0.055, 0.045, 0.06), p: [0.02, 0.285, 0], c: 0x3a4149 }, { g: box(0.008, 0.012, 0.05), p: [0.05, 0.288, 0], c: 0x39f0ff, e: 1.6 }, { g: box(0.14, 0.034, 0.034), p: [0.05, 0.2, 0.095], c: dark, part: 4 }, { g: box(0.14, 0.034, 0.034), p: [0.05, 0.2, -0.095], c: dark, part: 4 }]);
  M.titan = assemble([
    ...[1, -1].flatMap((k) => { const z = 0.13 * k, pt = k > 0 ? 1 : 2, pv = [0, 0.42, z]; return [{ g: box(0.11, 0.24, 0.1), p: [0, 0.3, z], c: steel, part: pt, piv: pv }, { g: box(0.13, 0.2, 0.12), p: [0.01, 0.12, z], team: 0.7, c: steel, part: pt, piv: pv }, { g: box(0.22, 0.045, 0.14), p: [0.035, 0.022, z], c: dark, part: pt, piv: pv }]; }),
    { g: box(0.2, 0.1, 0.24), p: [0, 0.45, 0], c: 0x3c434b }, { g: box(0.24, 0.22, 0.36), p: [0, 0.61, 0], team: 0.8, c: steel }, { g: box(0.03, 0.1, 0.12), p: [0.125, 0.6, 0], c: 0x43e8ff, e: 1.8 }, { g: box(0.13, 0.09, 0.12), p: [0.03, 0.77, 0], c: 0x3c434b }, { g: box(0.02, 0.02, 0.1), p: [0.1, 0.775, 0], c: 0xff5a3c, e: 2.2 },
    ...[1, -1].flatMap((k) => [{ g: box(0.15, 0.13, 0.12), p: [0, 0.68, 0.25 * k], team: 0.9, c: steel }, { g: cyl(0.035, 0.045, 0.36, 10), p: [0.15, 0.55, 0.26 * k], r: [0, 0, H], c: dark, part: 4 }, { g: cyl(0.022, 0.022, 0.06, 8), p: [0.35, 0.55, 0.26 * k], r: [0, 0, H], c: 0xffb04a, e: 1.0, part: 4 }]),
    ...[0.1, -0.1].map((z) => ({ g: box(0.14, 0.06, 0.08), p: [-0.06, 0.82, z], r: [0, 0, 0.5], c: olive }))]);
  M.air = assemble([{ g: cyl(0.02, 0.026, 0.24, 8), p: [-0.01, 0, 0], r: [0, 0, H], c: 0x9aa5b1 }, { g: cone(0.02, 0.09, 8), p: [0.155, 0, 0], r: [0, 0, -H], team: 0.8, c: 0x9aa5b1 }, { g: sph(0.021, 1), p: [0.055, 0.018, 0], s: [2, 0.8, 0.8], c: 0x24465e },
    ...[1, -1].flatMap((k) => [{ g: box(0.1, 0.007, 0.15), p: [-0.035, 0, 0.085 * k], r: [0, 0.5 * k, 0], team: 0.65, c: 0x8a95a1 }, { g: box(0.05, 0.006, 0.06), p: [-0.125, 0, 0.042 * k], r: [0, 0.5 * k, 0], c: 0x8a95a1 }, { g: box(0.05, 0.05, 0.006), p: [-0.12, 0.03, 0.022 * k], r: [0.3 * k, 0, 0.35], team: 1 }]), { g: cyl(0.016, 0.013, 0.02, 8), p: [-0.138, 0, 0], r: [0, 0, H], c: 0xff9a3c, e: 2.4 }]);
  M.bomber = assemble([{ g: box(0.16, 0.022, 0.1), p: [0.02, 0, 0], c: 0x23272d }, { g: cone(0.055, 0.12, 4), p: [0.13, 0, 0], r: [0, 0.785, -H], c: 0x23272d }, ...[1, -1].flatMap((k) => [{ g: box(0.11, 0.014, 0.3), p: [-0.06, 0, 0.17 * k], r: [0, 0.62 * k, 0], team: 0.28, c: 0x2a2f36 }, { g: box(0.05, 0.016, 0.03), p: [-0.05, 0.012, 0.06 * k], c: 0x3a4048 }, { g: box(0.012, 0.008, 0.03), p: [-0.075, 0.012, 0.06 * k], c: 0xff8a3a, e: 2.0 }]), { g: box(0.05, 0.012, 0.05), p: [0.08, 0.013, 0], c: 0x3f6f8c }]);
  const prop = (x, z) => [{ g: cyl(0.004, 0.004, 0.02, 4), p: [x, 0.012, z], c: dark }, { g: box(0.07, 0.003, 0.008), p: [x, 0.024, z], c: 0xcfd6dd, part: 3, piv: [x, 0.024, z] }, { g: box(0.008, 0.003, 0.07), p: [x, 0.024, z], c: 0xcfd6dd, part: 3, piv: [x, 0.024, z] }];
  M.drone = assemble([{ g: box(0.06, 0.022, 0.034), p: [0, 0, 0], team: 0.85, c: dark }, { g: box(0.11, 0.007, 0.009), p: [0, 0, 0], r: [0, 0.785, 0], c: dark }, { g: box(0.11, 0.007, 0.009), p: [0, 0, 0], r: [0, -0.785, 0], c: dark }, { g: sph(0.01, 0), p: [0.032, -0.006, 0], c: 0xff4a3c, e: 2.0 }, ...prop(0.04, 0.04), ...prop(0.04, -0.04), ...prop(-0.04, 0.04), ...prop(-0.04, -0.04)]);
  const hull = (l, w, h2, c, team) => { const s = new T.CylinderGeometry(w, w * 0.6, h2, 4, 1); s.rotateY(Math.PI / 4); return [{ g: box(l * 0.72, h2, w * 1.42), p: [-l * 0.08, h2 * 0.35, 0], c, team }, { g: s, p: [l * 0.28, h2 * 0.35, 0], s: [l * 0.27 / w, 1, 1], c, team }]; };
  M.navy = assemble([...hull(0.56, 0.062, 0.055, 0x77838f), { g: box(0.52, 0.012, 0.09), p: [-0.01, 0.012, 0], c: 0x8c2f28 }, { g: box(0.15, 0.06, 0.066), p: [-0.03, 0.075, 0], c: 0xa9b3bd }, { g: box(0.07, 0.05, 0.05), p: [0, 0.125, 0], team: 0.8, c: 0xa9b3bd }, { g: cyl(0.004, 0.008, 0.13, 5), p: [-0.02, 0.2, 0], c: 0x59636d }, { g: box(0.004, 0.026, 0.05), p: [-0.02, 0.23, 0], c: 0x59636d, part: 3, piv: [-0.02, 0.23, 0] }, { g: cyl(0.02, 0.024, 0.05, 8), p: [-0.09, 0.115, 0], c: 0x3d444c },
    { g: box(0.055, 0.03, 0.045), p: [0.12, 0.07, 0], c: steel }, { g: cyl(0.006, 0.006, 0.1, 6), p: [0.18, 0.078, 0], r: [0, 0, H], c: dark, part: 4 }, { g: box(0.05, 0.028, 0.042), p: [-0.16, 0.066, 0], c: steel }, { g: box(0.09, 0.004, 0.07), p: [-0.22, 0.056, 0], c: 0x39424b }]);
  M.sub = assemble([{ g: cyl(0.04, 0.04, 0.34, 12), p: [0, 0.008, 0], r: [0, 0, H], c: 0x23292f }, { g: sph(0.04, 1), p: [0.17, 0.008, 0], s: [1.5, 1, 1], c: 0x23292f }, { g: cone(0.04, 0.12, 12), p: [-0.23, 0.008, 0], r: [0, 0, H], c: 0x23292f }, { g: box(0.075, 0.065, 0.026), p: [0.04, 0.07, 0], team: 0.8, c: 0x23292f }, { g: box(0.03, 0.006, 0.1), p: [0.045, 0.075, 0], c: 0x323a42 }, { g: cyl(0.004, 0.004, 0.06, 4), p: [0.03, 0.12, 0], c: 0x767f88 }, { g: box(0.035, 0.06, 0.006), p: [-0.25, 0.03, 0], c: 0x323a42 }]);
  M.boat = assemble([...hull(0.62, 0.1, 0.07, 0x67717b), { g: box(0.46, 0.03, 0.155), p: [-0.03, 0.055, 0], c: 0x3b434b }, { g: box(0.09, 0.09, 0.1), p: [-0.25, 0.1, 0], team: 0.8, c: 0xcfd5db }]);
  return M;
}

// 편대: 부대 중심 기준 배치(앞이 +x). 병력 비율만큼만 그린다
const FORM = {
  inf: { n: 9, s: 1.5, at: [[0.24, 0], [0.12, 0.2], [0.12, -0.2], [-0.02, 0.06], [-0.04, -0.14], [-0.14, 0.24], [-0.16, -0.28], [-0.26, 0.05], [0.0, 0.34]] },
  armor: { n: 4, s: 1.15, at: [[0.22, 0], [-0.02, 0.27], [-0.02, -0.27], [-0.28, 0]] },
  arty: { n: 3, s: 1.15, at: [[0.12, 0], [-0.1, 0.27], [-0.1, -0.27]] },
  missile: { n: 2, s: 1.2, at: [[0.05, 0.17], [-0.05, -0.17]] },
  robot: { n: 4, s: 1.15, at: [[0.2, 0], [0, 0.22], [0, -0.22], [-0.2, 0]] },
  titan: { n: 1, s: 1.05, at: [[0, 0]] },
  air: { n: 3, s: 1.45, at: [[0.24, 0], [-0.1, 0.3], [-0.1, -0.3]], y: 1.15 },
  bomber: { n: 2, s: 1.6, at: [[0.1, 0.26], [-0.12, -0.26]], y: 1.5 },
  drone: { n: 7, s: 1.5, at: [[0.24, 0], [0.08, 0.2], [0.08, -0.2], [-0.08, 0.02], [-0.1, 0.32], [-0.12, -0.3], [-0.26, 0.12]], y: 0.7 },
  navy: { n: 2, s: 1.25, at: [[0.08, 0.17], [-0.14, -0.2]] },
  sub: { n: 2, s: 1.25, at: [[0.1, 0.16], [-0.12, -0.16]] },
};
GL.FORM = FORM;

GL.Units = class {
  constructor(world) {
    this.world = world; this.G = world.G;
    const M = models(), mat = GL.modelMaterial({ rough: 0.5, metal: 0.3 });
    this.b = {};
    for (const k of Object.keys(M)) this.b[k] = new Batch(M[k], mat, k === 'boat' ? 80 : 60 * (FORM[k] ? FORM[k].n : 1) + 20, world.shadows);
    for (const k in this.b) world.scene.add(this.b[k].mesh);
    // 발밑 국가색 원판 — 멀리서도 누구 부대인지 보인다
    const ring = new T.RingGeometry(0.36, 0.5, 28); ring.rotateX(-H);
    this.ringMat = new T.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uTime: GL.uniforms.uTime }, vertexShader: 'attribute vec3 aTint; attribute vec3 aAnim; varying vec3 c; varying vec2 p; varying float f; void main(){ c = aTint; f = aAnim.z; p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }', fragmentShader: 'varying vec3 c; varying vec2 p; varying float f; uniform float uTime; void main(){ float r = length(p); float a = smoothstep(0.36,0.40,r) * smoothstep(0.50,0.46,r); vec3 k = c * (1.0 + f * (0.5 + 0.5 * sin(uTime * 8.0))); gl_FragColor = vec4(k, a * 0.8);\n#include <colorspace_fragment>\n }' });
    this.ring = new Batch(ring, this.ringMat, 200, false); this.ring.mesh.renderOrder = 3; world.scene.add(this.ring.mesh);
    this.muzzle = new Map(); // 부대 id → 구성원 위치들 (발사 지점)
  }
  // 부대 구성원의 실제 위치 하나
  member(id) { const m = this.muzzle.get(id); return m && m.length ? m[(Math.random() * m.length) | 0] : null; }
  update(g, now, zoom) {
    const U = HG.C.UNITS, G = this.G, tm = now / 1000;
    for (const k in this.b) this.b[k].begin();
    this.ring.begin(); this.muzzle.clear();
    // 멀리서 볼수록 모형을 키워 알아볼 수 있게
    const zs = Math.max(1, Math.min(1.9, 26 / zoom));
    for (const id in g.units) {
      const u = g.units[id], F = FORM[u.t] || FORM.inf, d = HG.unitPos(id, u), D = U[u.t] || {};
      const c = lin(HG.colorOf(u.o)), seed = hash(id.length * 7 + id.charCodeAt(id.length - 1), u.o, 3) * 6.28;
      const mv = d.moving ? 1 : 0, fr = u.f || d.firing ? 1 : 0;
      const cnt = Math.max(1, Math.ceil(F.n * Math.min(1, u.s / 92)));
      const base = G.ground(d.x, d.y), sea = !D.flying && !D.naval && G.tiles[Math.round(d.y) * G.w + Math.round(d.x)] === 'water';
      const ca = Math.cos(d.ang), sa = Math.sin(d.ang), s = F.s * zs, sp = zs * (fr && !D.flying ? 1.25 : 1);
      const pts = [];
      if (sea) this.b.boat.add(d.x, 0.02 + Math.sin(tm * 1.7 + seed) * 0.012, d.y, d.ang, 1.35 * zs, 1.35 * zs, 1.35 * zs, c, seed, 0, 0, Math.sin(tm * 1.3 + seed) * 0.03, Math.cos(tm + seed) * 0.04);
      for (let i = 0; i < (sea ? Math.min(3, cnt) : cnt); i++) {
        const [ax, ay] = F.at[i], k = sea ? 0.3 : sp;
        const x = d.x + (ax * ca - ay * sa) * k, z = d.y + (ax * sa + ay * ca) * k;
        let y, pitch = 0, roll = 0, sc = sea ? s * 0.55 : s;
        if (D.flying) {
          y = Math.max(0.1, base) + F.y * Math.min(1.25, zs) + Math.sin(tm * 1.6 + i * 1.9 + seed) * 0.05;
          roll = Math.max(-0.7, Math.min(0.7, (d.turn || 0) * 0.9)); pitch = u.t === 'drone' ? -mv * 0.18 : 0;
        } else if (D.naval) {
          y = (u.t === 'sub' ? -0.005 : 0.015) + Math.sin(tm * 1.4 + i + seed) * 0.012; pitch = Math.sin(tm * 1.2 + i + seed) * 0.03; roll = Math.cos(tm * 1.1 + i * 2 + seed) * 0.05;
        } else if (sea) y = 0.1 + Math.sin(tm * 1.7 + seed) * 0.012;
        else {
          y = G.ground(x, z);
          // 비탈에 맞춰 차체를 기울인다
          if (u.t !== 'inf' && u.t !== 'robot' && u.t !== 'titan') { const e = 0.16; pitch = Math.atan2(G.ground(x + ca * e, z + sa * e) - G.ground(x - ca * e, z - sa * e), 2 * e); roll = -Math.atan2(G.ground(x - sa * e, z + ca * e) - G.ground(x + sa * e, z - ca * e), 2 * e); }
          if (u.t === 'titan') y += Math.abs(Math.sin(tm * 7 + seed)) * 0.02 * mv;
        }
        const yaw = d.ang + (u.t === 'inf' && !mv && !fr ? (hash(i, id.length, 5) - 0.5) * 1.2 : 0);
        this.b[FORM[u.t] ? u.t : 'inf'].add(x, y, z, yaw, sc, sc, sc, c, seed + i * 1.7, mv, fr, pitch, roll);
        pts.push([x + ca * 0.12 * s, y + (D.flying ? 0 : 0.12 * s), z + sa * 0.12 * s]);
      }
      this.muzzle.set(id, pts);
      const rs = zs * (u.t === 'titan' ? 1.15 : 1);
      this.ring.add(d.x, Math.max(0.03, base) + 0.03, d.y, 0, rs, 1, rs, c, 0, 0, fr);
    }
    for (const k in this.b) this.b[k].end();
    this.ring.end();
  }
};
})();
