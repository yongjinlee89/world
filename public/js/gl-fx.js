'use strict';

/**
 * 3D 연출: 입자(불꽃·연기), 예광탄·포탄·미사일, 폭발과 충격파, 핵 버섯구름, 태풍, 운석, 유적.
 *  전부 서버가 이미 보내는 상태(교전 여부, 이펙트 한 줄, 사건 시작점)에서 만들어 내므로 트래픽이 늘지 않는다.
 */
(function () {
const T = window.THREE;
if (!T) return;
const GL = window.HG_GL, HG = window.HG, U = GL.uniforms;
const { box, cyl, cone, sph, assemble, Batch, lin } = GL;
const { hash, lerp, clamp01 } = GL.math, R = Math.random;

/* ---------------------------------------------------------------- 입자 구름 */
class Cloud {
  constructor(max, additive, scene) {
    this.max = max; this.n = 0; this.p = [];
    const g = this.g = new T.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.siz = new Float32Array(max * 2);
    for (const [k, a, s] of [['position', this.pos, 3], ['aCol', this.col, 4], ['aSize', this.siz, 2]]) { const b = new T.BufferAttribute(a, s); b.setUsage(T.DynamicDrawUsage); g.setAttribute(k, b); }
    this.mat = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending, uniforms: { uScale: { value: 500 }, uNoise: U.uNoise, uNight: U.uNight },
      vertexShader: 'attribute vec4 aCol; attribute vec2 aSize; varying vec4 c; varying float r; uniform float uScale; void main(){ c = aCol; r = aSize.y; vec4 m = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * m; gl_PointSize = min(420.0, aSize.x * uScale / -m.z); }',
      fragmentShader: additive ? 'varying vec4 c; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.2); gl_FragColor = vec4(c.rgb * c.a * a, 1.0); }'
        : 'varying vec4 c; varying float r; uniform sampler2D uNoise; uniform float uNight; void main(){ vec2 p = gl_PointCoord - 0.5; float s = sin(r), k = cos(r); p = vec2(k*p.x - s*p.y, s*p.x + k*p.y); float d = length(p) * 2.0; float n = texture2D(uNoise, p * 0.35 + r).r; float a = smoothstep(1.0, 0.25, d + (n - 0.5) * 0.9) * c.a; if (a < 0.01) discard; float lit = 0.72 + 0.5 * clamp(-p.y + 0.3 + (n - 0.5), 0.0, 1.0); gl_FragColor = vec4(c.rgb * lit * (1.0 - uNight * 0.55), a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }' });
    this.mesh = new T.Points(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 9 : 8; scene.add(this.mesh);
  }
  // {x,y,z,vx,vy,vz,life,s0,s1,c:[r,g,b],a,g(중력),dr(저항),t(지연 음수)}
  add(o) { if (this.p.length < this.max) { o.t = o.t || 0; o.r = R() * 6.28; this.p.push(o); } }
  step(dt) {
    const P = this.p; let n = 0;
    for (let i = 0; i < P.length; i++) {
      const o = P[i]; o.t += dt;
      if (o.t >= o.life) { P[i] = P[P.length - 1]; P.pop(); i--; continue; }
      if (o.t < 0) continue;
      const k = o.t / o.life, dr = Math.max(0, 1 - (o.dr || 0) * dt);
      o.vy -= (o.g || 0) * dt; o.vx *= dr; o.vy *= dr; o.vz *= dr;
      o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
      if (n >= this.max) continue;
      this.pos[n * 3] = o.x; this.pos[n * 3 + 1] = o.y; this.pos[n * 3 + 2] = o.z;
      const f = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88;
      this.col[n * 4] = o.c[0]; this.col[n * 4 + 1] = o.c[1]; this.col[n * 4 + 2] = o.c[2]; this.col[n * 4 + 3] = o.a * (o.pop ? 1 - k : f);
      this.siz[n * 2] = lerp(o.s0, o.s1, Math.sqrt(k)); this.siz[n * 2 + 1] = o.r + k * 0.6; n++;
    }
    this.g.setDrawRange(0, n); this.mesh.visible = n > 0;
    if (n) for (const k of ['position', 'aCol', 'aSize']) this.g.attributes[k].needsUpdate = true;
  }
}
const FIRE = [[1.0, 0.75, 0.32], [1.0, 0.48, 0.12], [1.0, 0.28, 0.06]], SMOKE = [0.09, 0.085, 0.08], DUST = [0.42, 0.34, 0.24];

GL.Fx = class {
  constructor(world, units, q) {
    this.world = world; this.scene = world.scene; this.G = world.G; this.units = units; this.q = q;
    this.fire = new Cloud(q.fx, true, this.scene); this.smoke = new Cloud(q.fx, false, this.scene);
    const add = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
    // 예광탄·레이저: 늘인 상자, 국가 상관없이 자체 발광
    const sg = box(1, 1, 1); this.streakMat = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, vertexShader: 'attribute vec3 aTint; attribute vec3 aAnim; varying vec3 c; void main(){ c = aTint; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }', fragmentShader: 'varying vec3 c; void main(){ gl_FragColor = vec4(c, 1.0); }' });
    this.streak = new Batch(sg, this.streakMat, 500, false); this.scene.add(this.streak.mesh);
    this.rocketGeo = assemble([{ g: cyl(0.022, 0.022, 0.17, 8), p: [0, 0, 0], r: [0, 0, Math.PI / 2], c: 0xf0f2f5 }, { g: cone(0.022, 0.06, 8), p: [0.115, 0, 0], r: [0, 0, -Math.PI / 2], c: 0xe0452f }, { g: box(0.045, 0.004, 0.08), p: [-0.07, 0, 0], c: 0x59636d }, { g: box(0.045, 0.08, 0.004), p: [-0.07, 0, 0], c: 0x59636d }, { g: cyl(0.02, 0.006, 0.05, 8), p: [-0.11, 0, 0], r: [0, 0, -Math.PI / 2], c: 0xffc05a, e: 4 }]);
    this.rocket = new Batch(this.rocketGeo, GL.modelMaterial({ rough: 0.4 }), 60, true); this.scene.add(this.rocket.mesh);
    // 충격파 고리
    const rg = new T.RingGeometry(0.86, 1, 56); rg.rotateX(-Math.PI / 2);
    this.wave = new Batch(rg, new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, vertexShader: 'attribute vec3 aTint; attribute vec3 aAnim; varying vec4 c; void main(){ c = vec4(aTint, aAnim.x); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }', fragmentShader: 'varying vec4 c; void main(){ gl_FragColor = vec4(c.rgb * c.a, 1.0); }' }), 60, false); this.scene.add(this.wave.mesh); this.wave.mesh.renderOrder = 7;
    this.waves = []; this.shots = []; this.lights = []; this.seen = new Set(); this.next = new Map(); this.shake = 0; this.flash = 0;
    for (let i = 0; i < q.lights; i++) { const l = new T.PointLight(0xffa04a, 0, 9, 1.6); l.position.set(0, -50, 0); this.scene.add(l); this.lights.push({ l, t: 1, d: 1, p: 0 }); }
    this.buildEvents();
  }
  /* ---- 기본 재료 */
  light(x, y, z, power, dur, hex = 0xffa04a) { let b = this.lights[0]; for (const s of this.lights) if (s.t >= s.d) { b = s; break; } if (!b) return; b.l.color.set(hex); b.l.position.set(x, y + 0.7, z); b.p = power; b.t = 0; b.d = dur; }
  ring(x, y, z, r, dur, c, a = 1) { this.waves.push({ x, y, z, r, dur, c, a, t: 0 }); }
  puff(x, y, z, s, a, life, c = SMOKE, vy = 0.35) { this.smoke.add({ x: x + (R() - 0.5) * s * 0.3, y, z: z + (R() - 0.5) * s * 0.3, vx: (R() - 0.5) * 0.12 + 0.07, vy: vy * (0.7 + R() * 0.6), vz: (R() - 0.5) * 0.12, life: life * (0.7 + R() * 0.6), s0: s * 0.45, s1: s * 1.7, c, a, dr: 0.5 }); }
  boom(x, z, k = 1, y) {
    const h = y === undefined ? this.G.ground(x, z) + 0.08 : y;
    for (let i = 0; i < 16 * k; i++) { const a = R() * 6.28, e = R() * 1.3, v = (0.7 + R() * 2.0) * Math.sqrt(k); this.fire.add({ x, y: h, z, vx: Math.cos(a) * Math.cos(e) * v, vy: Math.sin(e) * v * 1.1, vz: Math.sin(a) * Math.cos(e) * v, life: 0.25 + R() * 0.4, s0: 0.42 * k, s1: 0.12, c: FIRE[(R() * 3) | 0], a: 1.3, dr: 3, pop: 1 }); }
    for (let i = 0; i < 18 * k; i++) { const a = R() * 6.28, v = 1.2 + R() * 3.2; this.fire.add({ x, y: h, z, vx: Math.cos(a) * v, vy: 1 + R() * 3, vz: Math.sin(a) * v, life: 0.5 + R() * 0.8, s0: 0.07, s1: 0.02, c: [1, 0.7, 0.3], a: 2.2, g: 6, pop: 1 }); }
    for (let i = 0; i < 9 * k; i++) { this.smoke.add({ x: x + (R() - 0.5) * 0.4 * k, y: h + 0.05, z: z + (R() - 0.5) * 0.4 * k, vx: (R() - 0.5) * 0.6, vy: 0.4 + R() * 0.8, vz: (R() - 0.5) * 0.6, life: 1.4 + R() * 1.8, s0: 0.25 * k, s1: 1.0 * k, c: i & 1 ? SMOKE : [0.16, 0.14, 0.12], a: 0.75, dr: 1.3, t: -R() * 0.12 }); }
    if (k > 0.7) this.ring(x, h + 0.03, z, 1.0 * k, 0.4, [1.0, 0.5, 0.2], 0.55); this.light(x, h, z, 9 * k, 0.5);
  }
  burst(x, y, z, n, c, v, size, life, up = 1) { for (let i = 0; i < n; i++) { const a = R() * 6.28, e = R() * 1.4; this.fire.add({ x, y, z, vx: Math.cos(a) * Math.cos(e) * v * (0.4 + R()), vy: Math.sin(e) * v * (0.5 + R()) * up, vz: Math.sin(a) * Math.cos(e) * v * (0.4 + R()), life: life * (0.6 + R() * 0.8), s0: size, s1: size * 0.2, c, a: 1.6, g: 1.6, dr: 0.8, pop: 1 }); } }

  /* ---- 서버 이펙트 한 줄 → 장면 */
  spawn(id, f) {
    if (this.seen.has(id)) return; this.seen.add(id);
    const x = f.x, z = f.y, y = this.G.ground(x, z), S = HG.sound || { play() {} }, c = f.c >= 0 ? lin(HG.colorOf(f.c)) : [1, 1, 1];
    if (f.k === 'boom') { this.boom(x, z, 1.1); S.play('boom', x, z); }
    else if (f.k === 'cap') { this.ring(x, y + 0.06, z, 3.4, 1.5, c, 1.3); this.ring(x, y + 0.06, z, 2.4, 2.1, c, 0.9); this.burst(x, y + 0.4, z, 60, c, 2.6, 0.13, 1.5, 1.8); this.light(x, y, z, 7, 1.2, HG.colorOf(f.c)); S.play('capture', x, z); }
    else if (f.k === 'build') { for (let i = 0; i < 9; i++) this.puff(x + (R() - 0.5), y + 0.08, z + (R() - 0.5), 0.35, 0.5, 0.9, DUST, 0.2); this.burst(x, y + 0.3, z, 10, [1, 0.85, 0.5], 0.9, 0.06, 0.8); S.play('build', x, z); }
    else if (f.k === 'spawn') { this.ring(x, y + 0.05, z, 1.2, 0.8, c, 0.9); }
    else if (f.k === 'wonder') { for (let k = 0; k < 4; k++) this.ring(x, y + 0.1, z, 3 + k * 1.3, 1.6 + k * 0.4, [1, 0.8, 0.3], 1.1); for (let k = 0; k < 5; k++) setTimeout(() => this.firework(x, z), k * 420); S.play('wonder'); }
    else if (f.k === 'relic') { this.burst(x, y + 0.3, z, 90, [1, 0.82, 0.35], 2.4, 0.13, 1.8, 2); this.ring(x, y + 0.06, z, 3, 1.3, [1, 0.8, 0.3], 1.2); this.light(x, y, z, 9, 1.4, 0xffd060); S.play('reward'); }
    else if (f.k === 'strike' || f.k === 'icbm') { this.launch(f.a, f.b, x, z, f.d, f.k === 'icbm'); S.play('launch', f.a, f.b); }
    else if (f.k === 'hit') { this.boom(x, z, 2.0); this.shake = Math.max(this.shake, 0.25); S.play('bigboom', x, z); }
    else if (f.k === 'icpt') { this.boom(x, z, 1.0, y + 2.2); this.burst(x, y + 2.2, z, 40, [0.6, 0.85, 1], 2.5, 0.1, 0.9); S.play('boom', x, z); }
    else if (f.k === 'meteor') { this.boom(x, z, 3.2); for (let i = 0; i < 30; i++) this.puff(x + (R() - 0.5) * 3, y + 0.1, z + (R() - 0.5) * 3, 1.2, 0.7, 4, DUST, 0.5); this.ring(x, y + 0.08, z, 6, 1.1, [1, 0.6, 0.3], 1.5); this.shake = 0.7; this.flash = 0.55; S.play('nuke', x, z); }
    else if (f.k === 'nuke') this.nuke(x, z);
  }
  firework(x, z) { const px = x + (R() - 0.5) * 3, pz = z + (R() - 0.5) * 3, y = this.G.ground(x, z) + 2.2 + R() * 1.4, c = [[1, 0.35, 0.35], [0.4, 0.8, 1], [1, 0.8, 0.3], [0.5, 1, 0.55], [0.9, 0.5, 1]][(R() * 5) | 0]; this.burst(px, y, pz, 70, c, 2.0, 0.11, 1.3, 1); this.burst(px, y, pz, 12, [1, 1, 1], 0.8, 0.12, 0.6, 1); this.light(px, y, pz, 5, 0.5, 0xffffff); if (HG.sound) HG.sound.play('pop', px, pz); }
  nuke(x, z) {
    const y = this.G.ground(x, z);
    this.flash = 1; this.shake = 1.2; if (HG.sound) HG.sound.play('nuke', x, z);
    this.light(x, y + 1.5, z, 60, 2.4, 0xfff0c8);
    for (let k = 0; k < 4; k++) this.ring(x, y + 0.1, z, 5 + k * 2.4, 1.2 + k * 0.6, [1, 0.75, 0.4], 1.6 - k * 0.3);
    for (let i = 0; i < 150; i++) { // 기둥
      const a = R() * 6.28, r = R() * 0.55, t = R() * 1.8; this.smoke.add({ x: x + Math.cos(a) * r, y, z: z + Math.sin(a) * r, vx: Math.cos(a) * 0.05, vy: 1.6 + R() * 0.7, vz: Math.sin(a) * 0.05, life: 5 + R() * 3, s0: 0.9, s1: 2.0, c: i % 3 ? [0.3, 0.22, 0.17] : [0.5, 0.3, 0.16], a: 0.8, dr: 0.28, t: -t });
    }
    for (let i = 0; i < 170; i++) { // 갓
      const a = R() * 6.28, r = 0.5 + R() * 1.3; this.smoke.add({ x: x + Math.cos(a) * 0.3, y: y + 3.2 + R() * 0.7, z: z + Math.sin(a) * 0.3, vx: Math.cos(a) * r * 1.1, vy: 0.5 + R() * 0.5, vz: Math.sin(a) * r * 1.1, life: 6 + R() * 3, s0: 0.8, s1: 2.6, c: i % 4 ? [0.38, 0.29, 0.22] : [0.8, 0.42, 0.18], a: 0.85, dr: 0.65, t: -1.3 - R() * 0.7 });
    }
    for (let i = 0; i < 120; i++) { const a = R() * 6.28, r = 2 + R() * 3; this.smoke.add({ x, y: y + 0.1, z, vx: Math.cos(a) * r, vy: 0.1 + R() * 0.2, vz: Math.sin(a) * r, life: 3 + R() * 2, s0: 0.6, s1: 2, c: DUST, a: 0.6, dr: 0.9 }); }
    for (let i = 0; i < 90; i++) this.fire.add({ x: x + (R() - 0.5), y: y + R(), z: z + (R() - 0.5), vx: (R() - 0.5) * 3, vy: 1 + R() * 3, vz: (R() - 0.5) * 3, life: 1 + R() * 1.6, s0: 1.8, s1: 0.4, c: FIRE[(R() * 3) | 0], a: 1.1, dr: 1.3, pop: 1 });
  }
  launch(ax, az, bx, bz, dur, big) {
    const a = [ax, this.G.ground(ax, az) + 0.3, az], b = [bx, this.G.ground(bx, bz) + 0.15, bz], d = Math.hypot(bx - ax, bz - az);
    this.shots.push({ k: 'cruise', a, b, t: 0, d: dur, h: Math.min(big ? 13 : 6, d * (big ? 0.42 : 0.22) + 1.2), s: big ? 3.4 : 2.0, big });
    for (let i = 0; i < 18; i++) this.puff(ax, a[1], az, 0.6, 0.8, 1.8, [0.75, 0.74, 0.72], 0.25); this.light(ax, a[1], az, 8, 0.8);
  }

  /* ---- 교전: 병종마다 다른 무기 */
  weapons(g, now) {
    const C = HG.C.UNITS;
    for (const id in g.units) {
      const u = g.units[id], d = HG.unitPos(id, u); d.firing = false;
      if (u.t !== 'arty' && u.t !== 'navy' && u.t !== 'missile' && u.t !== 'sub' && u.t !== 'bomber' && u.t !== 'titan' && !u.f && u.m !== 'attack') continue;
      if (now < (this.next.get(id) || 0)) { d.firing = !!d.tgt; continue; }
      const t = this.aim(g, id, u, d); d.tgt = t;
      if (!t) { this.next.set(id, now + 500 + R() * 300); continue; }
      d.firing = true; d.face = Math.atan2(t.y - d.y, t.x - d.x);
      const from = this.units.member(id) || [d.x, this.G.ground(d.x, d.y) + 0.15, d.y];
      const to = [t.x + (R() - 0.5) * 0.45, t.fly ? this.G.ground(t.x, t.y) + (GL.FORM[t.t] || {}).y || 1 : this.G.ground(t.x, t.y) + 0.1, t.y + (R() - 0.5) * 0.45];
      const L = Math.hypot(to[0] - from[0], to[2] - from[2]), S = HG.sound;
      const shot = (o) => { if (this.shots.length < this.q.shots) this.shots.push({ a: from, b: to, t: 0, ...o }); };
      let wait = 260;
      switch (u.t) {
        case 'inf': shot({ k: 'tracer', d: L / 14, c: [2.2, 1.5, 0.6], w: 0.012, l: 0.22 }); wait = 130; break;
        case 'drone': shot({ k: 'tracer', d: L / 13, c: [0.8, 1.9, 2.4], w: 0.013, l: 0.25 }); wait = 210; break;
        case 'robot': shot({ k: 'tracer', d: L / 18, c: [0.5, 2.2, 2.6], w: 0.02, l: 0.42 }); wait = 170; break;
        case 'armor': shot({ k: 'shell', d: L / 11 + 0.05, h: 0.06, c: [2.6, 1.5, 0.5], w: 0.026, l: 0.2, hit: 0.45 }); wait = 620; break;
        case 'titan': shot({ k: 'tracer', d: 0.16, c: [3.4, 1.1, 0.5], w: 0.05, l: Math.max(1, L * 0.7), hit: 0.8 }); wait = 300; break;
        case 'arty': shot({ k: 'shell', d: 0.7 + L * 0.13, h: 0.5 + L * 0.3, c: [2.4, 1.3, 0.5], w: 0.03, l: 0.16, hit: 0.75, trail: 1 }); wait = 900; break;
        case 'navy': shot({ k: 'shell', d: 0.6 + L * 0.12, h: 0.3 + L * 0.2, c: [2.4, 1.4, 0.6], w: 0.03, l: 0.16, hit: 0.7, trail: 1 }); wait = 760; break;
        case 'air': shot({ k: 'rocket', d: L / 6 + 0.2, h: 0.05, s: 0.75, hit: 0.65 }); wait = 850; break;
        case 'bomber': shot({ k: 'bomb', d: 0.75, h: 0, c: [1.6, 1.0, 0.5], w: 0.05, l: 0.08, hit: 1.0 }); wait = 560; break;
        case 'missile': case 'sub': shot({ k: 'rocket', d: 0.9 + L * 0.16, h: 0.9 + L * 0.34, s: 1.5, hit: 1.15 }); wait = 1700; break;
        default: break;
      }
      if (u.t !== 'inf' && u.t !== 'drone' && u.t !== 'robot') { this.fire.add({ x: from[0], y: from[1], z: from[2], vx: 0, vy: 0.1, vz: 0, life: 0.12, s0: 0.42, s1: 0.2, c: FIRE[0], a: 1.6, pop: 1 }); if (u.t !== 'air' && u.t !== 'titan') this.puff(from[0], from[1], from[2], 0.22, 0.4, 0.7, [0.5, 0.48, 0.45], 0.15); }
      else this.fire.add({ x: from[0], y: from[1], z: from[2], vx: 0, vy: 0, vz: 0, life: 0.07, s0: 0.16, s1: 0.08, c: FIRE[0], a: 1.5, pop: 1 });
      if (S) S.play(u.t === 'inf' || u.t === 'robot' || u.t === 'drone' ? 'gun' : u.t === 'missile' || u.t === 'sub' || u.t === 'air' ? 'rocket' : u.t === 'titan' ? 'laser' : 'cannon', d.x, d.y);
      this.next.set(id, now + wait * (0.75 + R() * 0.5));
    }
    if (this.next.size > 400) for (const k of this.next.keys()) if (!g.units[k]) this.next.delete(k);
  }
  // 쏠 상대: 사거리 안의 교전 상대 부대, 없으면 적 도시
  aim(g, id, u, d) {
    const rng = HG.unitRange(u) + 0.9, me = HG.C.COUNTER[u.t] || {};
    let best = null, bd = rng;
    if (u.f) for (const vid in g.units) { const v = g.units[vid]; if (v.o === u.o || !(me[v.t] > 0)) continue; const q = HG.unitPos(vid, v), k = Math.hypot(q.x - d.x, q.y - d.y); if (k < bd && HG.engaged(u.o, v.o)) { bd = k; best = { x: q.x, y: q.y, fly: HG.C.UNITS[v.t].flying, t: v.t }; } }
    if (best) return best;
    for (const c of g.cities) { if (c.o === u.o || (c.hp >= c.maxHp && u.m !== 'attack' && u.m !== 'expand')) continue; const k = Math.max(Math.abs(c.x - u.x), Math.abs(c.y - u.y)); if (k <= rng && k < bd + 0.01 && HG.engaged(u.o, c.o)) { bd = k; best = { x: c.x + (R() - 0.5) * 0.8, y: c.y + (R() - 0.5) * 0.8 }; } }
    return best;
  }

  /* ---- 태풍 · 운석 · 유적 */
  buildEvents() {
    const g = new T.PlaneGeometry(1, 1, 1, 1); g.rotateX(-Math.PI / 2);
    this.storm = new T.Mesh(g, new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uNoise: U.uNoise, uA: { value: 0 }, uNight: U.uNight }, vertexShader: 'varying vec2 p; void main(){ p = position.xz * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec2 p; uniform float uTime, uA, uNight; uniform sampler2D uNoise; void main(){ float r = length(p); float a = atan(p.y, p.x); float sw = a + log(r + 0.04) * 2.6 + uTime * 0.7; vec2 q = vec2(cos(sw), sin(sw)) * r; float n = texture2D(uNoise, q * 0.55).r * 0.6 + texture2D(uNoise, q * 1.4 + 0.3).g * 0.4; float arm = 0.5 + 0.5 * sin(sw * 3.0); float d = smoothstep(1.0, 0.45, r) * smoothstep(0.045, 0.14, r); float al = d * smoothstep(0.28, 0.75, n * 0.75 + arm * 0.35); vec3 c = mix(vec3(0.30,0.33,0.40), vec3(0.93,0.95,0.98), n) * (1.0 - uNight * 0.6); gl_FragColor = vec4(c, al * uA);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }' }));
    this.storm.renderOrder = 6; this.storm.visible = false; this.scene.add(this.storm);
    const rg = assemble([{ g: cyl(0.34, 0.4, 0.07, 8), p: [0, 0.03, 0], c: 0xb8a67f }, ...[0, 1, 2, 3, 4].map((i) => ({ g: cyl(0.032, 0.04, i % 2 ? 0.3 : 0.42, 8), p: [Math.cos(i * 1.257) * 0.26, i % 2 ? 0.2 : 0.26, Math.sin(i * 1.257) * 0.26], c: 0xd9c89e })), { g: sph(0.09, 0), p: [0, 0.4, 0], c: 0xffd45c, e: 2.4, part: 3, piv: [0, 0.4, 0] }]);
    this.relic = new Batch(rg, GL.modelMaterial({ rough: 0.8 }), 1, true); this.scene.add(this.relic.mesh);
    this.rock = new Batch(assemble([{ g: sph(0.3, 1), p: [0, 0, 0], s: [1, 0.85, 1.1], c: 0x3a2c25, e: 0.2 }]), GL.modelMaterial({ rough: 1, flat: true }), 1, false); this.scene.add(this.rock.mesh);
  }
  events(g, gt, dt) {
    const c = g.crisis; this.relic.begin(); this.rock.begin(); this.storm.visible = false;
    if (c && c.k === 'typhoon') {
      const k = clamp01((gt - c.t) / (c.u - c.t)), x = lerp(c.x, c.x1, k), z = lerp(c.y, c.y1, k);
      this.storm.visible = true; this.storm.position.set(x, 2.6, z); this.storm.scale.set(c.r * 2.5, 1, c.r * 2.5); this.storm.material.uniforms.uA.value = Math.min(1, Math.min(gt - c.t, c.u - gt) / 5) * 0.8;
      for (let i = 0; i < 5; i++) { const a = R() * 6.28, r = Math.sqrt(R()) * c.r; this.smoke.add({ x: x + Math.cos(a) * r, y: 2.2, z: z + Math.sin(a) * r, vx: -Math.sin(a) * 1.5, vy: -5, vz: Math.cos(a) * 1.5, life: 0.42, s0: 0.05, s1: 0.05, c: [0.7, 0.8, 0.95], a: 0.55 }); }
      if (R() < dt * 0.8) { const a = R() * 6.28, r = R() * c.r * 0.8, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; this.bolt(px, pz); }
    } else if (c && c.k === 'relic') {
      const y = this.G.ground(c.x, c.y); this.relic.add(c.x, y, c.y, 0.3, 1.5, 1.5, 1.5, [1, 1, 1], 0);
      if (R() < dt * 14) { const a = R() * 6.28; this.fire.add({ x: c.x + Math.cos(a) * 0.5, y: y + 0.1, z: c.y + Math.sin(a) * 0.5, vx: 0, vy: 0.7 + R() * 0.5, vz: 0, life: 1.6, s0: 0.09, s1: 0.02, c: [1, 0.82, 0.4], a: 1.4 }); }
    } else if (c && c.k === 'meteor') {
      const left = c.u - gt; const y = this.G.ground(c.x, c.y);
      if (R() < dt * 2.2) this.ring(c.x, y + 0.05, c.y, c.r, 1.1, [1, 0.3, 0.15], 0.8);
      if (left < 3.2) { const k = clamp01(1 - left / 3.2), x = c.x - (1 - k) * 16, yy = y + (1 - k) * 20, z = c.y - (1 - k) * 9; this.rock.add(x, yy, z, gt * 3, 2.2, 2.2, 2.2, [1, 1, 1], 0, 0, 0, gt * 2, gt); for (let i = 0; i < 4; i++) this.fire.add({ x: x + (R() - 0.5) * 0.4, y: yy + (R() - 0.5) * 0.4, z: z + (R() - 0.5) * 0.4, vx: -1.5, vy: 2, vz: -1, life: 0.7 + R() * 0.5, s0: 1.3, s1: 0.2, c: FIRE[i % 3], a: 1.1, pop: 1 }); this.puff(x, yy, z, 1.0, 0.6, 2.4, [0.22, 0.19, 0.17], 0.2); }
    }
    this.relic.end(); this.rock.end();
  }
  bolt(x, z) { // 번개
    let px = x + (R() - 0.5), pz = z + (R() - 0.5), py = 2.6; const y0 = this.G.ground(x, z);
    for (let i = 0; i < 8; i++) { const nx = lerp(px, x, 0.3) + (R() - 0.5) * 0.5, nz = lerp(pz, z, 0.3) + (R() - 0.5) * 0.5, ny = lerp(2.6, y0, (i + 1) / 8); this.shots.push({ k: 'beam', a: [px, py, pz], b: [nx, ny, nz], t: 0, d: 0.16, c: [2.4, 2.8, 4.0], w: 0.03 }); px = nx; py = ny; pz = nz; }
    this.light(x, y0 + 1, z, 16, 0.25, 0xbcd4ff); if (HG.sound) HG.sound.play('thunder', x, z);
  }

  update(g, now, dt, gt) {
    for (const id in g.fx || {}) this.spawn(id, g.fx[id]);
    this.weapons(g, now); this.events(g, gt, dt);
    // 굴뚝 연기 · 불타는 도시 · 피폭
    const sm = this.world.cities.smoke;
    if (sm.length) for (let k = 0; k < 2; k++) if (R() < dt * Math.min(22, sm.length * 1.1)) { const s = sm[(R() * sm.length) | 0]; this.smoke.add({ x: s[0], y: s[1], z: s[2], vx: 0.12, vy: 0.22, vz: 0.03, life: 2.6 + R() * 1.4, s0: 0.07, s1: 0.42, c: [0.55, 0.55, 0.57], a: 0.32, dr: 0.2 }); }
    for (const c of g.cities) {
      const hurt = 1 - c.hp / c.maxHp;
      if ((hurt > 0.35 || c.unrest > 0) && R() < dt * (c.unrest > 0 ? 2.5 : hurt * 9)) {
        const a = R() * 6.28, r = R() * (0.4 + c.size * 0.2), x = c.x + Math.cos(a) * r, z = c.y + Math.sin(a) * r, y = this.G.ground(x, z) + 0.15 + R() * 0.3;
        this.smoke.add({ x, y, z, vx: 0.14, vy: 0.5, vz: 0.02, life: 2.6 + R() * 1.6, s0: 0.2, s1: 1.0, c: SMOKE, a: 0.6, dr: 0.2 });
        if (hurt > 0.35) this.fire.add({ x, y, z, vx: 0, vy: 0.5, vz: 0, life: 0.5 + R() * 0.4, s0: 0.3, s1: 0.08, c: FIRE[(R() * 3) | 0], a: 1.0 });
      }
    }
    // 부대: 먼지·항적·피해 연기
    for (const id in g.units) {
      const u = g.units[id], d = HG.unitPos(id, u), D = HG.C.UNITS[u.t];
      if (u.s < 45 && R() < dt * 4) this.puff(d.x, this.G.ground(d.x, d.y) + (D.flying ? 1 : 0.15), d.y, 0.2, 0.55, 1.2);
      if (!d.moving) continue;
      if (D.flying) { if (u.t !== 'drone' && R() < dt * 16) this.smoke.add({ x: d.x - Math.cos(d.ang) * 0.3, y: this.G.ground(d.x, d.y) + GL.FORM[u.t].y, z: d.y - Math.sin(d.ang) * 0.3, vx: 0, vy: 0, vz: 0, life: 0.9, s0: 0.06, s1: 0.2, c: [0.9, 0.92, 0.95], a: 0.35 }); }
      else if (D.naval || this.G.at(d.x, d.y) < -0.02) { if (R() < dt * 14) this.smoke.add({ x: d.x - Math.cos(d.ang) * 0.35 + (R() - 0.5) * 0.3, y: 0.03, z: d.y - Math.sin(d.ang) * 0.35 + (R() - 0.5) * 0.3, vx: 0, vy: 0.02, vz: 0, life: 1.4, s0: 0.12, s1: 0.45, c: [0.9, 0.96, 1], a: 0.4 }); }
      else if (u.t !== 'inf' && R() < dt * 9) this.puff(d.x - Math.cos(d.ang) * 0.25, this.G.ground(d.x, d.y) + 0.04, d.y - Math.sin(d.ang) * 0.25, 0.22, 0.32, 0.9, DUST, 0.08);
    }
    this.fly(dt);
    // 충격파
    this.wave.begin();
    for (let i = this.waves.length - 1; i >= 0; i--) { const w = this.waves[i]; w.t += dt; const k = w.t / w.dur; if (k >= 1) { this.waves.splice(i, 1); continue; } const r = w.r * (1 - (1 - k) * (1 - k)); this.wave.add(w.x, w.y + 0.02, w.z, 0, r, 1, r, w.c, (1 - k) * w.a); }
    this.wave.end();
    for (const s of this.lights) { s.t += dt; s.l.intensity = s.t < s.d ? s.p * (1 - s.t / s.d) : 0; }
    this.shake = Math.max(0, this.shake - dt * 1.1); this.flash = Math.max(0, this.flash - dt * 0.75);
    this.fire.step(dt); this.smoke.step(dt);
  }
  fly(dt) {
    this.streak.begin(); this.rocket.begin();
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]; s.t += dt; const k = Math.min(1, s.t / s.d), { a, b } = s;
      if (s.k === 'beam') { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz); this.streak.add((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, Math.atan2(dz, dx), L, s.w, s.w, s.c, 0, 0, 0, Math.asin(dy / L)); if (k >= 1) this.shots.splice(i, 1); continue; }
      const e = s.k === 'cruise' ? k * k * (1.6 - 0.6 * k) : s.k === 'bomb' ? k : k, arc = (q) => (s.h || 0) * 4 * q * (1 - q);
      const pos = (q) => [lerp(a[0], b[0], q), lerp(a[1], b[1], s.k === 'bomb' ? q * q : q) + arc(q), lerp(a[2], b[2], q)];
      const p = pos(e), n = pos(Math.min(1, e + 0.02)), dx = n[0] - p[0], dy = n[1] - p[1], dz = n[2] - p[2], h = Math.hypot(dx, dz), yaw = Math.atan2(dz, dx), pitch = Math.atan2(dy, h || 1e-6);
      if (s.k === 'rocket' || s.k === 'cruise') {
        this.rocket.add(p[0], p[1], p[2], yaw, s.s, s.s, s.s, [1, 1, 1], 0, 0, 0, pitch);
        if (R() < dt * 70) this.smoke.add({ x: p[0], y: p[1], z: p[2], vx: 0, vy: 0.02, vz: 0, life: s.k === 'cruise' ? 2.2 : 0.8, s0: 0.1 * s.s, s1: 0.38 * s.s, c: [0.85, 0.84, 0.82], a: 0.55 });
        this.fire.add({ x: p[0], y: p[1], z: p[2], vx: 0, vy: 0, vz: 0, life: 0.1, s0: 0.24 * s.s, s1: 0.05, c: FIRE[0], a: 1.2, pop: 1 });
      } else { const L = Math.min(s.l, 6); this.streak.add(p[0], p[1], p[2], yaw, L, s.w, s.w, s.c, 0, 0, 0, pitch); if (s.trail && R() < dt * 30) this.smoke.add({ x: p[0], y: p[1], z: p[2], vx: 0, vy: 0, vz: 0, life: 0.5, s0: 0.05, s1: 0.16, c: [0.6, 0.58, 0.55], a: 0.4 }); }
      if (k >= 1) { this.shots.splice(i, 1); if (s.hit) this.boom(b[0], b[2], s.hit * 0.55, b[1]); else if (s.k === 'tracer') this.fire.add({ x: b[0], y: b[1], z: b[2], vx: 0, vy: 0.3, vz: 0, life: 0.14, s0: 0.14, s1: 0.03, c: FIRE[1], a: 1.4, pop: 1 }); }
    }
    this.streak.end(); this.rocket.end();
  }
};
})();
