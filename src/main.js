// 入力と進行。ルールは game.js、見た目は view.js
import { Game } from './game.js';
import { RULES } from './data.js';
import { View } from './view.js';

const KEYMAP = {
  KeyA: ['p1', 'left'],
  KeyD: ['p1', 'right'],
  Space: ['p1', 'use'],
  KeyS: ['p1', 'reroll'],
  ShiftLeft: ['p1', 'undo'],
  KeyE: ['p1', 'end'],
  ArrowLeft: ['p2', 'left'],
  ArrowRight: ['p2', 'right'],
  Enter: ['p2', 'use'],
  NumpadEnter: ['p2', 'use'],
  ArrowUp: ['p2', 'stock'],
  ArrowDown: ['p2', 'reroll'],
  Backspace: ['p2', 'undo'],
  Slash: ['p2', 'end'],
  NumpadDivide: ['p2', 'end'],
  Digit1: ['item', 'item', 0],
  Digit2: ['item', 'item', 1],
  Digit3: ['item', 'item', 2],
};
// 一人モードの戦闘中。手札は 'solo'、弾丸（W）とアルカナ（E）はキャラを直接指す
const SOLO_KEYMAP = {
  KeyA: ['solo', 'left'],
  KeyD: ['solo', 'right'],
  ArrowLeft: ['solo', 'left'],
  ArrowRight: ['solo', 'right'],
  Space: ['solo', 'use'],
  Enter: ['solo', 'use'],
  NumpadEnter: ['solo', 'use'],
  KeyW: ['p1', 'stock'],
  ArrowUp: ['p1', 'stock'],
  KeyE: ['p2', 'stock'],
  KeyS: ['solo', 'reroll'],
  ArrowDown: ['solo', 'reroll'],
  ShiftLeft: ['solo', 'undo'],
  ShiftRight: ['solo', 'undo'],
  Backspace: ['solo', 'undo'],
  KeyQ: ['solo', 'end'],
  Digit1: ['solo', 'item', 0],
  Digit2: ['solo', 'item', 1],
  Digit3: ['solo', 'item', 2],
};

const view = new View(document.getElementById('app'));
await view.init();
document.getElementById('boot')?.remove();

const cursor = { p1: 0, p2: 0, solo: 0 };
const startReady = { p1: false, p2: false };
// title / intro / player / ask / enemy / parry / ending / result
let mode = 'title';
// v0.35（2026-11-06 会議）: マルチを優先し、一人モードの更新は v0.34 で止める。?solo は v0.34 の一人モードへ送る
// 一人モードのコードは残しているが、v0.35 のルール変更（弾丸・アルカナ・加護）は一人モードでは調整していない
const params = new URLSearchParams(location.search);
if (params.has('solo') && !params.has('debug')) {
  const root = location.pathname.replace(/[^/]*$/, '').replace(/v\d+\.\d+\/$/, '');
  location.replace(`${root}v0.34/${location.search}`);
}
let playMode = params.has('solo') ? 'solo' : 'duo';
// 一人モードの山札の分け方。?deck=mixed / ?deck=split で指定でき、タイトルでも W / S で切り替えられる
let soloDeck = ['mixed', 'split'].includes(params.get('deck')) ? params.get('deck') : RULES.soloDeck;
// 一人モードの進行は行動値制（v0.27 で確定）。比較用に ?progress=turn を付けるとターン制で動く
let soloProgress = ['turn', 'av'].includes(params.get('progress')) ? params.get('progress') : RULES.soloProgress;
const newGame = () => new Game(Math.random, playMode, { soloDeck, soloProgress });
let game = newGame();
// 「出せるカードがなくなりました」の選択（0 = はい＝引き直す、1 = いいえ＝敵の行動へ）
let askSel = 0;
// 行動値制で、最後に掛け合いを出した敵のカードの種類
let lastBanterKind = null;

