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
    // v0.44: 二人モードのターン制は、コストが時間で回復し（atb）、撃った弾はその場で飛ぶ（instant）
    this.atb = this.turnBased && !this.solo && !!RULES.atb?.on;
    this.instant = this.turnBased && !this.solo && !!RULES.instantFire;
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
      // v0.41: 敵の状態（break = ブレイク、ignite = 引火、watch = 哨戒）と、退路妨害で次のターンは攻撃カードだけ使う
      st: {}, forceAttack: false,
      cards: ENEMY.lineup.map((id) => makeEnemyCard(id, this.turnBased ? this.turnRule('cardHpBonus') : RULES.av.cardHpBonus)),
    };
    this.avMax = RULES.actionValue;
    this.av = this.avMax;
    this.enemyPending = false; // 行動値が0になった（ターン制では2人ともターン終了した）ので、敵の行動待ち
    this.players = { p1: this.makePlayer('p1'), p2: this.makePlayer('p2') };
    // 一人モード（行動値制）はコストを2人で共有する（v0.31）。players の cost は共有の pool を指す
    this.pool = this.solo && !this.turnBased && RULES.soloCost.shared ? { cost: RULES.soloCost.start } : null;
    this.linkPool();
    if (this.turnBased) for (const pid of PIDS) this.players[pid].cost = this.turnCost(1, pid);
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
    // v0.41: ライターを使ったターンか（雑多投擲が強くなる）／このターンに出た追加攻撃（険路に尽きるでもう一度出す）
    this.lit = false;
    this.turnExtras = [];
    // 墓守の枷: ターン開始時に山札から選ぶ人（'p1'）。選び終わるまで操作できない
    this.pendingPick = null;
    this.undoStack = [];
  }

  makePlayer(pid) {
    const p = {
      id: pid, hp: RULES.playerMaxHp, maxHp: RULES.playerMaxHp, block: 0, cost: RULES.startCost,
      armed: [], nextBonus: 0,
      // v0.41（ルスカー）: st = 続く状態（突破・臨戦・集中・遺志・瓦解・衝動・狂宴）、next = 次に撃つときに乗るもの、
      // turn = このターンだけのもの（無限弾倉・乱れ打ち・加速・変速 など）、freeShots = 撃つコストが0の残り発数、hunt = 徹底した狩りの枚数
      st: {}, next: {}, turn: {}, freeShots: 0, hunt: 0, keeper: false,
      // v0.44: 時間でのコスト回復の進み（1 で コスト+1）
      regen: 0,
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
  turnCost(round, pid = 'p2') {
    // v0.44: 時間で回復するときは、ターン開始時に満タン
    if (this.atb) return RULES.atb[pid].max;
    const t = { ...RULES.turn, ...(this.solo ? {} : RULES.turn.byPid?.[pid]) };
    const c = t.cost + (round - 1) * t.costStep;
    return t.costMax ? Math.min(t.costMax, c) : c;
  }

  // ターン制のターン開始: 残った手札を捨て、全部の枠を引き直す（天賦構築・墓守の枷で増えた枠は戻す）
  newHand() {
    for (const hid of this.handIds()) {
      const h = this.holder(hid);
      for (const c of h.hand) if (c) this.toDiscard(c);
      h.hand = Array.from({ length: this.handSize }, (_, i) => this.draw(this.drawPile(hid, i)));
    }
  }

  // 捨て札へ。持ち主の捨て札に行く（天賦構築の複製は holder の捨て札）。倦怠は捨て札に行くたびに1枚増える
  // played: 使って捨て札へ行くとき。廃棄のカードは使うと消える
  toDiscard(card, played = false, ev = null) {
    if (played && card.exhaust) {
      ev?.push(log(`「${card.name}」を廃棄`));
      return;
    }
    const pile = this.pile(card.holder ?? card.owner);
    pile.discard.push(card);
    if (card.id === 'weary') {
      pile.discard.push(makeCard('weary'));
      ev?.push(log('倦怠が増えた'));
    }
  }

  // 手札に1枚足す（天賦構築・墓守の枷）。空いた枠があればそこへ、なければ RULES.ruskar.extraSlots 枚まで枠を増やす
  addToHand(hid, card) {
    const h = this.holder(hid);
    const i = h.hand.indexOf(null);
    if (i >= 0) h.hand[i] = card;
    else if (h.hand.length < this.handSize + RULES.ruskar.extraSlots) h.hand.push(card);
    else return false;
    return true;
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
  // v0.41: 弾丸は乱れ打ち（このターン0）・私怨、決行（残り発数だけ0）で0になる
  fireCost(pid) {
    if (pid !== 'p1') return CARDS.arcana.fireCost;
    const p = this.players.p1;
    return p.turn.spray || p.freeShots > 0 ? 0 : RULES.bullet.fireCost;
  }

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
    let v = RULES.bullet.dmg * (crit ? RULES.crit.dmgMul : 1);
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
    // 弾倉・魔法陣に入れるカードは、そのカードの持ち主の弾倉・魔法陣を見る（天賦構築でルスカーがラティシアのカードを使うことがある）
    const stock = this.players[card.owner].stock;
    if ((card.type === 'load' || card.type === 'arcana' || card.type === 'bullet') && stock.length >= RULES.stockMax) return 'full';
    if (card.need === 'empty' && this.players.p1.stock.length) return 'notEmpty';
    if (card.need === 'urge' && !this.players.p1.st.urge) return 'noUrge';
    // v0.42: 乱れ打ち（撃つコスト0）と無限弾倉（弾倉が減らない）がそろうと、30 秒クリックし続けるだけ撃ててしまうので、
    // 同じターンには片方しか使えない（ユーザー指定の暫定。正式な裁定はチームで相談）
    const tn = this.players.p1.turn;
    if ((card.act === 'spray' && tn.infinite) || (card.act === 'infinite' && tn.spray)) return 'exclusive';
    if (card.need === 'partnerHand' && !this.players.p2.hand.some(Boolean)) return 'noCard';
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
    // 天賦構築・墓守の枷で増えた枠（handSize より右）は、使ったら枠ごと消す
    if (slot >= this.handSize) h.hand.splice(slot, 1);
    else h.hand[slot] = refill ? this.draw(this.drawPile(hid, slot)) : null;
    const ev = [log(`${NAME[pid]}「${card.name}」`)];
    this.resolveCard(pid, card, ev, target, hid);
    if (!card.free) this.afterAction(pid, ev);
    this.checkOver(ev);
    this.skipIfStuck(ev);
    ev.push({ type: 'cost' });
    return { card, events: ev };
  }

  resolveCard(pid, card, ev, target, hid = pid) {
    const p = this.players[pid];
    // 弾倉・魔法陣はカードの持ち主のもの（天賦構築の複製でも、アルカナはラティシアの魔法陣に入る）
    const sp = card.owner;
    const sk = this.players[sp];
    switch (card.type) {
      // 手札のアルカナは 0 コストで魔法陣に入る（v0.35〜）
      case 'bullet':
      case 'arcana':
        sk.stock.push({ card });
        ev.push({ type: 'stock', pid: sp, add: 1 }, log(sp === 'p1' ? '弾丸を装填' : 'アルカナを充填'));
        return;
      case 'load': {
        // v0.41: 再型はカードそのものが弾倉に入って弾丸になる。撃つと再型に戻って捨て札へ
        if (sp === 'p1') {
          sk.stock.push({ card });
          ev.push({ type: 'stock', pid: sp, add: 1 }, log('再型を装填'));
          return;
        }
        const n = Math.min(card.load, RULES.stockMax - sk.stock.length);
        for (let i = 0; i < n; i++) sk.stock.push({ card: makeCard('arcana') });
        ev.push({ type: 'stock', pid: sp, add: n });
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
        if (card.act) this.ruskarAct(card, ev, hid);
    }
    // よみがえる記憶は、使うと倦怠になって捨て札へ
    if (card.act === 'memory') this.pile('p1').discard.push(makeCard('weary'));
    else this.toDiscard(card, true, ev);
  }

  // ---------------- ルスカーのカード（v0.41、資料「ルスカーカード一覧初稿」）

  ruskarAct(card, ev, hid) {
    const p1 = this.players.p1;
    const e = this.enemy;
    const add = (o, k, n) => { o[k] = (o[k] ?? 0) + n; };
    const status = (target, text) => ev.push({ type: 'status', target, text });
    switch (card.act) {
      case 'rapid': add(p1.next, 'rapid', 1); return status('p1', '速射');
      case 'trick': p1.next.trick = true; return status('p1', 'トリックリロード');
      case 'marker': add(p1.st, 'breach', 5); return status('p1', '突破+5');
      case 'close': add(p1.st, 'close', 1); return status('p1', '臨戦+1');
      case 'pale':
        p1.next.pale = true;
        this.pile('p1').deck.push(makeCard('weary'));
        ev.push(log('山札に倦怠を1枚'));
        return status('p1', 'ペイルオーバー');
      case 'infinite': p1.turn.infinite = true; return status('p1', '無限弾倉');
      case 'sync': p1.turn.sync = true; return status('p1', '周波連動');
      case 'accel': p1.turn.accel = true; return status('p1', '加速する衝動');
      case 'hunt': p1.hunt++; return status('p1', '徹底した狩り');
      case 'breath': p1.st.focus = 1; return status('p1', '集中');
      case 'sight':
        // 何秒後かは画面側（main.js）が数える
        ev.push({ type: 'sight' });
        return status('p1', `${RULES.ruskar.sightDelayMs / 1000}秒後に集中`);
      case 'spray': p1.turn.spray = true; return status('p1', '撃つコスト0');
      case 'grave': add(p1.st, 'will', 1); return status('p1', '遺志+1');
      case 'breakout': add(p1.st, 'crumble', 1); return status('p1', '瓦解+1');
      case 'ranjou': add(p1.st, 'crumble', 3); p1.turn.ranjou = true; return status('p1', '瓦解+3');
      case 'comeback': p1.next.comeback = true; return status('p1', '挽回の一手');
      case 'keeper': p1.keeper = true; return status('p1', '墓守の枷');
      case 'steep': {
        p1.next.replay = true;
        for (let i = 0; i < 3; i++) this.pile('p1').discard.push(makeCard('weary'));
        ev.push(log('捨て札に倦怠を3枚'));
        return status('p1', '険路に尽きる');
      }
      case 'flash': add(e.st, 'break', 1); return status('enemy', 'ブレイク+1');
      case 'afterimage': add(e.st, 'break', 1); add(e.st, 'watch', 1); return status('enemy', 'ブレイク+1 哨戒+1');
      case 'cutoff': e.forceAttack = true; return status('enemy', '退路妨害');
      case 'rough':
        p1.turn.noFire = true;
        for (let i = 0; i < 4; i++) this.extraHit(3, ev, { close: p1.st.close > 0 });
        return status('p1', 'このターン撃てない');
      case 'junk':
        if (this.lit) {
          this.extraHit(5, ev, { close: p1.st.close > 0 });
          add(e.st, 'ignite', 3);
          return status('enemy', '引火+3');
        }
        return this.extraHit(2, ev, { close: p1.st.close > 0 });
      case 'laugh': {
        let n = 0;
        for (const pile of [this.pile('p1'), this.players.p2]) {
          for (const key of ['deck', 'discard']) {
            const before = pile[key].length;
            pile[key] = pile[key].filter((c) => c.id !== 'weary');
            n += before - pile[key].length;
          }
        }
        // 手札の倦怠も消して、その枠に引き直す
        for (const x of this.handIds()) {
          const h = this.holder(x);
          h.hand = h.hand.map((c, i) => {
            if (c?.id !== 'weary') return c;
            n++;
            return i < this.handSize ? this.draw(this.drawPile(x, i)) : null;
          }).filter((c, i) => c || i < this.handSize);
        }
        if (n) add(p1.st, 'urge', n);
        ev.push(log(`倦怠を${n}枚廃棄`));
        return status('p1', n ? `衝動+${n}` : '倦怠なし');
      }
      case 'grudge': {
        const n = p1.st.urge ?? 0;
        p1.st.urge = 0;
        p1.freeShots += n;
        p1.turn.grudge = true;
        return status('p1', `${n}発コスト0・追加7`);
      }
      case 'notBless': {
        const n = p1.st.will ?? 0;
        p1.st.will = 0;
        if (n) add(p1.st, 'urge', n * 5);
        return status('p1', n ? `衝動+${n * 5}` : '遺志なし');
      }
      case 'memory': add(p1.st, 'feast', 3); return status('p1', '狂宴+3');
      case 'gift': {
        const cands = this.players.p2.hand.filter(Boolean);
        const src = cands[Math.floor(this.rng() * cands.length)];
        const copy = { ...makeCard(src.id), exhaust: true, holder: 'p1' };
        if (this.addToHand(hid, copy)) {
          ev.push(log(`「${src.name}」を複製`), { type: 'handAdd', hid });
        }
        return status('p1', `「${src.name}」を複製`);
      }
      default:
    }
  }

  // 瓦解: 敵が防御値を持っている間、ルスカーの攻撃 +2×瓦解
  crumbleBonus() {
    return this.enemy.block > 0 ? (this.players.p1.st.crumble ?? 0) * RULES.ruskar.crumbleAdd : 0;
  }

  // 追加攻撃。mods.close = 臨戦（+2）、mods.breach = クリティカルした弾の突破（+10%×突破）
  // record: このターンの追加攻撃として残す（険路に尽きるでもう一度出す）。もう一度出した分は残さない
  extraHit(base, ev, mods = {}, record = true) {
    const R = RULES.ruskar;
    let v = base + (mods.close ? R.closeAdd : 0) + this.crumbleBonus();
    if (mods.breach) v = Math.floor(v * (1 + R.breachPct * mods.breach));
    if (record) this.turnExtras.push({ base, mods });
    this.hitEnemy(v, ev, { extra: true });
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
    let crit = false;
    if (pid === 'p1') {
      if (p.turn.noFire) return { error: 'noFire' };
      // 撃った弾は取り消せない（弱点のタイミングを外したら戻してやり直す、ができてしまうため）。それより前の行動も戻せなくなる
      this.undoStack = [];
      p.cost -= cost;
      if (!p.turn.spray && p.freeShots > 0) p.freeShots--;
      crit = this.reserveShots(opt, ev);
      // v0.44: 弱点を撃ち抜くとコストが戻る（時間で回復するとき）
      if (crit && this.atb && RULES.atb.weakRefund) this.gainCost('p1', RULES.atb.weakRefund, ev);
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
      // 周波連動: ラティシアが陣を張る・直すたびに、弾倉の次弾の複製を撃つ予約をする（弾倉は減らない）
      const p1 = this.players.p1;
      if (p1.turn.sync && p1.stock.length && this.alive('p1')) {
        const ghost = this.shotEntry(p1.stock.at(-1), { ghost: true });
        if (this.instant) {
          ev.push(log('周波連動！ 次弾の複製を撃つ'));
          this.fireNow([ghost], ev);
        } else {
          this.volley.push(ghost);
          ev.push({ type: 'reserve', crit: false, n: this.volley.length, list: this.volley.map((v) => v.crit) }, log('周波連動！ 次弾の複製を撃つ'));
        }
      }
    }
    this.afterAction(pid, ev);
    this.checkOver(ev);
    this.skipIfStuck(ev);
    ev.push({ type: 'cost' });
    return { events: ev, crit };
  }

  // 予約する1発。ghost は複製（撃つと消える）。mods は飛ぶときに効くもの
  shotEntry(st, { crit = false, ghost = false, mods = {} } = {}) {
    return { card: st.card, ghost: ghost || !!st.ghost, crit, ...mods };
  }

  // ルスカーが1回撃つ（予約）。「次に撃つとき」の効果をここで乗せて消す。戻り値は、この弾がクリティカルになったか
  // 速射 = 2発、ペイルオーバー = 弾倉の全弾（クリティカルは共有）、無限弾倉 = 弾倉を減らさず複製を撃つ
  // トリックリロード = 撃った弾の複製を弾倉の一番上へ、変速 = 撃ったあとに +1、その数だけ複製を一緒に撃つ（RULES.ruskar.shiftMax まで）
  reserveShots(opt, ev) {
    const p = this.players.p1;
    const R = RULES.ruskar;
    const nx = p.next;
    // 臨戦: クリティカルしない（弱点を撃ち抜いても普通の弾）
    const close = (p.st.close ?? 0) > 0;
    const crit = !!opt.crit && !close;
    const at = opt.at ?? null;
    // 弾倉から取る数は先に決める（取りながら弾倉の数を見ると、ペイルオーバーで半分しか撃てなかった）
    const n = Math.min(nx.pale ? p.stock.length : nx.rapid ? 2 : 1, p.stock.length);
    const taken = [];
    for (let i = 0; i < n; i++) {
      if (p.turn.infinite) taken.push({ ...p.stock[p.stock.length - 1 - i], ghost: true });
      else taken.push(p.stock.pop());
    }
    if (p.turn.infinite && taken.length) ev.push(log('無限弾倉：弾倉は減らない'));
    // 1回撃つごとに乗るもの（挽回の一手・険路に尽きる）は最初の1発に、ペイルオーバーなら全弾に乗せる
    const perUse = nx.comeback ? [3, 3] : [];
    const mods = { close, breach: crit ? p.st.breach ?? 0 : 0, at };
    const entries = taken.map((st, i) => this.shotEntry(st, {
      crit,
      mods: { ...mods, extras: i === 0 || nx.pale ? perUse : [], replay: i === 0 && !!nx.replay, rapid: i > 0 && !nx.pale },
    }));
    if (nx.trick && taken.length && p.stock.length < RULES.stockMax) {
      p.stock.push({ card: taken[0].card, ghost: true });
      ev.push(log('トリックリロード：複製を弾倉へ'), { type: 'stock', pid: 'p1', add: 1 });
    }
    // 変速: 撃ったあとに +1。複製は弾倉を減らさず、複製で撃った分では増えない
    if (p.turn.accel) {
      const shift = p.turn.shift ?? 0;
      for (let i = 0; i < shift && taken.length; i++) entries.push(this.shotEntry(taken[0], { crit, ghost: true, mods: { ...mods, extras: [], shift: true } }));
      p.turn.shift = Math.min(R.shiftMax, shift + 1);
      if (shift) ev.push(log(`変速：複製を${shift}発`));
    }
    if (!this.instant) this.volley.push(...entries);
    if (nx.rapid) nx.rapid--;
    for (const k of ['pale', 'trick', 'comeback', 'replay']) delete nx[k];
    if (close) p.st.close--;
    if (p.st.focus) p.st.focus = 0;
    if (this.instant) {
      // v0.44: 撃った瞬間に飛ぶ。陣の加護はこの時点の陣から受ける
      ev.push({ type: 'status', target: 'p1' }, log(crit ? 'ルスカー 弱点を撃ち抜いた！' : 'ルスカー 弾丸を撃った'));
      this.fireNow(entries, ev);
      return crit;
    }
    ev.push({ type: 'status', target: 'p1' }, { type: 'reserve', crit, n: this.volley.length, list: this.volley.map((v) => v.crit) },
      log(crit ? 'ルスカー 弱点を撃ち抜いた！（発射待ち）' : 'ルスカー 弾丸を撃った（発射待ち）'));
    return crit;
  }

  // v0.44: 撃った弾をその場で飛ばす。敵が倒れたら残りは撃たずに捨て札へ
  fireNow(shots, ev) {
    for (const s of shots) {
      if (this.enemy.hp <= 0) {
        if (!s.ghost) this.toDiscard(s.card);
        continue;
      }
      if (s.rapid) ev.push(log('速射！'));
      this.fireBullet(s, ev);
    }
  }

  // 予約した1発が飛ぶ。本体（陣の加護・クリティカル・瓦解・衝動・アイテム）→ 引火 → 追加攻撃（徹底した狩り・私怨・挽回）→ 険路に尽きる
  fireBullet(s, ev) {
    const p1 = this.players.p1;
    const e = this.enemy;
    const card = s.card;
    // v0.45: 変速の複製は素の弾（陣の加護・クリティカル・追加攻撃・引火・衝動を受けない）。
    // v0.44 で1ターンに撃てる回数が増え、複製が全部の強化を受けると加速する衝動だけで1ターンのダメージが約3倍になったため
    if (s.shift) {
      ev.push({ type: 'shot', card, crit: false, steps: [], at: s.at, base: RULES.bullet.dmg });
      this.hitEnemy(RULES.bullet.dmg, ev, { crit: false });
      return;
    }
    const { dmg: body, steps } = this.shotDamage(card, s.crit);
    // v0.44: 弱点以外の弾は本体のダメージに plainMul を掛ける（1 なら今のまま）
    const plainMul = s.crit ? 1 : RULES.bullet.plainMul ?? 1;
    const dmg = plainMul === 1 ? body : Math.round(body * plainMul);
    ev.push({ type: 'shot', card, crit: s.crit, steps, at: s.at, base: RULES.bullet.dmg * (s.crit ? RULES.crit.dmgMul : 1) });
    const urge = p1.st.urge ?? 0;
    this.hitEnemy(dmg + this.crumbleBonus() + urge + p1.nextBonus, ev, { crit: s.crit });
    if (p1.nextBonus || urge) {
      p1.nextBonus = 0;
      p1.st.urge = 0;
      ev.push({ type: 'status', target: 'p1' });
    }
    if ((e.st.ignite ?? 0) > 0 && e.hp > 0) {
      e.st.ignite--;
      e.hp = Math.max(0, e.hp - RULES.ruskar.igniteDmg);
      ev.push({ type: 'damage', target: 'enemy', amount: RULES.ruskar.igniteDmg, blocked: 0, hp: e.hp, block: e.block, dot: true }, { type: 'status', target: 'enemy' }, log('引火！'));
    }
    const mods = { close: s.close, breach: s.crit ? s.breach : 0 };
    const extras = [...Array(p1.hunt).fill(3), ...(p1.turn.grudge ? [7] : []), ...(s.extras ?? [])];
    for (const b of extras) this.extraHit(b, ev, mods);
    if (s.replay) {
      const again = [...this.turnExtras];
      ev.push(log(`険路に尽きる：追加攻撃を${again.length}回もう一度`));
      for (const x of again) this.extraHit(x.base, ev, x.mods, false);
    }
    // 再型は捨て札へ（撃つと再型に戻る）。複製は消える
    if (!s.ghost) this.toDiscard(card, false);
  }

  // 攻撃フェーズ（v0.39）: 予約した弾を順に撃つ。敵が倒れたら残りは撃たずに捨て札へ
  fireVolley(ev) {
    const shots = this.volley;
    this.volley = [];
    if (!shots.length) return;
    ev.push({ type: 'volley', n: shots.length });
    for (const s of shots) {
      if (this.enemy.hp <= 0) {
        if (!s.ghost) this.toDiscard(s.card);
        continue;
      }
      if (s.rapid) ev.push(log('速射！'));
      this.fireBullet(s, ev);
    }
    // 最後の弾の数字が消えるまで待ってから敵の行動へ（演出用）
    ev.push({ type: 'volleyEnd' });
    this.checkOver(ev);
  }

  // 2人ともターン終了した（か時間切れ）: 攻撃フェーズで予約した弾を撃ってから、敵の行動へ
  startEnemyTurn(ev) {
    this.fireVolley(ev);
    if (this.over) return;
    // 加速する衝動: ターン終了後、山札に倦怠を1枚
    if (this.players.p1.turn.accel) {
      this.pile('p1').deck.push(makeCard('weary'));
      ev.push(log('加速する衝動：山札に倦怠を1枚'));
    }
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
    for (const c of h.hand) if (c) this.toDiscard(c);
    h.hand = h.hand.slice(0, this.handSize).map(() => null);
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
    // v0.44: 二人モードで時間回復のときは取り消しなし（RULES.atb.undo）
    if (this.atb && !RULES.atb.undo) return;
    const { round, avMax, av, enemy, players, shared, items, ended, rerolled, pool, lastActor, jins, volley, lit, turnExtras } = this;
    this.undoStack.push({ who: this.solo ? 'solo' : who, state: structuredClone({ round, avMax, av, enemy, players, shared, items, ended, rerolled, pool, lastActor, jins, volley, lit, turnExtras }) });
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
    if (this.atb && !RULES.atb.undo) return false;
    return this.canRewind(who) && this.undoStack.at(-1)?.who === who;
  }

  undo(who) {
    if (!this.canRewind(who)) return null;
    if (this.atb && !RULES.atb.undo) return { error: 'noUndo' };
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
  costCap(pid) {
    if (this.atb && pid) return RULES.atb[pid].max;
    if (this.pool) return RULES.soloCost.max;
    return !this.turnBased && RULES.costMax ? RULES.costMax : Infinity;
  }

  gainCost(pid, amount, ev) {
    const p = this.players[pid];
    const max = this.costCap(pid);
    const gained = Math.max(0, Math.min(amount, max - p.cost));
    p.cost += gained;
    if (gained) ev.push({ type: 'costGain', pid, amount: gained });
  }

  // v0.44: 時間でのコスト回復。味方の番の間、毎フレーム呼ぶ。focus = ルスカーが集中中（回復が速い）
  // 満タンの間は溜めない（溜め置きできない）。コストの整数が変わったら true
  tickCost(dt, focus = false) {
    if (!this.atb || this.over || this.enemyPending) return false;
    let changed = false;
    for (const pid of this.alivePids()) {
      const p = this.players[pid];
      const a = RULES.atb[pid];
      if (p.cost >= a.max) {
        p.regen = 0;
        continue;
      }
      const ms = pid === 'p1' && focus ? RULES.atb.focusMs : a.ms;
      p.regen += dt / ms;
      while (p.regen >= 1 && p.cost < a.max) {
        p.regen -= 1;
        p.cost += 1;
        changed = true;
      }
      if (p.cost >= a.max) p.regen = 0;
    }
    return changed;
  }

  // v0.44: 次の 1 回復までの進み（0..1）。表示用
  regenFrac(pid) {
    const p = this.players[pid];
    if (!this.atb || p.cost >= RULES.atb[pid].max) return 0;
    return Math.min(1, p.regen);
  }

  // ---------------- 効果

  // ルスカーの攻撃カード（急襲）。瓦解は毎ヒット、衝動・アイテムの「次の攻撃」は最初のヒットに乗る
  attack(hits, ev) {
    const p1 = this.players.p1;
    const first = p1.nextBonus + (p1.st.urge ?? 0);
    hits.forEach((base, i) => this.hitEnemy(base + this.crumbleBonus() + (i === 0 ? first : 0), ev));
    if (first) {
      p1.nextBonus = 0;
      p1.st.urge = 0;
      ev.push({ type: 'status', target: 'p1' });
    }
  }

  hitEnemy(amount, ev, { dot = false, crit = false, extra = false } = {}) {
    const e = this.enemy;
    if (e.hp <= 0) return;
    let dmg = amount;
    const blocked = Math.min(e.block, dmg);
    e.block -= blocked;
    dmg -= blocked;
    e.hp = Math.max(0, e.hp - dmg);
    ev.push({ type: 'damage', target: 'enemy', amount: dmg, blocked, hp: e.hp, block: e.block, dot: dot || extra, crit });
    // 濫状思考: このターンに敵の防御値を 0 にしたら、敵に哨戒+3（1ターンに1回）
    const p1 = this.players.p1;
    if (blocked && e.block === 0 && p1.turn.ranjou && !p1.turn.ranjouDone) {
      p1.turn.ranjouDone = true;
      e.st.watch = (e.st.watch ?? 0) + 3;
      ev.push({ type: 'status', target: 'enemy', text: '哨戒+3' }, log('防御を崩した！ 敵に哨戒+3'));
    }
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
      for (const c of p.armed) this.toDiscard(c, true);
      p.armed = [];
      p.block = 0;
      ev.push({ type: 'down', pid }, log(`${NAME[pid]} 戦闘不能`));
    }
  }

  gainBlock(target, amount, ev) {
    const o = target === 'enemy' ? this.enemy : this.players[target];
    // ブレイク: 敵が得る防御値が 1 につき −10%（切り捨て）
    if (target === 'enemy' && o.st.break) amount = Math.floor(amount * Math.max(0, 1 - RULES.ruskar.breakPct * o.st.break));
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
    if (fx.lighter) {
      this.lit = true;
      ev.push({ type: 'status', target: 'p1', text: '着火中' });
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
    let slots = this.usableEnemySlots();
    // 退路妨害: このターンは攻撃カードだけ（残っていなければ普通に選ぶ）
    const atk = slots.filter((i) => this.enemy.cards[i].kind === 'attack');
    if (this.enemy.forceAttack && atk.length) slots = atk;
    return slots[Math.floor(this.rng() * slots.length)];
  }

  enemyDamage(card) {
    const own = (this.turnBased && !this.solo ? RULES.turn.dmg?.[card.id] : null) ?? card.dmg;
    // 哨戒: 次の攻撃が −1×哨戒（攻撃したときに全部消える）
    return Math.max(0, own + this.enemy.strength + (this.turnBased ? this.turnRule('dmgBonus') : RULES.av.dmgBonus) - (this.enemy.st.watch ?? 0));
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
      for (const c of p.armed) this.toDiscard(c, true);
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
      if (e.st.watch) {
        e.st.watch = 0;
        ev.push({ type: 'status', target: 'enemy' });
      }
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
      const costs = {};
      for (const pid of this.alivePids()) {
        this.players[pid].cost = costs[pid] = this.turnCost(this.round + 1, pid);
        this.players[pid].regen = 0;
      }
      this.ended = { p1: false, p2: false };
      this.rerolled = { p1: false, p2: false };
      this.newHand();
      this.newTurnEffects(ev);
      ev.push({ type: 'newTurn', cost: Math.max(...Object.values(costs), 0), costs });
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

  // ターン開始時（v0.41）: 1ターンで1減る状態（突破・瓦解・ブレイク）、このターンだけのものを戻す、狂宴で衝動、墓守の枷
  newTurnEffects(ev) {
    const p1 = this.players.p1;
    const e = this.enemy;
    for (const [o, k] of [[p1.st, 'breach'], [p1.st, 'crumble'], [e.st, 'break']]) if (o[k] > 0) o[k]--;
    p1.turn = {};
    this.lit = false;
    this.turnExtras = [];
    e.forceAttack = false;
    if (p1.st.feast && this.alive('p1')) {
      p1.st.urge = (p1.st.urge ?? 0) + p1.st.feast;
      ev.push({ type: 'status', target: 'p1', text: `狂宴 衝動+${p1.st.feast}` });
    }
    if (p1.keeper) {
      p1.keeper = false;
      if (this.alive('p1')) this.pendingPick = 'p1';
    }
    ev.push({ type: 'status', target: 'p1' }, { type: 'status', target: 'enemy' });
  }

  // 墓守の枷: 選べる山札（空なら捨て札を混ぜて山札にする）
  pickList() {
    const pile = this.pile('p1');
    if (!pile.deck.length) {
      pile.deck = pile.discard;
      pile.discard = [];
    }
    return pile.deck;
  }

  // 山札の i 番目を手札に加える。i が null なら選ばずに閉じる
  pickFromDeck(i) {
    const deck = this.pickList();
    this.pendingPick = null;
    const ev = [];
    const card = i == null ? null : deck[i];
    if (card && this.addToHand('p1', card)) {
      deck.splice(i, 1);
      ev.push(log(`墓守の枷：「${card.name}」を手札へ`), { type: 'handAdd', hid: 'p1' });
    }
    ev.push({ type: 'cost' });
    return { events: ev };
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
