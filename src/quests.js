'use strict';

/**
 * 국정 과제 — 사람 국가에 하나씩 주어지는 짧은 목표. 달성하면 보상, 연달아 달성하면 보상이 10%씩(최대 +100%) 커진다.
 *  실패해도 벌은 없고 연속 기록만 끊긴다. 내정·과학·외교 과제가 대부분이고, 전투 과제는 공격 대상을 정한 나라에게만 나온다.
 */

const { UNITS, UNIT_ORDER, STOCK_ORDER, TECHS } = require('./data');
const Dip = require('./diplomacy');

const mine = (g, n) => g.cities.filter((c) => c.owner === n.idx);
const levels = (g, n, k) => mine(g, n).reduce((s, c) => s + c.b[k], 0);
const treaties = (g, n) => g.nations.filter((o) => o.alive && o.idx !== n.idx && Dip.stateOf(g, n.idx, o.idx) !== 'war').length;
const stockVal = (g, n) => STOCK_ORDER.reduce((s, k) => s + n.stocks[k] * g.stocks[k].price, 0);
const NEW_UNITS = UNIT_ORDER.filter((t) => ['missile', 'sub', 'drone', 'robot', 'bomber', 'titan'].includes(t));
const countNew = (g, n) => { let k = 0; for (const u of g.units.values()) if (u.owner === n.idx && NEW_UNITS.includes(u.type)) k++; return k; };
const round = (v, s) => Math.ceil(v / s) * s;

// get: 현재 값, goal: 목표 값(생성 시점 기준), when: 나올 조건, w: 가중치, dur: 제한 시간(초), pay: 보상 배수
const POOL = [
  { id: 'cities',  icon: '🏙', dur: 240, pay: 1.2, text: (q) => `도시 ${q.goal}개 확보`,              get: (g, n) => mine(g, n).length, goal: (g, n) => mine(g, n).length + (g.time < 400 ? 2 : 1), when: (g) => g.cities.some((c) => c.owner === -1) },
  { id: 'techs',   icon: '🔬', dur: 240, pay: 1.0, text: (q) => `기술 ${q.goal}개 달성`,              get: (g, n) => n.techs.length, goal: (g, n) => n.techs.length + 2, when: (g, n) => n.techs.length < Object.keys(TECHS).length - 2 },
  { id: 'factory', icon: '🏭', dur: 240, pay: 1.0, text: (q) => `공장 총 ${q.goal}단계 건설`,         get: (g, n) => levels(g, n, 'factory'), goal: (g, n) => levels(g, n, 'factory') + 2, when: (g, n) => levels(g, n, 'factory') < mine(g, n).length * 4 },
  { id: 'lab',     icon: '🧪', dur: 240, pay: 1.0, text: (q) => `연구소 총 ${q.goal}단계 건설`,       get: (g, n) => levels(g, n, 'lab'), goal: (g, n) => levels(g, n, 'lab') + 1, when: (g, n) => levels(g, n, 'lab') < mine(g, n).length * 4 },
  { id: 'net',     icon: '💰', dur: 270, pay: 1.2, text: (q) => `순수입 초당 ${q.goal} 달성`,         get: (g, n) => Math.floor(n.stats.net), goal: (g, n) => round(Math.max(15, n.stats.net * 1.25), 5), when: (g, n) => n.stats.net > 5 },
  { id: 'treaty',  icon: '🤝', dur: 210, pay: 1.3, text: (q) => `조약(불가침·동맹) ${q.goal}개 유지`, get: treaties, goal: (g, n) => treaties(g, n) + 1, when: (g, n) => treaties(g, n) < g.nations.filter((o) => o.alive).length - 1 },
  { id: 'port',    icon: '⚓', dur: 240, pay: 1.1, text: () => '항구 건설',                            get: (g, n) => levels(g, n, 'port'), goal: (g, n) => levels(g, n, 'port') + 1, when: (g, n) => g.hasTech(n, 'naval') && levels(g, n, 'port') < 2 && mine(g, n).some((c) => g.isCoastal(c)) },
  { id: 'newunit', icon: '🤖', dur: 300, pay: 1.4, text: (q) => `신병종 ${q.goal}기 보유`,             get: countNew, goal: (g, n) => countNew(g, n) + 2, when: (g, n) => NEW_UNITS.some((t) => g.unitUnlocked(n, t)) },
  { id: 'stock',   icon: '📈', dur: 270, pay: 1.0, text: (q) => `주식 평가액 ${q.goal.toLocaleString('ko-KR')} 달성`, get: (g, n) => Math.floor(stockVal(g, n) / 50) * 50, goal: (g, n) => round(Math.max(500, stockVal(g, n) * 1.4 + 300), 100), when: (g, n) => n.budget.finance > 0 },
  { id: 'pop',     icon: '👪', dur: 300, pay: 1.0, text: (q) => `총인구 ${q.goal.toLocaleString('ko-KR')} 달성`, get: (g, n) => Math.floor(mine(g, n).reduce((s, c) => s + c.pop, 0) / 5) * 5, goal: (g, n) => round(mine(g, n).reduce((s, c) => s + c.pop, 0) * 1.12 + 20, 10), when: () => true },
  { id: 'calm',    icon: '🌿', dur: 180, pay: 1.2, hold: true, text: () => '3분 동안 부대를 하나도 잃지 않기', get: (g, n, q) => n.stats.losses - q.base, goal: () => 0, when: (g) => g.time > 200 },
  { id: 'kill',    icon: '⚔', dur: 240, pay: 1.0, text: (q) => `적 부대 ${q.goal - q.base}기 격멸`,    get: (g, n) => n.stats.kills, goal: (g, n) => n.stats.kills + 4, when: (g, n) => n.attackTarget !== 'none' },
];
const BY_ID = Object.fromEntries(POOL.map((p) => [p.id, p]));

