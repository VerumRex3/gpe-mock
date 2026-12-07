// 戦闘ルール本体。描画には依存しない（node でもそのまま動く）
// 各操作は「起きたこと」をイベント配列で返し、描画側がそれを順に演出する
import { RULES, CARDS, DECKS, ENEMY, ENCHANT, ITEMS } from './data.js';

export const PIDS = ['p1', 'p2'];
export const LABEL = { p1: '1P', p2: '2P' };
export const NAME = { p1: 'ルスカー', p2: 'ラティシア' };

const log = (text) => ({ type: 'log', text });

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

let uid = 0;
const makeCard = (id) => ({ uid: ++uid, id, ...CARDS[id] });
const makeEnemyCard = (id, hpBonus = 0) => {
  const hp = ENEMY.cards[id].hp + hpBonus;
  return { uid: ++uid, id, ...ENEMY.cards[id], hp, maxHp: hp, broken: false };
};

export function grade(acc) {
  if (acc >= RULES.parry.perfectAcc) return 'PERFECT';
  if (acc >= RULES.parry.successAcc) return '成功';
  return '失敗';
}

// 加護の効き目を短く書く（陣の札・弾丸が通るときの表示）。crit ならクリティカルで強化された値
export function buffText(id, crit = false) {
  const b = ENCHANT[id];
  const k = crit ? RULES.crit.buffMul : 1;
  if (b.add) return `+${b.add * k}`;
  if (b.mul) return `×${Math.round((1 + (b.mul - 1) * k) * 100) / 100}`;
  return b.short;
}

export function describeEnemyCard(card, dmg = card.dmg) {
  const target = { random: 'どちらか1人', all: '味方全員', highHp: 'HPが高い方' }[card.target];
  if (card.dmg != null) return `${target}に${dmg}ダメージ`;
  if (card.selfBlock) return `自身に防御${card.selfBlock}`;
  if (card.strength) return `以後の攻撃ダメージ+${card.strength}`;
  return '';
}

// mode: 'duo' = 2人でそれぞれの手札を操作 / 'solo' = 1人で2人分の手札（shared）を操作
// 一人モードの山札 soloDeck: 'mixed' = 2人のデッキを1つに混ぜる / 'split' = 山札はキャラ別のまま、手札はルスカー＋ラティシア同数
// 一人モードの進行 soloProgress: 'av' = 行動値制 / 'turn' = ターン制（二人モードは RULES.duoProgress）
// 手札の持ち主は 'p1' / 'p2'（二人モード）か 'solo'（一人モード）。カードの効果やコストはカードの owner のキャラに付く
export class Game {
  constructor(rng = Math.random, mode = 'duo', { soloDeck = RULES.soloDeck, soloProgress = RULES.soloProgress } = {}) {
    this.rng = rng;
    this.mode = mode;
    this.solo = mode === 'solo';
    this.split = this.solo && soloDeck === 'split';
    this.turnBased = (this.solo ? soloProgress : RULES.duoProgress) === 'turn';
    // 1つの山札から引く手札の枚数。二人モードは1人あたり、一人モード・キャラ別は1キャラあたり（手札全体はその2倍）
    const t = RULES.turn;
    if (!this.solo) this.handSize = this.turnBased ? t.handSize : RULES.handSize;
    else if (this.split) this.handSize = this.turnBased ? t.soloHandSize / 2 : RULES.handSize;
    else this.handSize = this.turnBased ? t.soloHandSize : RULES.soloHandSize;
    this.ended = { p1: false, p2: false }; // ターン制: 「ターン終了」を押したか
    this.rerolled = { p1: false, p2: false }; // このターン（行動値制は敵が次に行動するまで）に引き直したか。1回まで
    this.enemyActsLeft = 0; // ターン制: このターンに敵があと何回行動するか
    this.round = 1; // 敵が行動するたびに進む
    this.over = null; // 'win' | 'lose'
    this.winBy = null; // 'hp' | 'cards'
    const enemyHp = this.turnBased ? this.turnRule('enemyHp') : RULES.enemyMaxHp;
    this.enemy = {
      name: ENEMY.name, hp: enemyHp, maxHp: enemyHp, block: 0,
      strength: 0, frenzy: false,
      cards: ENEMY.lineup.map((id) => makeEnemyCard(id, this.turnBased ? this.turnRule('cardHpBonus') : RULES.av.cardHpBonus)),
    };
    this.avMax = RULES.actionValue;
    this.av = this.avMax;
    this.enemyPending = false; // 行動値が0になった（ターン制では2人ともターン終了した）ので、敵の行動待ち
    this.players = { p1: this.makePlayer('p1'), p2: this.makePlayer('p2') };
    // 一人モード（行動値制）はコストを2人で共有する（v0.31）。players の cost は共有の pool を指す
    this.pool = this.solo && !this.turnBased && RULES.soloCost.shared ? { cost: RULES.soloCost.start } : null;
    this.linkPool();
    if (this.turnBased) for (const p of Object.values(this.players)) p.cost = this.turnCost(1);
    this.shared = null;
    if (this.split) {
      // 手札の左半分がルスカー、右半分がラティシア。枠はいつもその持ち主の山札から引くので、いつも同数
      this.shared = { hand: [...this.players.p1.hand, ...this.players.p2.hand] };
      this.players.p1.hand = [];
      this.players.p2.hand = [];
    } else if (this.solo) {
      this.shared = this.makePile([...DECKS.p1, ...DECKS.p2], this.handSize);
    }
    this.items = ITEMS.map((it) => ({ ...it, used: false }));
    // 敵と味方の間のマス（左＝味方側が 0）。null か、陣 { hp, maxHp, buffs: [加護の id] }。hp 0 は壊れた陣（バフは残るが効かない）
    this.jins = Array(RULES.jin.slots).fill(null);
    // v0.39: ルスカーが準備フェーズ中に撃つ予約をした弾 { card, crit, at }。攻撃フェーズ（2人ともターン終了か時間切れ）でまとめて飛ぶ
    this.volley = [];
    this.undoStack = [];
  }

