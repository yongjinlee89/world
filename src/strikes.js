'use strict';

/**
 * 미사일 — 순항미사일과 전략 핵. 수도에서 날아가 도착한 뒤에 피해가 난다(그 사이 브라우저가 궤적을 그린다).
 *  순항미사일은 방공포대·궤도 방어망에 요격될 수 있다. 국방부에 맡기면(기본) 공격 중인 도시를 골라 알아서 쏜다.
 */

const { RULES, UNITS, BUILDINGS, BUILDING_ORDER } = require('./data');
const Council = require('./council');
const Dip = require('./diplomacy');

const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

function fly(game, n, c, kind) {
  const cap = game.cityById.get(n.capitalId) || c;
  const dur = Math.max(2, Math.min(6, Math.hypot(cap.x - c.x, cap.y - c.y) / RULES.strikeSpeed + 1.2));
  game.strikes.push({ kind, by: n.idx, city: c.id, at: game.time + dur });
  game.fx(kind === 'nuke' ? 'icbm' : 'strike', c.x, c.y, { c: n.idx, a: cap.x, b: cap.y, d: Math.round(dur * 10) / 10 });
}

// 공통 검사. 문제가 없으면 null
function why(game, n, c) {
  if (!c || c.owner < 0 || c.owner === n.idx) return '적 도시를 지정하세요.';
  if (!game.hostile(n.idx, c.owner)) return '적대 관계가 아닙니다.';
  if (game.time < RULES.graceSeconds) return '보호 기간에는 쏠 수 없습니다.';
  if (game.truce()) return '세계 휴전 결의가 발효 중입니다.';
  return null;
}
function cooldown(game, n) {
  return RULES.strikeCooldown * (1 + game.projectBonus(n, 'strikeCd'));
}

// 사람이 직접 쏠 때는 비축에서, 국방부가 알아서 쏠 때는 국방 금고에서 낸다
function launch(game, n, cityId, auto) {
  if (!n.flags.strike) return { ok: false, error: '정밀유도 기술이 필요합니다.' };
  if (game.time < n.strikeReady) return { ok: false, error: `미사일 재장전 ${Math.ceil(n.strikeReady - game.time)}초` };
  const c = game.cityById.get(cityId);
  const e = why(game, n, c);
  if (e) return { ok: false, error: e };
  const cost = RULES.strikeCost;
  if (auto) {
    if (!game.canSpend(n, 'military', cost)) return { ok: false, error: '국방 금고가 부족합니다.' };
    game.spend(n, 'military', cost);
  } else {
    const free = n.cash - (n.pots.industry + n.pots.research + n.pots.military + n.pots.finance);
    if (free < cost) return { ok: false, error: `비축 ${cost}이 필요합니다.` };
    n.cash -= cost;
  }
  n.strikeReady = game.time + cooldown(game, n);
  n.weariness = Math.min(100, n.weariness + RULES.strikeWeary);
  Dip.bump(game, n.idx, c.owner, -6);
  fly(game, n, c, 'cruise');
  if (!n.isBot) game.pushLog(`🚀 ${c.name}(으)로 순항미사일 발사 (−${cost})`, n.idx);
  return { ok: true };
}