// ---- v0.38（資料「戦闘システムまとめ」）: 1ターン 30 秒・弱点・陣のマス選び。二人モード（ターン制）だけ
// clock: ターンの残り時間（味方の番の間だけ減る。敵の行動中・パリィ中・ヘルプを開いている間は止まる）
const clock = { left: 0 };
// weak: 敵の弱点。idle（出ていない）→ cue（予兆。RULES.weak.cueMs が 0 なら飛ばす）→ show（見えている）→ grace（消えた直後。まだクリティカルになる）→ idle
// t はその状態の残り時間、pos は敵のどこに出すか（-1..1）。times はこのターンに弱点が出る時刻（ターン開始からの ms）、next は次に出す番
// v0.39: 1ターンに RULES.weak.perTurn 回だけ、30 秒全体にばらけて出る。マウスの照準を合わせてクリックするとクリティカル
const weak = { state: 'idle', t: 0, pos: { x: 0, y: 0 }, times: [], next: 0 };
// aim: ラティシアがマスを選んでいる間 { kind: 'arcana'（陣を張る）| 'bless'（加護を付ける）, slot, handSlot, id }
let aim = null;
const timed = () => game.turnBased && !game.solo;

function setAim(a) {
  aim = a;
  view.setAim(a);
}

function beginTurn() {
  const w = RULES.weak;
  clock.left = RULES.turn.timeLimitMs;
  // 30 秒の頭と終わりを除いた時間を perTurn 等分し、区間ごとにランダムな時刻を1つ
  const span = (RULES.turn.timeLimitMs - w.leadMs - w.tailMs) / w.perTurn;
  weak.times = Array.from({ length: w.perTurn }, (_, i) => w.leadMs + span * i + Math.random() * Math.max(0, span - w.showMs - w.graceMs));
  weak.next = 0;
  weak.state = 'idle';
  weak.t = 0;
  setAim(null);
}

// 弱点の状態を進める。elapsed はターン開始からの経過 ms
function tickWeak(dt, elapsed) {
  const w = RULES.weak;
  if (weak.state === 'idle') {
    const at = weak.times[weak.next];
    if (at != null && elapsed >= at - w.cueMs) {
      weak.next++;
      weak.pos = { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1 };
      weak.state = w.cueMs > 0 ? 'cue' : 'show';
      weak.t = w.cueMs > 0 ? w.cueMs : w.showMs;
    }
  } else {
    weak.t -= dt;
    while (weak.state !== 'idle' && weak.t <= 0) {
      if (weak.state === 'cue') {
        weak.state = 'show';
        weak.t += w.showMs;
      } else if (weak.state === 'show') {
        weak.state = 'grace';
        weak.t += w.graceMs;
      } else {
        weak.state = 'idle';
      }
    }
  }
  const dur = { cue: w.cueMs, show: w.showMs }[weak.state];
  view.setWeak(weak.state, dur ? 1 - weak.t / dur : 0, weak.pos);
}

// 毎フレーム: 味方の番の間だけ、残り時間と弱点を進める
view.onFrame = (dt) => {
  if (!timed()) return view.setClock(null);
  const on = mode === 'player' && !view.helpOpen;
  if (on) {
    clock.left -= dt;
    tickWeak(dt, RULES.turn.timeLimitMs - clock.left);
  } else if (mode !== 'player') {
    view.setWeak('idle', 0, weak.pos);
  }
  view.setClock(mode === 'player' ? Math.max(0, clock.left) : null, RULES.turn.timeLimitMs);
  view.setReticle(on && game.canAct('p1'));
  if (on && clock.left <= 0) timeUp();
};

// 時間切れ: まだ押していない人もターン終了になる
function timeUp() {
  const res = game.timeUp();
  if (!res) return;
  setAim(null);
  commit(res);
}

// ラティシアのマス選びを始める。使えないときは、その場で理由を出す
function startAim(kind, handSlot, card) {
  const p = game.players.p2;
  if (kind === 'arcana') {
    const err = !p.stock.length ? 'noArcana' : p.cost < game.fireCost('p2') ? 'cost'
      : game.jins.every((_, i) => game.checkJin(i)) ? 'jinFull' : null;
    if (err) return view.denyStock('p2', err);
    setAim({ kind, slot: game.defaultJinSlot() });
  } else {
    const err = game.checkCard('p2', card);
    if (err) return view.denyCard('p2', handSlot, err);
    setAim({ kind, handSlot, id: card.ench, slot: game.defaultBlessSlot(card.ench) });
  }
}