  makePlayer(pid) {
    const p = {
      id: pid, hp: RULES.playerMaxHp, maxHp: RULES.playerMaxHp, block: 0, cost: RULES.startCost,
      armed: [], nextBonus: 0, rapid: 0,
      // p1: 弾倉（末尾が一番上＝次弾） / p2: 魔法陣（先頭から順に使う）。中身は { card }
      stock: [],
    };
    return this.solo && !this.split ? p : Object.assign(p, this.makePile(DECKS[pid], this.handSize));
  }

  makePile(ids, handSize) {
    const pile = { deck: shuffle(ids.map(makeCard), this.rng), discard: [], hand: [] };
    for (let i = 0; i < handSize; i++) pile.hand.push(this.draw(pile));
    return pile;
  }

  // 手札・山札・捨て札を持つもの。hid は手札の持ち主、pid はキャラ
  holder(hid) { return hid === 'solo' ? this.shared : this.players[hid]; }
  pile(pid) { return this.solo && !this.split ? this.shared : this.players[pid]; }
  handIds() { return this.solo ? ['solo'] : PIDS; }
  // 手札の slot 番目の枠を埋めるときに引く山札
  drawPile(hid, slot) {
    if (!this.split) return this.holder(hid);
    return this.players[slot < this.handSize ? 'p1' : 'p2'];
  }

  // ターン制の数値。一人モードは RULES.turn.solo にあればそちらを使う
  turnRule(key) {
    const s = RULES.turn.solo;
    return this.solo && s?.[key] != null ? s[key] : RULES.turn[key];
  }

  // ターン制のコスト: 1ターン目は RULES.turn.cost、以後毎ターン costStep ずつ増える（costMax が 0 なら上限なし）
  turnCost(round) {
    const t = RULES.turn;
    const c = t.cost + (round - 1) * t.costStep;
    return t.costMax ? Math.min(t.costMax, c) : c;
  }

  // ターン制のターン開始: 残った手札を捨て、全部の枠を引き直す
  newHand() {
    for (const hid of this.handIds()) {
      const h = this.holder(hid);
      for (const c of h.hand) if (c) this.pile(c.owner).discard.push(c);
      h.hand = h.hand.map((_, i) => this.draw(this.drawPile(hid, i)));
    }
  }

  // 引くたびに山札からランダムに1枚選ぶ（取り消してから引き直しても、同じカードが来るとは限らない）
  draw(p) {
    if (!p.deck.length) {
      p.deck = p.discard;
      p.discard = [];
    }
    if (!p.deck.length) return null;
    return p.deck.splice(Math.floor(this.rng() * p.deck.length), 1)[0];
  }

  alive(pid) { return this.players[pid].hp > 0; }
  alivePids() { return PIDS.filter((pid) => this.alive(pid)); }
  other(pid) { return pid === 'p1' ? 'p2' : 'p1'; }
  canAct(pid) {
    if (this.over || this.enemyPending) return false;
    if (pid === 'solo') return this.alivePids().length > 0;
    return this.alive(pid) && !(this.turnBased && this.ended[pid]);
  }

  // 弾倉の次弾
  topBullet() { return this.players.p1.stock.at(-1) ?? null; }
  // 弾倉の弾丸を撃つ・魔法陣のアルカナで陣を張るコスト（v0.35 から、手札から弾倉・魔法陣に入れるのは 0 コスト）
  fireCost(pid) { return CARDS[pid === 'p1' ? 'bullet' : 'arcana'].fireCost; }

  // ---------------- 陣（v0.38）

  jinAlive(i) { return !!this.jins[i] && this.jins[i].hp > 0; }
  jinSnap(i) {
    const j = this.jins[i];
    return j ? { hp: j.hp, maxHp: j.maxHp, buffs: [...j.buffs] } : null;
  }

  // アルカナをそのマスに使えるか。空きなら張る・壊れていれば直す・減っていれば全快。満タンの陣には使えない
  checkJin(i) {
    if (!(i >= 0 && i < this.jins.length)) return 'noSlot';
    const j = this.jins[i];
    return j && j.hp >= j.maxHp ? 'jinFull' : null;
  }

