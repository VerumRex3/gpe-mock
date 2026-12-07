// 数値調整用のボット（二人モード・ターン制）。skill: 'good'（上手い2人）/ 'novice'（初心者想定）
// 使い方: node tools/bot.mjs [data.js を上書きする JSON]   例: node tools/bot.mjs '{"turn":{"enemyHp":300}}'
// 試行回数は環境変数 N（既定 3000）
// v0.38 で陣・弱点（クリティカル）に合わせて書き直した。一人モード（v0.34 で更新停止）は回さない
const base = new URL('../src', import.meta.url).href;
const data = await import(`${base}/data.js`);
const { Game } = await import(`${base}/game.js`);
// 取り消し用の写しは使わないので作らない（structuredClone が重い）
Game.prototype.saveUndo = () => {};
const over = JSON.parse(process.argv[2] ?? '{}');
// 上書き: { rules: {RULES の値}, turn: {enemyHp, cardHpBonus, dmg: {claw:..}, ...}, jin: {..}, crit: {..}, playerHp,
//          cardHp: {claw:..}, enemy: {roar: {strength: 4}}, enchant: {power: {add: 2}}, cards: {bullet: {dmg: 4}}, decks: {p2: [...]}, noItems }
if (over.rules) Object.assign(data.RULES, over.rules);
if (over.turn) {
  const { dmg, ...rest } = over.turn;
  Object.assign(data.RULES.turn, rest);
  if (dmg) Object.assign(data.RULES.turn.dmg, dmg);
}
if (over.jin) Object.assign(data.RULES.jin, over.jin);
if (over.crit) Object.assign(data.RULES.crit, over.crit);
if (over.playerHp) data.RULES.playerMaxHp = over.playerHp;
if (over.cardHp) for (const [k, v] of Object.entries(over.cardHp)) data.ENEMY.cards[k].hp = v;
if (over.noItems) data.ITEMS.forEach((it) => { it.fx = {}; });
if (over.enchant) for (const [k, v] of Object.entries(over.enchant)) Object.assign(data.ENCHANT[k], v);
if (over.cards) for (const [k, v] of Object.entries(over.cards)) Object.assign(data.CARDS[k], v);
if (over.decks) Object.assign(data.DECKS, over.decks);
if (over.enemy) for (const [k, v] of Object.entries(over.enemy)) Object.assign(data.ENEMY.cards[k], v);

// crit: 弾丸がクリティカルになる割合（弱点の 0.3 秒に合わせられるか）/ smart: 陣と加護の置き場所を考えるか
// wait: ルスカーがラティシアの陣を待ってから撃つか / noise: でたらめな手を選ぶ割合
const SKILL = {
  good: { noise: 0.05, crit: 0.8, smart: true, wait: true, parry: () => 0.6 + Math.random() * 0.4, items: true },
  novice: { noise: 0.3, crit: 0.3, smart: false, wait: false, parry: () => 0.15 + Math.random() * 0.8, items: false },
};

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 加護を付けるマス。上手い人は、増幅と抵抗を敵側（右）、特攻を味方側（左）の生きている陣へ
function blessSlot(g, card, sk) {
  const open = g.jins.map((_, i) => i).filter((i) => !g.checkBless(i, card.ench));
  if (!open.length) return null;
  if (!sk.smart) return rand(open);
  const alive = open.filter((i) => g.jinAlive(i));
  const pool = alive.length ? alive : open;
  return card.ench === 'power' ? pool[0] : pool.at(-1);
}

// 陣を張るマス。上手い人は壊れた陣（バフが残っている）→ 空き → 減っている陣。初心者は使えるマスからでたらめ
function jinSlot(g, sk) {
  const open = g.jins.map((_, i) => i).filter((i) => !g.checkJin(i));
  if (!open.length) return null;
  return sk.smart ? g.defaultJinSlot() : rand(open);
}

