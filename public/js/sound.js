'use strict';

/**
 * 소리: 효과음과 배경음악을 파일 없이 WebAudio 로 합성한다(내려받는 것이 없다).
 *  카메라에서 먼 소리는 작게, 옆에서 나는 소리는 그쪽 스피커로. 음성 채팅 중에는 배경음악을 줄인다.
 */
(function () {
const HG = window.HG;
const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : Number(v); } catch (e) { return d; } };
const S = HG.sound = { sfx: get('hg:sfx', 0.6), music: get('hg:music', 0.35), play() {}, set() {} };
const AC = window.AudioContext || window.webkitAudioContext;
if (!AC) return;
let ac = null, master, fxBus, muBus, noise, verb, lastAt = {}, war = 0;

function init() {
  if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => {}); return; }
  ac = new AC();
  master = ac.createDynamicsCompressor(); master.threshold.value = -16; master.ratio.value = 5; master.connect(ac.destination);
  fxBus = ac.createGain(); fxBus.gain.value = S.sfx; fxBus.connect(master);
  muBus = ac.createGain(); muBus.gain.value = S.music; muBus.connect(master);
  const n = ac.sampleRate * 2, b = noise = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  // 간단한 울림
  const L = ac.sampleRate * 2.4, ir = ac.createBuffer(2, L, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < L; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, 2.6); }
  verb = ac.createConvolver(); verb.buffer = ir; const vg = ac.createGain(); vg.gain.value = 0.5; verb.connect(vg); vg.connect(muBus);
  music();
}
for (const e of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(e, init, { passive: true });
document.addEventListener('visibilitychange', () => { if (!ac) return; if (document.hidden) ac.suspend().catch(() => {}); else ac.resume().catch(() => {}); });
S.set = (kind, v) => {
  S[kind] = v; try { localStorage.setItem('hg:' + kind, v); } catch (e) { /* 무시 */ }
  init(); (kind === 'sfx' ? fxBus : muBus).gain.setTargetAtTime(v, ac.currentTime, 0.05);
};

/* ---------------------------------------------------------------- 효과음 재료 */
function out(vol, pan) { const g = ac.createGain(); g.gain.value = vol; if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(fxBus); } else g.connect(fxBus); return g; }
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function hiss(o, t, type, f0, f1, q, a, peak, d) { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + a + d); env(g, t, a, peak, d); s.connect(f); f.connect(g); g.connect(o); s.start(t, Math.random()); s.stop(t + a + d + 0.05); }
function tone(o, t, type, f0, f1, a, peak, d) { const s = ac.createOscillator(), g = ac.createGain(); s.type = type; s.frequency.setValueAtTime(f0, t); s.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + a + d); env(g, t, a, peak, d); s.connect(g); g.connect(o); s.start(t); s.stop(t + a + d + 0.05); }
// gap: 같은 소리의 최소 간격(초), v: 크기
const DEF = {
  gun: { gap: 0.07, v: 0.16, f: (o, t) => hiss(o, t, 'bandpass', 2600, 700, 1.2, 0.002, 1, 0.06) },
  laser: { gap: 0.1, v: 0.2, f: (o, t) => tone(o, t, 'sawtooth', 1500, 180, 0.004, 0.8, 0.16) },
  cannon: { gap: 0.13, v: 0.4, f: (o, t) => { hiss(o, t, 'lowpass', 1500, 120, 0.7, 0.003, 1, 0.28); tone(o, t, 'sine', 140, 42, 0.004, 0.9, 0.24); } },
  rocket: { gap: 0.2, v: 0.28, f: (o, t) => hiss(o, t, 'bandpass', 500, 2400, 0.8, 0.06, 1, 0.55) },
  boom: { gap: 0.12, v: 0.55, f: (o, t) => { hiss(o, t, 'lowpass', 1100, 60, 0.6, 0.004, 1, 0.75); tone(o, t, 'sine', 95, 28, 0.005, 1, 0.55); } },
  bigboom: { gap: 0.3, v: 0.9, f: (o, t) => { hiss(o, t, 'lowpass', 1500, 40, 0.6, 0.005, 1, 1.5); tone(o, t, 'sine', 80, 20, 0.01, 1, 1.2); } },
  nuke: { gap: 1, v: 1.3, far: 1, f: (o, t) => { hiss(o, t, 'highpass', 3000, 400, 0.5, 0.01, 0.5, 0.5); hiss(o, t + 0.12, 'lowpass', 700, 30, 0.7, 0.05, 1, 5.5); tone(o, t + 0.1, 'sine', 62, 16, 0.05, 1, 4.5); } },
  launch: { gap: 0.4, v: 0.5, far: 0.5, f: (o, t) => { hiss(o, t, 'lowpass', 300, 2600, 0.6, 0.25, 1, 1.6); tone(o, t, 'sine', 55, 90, 0.1, 0.5, 1.0); } },
  thunder: { gap: 0.5, v: 0.7, f: (o, t) => { hiss(o, t, 'highpass', 2500, 900, 0.5, 0.003, 0.7, 0.14); hiss(o, t + 0.08, 'lowpass', 420, 50, 0.6, 0.02, 1, 2.0); } },
  build: { gap: 0.6, v: 0.13, f: (o, t) => { tone(o, t, 'triangle', 720, 690, 0.003, 0.7, 0.07); tone(o, t + 0.11, 'triangle', 960, 930, 0.003, 0.7, 0.1); } },
  capture: { gap: 0.4, v: 0.4, far: 0.5, f: (o, t) => [392, 523, 659, 784].forEach((f, i) => tone(o, t + i * 0.09, 'sawtooth', f, f, 0.01, 0.35, 0.35)) },
  pop: { gap: 0.05, v: 0.35, f: (o, t) => { hiss(o, t, 'bandpass', 1500, 400, 0.8, 0.002, 1, 0.25); hiss(o, t + 0.12, 'highpass', 5000, 3000, 1, 0.02, 0.25, 0.5); } },
  wonder: { gap: 2, v: 0.5, far: 1, f: (o, t) => [[523, 659, 784], [587, 740, 880], [659, 831, 988], [1047, 1319, 1568]].forEach((ch, i) => ch.forEach((f) => tone(o, t + i * 0.24, 'triangle', f, f, 0.02, 0.35, i === 3 ? 1.6 : 0.4))) },
  reward: { gap: 0.6, v: 0.4, far: 1, f: (o, t) => [784, 988, 1175, 1568].forEach((f, i) => tone(o, t + i * 0.07, 'sine', f, f, 0.005, 0.5, 0.35)) },
  card: { gap: 0.3, v: 0.4, far: 1, f: (o, t) => { hiss(o, t, 'bandpass', 900, 3200, 1.5, 0.05, 0.5, 0.2); [440, 554, 659, 880].forEach((f, i) => tone(o, t + 0.08 + i * 0.05, 'triangle', f, f, 0.01, 0.35, 0.6)); } },
  alert: { gap: 3, v: 0.32, far: 1, f: (o, t) => [0, 0.24].forEach((k) => { tone(o, t + k, 'square', 740, 740, 0.01, 0.35, 0.09); tone(o, t + k + 0.11, 'square', 560, 560, 0.01, 0.35, 0.09); }) },
  click: { gap: 0.03, v: 0.09, far: 1, f: (o, t) => tone(o, t, 'sine', 1250, 900, 0.002, 0.8, 0.045) },
};
S.play = (k, x, y) => {
  const d = DEF[k];
  if (!ac || !d || S.sfx <= 0 || ac.state !== 'running') return;
  const t = ac.currentTime;
  if (t - (lastAt[k] || -9) < d.gap) return;
  let vol = d.v, pan = 0;
  if (x !== undefined && HG.camera) {
    const R = window.innerWidth / HG.camera.zoom, dx = x - HG.camera.x, q = Math.hypot(dx, y - HG.camera.y) / R; // 1 = 화면 폭만큼 떨어짐
    vol *= Math.max(d.far || 0, 1 / (1 + q * q * 7)) * Math.min(1.1, 0.35 + HG.camera.zoom / 45); pan = Math.max(-0.8, Math.min(0.8, (dx / R) * 1.4));
  }
  if (vol < 0.012) return;
  lastAt[k] = t; d.f(out(vol, pan), t);
};
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('button')) S.play('click'); });