  // 加護をそのマスの陣に付けられるか（壊れた陣にも付けられる）
  checkBless(i, id = null) {
    const j = this.jins[i];
    if (!j) return 'noJin';
    // 増幅（×1.5）と抵抗（半減）は1つの陣に1つまで（once）。特攻（+3）はいくつでも重ねられる
    if (id && ENCHANT[id].once && j.buffs.includes(id)) return 'hasBuff';
    return j.buffs.length >= RULES.jin.maxBuffs ? 'buffFull' : null;
  }

  // マスを選ばずに使ったとき（ボット・一人モード）の置き場所。壊れた陣 → 空き → 減っている陣 の順
  defaultJinSlot() {
    const idx = this.jins.map((_, i) => i);
    return idx.find((i) => this.jins[i] && this.jins[i].hp === 0)
      ?? idx.find((i) => !this.jins[i])
      ?? idx.find((i) => !this.checkJin(i)) ?? 0;
  }

  defaultBlessSlot(id = null) {
    const idx = this.jins.map((_, i) => i).filter((i) => !this.checkBless(i, id));
    return idx.find((i) => this.jinAlive(i)) ?? idx[0] ?? 0;
  }

  // 弾丸が左の陣から順にバフを拾ったあとのダメージ。steps は陣ごとの途中経過（演出用）
  // 壊れた陣のバフは効かない。クリティカルは弾丸の火力と、陣のバフの効果を強くする
  // 増幅（×1.5）が効くのは1発につき1回で、一番敵側（右）の生きている増幅つきの陣で掛かる。陣ごとに何度も掛けると、
  // 3ターン目には1発 70 を超えて敵が溶けた（ボットで確認）。特攻（+3）は通った数だけ足される
  shotDamage(card, crit = false) {
    let v = card.dmg * (crit ? RULES.crit.dmgMul : 1);
    const k = crit ? RULES.crit.buffMul : 1;
    const steps = [];
    const ampSlot = this.jins.findLastIndex((j) => j && j.hp > 0 && j.buffs.some((id) => ENCHANT[id].mul));
    this.jins.forEach((j, slot) => {
      if (!j || j.hp <= 0) return;
      for (const id of j.buffs) {
        const b = ENCHANT[id];
        if (b.add) v += b.add * k;
        else if (b.mul && slot === ampSlot) v *= 1 + (b.mul - 1) * k;
        else continue;
        steps.push({ slot, id, text: buffText(id, crit), value: Math.floor(v) });
      }
    });
    return { dmg: Math.floor(v), steps };
  }

  // ---------------- 味方の行動

  // カードが今使えるか。使えないときは理由を返す
  checkCard(pid, card) {
    const p = this.players[pid];
    if (!this.alive(pid)) return 'down';
    if (card.cost > p.cost) return 'cost';
    if (card.load && p.stock.length >= RULES.stockMax) return 'full';
    if ((card.type === 'arcana' || card.type === 'bullet') && p.stock.length >= RULES.stockMax) return 'full';
    if (card.ench && !this.jins.some((_, i) => !this.checkBless(i, card.ench))) return this.jins.some(Boolean) ? 'buffFull' : 'noJin';
    if (card.type === 'mend' && !this.jins.some((j) => j && j.hp > 0 && j.hp < j.maxHp)) return 'noMend';
    return null;
  }

  // カードは使った時点で発動する。星霊の加護は opt.slot で付ける陣のマスを指す（省くと defaultBlessSlot）
  playCard(hid, slot, opt = {}) {
    if (!this.canAct(hid)) return null;
    const h = this.holder(hid);
    const card = h.hand[slot];
    if (!card) return null;
    const pid = this.solo ? card.owner : hid;
    const p = this.players[pid];
    const err = this.checkCard(pid, card);
    if (err) return { error: err };
    const target = card.ench ? opt.slot ?? this.defaultBlessSlot(card.ench) : null;
    if (card.ench && this.checkBless(target, card.ench)) return { error: this.checkBless(target, card.ench) };
    this.saveUndo(hid);
    p.cost -= card.cost;
    // 行動値制と、二人モードのターン制（RULES.turn.refill）は使った枠をすぐ埋める。それ以外のターン制は次のターンまで空のまま
    const refill = !this.turnBased || (!this.solo && RULES.turn.refill);
    h.hand[slot] = refill ? this.draw(this.drawPile(hid, slot)) : null;
    const ev = [log(`${NAME[pid]}「${card.name}」`)];
    this.resolveCard(pid, card, ev, target);
    if (!card.free) this.afterAction(pid, ev);
    this.checkOver(ev);
    this.skipIfStuck(ev);
    ev.push({ type: 'cost' });
    return { card, events: ev };
  }

