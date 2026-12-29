'use strict';

// 신병종·공성·미사일·국책·과제·세계 사건
const assert = require('assert');
const { Game } = require('../src/game');
const D = require('../src/data');
const Dip = require('../src/diplomacy');
const Cards = require('../src/cards');
const Quests = require('../src/quests');
const Crisis = require('../src/crisis');
const Strikes = require('../src/strikes');

function mk(n = 3, settings = {}) {
  const infos = [];
  for (let i = 0; i < n; i++) infos.push({ id: 'p' + i, name: 'P' + i, isBot: i > 0 });
  const g = new Game(infos, { duration: 600, seed: 7, ...settings });
  g._crisisClock = 1e9;
  return g;
}
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name); console.error(e); process.exitCode = 1; }
}
console.log('fun.test.js');

const war = (g, a, b) => { g.rel[Dip.key(a, b)].s = 'war'; g.nations[a].attackTarget = [b]; };
// 도시 위에 부대를 세운다
function put(g, n, type, x, y) { const u = g.spawnUnit(n, type, { x, y }); u.x = u.tx = x; u.y = u.ty = y; u.mission = 'attack'; u.nextThink = 1e9; return u; }

test('병종: 상성표가 빠짐없고, 새 병종은 해당 기술로 열리며 계열 티어를 따른다', () => {
  for (const a of D.UNIT_ORDER) for (const b of D.UNIT_ORDER) assert.ok(Number.isFinite(D.COUNTER[a][b]), `${a}→${b}`);
  const g = mk(2), n = g.nation('p0');
  for (const t of D.UNIT_ORDER) if (D.UNITS[t].tech) {
    assert.ok(D.TECHS[D.UNITS[t].tech], t);
    assert.ok(!g.unitUnlocked(n, t), `${t} 는 기술 전엔 잠김`);
    assert.strictEqual(D.TECHS[D.UNITS[t].tech].effects.unit || t, t, '기술 설명과 해금 병종이 일치');
  }
  n.techs.push('mlrs'); g.refreshMult(n);
  assert.strictEqual(g.tierOf(n, 'missile'), 2, '미사일여단은 포병 계열');
  n.techs = D.TECH_ORDER.slice(); g.refreshMult(n);
  const seen = new Set();
  for (let i = 0; i < 60; i++) { const t = g.pickUnitType(n); seen.add(t); g.spawnUnit(n, t, g.cityById.get(n.capitalId)); }
  for (const t of ['robot', 'missile', 'drone', 'bomber', 'titan']) assert.ok(seen.has(t), `국방부가 ${t} 를 편성한다`);
  assert.ok(g.countType(n, 'titan') <= D.UNITS.titan.max, '타이탄은 상한까지만');
});

test('공성: 싸울 수 없는 동맹군이 옆에 서 있어도 점령을 막지 못한다', () => {
  const g = mk(3); g.time = 400;
  war(g, 0, 1);
  g.rel[Dip.key(1, 2)].s = 'ally'; g.rel[Dip.key(0, 2)].s = 'peace';
  const c = g.cityById.get(g.nations[1].capitalId);
  for (const u of [...g.units.values()]) if (u.owner !== 0) g.units.delete(u.id);
  c.hp = 0;
  put(g, g.nations[0], 'armor', c.x, c.y); put(g, g.nations[2], 'inf', c.x + 1, c.y);
  for (let t = 0; t < D.RULES.captureSeconds + 1; t += 0.25) { g.time += 0.25; c.hp = 0; g.tickCities(0.25); }
  assert.strictEqual(c.owner, 0);
});

test('공성: 수비대가 있어도 전력이 압도하면 시가전으로 점령하고, 약하면 막힌다', () => {
  for (const [force, taken] of [[4, true], [1, false]]) {
    const g = mk(2); g.time = 400; war(g, 0, 1);
    for (const u of [...g.units.values()]) g.units.delete(u.id);
    const c = g.cityById.get(g.nations[1].capitalId);
    put(g, g.nations[1], 'inf', c.x + 1, c.y);
    for (let i = 0; i < force; i++) put(g, g.nations[0], i ? 'armor' : 'inf', c.x, c.y);
    for (let t = 0; t < 22; t += 0.25) { g.time += 0.25; c.hp = 0; for (const u of g.units.values()) u.strength = 100; g.tickCities(0.25); }
    assert.strictEqual(c.owner === 0, taken, `공격 ${force}기`);
  }
});

