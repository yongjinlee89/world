'use strict';

/**
 * 국책 카드 — 기술을 일정 수 익힐 때마다 3장 중 1장을 골라 영구 효과를 얻는다. 나라마다 색깔이 달라진다.
 *  봇과 자동 내각은 성향대로 바로 고르고, 사람은 고를 때까지 기다린다(시간 제한 없음, 게임을 막지 않는다).
 *  mult 는 game.refreshMult 의 배수에 더해지고, bonus 는 game.projectBonus(n, key) 로 읽는다.
 */

const Dip = require('./diplomacy');

const THRESHOLDS = [2, 5, 8, 12, 16, 21, 27, 34, 42]; // 기술 수. 그 뒤로는 미래 기술 2단계마다 1장
const RARITY = { common: { name: '일반', w: 10 }, rare: { name: '희귀', w: 5 }, epic: { name: '전설', w: 1.8 } };

const CARDS = [
  { id: 'assembly',  icon: '🏭', name: '조립 라인',       rarity: 'common', tag: '산업형', desc: '공장 생산 +15%', mult: { factory: 0.15 } },
  { id: 'miners',    icon: '⛏', name: '자원 개발청',     rarity: 'common', tag: '산업형', desc: '광산·시추소·농장 +25%', mult: { resource: 0.25 } },
  { id: 'etax',      icon: '🧾', name: '전자 세정',       rarity: 'common', tag: '금융형', desc: '세수 +12%', mult: { income: 0.12 } },
  { id: 'univ',      icon: '🎓', name: '연구중심대학',   rarity: 'common', tag: '기술형', desc: '연구 +20%', mult: { science: 0.20 } },
  { id: 'reserve',   icon: '🪖', name: '예비군 제도',     rarity: 'common', tag: '군국형', desc: '병력 생산력 +30%', bonus: { prod: 0.30 } },
  { id: 'supply',    icon: '🚚', name: '통합 군수',       rarity: 'common', tag: '군국형', desc: '부대 유지비 −12%, 이동 속도 +5%', mult: { upkeep: -0.12, speed: 0.05 } },
  { id: 'drill',     icon: '🎯', name: '실전 훈련',       rarity: 'common', tag: '군국형', desc: '전군 공격 +8%', mult: { atk: 0.08 } },
  { id: 'fortress',  icon: '🧱', name: '요새 국가',       rarity: 'common', tag: '산업형', desc: '도시 방어 +20%, 전군 방어 +6%', mult: { cityDef: 0.20, def: 0.06 } },
  { id: 'freezone',  icon: '🚢', name: '자유무역지대',   rarity: 'common', tag: '금융형', desc: '교역 보너스 +8%p', bonus: { trade: 0.08 } },
  { id: 'fund',      icon: '💹', name: '국부펀드',         rarity: 'common', tag: '금융형', desc: '배당 +40%', mult: { dividend: 0.40 } },
  { id: 'welfare',   icon: '🏥', name: '복지국가',         rarity: 'rare',   tag: '산업형', desc: '전쟁 피로 회복 2배, 인구 상한 +20%, 세수 −5%', mult: { income: -0.05 }, bonus: { calm: 1, popCap: 0.20 } },
  { id: 'blitz',     icon: '⚡', name: '전격전 교리',     rarity: 'rare',   tag: '군국형', desc: '도시 공격 +30%, 이동 속도 +10%, 전군 방어 −8%', mult: { speed: 0.10, def: -0.08 }, bonus: { siege: 0.30 } },
  { id: 'neutral',   icon: '🕊', name: '영세 중립',       rarity: 'rare',   tag: '금융형', desc: '모든 국가 신뢰 +15, 교역 +10%p, 전군 공격 −15%', mult: { atk: -0.15 }, bonus: { trade: 0.10 }, trust: 15 },
  { id: 'silicon',   icon: '💻', name: '실리콘 밸리',     rarity: 'rare',   tag: '기술형', desc: '연구 +20%, 공장 +10%', mult: { science: 0.20, factory: 0.10 } },
  { id: 'spyweb',    icon: '🕸', name: '정보 제국',       rarity: 'rare',   tag: '기술형', desc: '첩보 성공률 +20%p, 연구 +8%', mult: { science: 0.08 }, bonus: { spy: 0.20 } },
  { id: 'culture',   icon: '🎭', name: '문화 통합',       rarity: 'rare',   tag: '금융형', desc: '점령지 저항 시간 절반, 세수 +6%', mult: { income: 0.06 }, bonus: { unrest: -0.5 } },
  { id: 'bond',      icon: '📜', name: '국채 발행',       rarity: 'rare',   tag: '산업형', desc: '즉시 비축 +2,500, 세수 −4%', mult: { income: -0.04 }, cash: 2500 },
  { id: 'rocketry',  icon: '🚀', name: '미사일 전력',     rarity: 'rare',   tag: '군국형', desc: '포병 계열 사거리 +1, 순항미사일 대기 −40%', mult: { artyRange: 1 }, bonus: { strikeCd: -0.4 } },
  { id: 'golden',    icon: '👑', name: '황금시대',         rarity: 'epic',   tag: '산업형', desc: '세수·공장·연구 +15%', mult: { income: 0.15, factory: 0.15, science: 0.15 } },
  { id: 'leap',      icon: '🧬', name: '기술 도약',       rarity: 'epic',   tag: '기술형', desc: '즉시 과학 +1,200, 연구 +15%', mult: { science: 0.15 }, science: 1200 },
  { id: 'legion',    icon: '🛡', name: '강철 군단',       rarity: 'epic',   tag: '군국형', desc: '전군 공격·방어 +12%', mult: { atk: 0.12, def: 0.12 } },
  { id: 'megacity',  icon: '🌆', name: '메가시티',         rarity: 'epic',   tag: '금융형', desc: '인구 상한 +60%, 세수 +8%', mult: { income: 0.08 }, bonus: { popCap: 0.60 } },
];
const BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c]));