  resolveCard(pid, card, ev, target) {
    const p = this.players[pid];
    switch (card.type) {
      // 手札の弾丸・アルカナは 0 コストで弾倉・魔法陣に入る（v0.35〜）
      case 'bullet':
      case 'arcana':
        p.stock.push({ card });
        ev.push({ type: 'stock', pid, add: 1 }, log(pid === 'p1' ? '弾丸を装填' : 'アルカナを充填'));
        return;
      case 'load': {
        const n = Math.min(card.load, RULES.stockMax - p.stock.length);
        for (let i = 0; i < n; i++) p.stock.push({ card: makeCard(pid === 'p1' ? 'bullet' : 'arcana') });
        ev.push({ type: 'stock', pid, add: n });
        break;
      }
      case 'enchant': {
        // v0.38: 星霊の加護は選んだ陣に付く。重ねがけでき、付けた順に効く（v0.37 までは弾倉の弾すべてに付いていた）
        this.jins[target].buffs.push(card.ench);
        ev.push({ type: 'jinBuff', slot: target, id: card.ench, snap: this.jinSnap(target) }, log(`陣${target + 1}に${ENCHANT[card.ench].name}`));
        break;
      }
      case 'mend':
        this.jins.forEach((j, i) => {
          if (!j || j.hp <= 0 || j.hp >= j.maxHp) return;
          j.hp = j.maxHp;
          ev.push({ type: 'jin', slot: i, kind: 'heal', snap: this.jinSnap(i) });
        });
        break;
      case 'guard':
        this.gainBlock(pid, card.gain, ev);
        break;
      case 'parry':
        // パリィは「構え」として次の敵の攻撃まで待機する
        p.armed.push(card);
        ev.push({ type: 'armed', pid });
        return;
      default:
        if (card.hits) this.attack(card.hits, ev);
        this.applyFx(pid, card.fx, ev);
    }
    this.pile(pid).discard.push(card);
  }

  // 弾倉・魔法陣を使う。ルスカーは次弾を撃つ予約をし（opt.crit = 弱点を撃ち抜いた、opt.at = 狙った所）、
  // ラティシアはアルカナ1つで opt.slot のマスに陣を張る／直す（省くと defaultJinSlot）
  // v0.39: 弾はその場では飛ばず、攻撃フェーズで予約した順に飛ぶ。陣のバフはそのときの陣から受ける
  useStock(pid, opt = {}) {
    if (!this.canAct(pid)) return null;
    const p = this.players[pid];
    const cost = this.fireCost(pid);
    if (!p.stock.length) return { error: pid === 'p1' ? 'noBullet' : 'noArcana' };
    if (p.cost < cost) return { error: 'cost' };
    const ev = [];
    if (pid === 'p1') {
      // 撃った弾は取り消せない（弱点のタイミングを外したら戻してやり直す、ができてしまうため）。それより前の行動も戻せなくなる
      this.undoStack = [];
      p.cost -= cost;
      const crit = !!opt.crit;
      const at = opt.at ?? null;
      this.volley.push({ card: p.stock.pop().card, crit, at });
      // 速射: 弾倉に次弾があれば、それも一緒に予約する（クリティカルも一緒に乗る）
      if (p.rapid) {
        p.rapid--;
        ev.push({ type: 'status', target: 'p1' });
        if (p.stock.length) this.volley.push({ card: p.stock.pop().card, crit, at, rapid: true });
      }
      ev.push({ type: 'reserve', crit, n: this.volley.length, list: this.volley.map((v) => v.crit) },
        log(crit ? 'ルスカー 弱点を撃ち抜いた！（発射待ち）' : 'ルスカー 弾丸を撃った（発射待ち）'));
    } else {
      const slot = opt.slot ?? this.defaultJinSlot();
      const err = this.checkJin(slot);
      if (err) return { error: err };
      this.saveUndo(pid);
      p.cost -= cost;
      this.pile('p2').discard.push(p.stock.shift().card);
      const old = this.jins[slot];
      const kind = !old ? 'form' : old.hp === 0 ? 'repair' : 'heal';
      if (old) old.hp = old.maxHp;
      else this.jins[slot] = { hp: RULES.jin.hp, maxHp: RULES.jin.hp, buffs: [] };
      ev.push({ type: 'stock', pid }, { type: 'jin', slot, kind, snap: this.jinSnap(slot) },
        log({ form: `陣${slot + 1}を張った`, repair: `陣${slot + 1}を直した`, heal: `陣${slot + 1}を全快` }[kind]));
    }
    this.afterAction(pid, ev);
    this.checkOver(ev);
    this.skipIfStuck(ev);
    ev.push({ type: 'cost' });
    return { events: ev };
  }

  fireBullet(card, ev, crit = false, at = null) {
    const p1 = this.players.p1;
    const { dmg, steps } = this.shotDamage(card, crit);
    ev.push({ type: 'shot', card, crit, steps, at, base: card.dmg * (crit ? RULES.crit.dmgMul : 1) });
    this.hitEnemy(dmg + p1.nextBonus, ev, { crit });
    if (p1.nextBonus) {
      p1.nextBonus = 0;
      ev.push({ type: 'status', target: 'p1' });
    }
    this.pile('p1').discard.push(card);
  }

  // 攻撃フェーズ（v0.39）: 予約した弾を順に撃つ。敵が倒れたら残りは撃たずに捨て札へ
  fireVolley(ev) {
    const shots = this.volley;
    this.volley = [];
    if (!shots.length) return;
    ev.push({ type: 'volley', n: shots.length });
    for (const s of shots) {
      if (this.enemy.hp <= 0) {
        this.pile('p1').discard.push(s.card);
        continue;
      }
      if (s.rapid) ev.push(log('速射！'));
      this.fireBullet(s.card, ev, s.crit, s.at);
    }
    // 最後の弾の数字が消えるまで待ってから敵の行動へ（演出用）
    ev.push({ type: 'volleyEnd' });
    this.checkOver(ev);
  }