test('공성: 장거리 병종은 4칸 밖에서도 도시를 때리고, 포위된 도시에서는 병력이 나오지 않는다', () => {
  const g = mk(2); g.time = 400; war(g, 0, 1);
  const a = g.nations[0], b = g.nations[1];
  a.techs.push('rocket', 'precision', 'hypersonic'); g.refreshMult(a);
  for (const u of [...g.units.values()]) g.units.delete(u.id);
  const c = g.cityById.get(b.capitalId);
  const x = c.x + 7 < g.W ? c.x + 7 : c.x - 7;
  const m = put(g, a, 'missile', x, c.y);
  assert.strictEqual(g.unitRange(m), 7);
  const hp = c.hp; g.tickCities(1); assert.ok(c.hp < hp, '7칸 밖 포격');
  assert.ok(g.besieged(c));
  const other = g.cities.find((x2) => x2.owner === -1); other.owner = 1; other.b.barracks = 1;
  b.queue = [{ type: 'inf', city: c.id, mission: 'defend', count: 1, need: 1, done: 1, cost: 150 }];
  g.tickProduction(0.25);
  const u = [...g.units.values()].find((v) => v.owner === 1);
  assert.ok(u && u.tx === other.x && u.ty === other.y, '다른 도시에서 편성');
});

test('생산: 공장이 아무리 많아도 1기에 최소 시간이 걸린다', () => {
  const g = mk(2), n = g.nation('p0');
  g.cityById.get(n.capitalId).b.factory = 400;
  n.queue = [{ type: 'inf', city: n.capitalId, mission: 'defend', count: 1, need: 15, done: 0, cost: 150 }];
  g.tickProduction(D.RULES.prodMinSeconds - 0.5); assert.strictEqual(n.queue.length, 1);
  g.tickProduction(0.6); assert.strictEqual(n.queue.length, 0);
});

test('순항미사일: 기술·비축·재장전이 필요하고, 도착해야 피해가 나며, 방공망이 요격할 수 있다', () => {
  const g = mk(2); g.time = 400; war(g, 0, 1);
  const a = g.nations[0], c = g.cityById.get(g.nations[1].capitalId);
  assert.ok(!g.strike('p0', c.id).ok, '기술 없음');
  a.techs.push('precision'); g.refreshMult(a); a.cash = 20000;
  assert.ok(g.strike('p0', c.id).ok);
  assert.ok(!g.strike('p0', c.id).ok, '재장전');
  const hp = c.hp; assert.strictEqual(g.strikes.length, 1);
  g.time += 10; Strikes.tick(g); assert.ok(c.hp < hp);
  // 요격 확률이 실제로 작동한다
  c.b.aa = 5; let hit = 0;
  for (let i = 0; i < 200; i++) { c.hp = c.maxHp; Strikes.fly(g, a, c, 'cruise'); g.time += 10; Strikes.tick(g); if (c.hp < c.maxHp) hit++; }
  assert.ok(hit > 50 && hit < 120, `명중 ${hit}/200`);
  a.flags.hyper = true; hit = 0;
  for (let i = 0; i < 40; i++) { c.hp = c.maxHp; Strikes.fly(g, a, c, 'cruise'); g.time += 10; Strikes.tick(g); if (c.hp < c.maxHp) hit++; }
  assert.strictEqual(hit, 40, '극초음속은 요격 불가');
});

