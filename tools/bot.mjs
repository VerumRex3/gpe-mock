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
// v0.44: { atb: { on, p1: {max, ms}, p2: {...}, weakRefund, focusMs }, instant: false, bullet: { plainMul } }
if (over.atb) {
  const { p1, p2, ...rest } = over.atb;
  Object.assign(data.RULES.atb, rest);
  if (p1) Object.assign(data.RULES.atb.p1, p1);
  if (p2) Object.assign(data.RULES.atb.p2, p2);
}
if (over.instant != null) data.RULES.instantFire = over.instant;
if (over.bullet) Object.assign(data.RULES.bullet, over.bullet);

// crit: 弾丸がクリティカルになる割合（弱点の 0.3 秒に合わせられるか）/ smart: 陣と加護の置き場所を考えるか
// noise: でたらめな手を選ぶ割合
const SKILL = {
  // keep（v0.44 時間回復）: 弱点がまだ出るなら、撃つ1発分のコストを残してカードを使う
  good: { noise: 0.05, crit: 0.8, smart: true, parry: () => 0.6 + Math.random() * 0.4, items: true, keep: true },
  novice: { noise: 0.3, crit: 0.3, smart: false, parry: () => 0.15 + Math.random() * 0.8, items: false, keep: false },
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

// v0.41: ルスカーのカードの点数（単純な優先順位。「次に撃つとき」の効果は撃つ（6）より先に使う）
function ruskarScore(g, c, p1) {
  const st = p1.stock.length;
  const left = p1.cost - c.cost; // 使ったあとに残るコスト
  const canFireAfter = left >= g.fireCost('p1');
  switch (c.id) {
    case 'reload': return 8;
    case 'raid': return 5.5;
    case 'rapid': return st >= 2 && canFireAfter ? 7 : 0.5;
    case 'trick': return st >= 1 && canFireAfter ? 6.9 : 0.5;
    case 'comeback': return st >= 1 && canFireAfter ? 6.8 : 0.5;
    case 'pale': return st >= 3 && canFireAfter ? 7.2 : 0.3;
    case 'marker': return p1.st.breach ? 0.3 : 3;
    case 'rough': return 6.5;
    case 'close': return 1.5;
    case 'infinite': return st >= 1 && left >= 2 ? 7.5 : 0.3;
    case 'spray': return st >= 2 && left >= 0 ? 7.4 : 0.3;
    case 'gift': return 3;
    case 'sync': return st >= 1 ? 3.5 : 0.3;
    case 'accel': return st >= 2 && left >= 2 ? 7.3 : 0.3;
    case 'hunt': return g.round <= 4 ? 8.5 : 4;
    case 'breath': case 'sight': return st >= 1 && canFireAfter ? 6.6 : 0.5;
    case 'flash': return 1.5;
    case 'afterimage': return 2;
    case 'cutoff': return 0.2;
    case 'junk': return g.lit ? 6 : 3.5;
    case 'grave': return 2;
    case 'notBless': return p1.st.will ? 5 : 0;
    case 'laugh': {
      const pile = g.pile('p1');
      const n = [...pile.deck, ...pile.discard, ...pile.hand].filter((x) => x?.id === 'weary').length;
      return n ? 6 + n * 0.2 : 0;
    }
    case 'grudge': return (p1.st.urge ?? 0) >= 2 ? 7 : 0;
    case 'memory': return g.round <= 5 ? 6 : 2;
    case 'breakout': return g.enemy.block > 0 ? 4 : 1.5;
    case 'ranjou': return g.enemy.block > 0 ? 5 : 1;
    case 'steep': return p1.hunt || p1.turn.grudge ? 4 : 0.5;
    case 'weary': return 2;
    case 'keeper': return 3;
    default: return 1;
  }
}

// 今とれる行動を並べて点数を付ける
function candidates(g, sk) {
  const out = [];
  const { p1, p2 } = g.players;
  const missing = (pid) => g.players[pid].maxHp - g.players[pid].hp;
  // v0.39: 弾は攻撃フェーズでまとめて飛ぶので、陣を待たずに撃ってよい。クリティカルは1ターンに弱点の回数（perTurn）まで
  const fireOk = !g.atb || g.botWeakNow || p1.cost >= data.RULES.atb.p1.max || g.fireCost('p1') === 0;
  if (fireOk && g.canAct('p1') && p1.stock.length && p1.cost >= g.fireCost('p1') && !p1.turn.noFire) {
    out.push({ s: g.atb && g.botWeakNow ? 11 : 6, f: () => {
      // 集中（呼吸を留めて・視界は良好）の間は弱点が長く見えるので当てやすい
      const focus = p1.st.focus || g.botSight > 0;
      if (g.botSight > 0) g.botSight--;
      const weakOk = g.atb ? g.botWeakNow : g.weakLeft > 0;
      const crit = weakOk && Math.random() < Math.min(0.95, sk.crit * (focus ? 1.35 : 1));
      const r = g.useStock('p1', { crit });
      if (r?.crit) g.weakLeft--;
      // 1回の弱点でクリティカルになるのは1発（外したら、その弱点はもう狙えないことにする）
      if (g.atb && g.botWeakNow) g.botWeakNow = false;
      return r;
    } });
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
      if (c.owner === 'p1') {
        if (g.atb && sk.keep && g.botWeakAhead && !g.botWeakNow && p1.stock.length && p1.cost - c.cost < g.fireCost('p1')) return;
        s = ruskarScore(g, c, p1);
        if (s <= 0) return;
        out.push({ s, f: () => { const r = g.playCard(hid, slot, opt); if (c.act === 'sight' && r && !r.error) g.botSight = 2; return r; } });
        return;
      }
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
  g.weakLeft = data.RULES.weak.perTurn; // このターンに残っている弱点の回数
  g.botSight = 0;
  for (let guard = 0; guard < 80 && !g.over && !g.enemyPending; guard++) {
    if (sk.items) {
      const { p1, p2 } = g.players;
      if (!g.items[1].used && Math.min(p1.hp, p2.hp) < 30) g.useItem(1);
      if (!g.items[2].used && p1.cost + p2.cost <= 2) g.useItem(2);
      if (!g.items[0].used && p1.stock.length >= 1) g.useItem(0);
      if (!g.items[3].used && p1.hand.some((c) => c?.id === 'junk')) g.useItem(3);
    }
    const cs = candidates(g, sk).filter((c) => c.s > 0);
    if (!cs.length) break;
    const pick = Math.random() < sk.noise ? rand(cs) : cs.reduce((a, b) => (b.s > a.s ? b : a));
    const r = pick.f();
    if (!r || r.error) break;
  }
}

// v0.44: 時間で回復するとき。30 秒を STEP ms ずつ進め、そのたびに打てる手を打つ。弱点はゲームと同じ出し方
// ルスカーは弱点が出たときと、コストが満タンで溜まらないときだけ撃つ（上手い人も初心者も同じ。当たるかは sk.crit）
const STEP = 250;
function playerTurnAtb(g, sk) {
  const R = data.RULES;
  const w = R.weak;
  const T = R.turn.timeLimitMs;
  const span = (T - w.leadMs - w.tailMs) / w.perTurn;
  const times = Array.from({ length: w.perTurn }, (_, i) => w.leadMs + span * i + Math.random() * Math.max(0, span - w.showMs - w.graceMs));
  g.weakLeft = w.perTurn;
  g.botSight = 0;
  for (let t = 0; t < T && !g.over && !g.enemyPending; t += STEP) {
    g.botWeakNow = times.some((x) => x >= t && x < t + STEP);
    g.botWeakAhead = times.some((x) => x >= t);
    if (sk.items) {
      const { p1, p2 } = g.players;
      if (!g.items[1].used && Math.min(p1.hp, p2.hp) < 30) g.useItem(1);
      if (!g.items[2].used && p1.cost + p2.cost <= 2) g.useItem(2);
      if (!g.items[0].used && p1.stock.length >= 1) g.useItem(0);
      if (!g.items[3].used && p1.hand.some((c) => c?.id === 'junk')) g.useItem(3);
    }
    for (let guard = 0; guard < 30 && !g.over && !g.enemyPending; guard++) {
      const cs = candidates(g, sk).filter((c) => c.s > 0 && c.s !== 1.2);
      if (!cs.length) break;
      const pick = Math.random() < sk.noise ? rand(cs) : cs.reduce((a, b) => (b.s > a.s ? b : a));
      const r = pick.f();
      if (!r || r.error) break;
    }
    g.botWeakNow = false;
    g.tickCost(STEP, !!g.players.p1.st.focus);
  }
}

function run(sk) {
  const g = new Game(Math.random, 'duo');
  let enemyActs = 0;
  let shots = 0;
  let guarded = 0;
  let maxTurn = 0; // 1ターン（準備＋攻撃フェーズ）で敵に与えた最大のダメージ
  while (!g.over && enemyActs < 200) {
    const hp0 = g.enemy.hp;
    // 墓守の枷: 山札から再型か急襲を優先して選ぶ
    if (g.pendingPick) {
      const deck = g.pickList();
      const i = Math.max(deck.findIndex((c) => c.id === 'reload'), deck.findIndex((c) => c.id === 'raid'));
      g.pickFromDeck(i >= 0 ? i : deck.length ? 0 : null);
    }
    if (g.atb) playerTurnAtb(g, sk);
    else playerTurn(g, sk);
    if (g.over) break;
    if (!g.enemyPending) for (const pid of g.alivePids()) g.endTurn(pid);
    maxTurn = Math.max(maxTurn, hp0 - g.enemy.hp);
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
  return { g, enemyActs, shots, guarded, maxTurn };
}

const N = Number(process.env.N ?? 3000);
const rows = [];
for (const skill of ['good', 'novice']) {
  let win = 0, cards = 0, winRounds = 0, rounds = 0, shots = 0, guarded = 0, hp = 0;
  const maxTurns = [];
  for (let i = 0; i < N; i++) {
    const r = run(SKILL[skill]);
    maxTurns.push(r.maxTurn);
    rounds += r.g.round; shots += r.shots; guarded += r.guarded;
    if (r.g.over === 'win') { win++; winRounds += r.g.round; hp += r.g.players.p1.hp + r.g.players.p2.hp; if (r.g.winBy === 'cards') cards++; }
  }
  rows.push(`${skill.padEnd(6)} win ${(win / N * 100).toFixed(0).padStart(3)}%  byCards ${(cards / Math.max(1, win) * 100).toFixed(0).padStart(3)}%  winRounds ${(winRounds / Math.max(1, win)).toFixed(1)}  rounds ${(rounds / N).toFixed(1)}  完全防御 ${(guarded / Math.max(1, shots) * 100).toFixed(0)}%  勝ち時の残りHP ${(hp / Math.max(1, win)).toFixed(0)}  1ターン最大 中央${maxTurns.sort((a, b) => a - b)[N >> 1]}／上位1% ${maxTurns[Math.floor(N * 0.99)]}`);
}
console.log(JSON.stringify(over), '\n' + rows.join('\n'));
