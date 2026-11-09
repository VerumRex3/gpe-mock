// 数値調整用のボット。skill: 'good'（上手い人）/ 'novice'（初心者想定）
// 使い方: node tools/bot.mjs [data.js を上書きする JSON]   例: node tools/bot.mjs '{"enemyHp":70}'
// 試行回数は環境変数 N（既定 3000）
const base = new URL('../src', import.meta.url).href;
const data = await import(`${base}/data.js`);
const { Game } = await import(`${base}/game.js`);
const over = JSON.parse(process.argv[2] ?? '{}');
// 上書き: { rules: {RULES の値}, duoProgress, turn: {cost, enemyActs, frenzyEnemyActs}, playerHp, enemyHp, cardHp: {claw:..}, cardDmg: {claw:..}, arcanaDmg, attrBonus, astroLoad, av, soloHand, soloDeck, noItems }
if (over.enemyHp) data.RULES.enemyMaxHp = over.enemyHp;
if (over.cardHp) for (const [k, v] of Object.entries(over.cardHp)) data.ENEMY.cards[k].hp = v;
if (over.cardDmg) for (const [k, v] of Object.entries(over.cardDmg)) data.ENEMY.cards[k].dmg = v;
if (over.arcanaDmg) data.CARDS.arcana.dmg = over.arcanaDmg;
if (over.attrBonus != null) data.RULES.arcanaAttrBonus = over.attrBonus;
if (over.astroLoad) data.CARDS.astro.load = over.astroLoad;
if (over.av) data.RULES.actionValue = over.av;
if (over.duoProgress) data.RULES.duoProgress = over.duoProgress;
if (over.turn) Object.assign(data.RULES.turn, over.turn);
if (over.playerHp) data.RULES.playerMaxHp = over.playerHp;
if (over.noItems) data.ITEMS.forEach((it) => { it.fx = {}; });
if (over.soloHand) data.RULES.soloHandSize = over.soloHand;
if (over.soloDeck) data.RULES.soloDeck = over.soloDeck;
if (over.rules) Object.assign(data.RULES, over.rules);
// 例: {"enchant":{"decay":{"dmg":2}}} / {"cards":{"arcana":{"dmg":4}}}
if (over.enchant) for (const [k, v] of Object.entries(over.enchant)) Object.assign(data.ENCHANT[k], v);
if (over.cards) for (const [k, v] of Object.entries(over.cards)) Object.assign(data.CARDS[k], v);

const SKILL = {
  good: { noise: 0.05, parry: () => 0.6 + Math.random() * 0.4, items: true },
  novice: { noise: 0.35, parry: () => 0.15 + Math.random() * 0.8, items: false },
};