  // 2人ともターン終了した（か時間切れ）: 攻撃フェーズで予約した弾を撃ってから、敵の行動へ
  startEnemyTurn(ev) {
    this.fireVolley(ev);
    if (this.over) return;
    this.enemyActsLeft = this.enemy.frenzy ? RULES.turn.frenzyEnemyActs : RULES.turn.enemyActs;
    this.enemyPending = true;
  }

  // 引き直しはコストも行動値も使わない。そのかわり、ターン制は1ターンに1回、行動値制は敵が次に行動するまでに1回
  // （v0.32 から行動値制でも行動値を使わない。行動値が残り1のときに、引き直しのせいで何もできずに敵が動くのを避けるため）
  reroll(hid) {
    if (!this.canAct(hid)) return null;
    if (this.rerolled[hid]) return { error: 'rerolled' };
    this.saveUndo(hid);
    this.rerolled[hid] = true;
    const h = this.holder(hid);
    // ターン制は、今手札に残っている枠だけ引き直す（使って空いた枠は埋めない）
    const redraw = h.hand.map((c) => !this.turnBased || !!c);
    for (const c of h.hand) if (c) this.pile(c.owner).discard.push(c);
    h.hand = h.hand.map(() => null);
    for (let i = 0; i < h.hand.length; i++) if (redraw[i]) h.hand[i] = this.draw(this.drawPile(hid, i));
    const ev = [log(`${this.solo ? '' : `${NAME[hid]} `}手札を引き直した`)];
    // 引き直しではコストは回復しない（v0.31 までの行動値制は2人とも回復していた）
    if (RULES.costGain.reroll) for (const q of this.alivePids()) this.gainCost(q, RULES.costGain.reroll, ev);
    this.checkOver(ev);
    this.skipIfStuck(ev);
    ev.push({ type: 'cost' });
    return { events: ev };
  }

  // ---------------- 取り消し

  // 敵が次に行動するまでの間、行動の直前の状態を積んでおく。取り消せるのは一番新しい行動だけで、それが自分の行動のとき
  // 一人モードでは操作する人が1人なので、誰の行動でも 'solo' として積む。二人モードのアイテムは 'item' で、どちらも取り消せない
  saveUndo(who) {
    const { round, avMax, av, enemy, players, shared, items, ended, rerolled, pool, lastActor, jins, volley } = this;
    this.undoStack.push({ who: this.solo ? 'solo' : who, state: structuredClone({ round, avMax, av, enemy, players, shared, items, ended, rerolled, pool, lastActor, jins, volley }) });
  }

  // ---------------- ターン制

  // 「ターン終了」。二人モードは2人とも（倒れた人は除く）押したら敵が行動する。押したあとも、相方が押す前なら取り消しで戻せる
  // 一人モード（pid = 'solo'）は押した時点で敵が行動する
  endTurn(pid) {
    if (!this.turnBased || !this.canAct(pid)) return null;
    this.saveUndo(pid);
    if (pid !== 'solo') this.ended[pid] = true;
    const all = pid === 'solo' || this.alivePids().every((q) => this.ended[q]);
    const ev = [log(pid === 'solo' ? 'ターン終了' : `${NAME[pid]} ターン終了`), { type: 'turnEnd', pid, all, volley: all ? this.volley.length : 0 }];
    if (all) this.startEnemyTurn(ev);
    return { events: ev };
  }

  // 30 秒の時間切れ（v0.38）。まだ押していない人もターン終了になり、敵が行動する
  timeUp() {
    if (!this.turnBased || this.over || this.enemyPending || !this.alivePids().length) return null;
    for (const pid of this.alivePids()) this.ended[pid] = true;
    const ev = [log('時間切れ'), { type: 'turnEnd', all: true, timeUp: true, volley: this.volley.length }];
    this.startEnemyTurn(ev);
    return { events: ev };
  }

  // ターン終了を押した人も、相方が押す前なら取り消せる（canAct は終了後 false になるので別に見る）
  canRewind(who) {
    if (this.over || this.enemyPending) return false;
    return who === 'solo' ? this.alivePids().length > 0 : this.alive(who);
  }

  canUndo(who) {
    return this.canRewind(who) && this.undoStack.at(-1)?.who === who;
  }

  undo(who) {
    if (!this.canRewind(who)) return null;
    if (!this.undoStack.length) return { error: 'noUndo' };
    if (this.undoStack.at(-1).who !== who) return { error: 'notYours' };
    Object.assign(this, this.undoStack.pop().state);
    this.linkPool();
    return { events: [log(`${who === 'solo' ? '' : `${NAME[who]} `}取り消し`)] };
  }

  // ---------------- アイテム