test('국책: 기술 수에 따라 3장이 제시되고, 고르면 배수에 반영된다. 봇은 스스로 고른다', () => {
  const g = mk(2), n = g.nation('p0'), b = g.nation('p1');
  Cards.tick(g); assert.strictEqual(n.cardOffer, null);
  n.techs.push('radio', 'mining'); b.techs.push('radio', 'mining');
  Cards.tick(g);
  assert.strictEqual(n.cardOffer.length, 3); assert.strictEqual(new Set(n.cardOffer).size, 3);
  assert.strictEqual(b.cards.length, 1); assert.strictEqual(b.cardOffer, null);
  assert.ok(!g.pickCard('p0', 'nope').ok);
  n.cardOffer = ['assembly', 'freezone', 'golden'];
  const f = n.mult.factory;
  assert.ok(g.pickCard('p0', 'assembly').ok);
  assert.ok(Math.abs(n.mult.factory - f - 0.15) < 1e-9);
  assert.ok(!g.pickCard('p0', 'golden').ok, '한 번에 한 장');
  Cards.tick(g); assert.strictEqual(n.cardOffer, null, '다음 기술 단계까지 없음');
  for (const c of Cards.CARDS) for (const k of Object.keys(c.mult || {})) assert.ok(k in n.mult, `${c.id} 의 ${k}`);
});

test('국정 과제: 사람에게만 나오고, 달성하면 보상·연속 기록, 시간이 지나면 끊긴다', () => {
  const g = mk(2), n = g.nation('p0');
  for (let i = 0; i < 130; i++) Quests.tick(g, 0.25);
  assert.ok(n.quest && !g.nation('p1').quest);
  Quests.open(g, n, 'techs');
  const cash = n.cash; n.techs.push('radio', 'mining');
  Quests.tick(g, 0.25);
  assert.strictEqual(n.quest, null); assert.strictEqual(n.questStreak, 1); assert.ok(n.cash > cash);
  Quests.open(g, n, 'pop'); g.time = n.quest.u + 1; Quests.tick(g, 0.25);
  assert.strictEqual(n.questStreak, 0);
  for (const p of Quests.POOL) { Quests.open(g, n, p.id); Quests.tick(g, 0.25); JSON.stringify(g.publicState()); }
});

test('세계 사건: 태풍은 이동을 늦추고, 운석은 땅 주인에게 광맥을, 유적은 먼저 닿은 나라에 보상을 준다', () => {
  const g = mk(2); g.time = 300;
  const u = [...g.units.values()][0], n = g.nations[u.owner];
  Crisis.start(g, 'typhoon'); g.crisis.x = g.crisis.x1 = u.x; g.crisis.y = g.crisis.y1 = u.y;
  assert.strictEqual(Crisis.speedMul(g, u), 0.5);
  g.time = g.crisis.u + 1; Crisis.tick(g, 0.25); assert.strictEqual(g.crisis, null);
  Crisis.start(g, 'meteor'); const cap = g.cityById.get(n.capitalId); g.crisis.x = cap.x; g.crisis.y = cap.y;
  g.time = g.crisis.u + 1; const s = n.science; Crisis.tick(g, 0.25); assert.ok(n.science > s);
  for (const v of g.units.values()) v.mission = 'defend';
  Crisis.start(g, 'relic');
  const w = [...g.units.values()].find((v) => v.owner === 0) || g.spawnUnit(n, 'inf', cap);
  w.x = g.crisis.x; w.y = g.crisis.y; const c0 = g.nations[w.owner].cash;
  Crisis.tick(g, 0.25); assert.ok(g.nations[w.owner].cash > c0); assert.strictEqual(g.crisis, null);
});

test('입력 방어: 상속된 이름(__proto__, constructor)은 없는 항목으로 거절한다', () => {
  const g = mk(2);
  for (const bad of ['__proto__', 'constructor', 'toString']) {
    assert.strictEqual(g.setResearchTarget('p0', bad).ok, false); assert.strictEqual(g.setProject('p0', bad).ok, false);
    assert.strictEqual(g.spy('p0', 1, bad).ok, false); assert.strictEqual(g.pickCard('p0', bad).ok, false); assert.strictEqual(g.strike('p0', bad).ok, false);
  }
  for (let i = 0; i < 40; i++) g.tick(0.25);
});

console.log(`${passed} tests passed`);