// 今とれる行動を並べて点数を付ける
function candidates(g, sk) {
  const out = [];
  const { p1, p2 } = g.players;
  const missing = (pid) => g.players[pid].maxHp - g.players[pid].hp;
  const jinNeed = g.jins.filter((j) => !j || j.hp < j.maxHp).length;
  // ラティシアがまだ陣や加護に手を付けられるうちは、ルスカーは撃つのを待つ
  const p2Busy = g.canAct('p2') && p2.cost >= 1 && (p2.hand.some((c) => c && (c.ench || c.type === 'load') && !g.checkCard('p2', c)) || (p2.stock.length && jinNeed));
  if (g.canAct('p1') && p1.stock.length && p1.cost >= g.fireCost('p1')) {
    out.push({ s: sk.wait && p2Busy ? 0.6 : 6, f: () => g.useStock('p1', { crit: Math.random() < sk.crit }) });
  }
  if (g.canAct('p2') && p2.stock.length && p2.cost >= g.fireCost('p2')) {
    const slot = jinSlot(g, sk);
    if (slot != null) {
      const j = g.jins[slot];
      const s = !j ? 7 : j.hp === 0 ? 7.5 + j.buffs.length * 0.5 : 3;
      out.push({ s, f: () => g.useStock('p2', { slot }) });
    }
  }
  for (const hid of g.handIds()) {
    if (!g.canAct(hid)) continue;
    g.holder(hid).hand.forEach((c, slot) => {
      if (!c || g.checkCard(hid, c)) return;
      const p = g.players[hid];
      let s = 0;
      let opt = {};
      switch (c.type) {
        case 'load': s = hid === 'p2' ? (p.stock.length <= 1 ? 9 : p.stock.length <= 3 ? 5 : 0) : 10; break;
        // 0 コストで弾倉・魔法陣に入れるだけなので先に済ませる
        case 'bullet': case 'arcana': s = 9.5; break;
        case 'attack': s = p1.stock.length ? 3 : 6.5; break;
        case 'guard': s = 1.5 + (p.hp < 30 ? 3 : 0); break;
        case 'parry': s = p.armed.length ? 0.5 : 3.5; break;
        case 'enchant': {
          const t = blessSlot(g, c, sk);
          if (t == null) return;
          opt = { slot: t };
          s = g.jinAlive(t) ? 6.5 : 2.5;
          break;
        }
        case 'mend': s = g.jins.filter((j) => j && j.hp > 0 && j.hp < j.maxHp).length >= 2 ? 5 : 1; break;
        case 'focus': s = 9; break;
        case 'buff':
          if (c.fx?.rapid) s = p1.stock.length >= 2 ? (sk.wait && p2Busy ? 0.5 : 6.2) : 0.3;
          if (c.fx?.healAll) s = missing('p1') + missing('p2') >= 20 ? 5.5 : 0.3;
          break;
        default: s = 1;
      }
      out.push({ s, f: () => g.playCard(hid, slot, opt) });
    });
    if (!g.rerolled[hid]) out.push({ s: 1.2, f: () => g.reroll(hid) });
  }
  return out;
}

function playerTurn(g, sk) {
  for (let guard = 0; guard < 80 && !g.over && !g.enemyPending; guard++) {
    if (sk.items) {
      const { p1, p2 } = g.players;
      if (!g.items[1].used && Math.min(p1.hp, p2.hp) < 30) g.useItem(1);
      if (!g.items[2].used && p1.cost + p2.cost <= 2) g.useItem(2);
      if (!g.items[0].used && p1.stock.length >= 1) g.useItem(0);
    }
    const cs = candidates(g, sk).filter((c) => c.s > 0);
    if (!cs.length) break;
    const pick = Math.random() < sk.noise ? rand(cs) : cs.reduce((a, b) => (b.s > a.s ? b : a));
    const r = pick.f();
    if (!r || r.error) break;
  }
}

function run(sk) {
  const g = new Game(Math.random, 'duo');
  let enemyActs = 0;
  let shots = 0;
  let guarded = 0;
  while (!g.over && enemyActs < 200) {
    playerTurn(g, sk);
    if (g.over) break;
    if (!g.enemyPending) for (const pid of g.alivePids()) g.endTurn(pid);
    while (g.enemyPending && !g.over) {
      enemyActs++;
      const slot = g.pickEnemySlot();
      const card = g.enemy.cards[slot];
      if (card.kind === 'attack' && g.parryPids().length) {
        g.resolveParry(Object.fromEntries(g.parryPids().map((p) => [p, sk.parry()])));
      }
      if (!g.over) {
        const ev = g.resolveEnemyCard(slot);
        if (card.kind === 'attack') { shots++; if (ev.some((e) => e.type === 'guarded')) guarded++; }
      }
      if (!g.over) g.endEnemyAction();
    }
  }
  return { g, enemyActs, shots, guarded };
}

const N = Number(process.env.N ?? 3000);
const rows = [];
for (const skill of ['good', 'novice']) {
  let win = 0, cards = 0, winRounds = 0, rounds = 0, shots = 0, guarded = 0, hp = 0;
  for (let i = 0; i < N; i++) {
    const r = run(SKILL[skill]);
    rounds += r.g.round; shots += r.shots; guarded += r.guarded;
    if (r.g.over === 'win') { win++; winRounds += r.g.round; hp += r.g.players.p1.hp + r.g.players.p2.hp; if (r.g.winBy === 'cards') cards++; }
  }
  rows.push(`${skill.padEnd(6)} win ${(win / N * 100).toFixed(0).padStart(3)}%  byCards ${(cards / Math.max(1, win) * 100).toFixed(0).padStart(3)}%  winRounds ${(winRounds / Math.max(1, win)).toFixed(1)}  rounds ${(rounds / N).toFixed(1)}  完全防御 ${(guarded / Math.max(1, shots) * 100).toFixed(0)}%  勝ち時の残りHP ${(hp / Math.max(1, win)).toFixed(0)}`);
}
console.log(JSON.stringify(over), '\n' + rows.join('\n'));
