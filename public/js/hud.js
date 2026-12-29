'use strict';

/**
 * 게임 화면 위의 떠 있는 요소: 국정 과제, 국책 카드 고르기, 신병종·보상 알림, 전투 보기, 화면·소리 설정.
 */
(function () {
const HG = window.HG, { $, el, fmt, mmss } = HG, ICONS = window.HG_ICONS;
const play = (k) => HG.sound && HG.sound.play(k);

/* ---------------------------------------------------------------- 카메라 날아가기 */
let fly = null;
HG.flyTo = (x, y, zoom) => { fly = { x0: HG.camera.x, y0: HG.camera.y, z0: HG.camera.zoom, x, y, z: zoom || HG.camera.zoom, t: performance.now() }; requestAnimationFrame(step); };
function step(now) {
  if (!fly) return;
  const k = Math.min(1, (now - fly.t) / 900), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, dip = 1 - 0.35 * Math.sin(Math.PI * k) * Math.min(1, Math.hypot(fly.x - fly.x0, fly.y - fly.y0) / 25);
  HG.camera.x = fly.x0 + (fly.x - fly.x0) * e; HG.camera.y = fly.y0 + (fly.y - fly.y0) * e; HG.camera.zoom = Math.max(7, fly.z0 * Math.pow(fly.z / fly.z0, e) * dip);
  if (k < 1) requestAnimationFrame(step); else fly = null;
}
for (const e of ['pointerdown', 'wheel', 'touchstart']) document.getElementById('map').addEventListener(e, () => { fly = null; }, { passive: true });

// 가장 치열한 전투(내 부대·내 도시가 낀 곳 우선)로. 다시 누르면 다음 전투로 넘어간다
let lastSpot = null;
function battleView() {
  const g = HG.S && HG.S.game; if (!g) return;
  const me = HG.myNation(), F = Object.values(g.units).filter((u) => u.f), list = [];
  for (const u of F) {
    let w = 0; for (const v of F) if (Math.hypot(u.x - v.x, u.y - v.y) < 5) w += me && v.o === me.idx ? 4 : 1;
    if (lastSpot && Math.hypot(u.x - lastSpot.x, u.y - lastSpot.y) < 7) w *= 0.12;
    list.push({ x: u.x, y: u.y, w });
  }
  for (const c of g.cities) if (c.cap || c.hp < c.maxHp * 0.7) { let w = (c.cap ? 6 : 2) + (me && c.o === me.idx ? 8 : 0); if (lastSpot && Math.hypot(c.x - lastSpot.x, c.y - lastSpot.y) < 7) w *= 0.12; list.push({ x: c.x, y: c.y, w }); }
  if (g.crisis) list.push({ x: g.crisis.x, y: g.crisis.y, w: 1.5 });
  if (!list.length) { HG.toast('지금은 전투가 없습니다'); return; }
  const b = list.sort((p, q) => q.w - p.w)[0]; lastSpot = b;
  HG.flyTo(b.x, b.y + 0.4, Math.max(HG.camera.zoom, 48));
}
$('#tl-battle').onclick = battleView;
$('#tl-home').onclick = () => { const g = HG.S.game, me = HG.myNation(), c = me && g.cities.find((x) => x.id === me.capital); if (c) HG.flyTo(c.x, c.y, Math.max(24, HG.camera.zoom)); };
window.addEventListener('keydown', (e) => { if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return; if (e.key === 'b') battleView(); if (e.key === 'h') $('#tl-home').onclick(); });

/* ---------------------------------------------------------------- 설정 */
const GFX = [['auto', '자동'], ['high', '최고 (3D)'], ['medium', '보통 (3D)'], ['low', '가볍게 (3D)'], ['2d', '2D']];
function settings() {
  const m = $('#set-modal'), row = $('#set-gfx'); m.classList.remove('hidden'); row.innerHTML = '';
  for (const [k, lb] of GFX) { const b = el('button', 'chip' + (HG.gl.pref === k ? ' active' : ''), lb); b.onclick = () => { if (HG.gl.pref !== k) HG.gl.set(k); }; row.appendChild(b); }
  $('#set-now').textContent = `지금: ${HG.gl.on ? { high: '최고', medium: '보통', low: '가볍게' }[HG.gl.level] + ' 3D' : '2D'} · 화질을 바꾸면 화면을 새로 불러옵니다(게임은 이어집니다).`;
  for (const k of ['sfx', 'music']) { const i = $('#set-' + k); i.value = Math.round(HG.sound[k] * 100); i.oninput = () => HG.sound.set(k, i.value / 100); }
}
$('#tl-set').onclick = settings; $('#set-close').onclick = () => $('#set-modal').classList.add('hidden');
const muteIcon = () => { $('#tl-mute').textContent = HG.sound.sfx > 0 || HG.sound.music > 0 ? '🔊' : '🔇'; };
let keep = null;
$('#tl-mute').onclick = () => { if (HG.sound.sfx > 0 || HG.sound.music > 0) { keep = [HG.sound.sfx, HG.sound.music]; HG.sound.set('sfx', 0); HG.sound.set('music', 0); } else { HG.sound.set('sfx', keep ? keep[0] : 0.6); HG.sound.set('music', keep ? keep[1] : 0.35); } muteIcon(); };
muteIcon();

/* ---------------------------------------------------------------- 크게 뜨는 알림 (신병종·보상·국책) */
const queue = []; let showing = false;
function banner(o) { queue.push(o); if (!showing) next(); }
function next() {
  const o = queue.shift(), b = $('#banner'); if (!o) { showing = false; b.classList.add('hidden'); return; }
  showing = true; b.className = 'banner ' + (o.cls || ''); b.innerHTML = '';
  const ic = el('div', 'ic'); if (o.unit) { const c = document.createElement('canvas'); c.width = c.height = 112; (ICONS[o.unit] || ICONS.inf)(c.getContext('2d'), 56, 56, 92, '#ffffff'); ic.appendChild(c); } else ic.textContent = o.icon;
  const t = el('div', 'tx'); t.appendChild(el('small', null, o.kick)); t.appendChild(el('b', null, o.title)); t.appendChild(el('span', null, o.text)); b.append(ic, t);
  play(o.sound || 'reward'); setTimeout(next, o.ms || 3600);
}

/* ---------------------------------------------------------------- 국책 카드 */
let offerKey = '', later = false;
function renderCards(me) {
  const btn = $('#card-btn'), m = $('#card-modal'), key = me.offer ? me.offer.join() : '';
  btn.classList.toggle('hidden', !key || !me.alive);
  if (key !== offerKey) {
    offerKey = key; later = false; m.classList.add('hidden');
    if (key && me.alive) { build(me); }
  }
  if (key && me.alive && !later && m.classList.contains('hidden') && $('#decision').classList.contains('hidden') && !HG.S.game.ended) { m.classList.remove('hidden'); play('card'); }
  if (!key || !me.alive) m.classList.add('hidden');
}
function build(me) {
  const box = $('#card-list'); box.innerHTML = '';
  me.offer.forEach((id, i) => {
    const c = HG.C.CARDS[id], b = el('button', 'pcard ' + c.rarity); b.style.animationDelay = i * 0.11 + 's';
    b.appendChild(el('small', null, c.rname)); b.appendChild(el('div', 'ic', c.icon)); b.appendChild(el('b', null, c.name)); b.appendChild(el('span', null, c.desc));
    b.onclick = () => { HG.emit('pickCard', { id }, (r) => { if (r && r.ok) { $('#card-modal').classList.add('hidden'); banner({ icon: c.icon, kick: '국책 채택', title: c.name, text: c.desc, cls: c.rarity, sound: 'card', ms: 2600 }); } }); };
    box.appendChild(b);
  });
}
$('#card-btn').onclick = () => { later = false; $('#card-modal').classList.remove('hidden'); };
$('#card-later').onclick = () => { later = true; $('#card-modal').classList.add('hidden'); };

/* ---------------------------------------------------------------- 매 상태 갱신 */
let known = null, gameKey = '', doneT = 0, lastNews = '';
HG.renderHud = (g, me) => {
  const key = HG.S.roomId + ':' + g.map.seed;
  if (key !== gameKey) { gameKey = key; known = me ? new Set(me.techs) : null; doneT = me && me.qd ? me.qd.t : 0; queue.length = 0; }
  $('#tools').classList.toggle('hidden', !!g.ended);
  const q = $('#quest');
  if (!me || !me.quest || !me.alive || g.ended) q.classList.add('hidden');
  else {
    const Q = me.quest, left = Math.max(0, Q.u - g.t), span = Math.max(1, Q.g - Q.b), k = Q.h ? 1 - left / 180 : Math.max(0, Math.min(1, (Q.c - Q.b) / span));
    q.classList.remove('hidden');
    q.innerHTML = `<div class="hd"><span>${Q.i}</span><b>${Q.x}</b><i>${mmss(left)}</i></div><div class="bar"><i style="width:${(k * 100).toFixed(0)}%"></i></div><div class="ft"><span>${Q.h ? '버티는 중' : `${fmt(Q.c)} / ${fmt(Q.g)}`}</span><span>보상 💰${fmt(Q.r.cash)} 🔬${fmt(Q.r.sci)}${me.qs ? ` · 🔥${me.qs}연속` : ''}</span></div>`;
  }
  if (!me) return;
  if (me.qd && me.qd.t > doneT) { doneT = me.qd.t; banner({ icon: '🎯', kick: me.qd.streak > 1 ? `국정 과제 달성 · ${me.qd.streak}연속!` : '국정 과제 달성', title: me.qd.text, text: `비축 +${fmt(me.qd.cash)} · 과학 +${fmt(me.qd.sci)}`, cls: 'gold' }); }
  if (known) for (const t of me.techs) if (!known.has(t)) {
    known.add(t); const T = HG.C.TECHS[t], u = HG.C.UNIT_ORDER.find((x) => HG.C.UNITS[x].tech === t);
    if (u) banner({ unit: u, kick: `「${T.name}」 완성 · 신병종`, title: HG.C.UNITS[u].name, text: '국방부가 이제 편성할 수 있습니다', cls: 'unit' });
  }
  renderCards(me);
};
})();