/* ---------------------------------------------------------------- 배경음악: 느린 화음 + 드문 선율, 전투가 커지면 북소리 */
const CH = [[45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [48, 55, 60, 64, 67], [43, 50, 55, 59, 62], [45, 52, 57, 60, 67], [38, 45, 53, 57, 62], [41, 48, 57, 60, 65], [40, 47, 52, 56, 59]];
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
let bar = 0;
function music() {
  const T = 6.4, t = ac.currentTime + 0.05, c = CH[bar++ % CH.length];
  if (S.music > 0 && ac.state === 'running') {
    c.forEach((m, i) => { const s = ac.createOscillator(), s2 = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter(); s.type = 'sawtooth'; s2.type = 'triangle'; s.frequency.value = hz(m); s2.frequency.value = hz(m) * 1.004; f.type = 'lowpass'; f.frequency.setValueAtTime(260, t); f.frequency.linearRampToValueAtTime(620 + war * 500, t + T * 0.5); f.frequency.linearRampToValueAtTime(260, t + T * 1.1); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(i ? 0.045 : 0.075, t + 1.8); g.gain.linearRampToValueAtTime(0, t + T + 1.6); s.connect(f); s2.connect(f); f.connect(g); g.connect(muBus); g.connect(verb); s.start(t); s2.start(t); s.stop(t + T + 1.7); s2.stop(t + T + 1.7); });
    for (let i = 0; i < 4; i++) if (Math.random() < 0.5) { const n = c[2 + ((Math.random() * 3) | 0)] + 12, at = t + (i + 0.5) * T / 4, s = ac.createOscillator(), g = ac.createGain(); s.type = 'sine'; s.frequency.value = hz(n); env(g, at, 0.02, 0.07, 1.8); s.connect(g); g.connect(verb); g.connect(muBus); s.start(at); s.stop(at + 2); }
    if (war > 0.12) for (let i = 0; i < 8; i++) if (i % 4 === 0 || (war > 0.4 && i % 2 === 0) || (war > 0.65 && Math.random() < 0.5)) { const at = t + i * T / 8, s = ac.createOscillator(), g = ac.createGain(); s.frequency.setValueAtTime(88, at); s.frequency.exponentialRampToValueAtTime(38, at + 0.2); env(g, at, 0.005, (i % 4 ? 0.16 : 0.3) * Math.min(1, 0.4 + war), 0.42); s.connect(g); g.connect(muBus); g.connect(verb); s.start(at); s.stop(at + 0.6); }
  }
  setTimeout(music, T * 1000);
}
setInterval(() => {
  const g = HG.S && HG.S.game; if (!g || !ac) return;
  const me = HG.myNation(); let k = 0; for (const u of Object.values(g.units)) if (u.f) k += me && u.o === me.idx ? 0.12 : 0.03;
  war += (Math.min(1, k) - war) * 0.3;
  const talk = HG.S.roomPlayers && HG.S.roomPlayers.some((p) => p.voice && p.voice.on);
  muBus.gain.setTargetAtTime(S.music * (talk ? 0.3 : 1), ac.currentTime, 0.4);
}, 2000);
})();