  // 1戦に各1回。行動値を消費せず、相方のコストも回復しない
  useItem(i) {
    if (this.over || this.enemyPending || !this.alivePids().length) return null;
    const it = this.items[i];
    if (!it) return null;
    if (it.used) return { error: 'used' };
    this.saveUndo('item');
    it.used = true;
    const ev = [log(`アイテム「${it.name}」`), { type: 'item', index: i }];
    this.applyFx(null, it.fx, ev);
    this.checkOver(ev);
    ev.push({ type: 'cost' });
    return { item: it, events: ev };
  }

  // 行動のあと: 相方のコスト+1、敵の行動値-1。ターン制では行動値もコストの回復も無い
  afterAction(pid, ev, partnerGain = true) {
    if (this.turnBased) return;
    // 相方の回復は、片方のキャラのカードばかり使わせないためのもの。共有のコストでは「直前と違うキャラのカードを使った」ときだけ回復する
    if (partnerGain) {
      if (this.pool) {
        if (this.lastActor && this.lastActor !== pid) this.gainCost(pid, RULES.costGain.partner, ev);
        this.lastActor = pid;
      } else if (this.alive(this.other(pid))) {
        this.gainCost(this.other(pid), RULES.costGain.partner, ev);
      }
    }
    this.av = Math.max(0, this.av - 1);
    ev.push({ type: 'av', av: this.av });
    if (this.av === 0 && !this.over) this.enemyPending = true;
  }

  // 行動値制で、使えるカード・弾倉／魔法陣があるか（引き直しとアイテムは数えない）
  hasPlay() {
    for (const hid of this.handIds()) {
      if (!this.canAct(hid)) continue;
      if (this.holder(hid).hand.some((c) => c && !this.checkCard(this.solo ? c.owner : hid, c))) return true;
    }
    const { p1, p2 } = this.players;
    if (this.canAct('p1') && p1.stock.length && p1.cost >= this.fireCost('p1')) return true;
    if (this.canAct('p2') && p2.stock.length && p2.cost >= this.fireCost('p2') && this.jins.some((_, i) => !this.checkJin(i))) return true;
    return false;
  }

  // 出せるカードがなく、引き直しだけ残っている（一人モードはここで「引き直すか」を聞く。v0.34）
  onlyReroll() {
    return !this.turnBased && !this.over && !this.enemyPending && !this.hasPlay()
      && this.handIds().some((hid) => this.canAct(hid) && !this.rerolled[hid]);
  }

  // 打てる手（カード・弾倉／魔法陣・引き直し）が尽きたら行動値を0にして敵の行動へ進む。アイテムは行動値を減らさないので数えない
  // v0.33。それまでは行動値が残ったまま進めなくなることがあった
  skipIfStuck(ev) {
    if (this.turnBased || this.over || this.enemyPending || this.hasPlay() || this.onlyReroll()) return;
    this.pass(ev, '打てる手がないので敵の行動へ');
  }

  // 「引き直さない」を選んだとき。行動値を0にして敵の行動へ
  pass(ev = [], text = '行動を終えた') {
    if (this.turnBased || this.over || this.enemyPending) return null;
    this.av = 0;
    this.enemyPending = true;
    ev.push(log(text), { type: 'av', av: 0 });
    return { events: ev };
  }

  // 行動値制では RULES.costMax を超えない（ターン制はターンごとに戻るので上限は turn.costMax で別に持つ）
  // 共有のコストのとき、2人の cost を pool に向ける（取り消しで players を戻したあとも張り直す）
  linkPool() {
    if (!this.pool) return;
    const pool = this.pool;
    for (const p of Object.values(this.players)) {
      Object.defineProperty(p, 'cost', { get: () => pool.cost, set: (v) => { pool.cost = v; }, enumerable: true, configurable: true });
    }
  }

  // コストの上限: 共有なら RULES.soloCost.max、それ以外の行動値制は RULES.costMax、ターン制は上限なし
  costCap() {
    if (this.pool) return RULES.soloCost.max;
    return !this.turnBased && RULES.costMax ? RULES.costMax : Infinity;
  }

  gainCost(pid, amount, ev) {
    const p = this.players[pid];
    const max = this.costCap();
    const gained = Math.max(0, Math.min(amount, max - p.cost));
    p.cost += gained;
    if (gained) ev.push({ type: 'costGain', pid, amount: gained });
  }

  // ---------------- 効果

  attack(hits, ev) {
    const p1 = this.players.p1;
    hits.forEach((base, i) => this.hitEnemy(base + (i === 0 ? p1.nextBonus : 0), ev));
    if (p1.nextBonus) {
      p1.nextBonus = 0;
      ev.push({ type: 'status', target: 'p1' });
    }
  }

  hitEnemy(amount, ev, { dot = false, crit = false } = {}) {
    const e = this.enemy;
    if (e.hp <= 0) return;
    let dmg = amount;
    const blocked = Math.min(e.block, dmg);
    e.block -= blocked;
    dmg -= blocked;
    e.hp = Math.max(0, e.hp - dmg);
    ev.push({ type: 'damage', target: 'enemy', amount: dmg, blocked, hp: e.hp, block: e.block, dot, crit });
    if (!e.frenzy && e.hp > 0 && e.hp <= e.maxHp * RULES.frenzyRatio) {
      e.frenzy = true;
      if (this.turnBased) {
        ev.push({ type: 'frenzy' }, log(`翼竜が激昂した！ 次のターンから1ターンに${RULES.turn.frenzyEnemyActs}回行動する`));
      } else {
        this.avMax = RULES.frenzyActionValue;
        this.av = Math.min(this.av, this.avMax);
        ev.push({ type: 'frenzy' }, { type: 'av', av: this.av }, log(`翼竜が激昂した！ 行動値が${this.avMax}になる`));
      }
    }
  }