// マスを選んでいる間の 2P の操作: ← → で選ぶ、ENTER で決定、BackSpace（か ↑ ↓）でやめる
function aimAction(act) {
  if (act === 'left' || act === 'right') {
    const slot = Math.max(0, Math.min(game.jins.length - 1, aim.slot + (act === 'left' ? -1 : 1)));
    setAim({ ...aim, slot });
    return;
  }
  if (act === 'end') {
    setAim(null);
    playerAction('p2', 'end');
    return;
  }
  if (act !== 'use') {
    setAim(null);
    return;
  }
  const a = aim;
  const res = a.kind === 'arcana' ? game.useStock('p2', { slot: a.slot }) : game.playCard('p2', a.handSlot, { slot: a.slot });
  // 使えなかったときもマス選びは閉じる（v0.39 までは開いたままで、次のキーが手札のカードに効いてしまうことがあった）
  setAim(null);
  if (!res) return;
  if (res.error) return view.denyJin(a.slot, res.error);
  if (a.kind === 'bless') view.cardPlayed('p2', a.handSlot, res.card, a.slot);
  commit(res);
}

function commit(res) {
  fixCursors();
  view.enqueue(res.events);
  view.refresh();
  afterPlayerAction();
}

view.bindGame(game, cursor);
view.setPhase('title');
view.showTitle(startReady);

// v0.39: ルスカーはマウスで照準を合わせ、クリックで撃つ予約をする（二人モードの準備フェーズの間だけ）
view.onShoot = (pt) => {
  if (mode !== 'player' || game.solo || view.helpOpen) return false;
  playerAction('p1', 'stock', pt);
  return true;
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyH' || (e.code === 'Escape' && view.helpOpen)) {
    e.preventDefault();
    view.toggleHelp();
    return;
  }
  const inBattle = mode !== 'title' && mode !== 'result';
  const map = inBattle && game.solo ? SOLO_KEYMAP : KEYMAP;
  // / はキー配列で code が変わることがあるので、文字でも拾う（v0.37 から 2P のターン終了）
  const k = map[e.code] ?? (e.key === '/' ? map.Slash : undefined);
  if (!k) return;
  e.preventDefault();
  if (e.repeat || view.helpOpen) return;
  onAction(...k);
});

function onAction(pid, act, arg) {
  if (mode === 'title' || mode === 'result') {
    // v0.35: 一人モードは v0.34 で更新停止。タイトル・リザルトでの一人／二人の切り替え（A/D）は外した
    if (act === 'left' || act === 'right') return;
    // 一人モードは W / S で山札の分け方を切り替える
    if (playMode === 'solo' && pid === 'p1' && (act === 'stock' || act === 'reroll')) return switchDeck();
    if (act !== 'use') return;
    if (playMode === 'solo') return startBattle();
    startReady[pid] = true;
    view.updateStartReady(startReady);
    if (startReady.p1 && startReady.p2) startBattle();
  } else if (mode === 'parry') {
    // 一人モードのバーは 1P のマーカー1本
    if (act === 'use') view.parryStop(game.solo ? 'p1' : pid);
  } else if (mode === 'player') {
    playerAction(pid, act, arg);
  } else if (mode === 'ask') {
    askAction(pid, act, arg);
  }
}

// 一人モード（行動値制）で、出せるカードがなく引き直しだけ残ったら、引き直すかを聞く（v0.34）
function checkAsk() {
  if (mode !== 'player' || !game.solo || !game.onlyReroll()) return;
  mode = 'ask';
  askSel = 0;
  view.showAsk(askSel);
}

function askAction(pid, act, arg) {
  if (act === 'left' || act === 'right') {
    askSel = act === 'left' ? 0 : 1;
    view.updateStartReady(askSel);
    return;
  }
  // アイテムと取り消しは、ダイアログを閉じてそのまま受け付ける
  if (act !== 'use' && act !== 'item' && act !== 'undo') return;
  view.hideOverlay();
  mode = 'player';
  if (act !== 'use') {
    playerAction(pid, act, arg);
    checkAsk();
  } else if (askSel === 0) {
    playerAction('solo', 'reroll');
  } else {
    view.enqueue(game.pass().events);
    view.refresh();
    afterPlayerAction();
  }
}


