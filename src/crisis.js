'use strict';

/**
 * 세계 사건 — 지도 위에서 실제로 벌어지는 일. 위치와 시각을 한 번만 보내고 움직임은 브라우저가 계산한다(트래픽 0).
 *  typhoon: 바다에서 올라와 지도를 가로지르는 태풍. 안에 든 부대는 느려지고 항공·해군은 피해를 입는다.
 *  meteor : 낙하 지점을 미리 알리고 떨어진다. 근처 부대·도시가 다치지만 그 땅의 주인은 운석 광맥(현금·과학)을 얻는다.
 *  relic  : 고대 유적 발견. 나라마다 가까운 부대 하나가 탐사대로 자동 출발하고 먼저 닿은 나라가 보상을 갖는다.
 */

const { UNITS } = require('./data');

const TYPHOON_R = 7;

function install(game) {
  game.crisis = null;
  game._crisisClock = 200 + Math.random() * 80;
}

function landTile(game, pred) {
  for (let k = 0; k < 400; k++) {
    const x = 5 + Math.floor(Math.random() * (game.W - 10)), y = 5 + Math.floor(Math.random() * (game.H - 10));
    const t = game.map.tiles[y * game.W + x];
    if (t === 'water' || t === 'peak' || t === 'river' || t === 'urban') continue;
    if (pred && !pred(x, y)) continue;
    return { x, y };
  }
  return null;
}

function start(game, kind) {
  const t = Math.round(game.time);
  if (kind === 'typhoon') {
    const left = Math.random() < 0.5;
    const y0 = Math.round(game.H * (0.6 + Math.random() * 0.4)), y1 = Math.round(game.H * Math.random() * 0.4);
    game.crisis = { k: 'typhoon', x: left ? -6 : game.W + 6, y: y0, x1: left ? game.W + 6 : -6, y1, r: TYPHOON_R, t, u: t + 75 };
    game.pushNews('🌀 초대형 태풍이 상륙합니다 — 항공·해군은 피해, 모든 부대 이동 속도 절반');
    game.pushLog('세계 사건: 초대형 태풍 상륙');
  } else if (kind === 'meteor') {
    const p = landTile(game);
    if (!p) return;
    game.crisis = { k: 'meteor', x: p.x, y: p.y, r: 3, t, u: t + 25 };
    game.pushNews('☄ 운석이 25초 뒤 떨어집니다 — 표시된 지점 근처의 부대는 위험합니다');
    game.pushLog('세계 사건: 운석 낙하 예고');
  } else {
    const p = landTile(game, (x, y) => !game.cities.some((c) => Math.hypot(c.x - x, c.y - y) < 4));
    if (!p) return;
    game.crisis = { k: 'relic', x: p.x, y: p.y, r: 1.5, t, u: t + 100 };
    dispatch(game);
    game.pushNews('🗿 고대 유적이 발견되었습니다 — 각국 탐사대가 출발합니다!');
    game.pushLog('세계 사건: 고대 유적 발견 — 먼저 도착한 나라가 유물을 차지합니다');
  }
}

// 나라마다 유적에 가장 가까운 지상군 하나를 탐사대로 (공격 중인 부대와 직접 명령 중인 부대는 빼고)
function dispatch(game) {
  const c = game.crisis, L = game.map.land, W = game.W;
  const land = L[c.y * W + c.x];
  game.relicTeam = {};
  for (const n of game.nations) {
    if (!n.alive) continue;
    let best = null, bd = Infinity;
    for (const u of game.units.values()) {
      if (u.owner !== n.idx || !u.ground || u.fight || u.mission === 'manual' || u.mission === 'attack') continue;
      if (L[u.ty * W + u.tx] !== land && !game.amphibious(n)) continue;
      const d = Math.hypot(u.x - c.x, u.y - c.y) / UNITS[u.type].speed;
      if (d < bd) { bd = d; best = u; }
    }
    if (best) { game.relicTeam[n.idx] = best.id; game.setGoal(best, c.x, c.y); }
  }
}
function isExpedition(game, u) {
  return !!(game.crisis && game.crisis.k === 'relic' && game.relicTeam && game.relicTeam[u.owner] === u.id);
}