  hitPlayer(pid, amount, ev) {
    const p = this.players[pid];
    if (p.hp <= 0) return;
    const blocked = Math.min(p.block, amount);
    p.block -= blocked;
    const dmg = amount - blocked;
    p.hp = Math.max(0, p.hp - dmg);
    ev.push({ type: 'damage', target: pid, amount: dmg, blocked, hp: p.hp, block: p.block });
    if (p.hp === 0) {
      this.pile(pid).discard.push(...p.armed);
      p.armed = [];
      p.block = 0;
      ev.push({ type: 'down', pid }, log(`${NAME[pid]} 戦闘不能`));
    }
  }

  gainBlock(target, amount, ev) {
    const o = target === 'enemy' ? this.enemy : this.players[target];
    if (amount <= 0 || o.hp <= 0) return;
    o.block += amount;
    ev.push({ type: 'block', target, amount, hp: o.hp, block: o.block });
  }

  heal(pid, amount, ev) {
    const p = this.players[pid];
    if (p.hp <= 0) return;
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + amount);
    ev.push({ type: 'heal', target: pid, amount: p.hp - before, hp: p.hp, block: p.block });
  }

  applyFx(pid, fx, ev) {
    if (!fx) return;
    const p1 = this.players.p1;
    if (fx.hits) this.attack(fx.hits, ev);
    if (fx.counter) {
      ev.push(log(`${NAME[pid]} 反撃！`));
      this.hitEnemy(fx.counter, ev);
    }
    if (fx.p1Bonus && this.alive('p1')) {
      p1.nextBonus += fx.p1Bonus;
      ev.push({ type: 'status', target: 'p1', text: `次の攻撃+${fx.p1Bonus}` });
    }
    if (fx.rapid) {
      p1.rapid += fx.rapid;
      ev.push({ type: 'status', target: 'p1', text: '速射' });
    }
    if (fx.selfCost) this.gainCost(pid, fx.selfCost, ev);
    if (fx.healAll) for (const t of this.alivePids()) this.heal(t, fx.healAll, ev);
    if (fx.guardAll) for (const t of this.alivePids()) this.gainBlock(t, fx.guardAll, ev);
    // 共有のコストには2人分ではなく costShared を1回だけ足す
    if (fx.costAll) {
      if (this.pool) this.gainCost(this.alivePids()[0], fx.costShared ?? fx.costAll, ev);
      else for (const t of this.alivePids()) this.gainCost(t, fx.costAll, ev);
    }
  }

  // ---------------- 敵の行動

  usableEnemySlots() {
    return this.enemy.cards.map((c, i) => (c.broken ? -1 : i)).filter((i) => i >= 0);
  }

  pickEnemySlot() {
    const slots = this.usableEnemySlots();
    return slots[Math.floor(this.rng() * slots.length)];
  }

  enemyDamage(card) {
    const own = (this.turnBased && !this.solo ? RULES.turn.dmg?.[card.id] : null) ?? card.dmg;
    return Math.max(0, own + this.enemy.strength + (this.turnBased ? this.turnRule('dmgBonus') : RULES.av.dmgBonus));
  }

  armedPids() { return this.alivePids().filter((pid) => this.players[pid].armed.length); }

  // 全員向けの盾（blockAll）が構えられているか
  sharedParry() { return this.armedPids().some((pid) => this.players[pid].armed.some((c) => c.blockAll)); }

  // バーに参加する人。全員向けの盾があるときは、パリィカードを出していない人も参加する
  parryPids() {
    if (this.sharedParry()) return this.alivePids();
    return this.armedPids();
  }

  // accs: { p1?: 0..1, p2?: 0..1 } バー中央への近さ。止めなかった場合は 0
  // 防御値は止めた本人の精度で決まり、中央で最大・端で最小。全員向けの盾は参加者それぞれの精度で配る
  resolveParry(accs) {
    const ev = [];
    const pids = this.parryPids();
    const acc = {};
    const success = {};
    for (const pid of pids) {
      acc[pid] = Math.max(0, Math.min(1, accs[pid] ?? 0));
      success[pid] = acc[pid] >= RULES.parry.successAcc;
      ev.push(log(`${NAME[pid]} パリィ ${grade(acc[pid])}`));
    }
    const blockFor = (card, pid) => Math.round(card.block[0] + (card.block[1] - card.block[0]) * acc[pid]);
    for (const pid of pids) {
      for (const card of this.players[pid].armed) {
        for (const t of card.blockAll ? pids : [pid]) this.gainBlock(t, blockFor(card, t), ev);
        if (success[pid]) this.applyFx(pid, card.success, ev);
      }
    }
    for (const pid of pids) {
      const p = this.players[pid];
      this.pile(pid).discard.push(...p.armed);
      p.armed = [];
    }
    this.checkOver(ev);
    return ev;
  }

  // 敵の攻撃は、まず陣が受ける（v0.38）。敵に近い陣（右）から順に届き、抵抗はその陣に届いた分を半分にし（1回の攻撃に1回だけ）、
  // 陣は体力のぶんだけ受け止めて、余りが次の陣へ進む。最後の余りがキャラへのダメージ
  // 戻り値 { rest, absorbed }。absorbed は陣が受け止めた合計
  jinGuard(dmg, ev) {
    let rest = dmg;
    let absorbed = 0;
    let halved = false;
    for (let i = this.jins.length - 1; i >= 0 && rest > 0; i--) {
      const j = this.jins[i];
      if (!j || j.hp <= 0) continue;
      // 半減は1回の攻撃につき1回だけ（最初に届いた抵抗つきの陣で効く）。陣ごとに何度も半減させると、
      // 3つの陣に抵抗を付けただけで 60 ダメージの攻撃も完全に防げてしまい、敵が勝てなくなった（ボットで確認）
      const half = !halved && j.buffs.some((id) => ENCHANT[id].half);
      if (half) {
        rest = Math.ceil(rest / 2);
        halved = true;
      }
      const take = Math.min(j.hp, rest);
      j.hp -= take;
      rest -= take;
      absorbed += take;
      ev.push({ type: 'jinHit', slot: i, amount: take, half, rest, broken: j.hp === 0, snap: this.jinSnap(i) });
      if (j.hp === 0) ev.push(log(`陣${i + 1}が壊れた`));
    }
    return { rest, absorbed };
  }

  resolveEnemyCard(slot) {
    const e = this.enemy;
    const card = e.cards[slot];
    const ev = [];
    if (card.dmg != null) {
      const dmg = this.enemyDamage(card);
      const { rest, absorbed } = this.jinGuard(dmg, ev);
      if (absorbed && rest === 0) {
        // 陣だけで完全に防いだら、敵が使ったカードに、陣が受け止めた分のダメージ
        ev.push({ type: 'guarded' }, log(`陣が完全に防いだ！ 「${card.name}」に${absorbed}`));
        card.hp = Math.max(0, card.hp - absorbed);
        ev.push({ type: 'cardHit', slot, amount: absorbed, hp: card.hp });
        if (card.hp === 0) {
          card.broken = true;
          ev.push({ type: 'broken', slot, card }, log(`「${card.name}」を破壊！`));
        }
      } else {
        for (const t of this.targetsOf(card.target)) this.hitPlayer(t, rest, ev);
      }
    }
    if (card.selfBlock) this.gainBlock('enemy', card.selfBlock, ev);
    if (card.strength) {
      e.strength += card.strength;
      ev.push({ type: 'status', target: 'enemy', text: `攻撃+${card.strength}` });
    }
    this.checkOver(ev);
    return ev;
  }

  targetsOf(target) {
    const alive = this.alivePids();
    if (target === 'all') return alive;
    if (target === 'random') return [alive[Math.floor(this.rng() * alive.length)]];
    if (alive.length < 2) return alive;
    const { p1, p2 } = this.players;
    return [p1.hp >= p2.hp ? 'p1' : 'p2'];
  }

  // 敵の行動の締め: 両者のコスト+1、行動値を戻す
  // ターン制では、このターンの敵の行動が残っていれば enemyPending のまま返す。終わったら次のターンでコストが戻る
  endEnemyAction() {
    const ev = [];
    if (this.over) return ev;
    if (this.turnBased) {
      this.enemyActsLeft--;
      if (this.enemyActsLeft > 0) return ev;
      const cost = this.turnCost(this.round + 1);
      for (const pid of this.alivePids()) this.players[pid].cost = cost;
      this.ended = { p1: false, p2: false };
      this.rerolled = { p1: false, p2: false };
      this.newHand();
      ev.push({ type: 'newTurn', cost });
    } else {
      for (const pid of this.alivePids()) this.gainCost(pid, RULES.costGain.enemy, ev);
      this.rerolled = { p1: false, p2: false };
    }
    // 取り消せるのは敵が次に行動するまで（v0.6 まではここで消しておらず、敵の行動をまたいで戻せていた）
    this.undoStack = [];
    this.round++;
    this.av = this.avMax;
    this.enemyPending = false;
    ev.push({ type: 'av', av: this.av }, { type: 'cost' }, { type: 'status', target: 'p1' }, { type: 'status', target: 'p2' });
    this.skipIfStuck(ev);
    return ev;
  }

  checkOver(ev) {
    if (this.over) return;
    const attacksLeft = this.enemy.cards.some((c) => c.kind === 'attack' && !c.broken);
    if (this.enemy.hp <= 0) [this.over, this.winBy] = ['win', 'hp'];
    else if (!attacksLeft) [this.over, this.winBy] = ['win', 'cards'];
    else if (!this.alivePids().length) this.over = 'lose';
    if (this.over) ev.push({ type: 'over', result: this.over, winBy: this.winBy });
  }
}