function reward(game, n, p) {
  const k = p.pay * (1 + Math.min(1, n.questStreak * 0.1));
  return { cash: round((350 + Math.min(3000, game.time * 1.2)) * k, 50), sci: round((40 + Math.min(500, game.time * 0.12)) * k, 5) };
}

function open(game, n, id) {
  const cands = id ? [BY_ID[id]] : POOL.filter((p) => p.id !== n._lastQuest && p.when(game, n));
  if (!cands.length) return;
  const p = cands[Math.floor(Math.random() * cands.length)];
  n._lastQuest = p.id;
  const q = { id: p.id, icon: p.icon, base: p.id === 'calm' ? n.stats.losses : p.id === 'kill' ? n.stats.kills : 0, u: Math.round(game.time + p.dur) };
  q.goal = p.goal(game, n);
  q.text = p.text(q);
  q.reward = reward(game, n, p);
  n.quest = q;
}

function finish(game, n, ok) {
  const q = n.quest;
  n.quest = null;
  n._questClock = 12;
  if (!ok) {
    if (n.questStreak) game.pushLog(`국정 과제 「${q.text}」 시간 초과 — 연속 달성 ${n.questStreak}회에서 끊겼습니다`, n.idx);
    n.questStreak = 0;
    return;
  }
  n.questStreak++;
  n.stats.quests = (n.stats.quests || 0) + 1;
  n.cash += q.reward.cash;
  n.science += q.reward.sci;
  n.questDone = { text: q.text, t: Math.round(game.time), cash: q.reward.cash, sci: q.reward.sci, streak: n.questStreak };
  game.pushLog(`🎯 국정 과제 「${q.text}」 달성! 비축 +${q.reward.cash} · 과학 +${q.reward.sci} (연속 ${n.questStreak}회)`, n.idx);
}

function tick(game, dt) {
  for (const n of game.nations) {
    if (!n.alive || n.isBot) continue;
    if (!n.quest) {
      n._questClock = (n._questClock === undefined ? 25 : n._questClock) - dt;
      if (n._questClock <= 0) open(game, n);
      continue;
    }
    const q = n.quest, p = BY_ID[q.id];
    q.cur = p.get(game, n, q);
    if (p.hold) {
      if (q.cur > 0) finish(game, n, false);
      else if (game.time >= q.u) finish(game, n, true);
    } else if (q.cur >= q.goal) finish(game, n, true);
    else if (game.time >= q.u) finish(game, n, false);
  }
}

module.exports = { POOL, tick, open };