function switchDeck() {
  soloDeck = soloDeck === 'split' ? 'mixed' : 'split';
  rebuildSolo();
}

function rebuildSolo() {
  if (mode === 'title') {
    game = newGame();
    view.bindGame(game, cursor);
    view.showTitle(startReady);
  } else {
    view.setSolo(true, soloDeck === 'split', soloProgress === 'turn');
    view.updateStartReady(startReady);
  }
}

// カーソルは端で止まる（手札の扇はループしない）。ターン制では使ったカードの枠が空くので、空でない枠へ飛ばす
function moveCursor(hid, step) {
  const hand = game.holder(hid).hand;
  for (let i = cursor[hid] + step; i >= 0 && i < hand.length; i += step) {
    if (hand[i]) {
      cursor[hid] = i;
      return true;
    }
  }
  return false;
}

// 今の枠が空なら、右の空でない枠へ、なければ左へ
function fixCursors() {
  for (const hid of game.handIds()) {
    if (!game.holder(hid).hand[cursor[hid]] && !moveCursor(hid, 1)) moveCursor(hid, -1);
  }
}

function playerAction(pid, act, arg) {
  if (act === 'item') {
    const res = game.useItem(arg);
    if (!res) return;
    if (res.error) {
      view.denyItem(arg);
      return;
    }
    view.enqueue(res.events);
    view.refresh();
    return;
  }
  if (aim && pid === 'p2') return aimAction(act);
  // 取り消しだけは、ターン終了を押したあとでも受け付ける
  if (act !== 'undo' && !game.canAct(pid)) return;
  // v0.38: ラティシアのアルカナ（陣を張る）と星霊の加護は、まずマスを選ぶ
  if (pid === 'p2' && !game.solo) {
    if (act === 'stock') return startAim('arcana');
    const card = game.players.p2.hand[cursor.p2];
    if (act === 'use' && card?.ench) return startAim('bless', cursor.p2, card);
  }
  if (act === 'left' || act === 'right') {
    moveCursor(pid, act === 'left' ? -1 : 1);
    return;
  }
  let res = null;
  if (act === 'use') {
    const slot = cursor[pid];
    res = game.playCard(pid, slot);
    if (!res) return;
    if (res.error) {
      view.denyCard(pid, slot, res.error);
      return;
    }
    view.cardPlayed(pid, slot, res.card);
  } else if (act === 'stock') {
    // 弱点が見えている間（と消えた直後）に、照準を弱点に合わせて撃てばクリティカル。1回の弱点でクリティカルになるのは1発
    // （速射の次弾は一緒に乗る）。arg は狙った所 { x, top }（1920×1080 換算）。省くと弱点の真ん中を狙ったことにする（確認用）
    const at = arg ?? (weak.state === 'idle' ? null : view.weakAt);
    const near = at && Math.hypot(at.x - view.weakAt.x, at.top - view.weakAt.top) <= RULES.weak.hitR;
    const crit = pid === 'p1' && timed() && (weak.state === 'show' || weak.state === 'grace') && !!near;
    res = game.useStock(pid, { crit, at });
    if (!res) return;
    if (res.error) {
      view.denyStock(pid, res.error);
      return;
    }
    if (crit) {
      weak.state = 'idle';
      view.weakHit();
    } else if (at) {
      view.shotMark(at);
    }
  } else if (act === 'undo') {
    res = game.undo(pid);
    if (!res) return;
    if (res.error) {
      view.denyUndo(pid, res.error);
      return;
    }
    view.undone();
  } else if (act === 'end') {
    res = game.endTurn(pid);
    if (!res) return;
  } else if (act === 'reroll') {
    res = game.reroll(pid);
    if (!res) return;
    if (res.error) {
      view.denyText(pid, res.error);
      return;
    }
    view.handRerolled(pid);
  }
  if (!res) return;
  commit(res);
}