// 今とれる行動を並べて点数を付ける
function candidates(g) {
  const out = [];
  const { p1, p2 } = g.players;
  const lit = p2.stock.filter((s) => s.lit).length;
  const missing = (pid) => g.players[pid].maxHp - g.players[pid].hp;
  const attacksLeft = g.enemy.cards.filter((c) => c.kind === 'attack' && !c.broken).length;
  // v0.35: 加護は弾倉の全弾に付くので、手札に加護があるうちは撃つのを少し待つ。発動待ちのアルカナは一斉に当たるので、何個でも価値がある
  const blessInHand = g.canAct('p2') && !g.solo && p2.hand.some((c) => c?.ench && c.cost <= p2.cost);
  if (g.canAct('p1') && p1.stock.length && p1.cost >= g.fireCost('p1')) out.push({ s: 6 + g.topBullet().card.boons.length - (blessInHand ? 3 : 0), f: () => g.useStock('p1') });
  if (g.canAct('p2') && g.nextUnlit() && p2.cost >= g.fireCost('p2')) out.push({ s: lit === 0 ? 6.5 : lit <= 2 ? 4 : 2, f: () => g.useStock('p2') });
  for (const hid of g.handIds()) {
    if (!g.canAct(hid)) continue;
    g.holder(hid).hand.forEach((c, slot) => {
      if (!c) return;
      const pid = g.solo ? c.owner : hid;
      if (g.checkCard(pid, c)) return;
      const p = g.players[pid];
      let s = 0;
      switch (c.type) {
        case 'load': s = 10; break;
        // 0 コストで弾倉・魔法陣に入れるだけなので先に済ませる
        case 'bullet': case 'arcana': s = 9; break;
        case 'attack': s = 7.5; break;
        case 'guard': s = 2.5 + (p.hp < 30 ? 2 : 0); break;
        case 'parry': s = p.armed.length ? 1 : 4.5; break;
        // 加護・属性は入っている数だけ効く
        case 'enchant': s = 1.5 + (c.attr ? p2.stock.length + (attacksLeft <= 2 ? 1 : 0) : p1.stock.length) * 0.9; break;
        case 'focus': s = p.cost <= 1 ? 4.5 : 1.5; break;
        case 'buff':
          if (c.fx?.rapid) s = p1.stock.length >= 2 ? 4 : 1;
          if (c.fx?.healAll) s = missing('p1') + missing('p2') >= 20 ? 5.5 : 0.5;
          break;
        default: s = 1;
      }
      // 共有コストでは、直前と違うキャラのカードを使うと回復するので少し優先する
      if (g.pool && g.lastActor && pid !== g.lastActor && !c.free) s += 0.8;
      out.push({ s, f: () => g.playCard(hid, slot) });
    });
    // 引き直しはコストも行動値も使わず、ターン（行動値制は敵の行動）ごとに1回。行動値制は他に打つ手がないときだけ
    if (!g.rerolled[hid] && (g.turnBased || !out.some((o) => o.s > 0))) out.push({ s: 1.2, f: () => g.reroll(hid) });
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
    const cs = candidates(g).filter((c) => c.s > 0);
    if (!cs.length) break;
    const pick = Math.random() < sk.noise ? cs[Math.floor(Math.random() * cs.length)] : cs.reduce((a, b) => (b.s > a.s ? b : a));
    const r = pick.f();
    if (!r || r.error) break;
  }
}

function run(mode, sk) {
  // 'solo-turn' は一人モードのターン制
  const g = mode === 'solo-turn' ? new Game(Math.random, 'solo', { soloProgress: 'turn' }) : new Game(Math.random, mode, { soloProgress: 'av' });
  let enemyActs = 0;
  while (!g.over && enemyActs < 100) {
    playerTurn(g, sk);
    if (g.over) break;
    // ターン制は2人とも打つ手が無くなったらターン終了。行動値制で手が尽きたときは、敵の行動まで飛ばす
    if (!g.enemyPending) {
      if (g.turnBased) for (const pid of g.solo ? ['solo'] : g.alivePids()) g.endTurn(pid);
      else { g.av = 0; g.enemyPending = true; }
    }
    while (g.enemyPending && !g.over) {
      enemyActs++;
      const slot = g.pickEnemySlot();
      const card = g.enemy.cards[slot];
      // v0.36: アルカナは敵カードの効果の後に当たる（main.js の enemyAction と同じ順）
      if (!g.over) {
        if (card.kind === 'attack' && g.parryPids().length) {
          const pids = g.parryPids();
          const a = sk.parry();
          g.resolveParry(Object.fromEntries(pids.map((p) => [p, g.solo ? a : sk.parry()])));
        }
        if (!g.over) g.resolveEnemyCard(slot);
        if (!g.over) g.arcanaStrike(slot);
      }
      if (!g.over) g.endEnemyAction();
    }
  }
  return { g, enemyActs };
}

const N = Number(process.env.N ?? 3000);
const rows = [];
for (const mode of (process.env.MODES ?? 'duo,solo,solo-turn').split(',')) {
  for (const skill of ['good', 'novice']) {
    let win = 0, cards = 0, acts = 0, winActs = 0, winRounds = 0;
    for (let i = 0; i < N; i++) {
      const { g, enemyActs } = run(mode, SKILL[skill]);
      acts += enemyActs;
      if (g.over === 'win') { win++; winActs += enemyActs; winRounds += g.round; if (g.winBy === 'cards') cards++; }
    }
    rows.push(`${mode.padEnd(9)} ${skill.padEnd(6)} win ${(win / N * 100).toFixed(0).padStart(3)}%  byCards ${(cards / Math.max(1, win) * 100).toFixed(0).padStart(3)}%  winActs ${(winActs / Math.max(1, win)).toFixed(1)}  rounds ${(winRounds / Math.max(1, win)).toFixed(1)}`);
  }
}
console.log(JSON.stringify(over), '\n' + rows.join('\n'));