// 지금까지 받을 자격이 있는 카드 수
function earned(n) {
  let k = 0;
  for (const t of THRESHOLDS) if (n.techs.length >= t) k++;
  return k + Math.floor((n.future || 0) / 2);
}

function draw(n) {
  const pool = CARDS.filter((c) => !n.cards.includes(c.id));
  const out = [];
  while (out.length < 3 && pool.length) {
    let sum = 0;
    for (const c of pool) sum += RARITY[c.rarity].w;
    let r = Math.random() * sum, i = 0;
    while (i < pool.length - 1 && (r -= RARITY[pool[i].rarity].w) > 0) i++;
    out.push(pool.splice(i, 1)[0].id);
  }
  return out;
}

function take(game, n, id) {
  const c = BY_ID[id];
  n.cards.push(id);
  n.cardOffer = null;
  if (c.cash) n.cash += c.cash;
  if (c.science) n.science += c.science;
  if (c.trust) for (const o of game.nations) if (o.idx !== n.idx) Dip.bump(game, n.idx, o.idx, c.trust);
  game.refreshMult(n);
  for (const city of game.cities) if (city.owner === n.idx) city.maxHp = game.cityMaxHp(city);
  game.pushLog(`${c.icon} 국책 「${c.name}」 채택 — ${c.desc}`, n.idx);
}

function tick(game) {
  for (const n of game.nations) {
    if (!n.alive) continue;
    if (!n.cardOffer) {
      if (n.cards.length >= Math.min(earned(n), CARDS.length)) continue;
      n.cardOffer = draw(n);
      if (!n.cardOffer.length) { n.cardOffer = null; continue; }
      if (!n.isBot && !n.autoCabinet) game.pushLog('새 국책을 고를 수 있습니다 — 3장 중 1장을 선택하세요', n.idx);
    }
    if (n.isBot || n.autoCabinet) {
      const P = n.personality || '산업형';
      const score = (id) => ({ common: 1, rare: 1.6, epic: 3 })[BY_ID[id].rarity] + (BY_ID[id].tag === P ? 1.5 : 0) + Math.random();
      take(game, n, n.cardOffer.slice().sort((a, b) => score(b) - score(a))[0]);
    }
  }
}

function pick(game, pid, id) {
  const n = game.nation(pid);
  if (!n || !n.alive) return { ok: false, error: '국가가 없습니다.' };
  if (!n.cardOffer) return { ok: false, error: '고를 국책이 없습니다.' };
  if (!n.cardOffer.includes(id)) return { ok: false, error: '제시된 국책이 아닙니다.' };
  take(game, n, id);
  return { ok: true };
}

function publicList() {
  return Object.fromEntries(CARDS.map((c) => [c.id, { icon: c.icon, name: c.name, desc: c.desc, rarity: c.rarity, rname: RARITY[c.rarity].name }]));
}

module.exports = { CARDS, BY_ID, THRESHOLDS, earned, tick, pick, publicList };