// 決着か行動値0なら、演出が終わるのを待って次へ進む
async function afterPlayerAction() {
  if (mode !== 'player') return;
  if (game.over) {
    mode = 'ending';
    await view.idle();
    return finish();
  }
  if (game.enemyPending) {
    mode = 'enemy';
    setAim(null);
    await view.idle();
    await enemyPhase();
    return;
  }
  // 引き直すかを聞くのは、使ったカードの演出が終わってから
  if (game.solo && game.onlyReroll()) {
    await view.idle();
    checkAsk();
  }
}

async function startBattle() {
  mode = 'intro';
  lastBanterKind = null;
  startReady.p1 = startReady.p2 = false;
  game = newGame();
  cursor.p1 = cursor.p2 = cursor.solo = 0;
  view.bindGame(game, cursor);
  view.setPhase('intro');
  await view.hideOverlay();
  const sub = !game.turnBased ? '2人のカードを1人で使う ― カードを使うたびに敵の行動値が減る'
    : game.solo ? '2人のカードを1人で使う ― 「ターン終了」で敵が行動' : `1ターン${RULES.turn.timeLimitMs / 1000}秒 ― 2人とも「ターン終了」か時間切れで敵が行動`;
  await view.banner('BATTLE START', sub, '#e8fbff', 700);
  beginTurn();
  mode = 'player';
  view.setPhase('player');
}

// 敵の行動: カードを1枚選ぶ → パリィ → 効果（攻撃はまず陣が受ける。v0.37 までは最後に発動待ちのアルカナが当たっていた）
async function enemyPhase() {
  // 掛け合いは1ターンに1回（敵が1ターンに2回以上動くので、行動のたびに出すと長い）
  let first = true;
  do {
    await enemyAction(first);
    first = false;
  } while (!game.over && game.enemyPending);
  if (game.over) return finish();
  fixCursors();
  beginTurn();
  mode = 'player';
  view.setPhase('player');
  checkAsk();
}

async function enemyAction(first = true) {
  mode = 'enemy';
  view.setPhase('enemy');
  const slot = game.pickEnemySlot();
  const card = game.enemy.cards[slot];
  view.addLog(`敵「${card.name}」`);
  await view.revealEnemyCard(slot, card, card.dmg != null ? game.enemyDamage(card) : undefined);
  // 敵のカードの種類に合わせて2人が掛け合う。行動値制は敵がよく動くので、前回と違う種類のカードのときだけ
  if (game.turnBased ? first : card.kind !== lastBanterKind) {
    lastBanterKind = card.kind;
    await view.banter(card.kind);
  }
  if (!game.over) {
    if (card.kind === 'attack' && game.parryPids().length) {
      mode = 'parry';
      view.setPhase('parry');
      const pids = game.parryPids();
      // 一人モードはバー1本で止め、その位置を構えている全員に使う
      let accs = await view.runParry(game.solo ? ['p1'] : pids);
      if (game.solo) accs = Object.fromEntries(pids.map((pid) => [pid, accs.p1 ?? 0]));
      mode = 'enemy';
      view.setPhase('enemy');
      view.enqueue(game.resolveParry(accs));
      await view.idle();
    }
    if (!game.over) {
      await view.enemyAct(card);
      view.enqueue(game.resolveEnemyCard(slot));
      await view.idle();
    }
  }
  await view.dismissEnemyCard(slot);
  if (!game.over) {
    view.enqueue(game.endEnemyAction());
    await view.idle();
  }
}

// ?debug を付けたときだけ、確認用の操作をコンソールに出す
if (new URLSearchParams(location.search).has('debug')) {
  window.__debug = {
    view,
    act: onAction,
    get game() { return game; },
    get mode() { return mode; },
    get aim() { return aim; },
    clock,
    weak,
    step: (ms) => view.step(ms),
    async shot(name, x, y, w, h, outW) {
      const blob = await view.capture(x, y, w, h, outW);
      await fetch(`/__shot?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
      return name;
    },
  };
}

async function finish() {
  mode = 'ending';
  view.setPhase('result');
  await view.banner(game.over === 'win' ? '撃破！' : '全滅…', '', game.over === 'win' ? '#ecbd42' : '#ff6b6b', 500);
  mode = 'result';
  view.showResult(game, startReady);
}
