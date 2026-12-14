// カード一覧ページ。ゲームと同じ描画関数で data.js のカードを並べる
import { CARDS, DECKS, ENEMY, KIND_LABEL, ITEMS, RULES } from './data.js';
import { NAME } from './game.js';
import { drawCard, drawEnemyCard, loadFonts } from './view.js';

const SCALE = 2;

function canvasFor(w, h, cssW, draw) {
  const c = document.createElement('canvas');
  c.width = w * SCALE;
  c.height = h * SCALE;
  c.style.width = `${cssW}px`;
  const ctx = c.getContext('2d');
  ctx.scale(SCALE, SCALE);
  draw(ctx, w, h);
  return c;
}

function tile(canvas, count, note) {
  const el = document.createElement('figure');
  el.className = 'tile';
  el.append(canvas);
  if (count) {
    const b = document.createElement('span');
    b.className = 'count';
    b.textContent = `×${count}`;
    el.append(b);
  }
  if (note) {
    const cap = document.createElement('figcaption');
    cap.textContent = note;
    el.append(cap);
  }
  return el;
}

function section(title, lead, tiles) {
  const sec = document.createElement('section');
  const h = document.createElement('h2');
  h.textContent = title;
  sec.append(h);
  if (lead) {
    const p = document.createElement('p');
    p.className = 'lead';
    p.textContent = lead;
    sec.append(p);
  }
  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.append(...tiles);
  sec.append(grid);
  return sec;
}

const playerCard = (id) => ({ id, ...CARDS[id] });
const cardOpts = { affordable: true, costOk: true, inactive: false };

function deckTiles(pid) {
  const counts = new Map();
  for (const id of DECKS[pid]) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([id, n]) => {
    const card = playerCard(id);
    return tile(canvasFor(190, 300, 200, (ctx, w, h) => drawCard(ctx, w, h, card, cardOpts)), n);
  });
}

function enemyTiles() {
  return ENEMY.lineup.map((id) => {
    // 二人モード（ターン制）の値で出す
    const hp = ENEMY.cards[id].hp + RULES.turn.cardHpBonus;
    const card = { id, ...ENEMY.cards[id], hp, maxHp: hp, broken: false };
    const dmg = card.dmg != null ? (RULES.turn.dmg?.[id] ?? card.dmg) + RULES.turn.dmgBonus : undefined;
    const note = `${KIND_LABEL[card.kind]}・HP ${card.hp}`;
    return tile(canvasFor(240, 330, 220, (ctx, w, h) => drawEnemyCard(ctx, w, h, card, dmg)), 0, note);
  });
}

function itemTiles() {
  return ITEMS.map((it, i) => {
    const el = document.createElement('div');
    el.className = 'item';
    const b = document.createElement('b');
    b.textContent = `${i + 1}. ${it.name}`;
    el.append(b, it.text);
    return el;
  });
}

await loadFonts();
const root = document.getElementById('list');
root.append(
  section(`1P ${NAME.p1}のデッキ（${DECKS.p1.length}枚）`, 'v0.41：資料「ルスカーカード一覧初稿」の初期デッキ（再型×5・急襲×5・速射×1）に、残りのカードを1枚ずつ混ぜている（モックで全部を試すため）。', deckTiles('p1')),
  section(`2P ${NAME.p2}の初期デッキ（${DECKS.p2.length}枚）`, '', deckTiles('p2')),
  section('戦闘中に生まれるもの', '弾丸は再型が弾倉に入ったもの（撃つと再型に戻って捨て札へ）。倦怠はペイルオーバー・加速する衝動・険路に尽きる・よみがえる記憶で生まれる。アルカナは占星統治で生まれ、使うと捨て札を経てデッキに混ざる。', [
    tile(canvasFor(190, 300, 200, (ctx, w, h) => drawCard(ctx, w, h, playerCard('bullet'), cardOpts)), 0, '再型が弾倉に入ると弾丸'),
    tile(canvasFor(190, 300, 200, (ctx, w, h) => drawCard(ctx, w, h, playerCard('weary'), cardOpts)), 0, '倦怠'),
    tile(canvasFor(190, 300, 200, (ctx, w, h) => drawCard(ctx, w, h, playerCard('arcana'), cardOpts)), 0, '占星統治で魔法陣に補填'),
  ]),
  section('バフアイテム（仮）', '1戦に各1回使える。', itemTiles()),
  section(`敵：${ENEMY.name}のカード`, `${ENEMY.lineup.length}枚とも表向きに並び、壊れていないものからランダムに1枚使う（1ターンに${RULES.turn.enemyActs}回、激昂後は${RULES.turn.frenzyEnemyActs}回）。攻撃は、まず陣が受け止める。陣だけで完全に防ぐと、そのカードにダメージが入り、攻撃カードをすべて壊すと勝ち。敵の HP は ${RULES.turn.enemyHp}。`, enemyTiles()),
);
document.getElementById('boot')?.remove();