function hurt(game, u, d) {
  u.strength -= d;
  if (u.strength > 0) return;
  game.units.delete(u.id);
  game.fx('boom', u.x, u.y, { c: u.owner });
  game.pushLog(`${game.nations[u.owner].title}의 ${UNITS[u.type].name}이(가) 재해로 사라졌습니다.`, u.owner);
}

function center(game) {
  const c = game.crisis, k = Math.max(0, Math.min(1, (game.time - c.t) / (c.u - c.t)));
  return { x: c.x + (c.x1 - c.x) * k, y: c.y + (c.y1 - c.y) * k };
}
// 태풍 안이면 이동 속도 절반
function speedMul(game, u) {
  if (!game.crisis || game.crisis.k !== 'typhoon') return 1;
  const p = center(game);
  return Math.hypot(u.x - p.x, u.y - p.y) < TYPHOON_R ? 0.5 : 1;
}

function tick(game, dt) {
  const c = game.crisis;
  if (!c) {
    game._crisisClock -= dt;
    if (game._crisisClock <= 0) {
      game._crisisClock = 150 + Math.random() * 110;
      const kinds = ['typhoon', 'meteor', 'relic'].filter((k) => k !== game._lastCrisis);
      game._lastCrisis = kinds[Math.floor(Math.random() * kinds.length)];
      start(game, game._lastCrisis);
    }
    return;
  }
  if (c.k === 'typhoon') {
    const p = center(game);
    for (const u of [...game.units.values()]) {
      if (Math.hypot(u.x - p.x, u.y - p.y) >= TYPHOON_R) continue;
      hurt(game, u, (UNITS[u.type].flying || UNITS[u.type].naval ? 1.0 : 0.15) * dt);
    }
  }
  if (c.k === 'relic') {
    for (const u of game.units.values()) {
      if (!u.ground || Math.hypot(u.x - c.x, u.y - c.y) > c.r) continue;
      const n = game.nations[u.owner];
      const cash = 800 + Math.round(Math.min(2500, game.time)), sci = 150 + Math.round(Math.min(600, game.time * 0.2));
      n.cash += cash; n.science += sci;
      n.stats.relics = (n.stats.relics || 0) + 1;
      game.fx('relic', c.x, c.y, { c: n.idx });
      game.pushLog(`🗿 ${n.title} 탐사대가 유물을 차지했습니다! 현금 +${cash} · 과학 +${sci}`, n.idx);
      game.pushNews(`🗿 ${n.title}, 고대 유물 확보`, n.idx);
      game.crisis = null;
      return;
    }
  }
  if (game.time < c.u) return;
  game.crisis = null;
  if (c.k === 'meteor') {
    for (const u of [...game.units.values()]) {
      const d = Math.hypot(u.x - c.x, u.y - c.y);
      if (d <= 3.2) hurt(game, u, 60 * (1 - d / 5));
    }
    for (const city of game.cities) if (Math.hypot(city.x - c.x, city.y - c.y) <= 3) city.hp = Math.max(1, city.hp * 0.6);
    game.fx('meteor', c.x, c.y, {});
    const owner = game.territory[c.y * game.W + c.x];
    if (owner >= 0 && game.nations[owner].alive) {
      const n = game.nations[owner];
      const cash = 600 + Math.round(Math.min(2000, game.time * 0.8)), sci = 200 + Math.round(Math.min(800, game.time * 0.25));
      n.cash += cash; n.science += sci;
      game.pushLog(`☄ 운석 광맥 발견! 현금 +${cash} · 과학 +${sci}`, n.idx);
      game.pushNews(`☄ 운석 낙하 — ${n.title} 땅에서 희귀 광맥 발견`, n.idx);
    } else game.pushNews('☄ 운석이 주인 없는 땅에 떨어졌습니다');
  } else if (c.k === 'relic') game.pushNews('🗿 아무도 유적에 닿지 못했습니다');
}

module.exports = { install, start, tick, speedMul, isExpedition, center };