// 국방부 위임. true 를 돌려주면 '쏠 곳이 있는데 돈이 모자라 모으는 중'이라는 뜻이다(그동안 병력 생산을 잠깐 미룬다)
function minister(game, n) {
  if (!n.autoStrike || !n.flags.strike || game.time < n.strikeReady || (n.isBot && n.weariness > 85)) return false;
  // 표적: 우리가 공격 중인 도시 가운데 성벽이 남았거나 수비대가 몰린 곳. 체력 0이어도 수비대가 버티면 쏜다(그래야 전선이 뚫린다)
  const seen = new Set(); let best = null, bs = 0;
  for (const u of game.units.values()) {
    if (u.owner !== n.idx || u.mission !== 'attack' || !u.targetCity || seen.has(u.targetCity)) continue;
    const c = game.cityById.get(u.targetCity);
    if (!c || !game.isEnemyCityFor(n, c) || cheb(u.tx, u.ty, c.x, c.y) > 7) continue;
    seen.add(c.id);
    let guard = 0;
    for (const v of game.units.values()) if (v.owner !== n.idx && !UNITS[v.type].flying && cheb(v.tx, v.ty, c.x, c.y) <= 1 && game.engaged(n.idx, v.owner)) guard++;
    const s = (c.hp >= c.maxHp * 0.2 ? c.hp / c.maxHp : 0) + guard * 0.5;
    if (s > bs) { bs = s; best = c; }
  }
  if (!best) return false;
  if (n.pots.military < RULES.strikeCost || n.cash < RULES.strikeCost) return n.stats.units >= 8 && n.cash >= RULES.strikeCost; // 군대가 갖춰졌을 때만 모은다
  launch(game, n, best.id, true);
  return false;
}

function arrive(game, s) {
  const n = game.nations[s.by], c = game.cityById.get(s.city);
  if (!c || c.owner === s.by) return;
  const v = c.owner >= 0 ? game.nations[c.owner] : null;
  if (s.kind === 'nuke') {
    c.hp = 0; c.pop = Math.round(c.pop * 0.5);
    for (const k of BUILDING_ORDER) c.b[k] = Math.floor(c.b[k] / 2);
    c.maxHp = game.cityMaxHp(c);
    c.unrest = Math.max(c.unrest, RULES.nukeFallout);
    for (const [id, u] of game.units) {
      if (u.owner === n.idx || (!u.ground && !u.naval)) continue;
      if (cheb(u.tx, u.ty, c.x, c.y) <= 2) { game.units.delete(id); game.nations[u.owner].stats.losses++; }
    }
    game.fx('nuke', c.x, c.y, { c: n.idx });
    if (v) v.weariness = Math.min(100, v.weariness + 30);
    game.pushLog(`☢ ${n.title}의 핵이 ${c.name}에 떨어졌습니다! 세계가 경악합니다.`, n.idx);
    game.pushNews(`☢ ${c.name} 핵 피격 — 세계가 경악합니다`, n.idx);
    return;
  }
  const stop = n.flags.hyper ? 0 : Math.min(0.75, c.b.aa * RULES.strikeAA + (v && v.flags.shield ? RULES.strikeShield : 0));
  if (Math.random() < stop) {
    game.fx('icpt', c.x, c.y, { c: c.owner });
    if (v) game.pushLog(`🛡 ${c.name} 방공망이 ${n.title}의 순항미사일을 요격했습니다.`, c.owner);
    game.pushLog(`순항미사일이 ${c.name} 상공에서 요격되었습니다.`, n.idx);
    return;
  }
  const k = n.flags.hyper ? 1.5 : 1;
  c.hp = Math.max(0, c.hp - Math.max(250, c.maxHp * RULES.strikeCity) * k);
  c.siege = game.time;
  for (const u of [...game.units.values()]) {
    if (!game.engaged(n.idx, u.owner) || u.owner === n.idx || UNITS[u.type].flying || cheb(u.tx, u.ty, c.x, c.y) > 1) continue;
    u.strength -= RULES.strikeUnit * k * (8 / Math.max(8, UNITS[u.type].def));
    if (u.strength <= 0) { game.units.delete(u.id); game.nations[u.owner].stats.losses++; n.stats.kills++; game.fx('boom', u.x, u.y, { c: u.owner }); }
  }
  game.fx('hit', c.x, c.y, { c: n.idx });
  if (v && !v.isBot) game.pushLog(`🚨 ${c.name}에 ${n.title}의 순항미사일이 떨어졌습니다.`, c.owner);
}

function tick(game) {
  if (!game.strikes.length) return;
  const due = game.strikes.filter((s) => s.at <= game.time);
  if (!due.length) return;
  game.strikes = game.strikes.filter((s) => s.at > game.time);
  for (const s of due) arrive(game, s);
}

module.exports = { launch, minister, tick, fly, why, cooldown };
