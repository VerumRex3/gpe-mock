// three.js による描画と演出。状態は game.js が持ち、ここは「見せ方」だけを担う
// 画像素材は一切使わず、すべて Canvas 2D で描いたテクスチャを板ポリに貼っている
import * as THREE from 'three';
import { RULES, CARDS, ITEMS, TYPE_LABEL, KIND_LABEL, ENCHANT, BANTER } from './data.js';
import { PIDS, LABEL, NAME, describeEnemyCard, grade, buffText } from './game.js';

export const W = 1920;
export const H = 1080;

const FAMILY = '"M PLUS Rounded 1c", "Hiragino Maru Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif';
const font = (size, weight = 800) => `${weight} ${size}px ${FAMILY}`;

// テクスチャ解像度（表示倍率×DPRに合わせる）
const RES = Math.min(2, Math.max(1, (window.devicePixelRatio || 1) * Math.min(window.innerWidth / W, window.innerHeight / H)));

const C = {
  p1: '#4a20a8', p1Dark: '#2a0f63', p1Light: '#a68aff',
  p2: '#b8541f', p2Dark: '#6b2a0a', p2Light: '#ffa468',
  teal: '#177d94', tealDark: '#0b4756', tealLight: '#55b6cc',
  cream: '#f4eacf', ink: '#211c28', gold: '#ecbd42',
  attack: '#c4473b', parry: '#3b76c6', buff: '#3d9c5c', guard: '#4f7fa8', focus: '#1f8f9c',
  bullet: '#b4532f', arcana: '#5a46b8', load: '#6b7a3a', enchant: '#c08a1e', mend: '#2f8f7a',
  debuff: '#7a3a8c', curse: '#5b5b66',
  mana: '#66e4f3', block: '#86b8ff', heal: '#8cea9f',
};
// 敵カードの種類・運命超過の属性の色
const KIND_COL = { attack: '#9b2c34', guard: '#2c5f9b', special: '#4e2c78' };
// 星霊の加護の色
const ENCH_COL = { amp: '#8f5bd6', resist: '#2f8fb3', power: '#d9562c' };
const PCOL = { p1: C.p1, p2: C.p2 };
const PDARK = { p1: C.p1Dark, p2: C.p2Dark };
const PLIGHT = { p1: C.p1Light, p2: C.p2Light };
export const KEYS = {
  p1: { move: 'A / D', use: 'SPACE', stock: 'クリック', reroll: 'S', undo: '左Shift', end: 'E' },
  p2: { move: '← / →', use: 'ENTER', stock: '↑', reroll: '↓', undo: 'BackSpace', end: '/' },
};
// 一人モードは1人で全部を操作する。弾丸とアルカナはキャラごとにキーを分ける
const SOLO_KEY = { move: 'A / D', use: 'SPACE', reroll: 'S', undo: 'Shift', end: 'Q' };
const SOLO_KEYS = { solo: SOLO_KEY, p1: { ...SOLO_KEY, stock: 'W' }, p2: { ...SOLO_KEY, stock: 'E' } };
const ITEM_KEYS = ['1', '2', '3', '4'];
const STOCK_ACT = { p1: '弾丸を撃つ', p2: '陣を張る' };
const SOLO_COL = '#ffe9a8';

// 今のモード（bindGame で game.mode に合わせる）。描画関数がキー表記や配置を切り替えるのに使う
let SOLO = false;
let SPLIT = false; // 一人モードで山札がキャラ別（手札 3:3）か
let TURN = false; // 今のモードがターン制か（二人モードは RULES.duoProgress、一人モードはタイトルで選ぶ）
const keysOf = (id) => (SOLO ? SOLO_KEYS : KEYS)[id];

// 描画順（renderOrder）
const L = {
  bg: 0, header: 4, enemyCards: 6, enemy: 8, chars: 10, charUi: 12, field: 14, stock: 16, fx: 20,
  panels: 30, cards: 32, fly: 36, log: 38, reveal: 44, banner: 50, parry: 60, popup: 70,
  flash: 80, overlay: 90, help: 95,
};

// レイアウト（x は中心、top は上端からの位置。値は画面案 1470×827 を 1920×1080 に拡大したもの）
// v0.18: 技のエフェクトを中央で大きく出せるよう、味方を左・敵を右に寄せて間を空けた（v0.17 までは 486・722／1325）
const POS = {
  p1: { x: 300, feet: 722 },
  p2: { x: 540, feet: 726 },
  enemy: { x: 1560, top: 490 },
};
// 手札はリボルバーのシリンダーのように、画面の下に中心がある円の上に扇状に並べる（v0.19〜）
// 選んでいるカードの方へ扇が回り、選んだカードは起き上がって持ち上がり、大きくなる。ループはしない（端で止まる）
// 扇は手札が全部収まる範囲（真上から左右 reach 枚分）でだけ回すので、端のカードを選んだときは真上まで来ずにその場で起き上がる
// cx は扇の中心の x、R は円の半径、step は隣のカードとの角度、scale はカードの大きさ
// top は持ち上げていない真上のカードの中心の高さ、lift は選んだカードを押し上げる量、zoom は選んだときに大きくなる割合
// 二人モードは低めに置いて頭だけ見せ、選んだカードが下から押し上げられる。一人モードの山札キャラ別は、ルスカーとラティシアの間に gap 枚分の隙間を空ける
const FAN = {
  p1: { cx: 450, R: 800, step: 0.14, scale: 0.85, reach: 2 },
  p2: { cx: 1470, R: 800, step: 0.14, scale: 0.85, reach: 2 },
  solo: { cx: 780, R: 1600, step: 0.1, scale: 1, reach: 3.5 },
  duo: { top: 1010, lift: 175, zoom: 0.32 },
  // tuck: 山札キャラ別で、カーソルがない側のキャラのカードをしまう並べ方。first は境目のカードから最初のカードまで（扇のカード何枚分か）、
  // R と step はしまう側を並べる小さな円の半径と1枚ごとの角度、spacing は扇の向きを決めるときに数える幅、shrink・dim は縮める・暗くする割合、drop は下げる量
  one: { top: 935, lift: 80, zoom: 0.2, gap: 0.1, tuck: { first: 0.8, R: 520, step: 0.2, spacing: 0.7, shrink: 0.12, dim: 0.1, drop: 45 } },
};
// 掛け合いの吹き出し（キャラの頭上より上、敵カードを大きく出す位置とは重ならない高さ）
const BUBBLE_X = { p1: POS.p1.x - 36, p2: POS.p2.x + 73 };
// アイテム欄。二人モードは2人の手札の間、一人モードは手札の右
// v0.41: ライターを足して4つになったので、1つの高さ（pitch）を詰めた
const ITEM_BOX = { w: 210, h: 300, pitch: 66, duo: { x: 960, top: 930 }, solo: { x: 1530, top: 930 } };
const CARD_W = 190;
const CARD_H = 300;
const TRACK = { x0: 250, x1: 1670, top: 228 };
const REVEAL = { x: 960, top: 470 };
// 敵カードは上の黒帯から吊るす
const ESLOT = { xs: [538, 747, 956, 1165, 1374], top: 72, w: 186, h: 140 };
// v0.14: 弾倉と紋章（照準・魔法陣）をやめ、左右の端に同じ大きさの丸アイコンを縦に並べた
// （上から 弾丸／アルカナ・墓地・山札。コストは弾丸／アルカナのアイコンの左上の赤丸）
// SLOT は1つのアイコンの canvas 内の配置、SIDE.tops は各アイコンの丸の中心の高さ
const SLOT = { w: 140, h: 140, cx: 70, cy: 68, r: 34, label: 124 };
const SIDE = { p1: 62, p2: W - 62, tops: { stock: 740, grave: 858, deck: 968 } };
// 引き直しはアイテム欄の横（二人モードは 1P が左・2P が右、一人モードは右）。top は丸の中心
const REROLL = { p1: 803, p2: 1117, solo: 1700, top: 1005 };
// コスト表示（今のコスト／上限）。二人モードは手札のすぐ横（1P は右下・2P は左下。引き直しの上）、一人モードは手札の右下に2人分並べる
// 一人モードはコストを2人で共有するので、p1 の枠に共有の分を1つだけ出す（v0.31）
const COST_BOX = { duo: { p1: 803, p2: 1117, top: 880 }, solo: { p1: 1310, p2: 1310, top: 995 }, w: 110, h: 124 };
// 地面と下の黒帯の境目
const GROUND = { top: 699, bottom: 781 };
// v0.38: 陣のマス（敵と味方の間に横に並べる。0 が味方側）。cy は陣の楕円の中心の高さ
// w・h は1マスぶんの canvas（上の行に加護の札、その下に楕円。ey は canvas の中での楕円の中心）、rx・ry は楕円の大きさ
const JIN = { cx: 1000, pitch: RULES.jin.slots > 3 ? 140 : 200, cy: 668, w: 200, h: 110, ey: 74, rx: RULES.jin.slots > 3 ? 62 : 82, ry: 26 };
const jinX = (i) => JIN.cx + (i - (RULES.jin.slots - 1) / 2) * JIN.pitch;
// 残り時間（状況の一言の右に秒数、下にバー）
const CLOCK = { x: 1150, top: 168, bar: { x0: 510, x1: 1215, top: 201, h: 10 } };
const MINI_W = 88;
const MINI_H = 124;
const GEAR = { x: 1872, top: 48 };

function helpRows() {
  const k1 = keysOf('p1');
  const k2 = keysOf('p2');
  // 一人モードは v0.34 で更新を止めた。この版のルール（陣・弱点・30秒）は二人モードだけ
  if (SOLO) return [['一人モード', '一人モードは v0.34 で更新を止めています（URL に ?solo を付けると v0.34 の一人モードが開きます）。この版の新しいルール（陣・弱点・1ターン30秒）は二人モードだけです。']];
  const t = RULES.turn;
  const w = RULES.weak;
  const j = RULES.jin;
  return [
    ['目的', '灯火の翼竜の HP を0にするか、上に並ぶ敵の攻撃カード（赤）をすべて破壊すれば勝ち。2人とも倒れたら負け。'],
    ['役割', 'ルスカー（1P）はマウスで敵の弱点を狙って弾丸を撃つ係。ラティシア（2P）はキーボードで、敵と味方の間のマスに「陣」を張り、加護を付けて世話をする係。'],
    RULES.instantFire
      ? ['ターン', `味方の番（${t.timeLimitMs / 1000}秒）→ 敵の行動。味方の番では2人とも好きな順にカードを使える。撃った弾はその場で飛ぶ。2人とも「ターン終了」（1P ${KEYS.p1.end}、2P ${KEYS.p2.end}）を押すか時間が切れると、敵が${t.enemyActs}回行動して（激昂後は${t.frenzyEnemyActs}回）次のターンになる。`]
      : ['ターン', `準備フェーズ（${t.timeLimitMs / 1000}秒）→ 攻撃フェーズ → 敵の行動。準備フェーズでは2人とも好きな順に、好きなだけカードを使える。2人とも「ターン終了」（1P ${KEYS.p1.end}、2P ${KEYS.p2.end}）を押すか時間が切れると攻撃フェーズになり、撃った弾がまとめて飛ぶ。そのあと敵が${t.enemyActs}回行動して（激昂後は${t.frenzyEnemyActs}回）次のターンになる。`],
    RULES.atb.on
      ? ['手札・コスト', `ターン開始時に手札を捨てて1人${t.handSize}枚引く。カードを使うと空いた枠にすぐ1枚引く。引き直しは1ターンに1回。コストは時間で回復する（コスト表示の金色の輪が一周すると +1）。ターン開始時は満タン。ルスカーは最大 ${RULES.atb.p1.max}・${RULES.atb.p1.ms / 1000}秒で1（集中中は${RULES.atb.focusMs / 1000}秒）、弱点を撃ち抜くと +${RULES.atb.weakRefund}。ラティシアは最大 ${RULES.atb.p2.max}・${RULES.atb.p2.ms / 1000}秒で1。満タンの間は溜まらない。`]
      : ['手札・コスト', `ターン開始時に手札を捨てて1人${t.handSize}枚引く。カードを使うと空いた枠にすぐ1枚引く。引き直しは1ターンに1回。コストはターン開始時に戻る。ラティシアは1ターン目 ${t.cost}、以後毎ターン +${t.costStep}（最大 ${t.costMax}）。ルスカーは ${t.byPid.p1.cost}、+${t.byPid.p1.costStep}（最大 ${t.byPid.p1.costMax}）。`],
    ['陣（ラティシア）', `占星統治で魔法陣にアルカナを2つ補填（最大${RULES.stockMax}）。${k2.stock} を押してマスを選ぶ（${k2.move} で選び、${k2.use} で決定、${k2.undo} でやめる）と、アルカナ1つ・コスト${CARDS.arcana.fireCost}でそのマスに陣を張る。陣の体力は${j.hp}。壊れた陣に使うと直り、減った陣に使うと全快する。`],
    ['陣の守り', '敵の攻撃は、敵に近い陣（右）から順に受け止め、余りが次の陣、最後にキャラへ届く。陣だけで完全に防ぐと、敵が使ったカードに、受け止めた分のダメージが入る。カードの HP が0になると破壊され、次から使われない。'],
    ['星霊の加護', `加護のカードを使ってマスを選ぶと、その陣に付く（1つの陣に${j.maxBuffs}つまで）。特攻＝上を通る弾丸の火力+3（重ねられる）、増幅＝火力×1.5、抵抗＝届いた敵の攻撃を半減。増幅と抵抗は1つの陣に1つまでで、1発・1回の攻撃につき1回だけ効く（増幅は一番敵側の陣、抵抗は最初に届いた陣）。陣が壊れると加護は効かなくなり、直すとまた効く。`],
    ['弾丸（ルスカー）', `再型（コスト1）を使うと、カードが弾倉に入って弾丸になる（最大${RULES.stockMax}発、最後に入れた弾から撃つ）。マウスで照準を動かし、クリックで撃つ（コスト${RULES.bullet.fireCost}）。${RULES.instantFire ? '撃った弾はその場で飛んで' : '撃った弾は「発射待ち」になり、攻撃フェーズで撃った順に飛んで'}、再型に戻って捨て札へ行く。弾丸は陣の上を左から順に通り、そのときの陣の加護を拾って強くなる（5 → +3 → +3 → ×1.5 ＝ 16）。撃った弾は取り消せない。`],
    ['ルスカーのカード', '「次に撃つとき」のカードは、撃った瞬間に乗る。追加攻撃は弾丸1発にくっついて出る別のヒットで、陣の加護とクリティカルの倍率は乗らない。状態は頭上の札に出る。倦怠は捨て札に行くたびに1枚増える（使うと廃棄できる）。墓守の枷は次のターンの最初に山札から1枚選ぶ（A / D・W / S で選んで SPACE）。'],
    ['弱点', `${RULES.instantFire ? '味方の番' : '準備フェーズ'}の${t.timeLimitMs / 1000}秒のうちに${w.perTurn}回、敵のどこかに弱点が${w.showMs / 1000}秒だけ光る（いつ出るかは毎ターン変わる）。光っている間に照準を弱点に合わせてクリックするとクリティカルで、弾丸の火力が${RULES.crit.dmgMul}倍、陣の加護の効果も${RULES.crit.buffMul}倍（+3 → +6、×1.5 → ×2）。1回の弱点でクリティカルになるのは1発（速射の次弾は一緒に乗る）。`],
    ...(RULES.atb.on && !RULES.atb.undo ? [] : [['取り消し', `1P は ${KEYS.p1.undo}、2P は ${KEYS.p2.undo}。敵が行動するまで、自分の直前の行動を取り消せる（相方がそのあとに行動していたら不可）。時間は戻らない。`]]),
    ['パリィ', 'パリィカードを使うと「構え」になり、次の敵の攻撃カードでバーが出る。中央で止めるほど防御値が大きく、ピンクの範囲なら成功効果も発動。防御値は、陣を抜けてきたダメージを HP より先に受ける。'],
    ['アイテム（仮）', `${ITEM_KEYS.join('／')} キーで使う。各1戦に1回。闘志の香＝ルスカーの次の攻撃+6、守りの護符＝2人とも防御+6、魔力の結晶＝2人ともコスト+${ITEMS[2].fx.costAll}、ライター＝このターン着火中（雑多投擲が強くなる）。`],
    ['敵', `HP が半分を切ると激昂し、1ターンに${t.frenzyEnemyActs}回行動する。掛け合い（台詞は仮）はターンの最初の行動のときだけ。`],
  ];
}

// ------------------------------------------------------------------ 汎用

const EASE = {
  linear: (t) => t,
  out: (t) => 1 - (1 - t) ** 3,
  in: (t) => t * t * t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  back: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
};

function at(obj, x, top) {
  obj.position.set(x, H - top, 0);
  return obj;
}

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function wrapLines(ctx, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      if (line && ctx.measureText(line + ch).width > maxW && !'、。）」・ーァィゥェォッャュョ'.includes(ch)) {
        lines.push(line);
        line = ch;
      } else line += ch;
    }
    lines.push(line);
  }
  return lines;
}

function canvasPlane(w, h, draw, { scale = RES, layer = 0 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = layer;
  const plane = {
    mesh, w, h,
    draw(fn) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      fn(ctx, w, h);
      ctx.restore();
      tex.needsUpdate = true;
    },
  };
  if (draw) plane.draw(draw);
  return plane;
}

function texPlane(tex, w, h, layer, extra = {}) {
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, ...extra });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = layer;
  return mesh;
}

function glowTexture(rgb, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.35, `rgba(${rgb},0.45)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeMesh(mesh) {
  mesh.parent?.remove(mesh);
  mesh.geometry.dispose();
  mesh.material.map?.dispose();
  mesh.material.dispose();
}

function catmull(pts, seg) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < seg; s++) {
      const t = s / seg;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// 文字を含む全ソースから使用文字を集め、Web フォントの必要な分割ファイルを先読みする
export async function loadFonts() {
  if (!document.fonts) return;
  let text = '';
  try {
    const urls = ['./view.js', './game.js', './data.js'].map((p) => new URL(p, import.meta.url));
    text = (await Promise.all(urls.map((u) => fetch(u).then((r) => r.text())))).join('');
  } catch {
    // 取得できなくてもフォールバックフォントで描ける
  }
  const chars = [...new Set(text)].filter((ch) => ch.charCodeAt(0) > 127).join('')
    + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/+-!?';
  await Promise.race([
    Promise.all([500, 800].map((wgt) => document.fonts.load(font(24, wgt), chars))),
    new Promise((r) => setTimeout(r, 5000)),
  ]).catch(() => {});
}

// ------------------------------------------------------------------ 描画: 背景・キャラ

function drawBackground(ctx, w, h) {
  const sky = ctx.createLinearGradient(0, 120, 0, GROUND.top);
  sky.addColorStop(0, '#e1e4e3');
  sky.addColorStop(1, '#d2d9d8');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // 遠くの山（奥ほど薄い）
  const ridge = (base, amp, col, seed) => {
    const r = rng(seed);
    const ph = [r() * 6, r() * 6, r() * 6];
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, GROUND.top);
    for (let x = 0; x <= w; x += 12) {
      const y = base - amp * (0.55 * Math.sin(x / 260 + ph[0]) + 0.3 * Math.sin(x / 120 + ph[1]) + 0.15 * Math.sin(x / 47 + ph[2]));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, GROUND.top);
    ctx.closePath();
    ctx.fill();
  };
  ridge(470, 70, '#c3ced0', 3);
  ridge(560, 60, '#b1c0c3', 8);
  ridge(640, 40, '#a7b8bb', 21);
  // 地面
  ctx.fillStyle = '#c8b694';
  ctx.fillRect(0, GROUND.top, w, GROUND.bottom - GROUND.top);
  ctx.fillStyle = 'rgba(90, 70, 40, 0.12)';
  ctx.fillRect(0, GROUND.top, w, 4);
  // 下の黒帯（手札の台）
  ctx.fillStyle = '#f4f4f2';
  ctx.fillRect(0, GROUND.bottom, w, 6);
  ctx.fillStyle = '#0b0b0d';
  ctx.fillRect(0, GROUND.bottom + 6, w, h - GROUND.bottom - 6);
  // 上の黒帯（敵カードの吊り元）
  ctx.fillStyle = '#0b0b0d';
  ctx.fillRect(0, 0, w, 104);
  ctx.fillStyle = '#bfc4c4';
  ctx.fillRect(0, 104, w, 8);
  ctx.fillStyle = '#0b0b0d';
  ctx.fillRect(0, 112, w, 3);
  ctx.fillStyle = '#f4f4f2';
  ctx.fillRect(0, 115, w, 12);
}

function drawHero(ctx, w, h, pid) {
  const body = PCOL[pid];
  const dark = PDARK[pid];
  const light = PLIGHT[pid];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pid === 'p1') {
    // 背負った大剣
    ctx.save();
    ctx.translate(172, 214);
    ctx.rotate(-0.42);
    const blade = ctx.createLinearGradient(-10, 0, 10, 0);
    blade.addColorStop(0, '#97a3b6');
    blade.addColorStop(0.5, '#f0f4fa');
    blade.addColorStop(1, '#808ca0');
    ctx.fillStyle = blade;
    ctx.beginPath();
    ctx.moveTo(-10, -20);
    ctx.lineTo(10, -20);
    ctx.lineTo(10, -188);
    ctx.lineTo(0, -214);
    ctx.lineTo(-10, -188);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = C.gold;
    rr(ctx, -30, -25, 60, 12, 5);
    ctx.fill();
    ctx.fillStyle = '#3a2a22';
    rr(ctx, -6, -13, 12, 52, 4);
    ctx.fill();
    ctx.fillStyle = C.gold;
    ctx.beginPath();
    ctx.arc(0, 44, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // 杖と灯り
    ctx.strokeStyle = '#5a3a22';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(70, 335);
    ctx.lineTo(46, 74);
    ctx.stroke();
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(44, 54, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = '#ffd27a';
    ctx.shadowBlur = 30;
    ctx.fillStyle = '#ffe6a6';
    ctx.beginPath();
    ctx.arc(44, 54, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // マント
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(130, 118);
  ctx.bezierCurveTo(196, 118, 214, 210, 224, 328);
  ctx.quadraticCurveTo(130, 342, 36, 328);
  ctx.bezierCurveTo(46, 210, 64, 118, 130, 118);
  ctx.fill();
  // フード
  ctx.beginPath();
  ctx.ellipse(130, 92, 56, 62, 0, 0, Math.PI * 2);
  ctx.fill();
  if (pid === 'p1') {
    ctx.beginPath();
    ctx.moveTo(150, 40);
    ctx.quadraticCurveTo(200, 30, 216, 54);
    ctx.quadraticCurveTo(186, 52, 168, 70);
    ctx.closePath();
    ctx.fill();
  } else {
    for (const ex of [88, 172]) {
      ctx.beginPath();
      ctx.ellipse(ex, 46, 14, 22, ex < 130 ? -0.5 : 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 折り目
  ctx.strokeStyle = dark;
  ctx.lineWidth = 5;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  ctx.moveTo(100, 172);
  ctx.quadraticCurveTo(92, 250, 80, 320);
  ctx.moveTo(152, 176);
  ctx.quadraticCurveTo(160, 260, 168, 322);
  ctx.stroke();
  // 縁の光
  ctx.strokeStyle = light;
  ctx.lineWidth = 4;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(130, 92, 56, -1.2, 0.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(196, 152);
  ctx.bezierCurveTo(210, 210, 216, 260, 222, 322);
  ctx.stroke();
  ctx.globalAlpha = 1;
  // マフラー
  ctx.fillStyle = pid === 'p1' ? '#dcd4ff' : '#ffe2b8';
  ctx.beginPath();
  ctx.moveTo(84, 138);
  ctx.quadraticCurveTo(130, 158, 178, 138);
  ctx.lineTo(176, 157);
  ctx.quadraticCurveTo(130, 177, 86, 157);
  ctx.closePath();
  ctx.fill();
  if (pid === 'p1') {
    ctx.beginPath();
    ctx.moveTo(92, 150);
    ctx.quadraticCurveTo(52, 166, 26, 146);
    ctx.lineTo(36, 170);
    ctx.quadraticCurveTo(70, 186, 100, 160);
    ctx.closePath();
    ctx.fill();
  }
}

function drawShadow(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(10, 20, 8, 0.45)');
  g.addColorStop(1, 'rgba(10, 20, 8, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function drawWyvern(ctx) {
  const path = catmull([[96, 148], [160, 170], [222, 205], [244, 262], [228, 322], [250, 372], [318, 388], [372, 350], [372, 292], [332, 280], [318, 312]], 14);
  const n = path.length;
  const radius = (t) => {
    if (t < 0.12) return 20 + (t / 0.12) * 10;
    if (t < 0.42) return 30 + Math.sin(((t - 0.12) / 0.3) * Math.PI) * 6;
    return Math.max(4, 30 * (1 - (t - 0.42) / 0.58) ** 1.2 + 3);
  };
  // 背のトゲ
  ctx.fillStyle = '#4a4031';
  for (let i = 8; i < n * 0.62; i += 7) {
    const [x, y] = path[i];
    const [nx, ny] = path[i + 1];
    let dx = nx - x;
    let dy = ny - y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const r = radius(i / (n - 1));
    const bx = x + dy * r * 0.8;
    const by = y - dx * r * 0.8;
    ctx.beginPath();
    ctx.moveTo(bx - dx * 8, by - dy * 8);
    ctx.lineTo(bx + dy * 16, by - dx * 16);
    ctx.lineTo(bx + dx * 8, by + dy * 8);
    ctx.closePath();
    ctx.fill();
  }
  for (const ly of [
    { col: '#3b3326', grow: 4, ox: 0, oy: 0, k: 1 },
    { col: '#8f7e55', grow: 0, ox: 0, oy: 0, k: 1 },
    { col: '#b8a779', grow: 0, ox: -3, oy: 5, k: 0.45 },
  ]) {
    ctx.fillStyle = ly.col;
    path.forEach(([x, y], i) => {
      ctx.beginPath();
      ctx.arc(x + ly.ox, y + ly.oy, radius(i / (n - 1)) * ly.k + ly.grow, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  // 首飾り
  ctx.strokeStyle = '#c9a54a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(212, 226);
  ctx.quadraticCurveTo(238, 300, 226, 352);
  ctx.stroke();
  ctx.fillStyle = '#e2bf55';
  ctx.beginPath();
  ctx.ellipse(226, 366, 8, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  // 頭
  ctx.save();
  ctx.translate(92, 146);
  ctx.rotate(-0.12);
  ctx.strokeStyle = '#4a4033';
  ctx.lineCap = 'round';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(18, -22);
  ctx.quadraticCurveTo(48, -52, 80, -46);
  ctx.stroke();
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(4, -26);
  ctx.quadraticCurveTo(24, -64, 56, -72);
  ctx.stroke();
  ctx.fillStyle = '#3b3326';
  ctx.beginPath();
  ctx.ellipse(0, 0, 50, 33, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8f7e55';
  ctx.beginPath();
  ctx.ellipse(0, 0, 46, 29, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-30, -15);
  ctx.quadraticCurveTo(-74, -6, -84, 10);
  ctx.quadraticCurveTo(-60, 23, -24, 20);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#3b3326';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-80, 10);
  ctx.quadraticCurveTo(-48, 15, -16, 10);
  ctx.stroke();
  // 目元の仮面
  ctx.fillStyle = '#2a2622';
  rr(ctx, -42, -19, 66, 23, 11);
  ctx.fill();
  for (const ex of [-27, 5]) {
    ctx.fillStyle = '#f4f1e6';
    ctx.beginPath();
    ctx.arc(ex, -7.5, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1714';
    ctx.beginPath();
    ctx.arc(ex - 1.5, -7.5, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWing(ctx, w, h, shade) {
  const S = [24, 196];
  const wrist = [150, 44];
  const tip = [330, 14];
  const ends = [[322, 118], [256, 168], [176, 192]];
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.moveTo(...S);
  ctx.quadraticCurveTo(70, 80, ...wrist);
  ctx.quadraticCurveTo(240, 10, ...tip);
  ctx.quadraticCurveTo(300, 70, ...ends[0]);
  ctx.quadraticCurveTo(270, 132, ...ends[1]);
  ctx.quadraticCurveTo(204, 160, ...ends[2]);
  ctx.quadraticCurveTo(100, 172, ...S);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(150, 150, 162, 0.75)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(...S);
  ctx.quadraticCurveTo(70, 80, ...wrist);
  ctx.quadraticCurveTo(240, 10, ...tip);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  for (const e of ends) {
    ctx.beginPath();
    ctx.moveTo(...wrist);
    ctx.lineTo(...e);
    ctx.stroke();
  }
  ctx.fillStyle = '#d8d0b8';
  ctx.beginPath();
  ctx.moveTo(150, 44);
  ctx.lineTo(138, 22);
  ctx.lineTo(160, 36);
  ctx.closePath();
  ctx.fill();
}

function drawLantern(ctx) {
  ctx.strokeStyle = '#2b2622';
  ctx.fillStyle = '#2b2622';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(45, 8, 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(45, 13);
  ctx.lineTo(45, 30);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(30, 42);
  ctx.lineTo(60, 42);
  ctx.lineTo(52, 30);
  ctx.lineTo(38, 30);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(160, 225, 255, 0.28)';
  ctx.fillRect(28, 42, 34, 50);
  ctx.save();
  ctx.shadowColor = '#5ccfff';
  ctx.shadowBlur = 18;
  const g = ctx.createLinearGradient(0, 52, 0, 88);
  g.addColorStop(0, '#e8fbff');
  g.addColorStop(1, '#3aa8ff');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(45, 50);
  ctx.quadraticCurveTo(58, 72, 45, 86);
  ctx.quadraticCurveTo(32, 72, 45, 50);
  ctx.fill();
  ctx.restore();
  ctx.strokeRect(28, 42, 34, 50);
  ctx.beginPath();
  ctx.moveTo(28, 67);
  ctx.lineTo(34, 67);
  ctx.moveTo(56, 67);
  ctx.lineTo(62, 67);
  ctx.stroke();
  ctx.fillStyle = '#2b2622';
  ctx.beginPath();
  ctx.moveTo(26, 92);
  ctx.lineTo(64, 92);
  ctx.lineTo(56, 102);
  ctx.lineTo(34, 102);
  ctx.closePath();
  ctx.fill();
}

function drawBird(ctx, cx, cy, s, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 14, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-24, -12, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-32, -15);
  ctx.lineTo(-47, -8);
  ctx.lineTo(-31, -6);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-8, -6);
  ctx.quadraticCurveTo(6, -46, 42, -52);
  ctx.quadraticCurveTo(27, -32, 31, -18);
  ctx.quadraticCurveTo(15, -16, 10, -2);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(20, 4);
  ctx.lineTo(48, 17);
  ctx.lineTo(41, 2);
  ctx.lineTo(50, -5);
  ctx.lineTo(22, -5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------ 描画: カード

function drawIcon(ctx, type, cx, cy, s, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  const arrow = () => {
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(13, -3);
    ctx.lineTo(5, -3);
    ctx.lineTo(5, 16);
    ctx.lineTo(-5, 16);
    ctx.lineTo(-5, -3);
    ctx.lineTo(-13, -3);
    ctx.closePath();
    ctx.fill();
  };
  if (type === 'attack') {
    ctx.rotate(-Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(0, -26);
    ctx.lineTo(6, -17);
    ctx.lineTo(6, 9);
    ctx.lineTo(-6, 9);
    ctx.lineTo(-6, -17);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-14, 9, 28, 6);
    ctx.fillRect(-3.5, 15, 7, 11);
    ctx.beginPath();
    ctx.arc(0, 28, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'parry' || type === 'guard') {
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(20, -16);
    ctx.quadraticCurveTo(20, 13, 0, 26);
    ctx.quadraticCurveTo(-20, 13, -20, -16);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.lineTo(0, 18);
    ctx.quadraticCurveTo(-13, 10, -13, -12);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'buff') {
    ctx.save();
    ctx.translate(-11, 5);
    ctx.scale(0.8, 0.8);
    arrow();
    ctx.restore();
    ctx.save();
    ctx.translate(10, -3);
    arrow();
    ctx.restore();
  } else if (type.startsWith('bullet')) {
    ctx.save();
    ctx.rotate(Math.PI / 4);
    drawBulletShape(ctx, 0, 0, 1);
    ctx.restore();
  } else if (type.startsWith('arcana')) {
    drawArcanaShape(ctx, 0, 0, 0.9, color);
  } else if (type === 'enchant') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 10 : 25;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  } else if (type === 'focus') {
    ctx.beginPath();
    ctx.moveTo(0, -26);
    ctx.quadraticCurveTo(22, 2, 16, 14);
    ctx.arc(0, 12, 16, 0.1, Math.PI - 0.1);
    ctx.quadraticCurveTo(-22, 2, 0, -26);
    ctx.fill();
  }
  // 装填カードは右下に「＋」
  if (type.endsWith('+')) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(20, 18, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(13, 16, 14, 4);
    ctx.fillRect(18, 11, 4, 14);
  }
  ctx.restore();
}

// 弾丸（先端が上）。cx, cy が中心
function drawBulletShape(ctx, cx, cy, s) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const g = ctx.createLinearGradient(-9, 0, 9, 0);
  g.addColorStop(0, '#9a6a1e');
  g.addColorStop(0.45, '#f1cf72');
  g.addColorStop(1, '#8a5c16');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-9, 26);
  ctx.lineTo(-9, -6);
  ctx.quadraticCurveTo(-9, -26, 0, -30);
  ctx.quadraticCurveTo(9, -26, 9, -6);
  ctx.lineTo(9, 26);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#5b3c10';
  ctx.fillRect(-10, 18, 20, 4);
  ctx.restore();
}

// アルカナ（目の描かれた菱形）
function drawArcanaShape(ctx, cx, cy, s, color = '#ffffff', eye = '#1d1530') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -30);
  ctx.lineTo(26, 0);
  ctx.lineTo(0, 30);
  ctx.lineTo(-26, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = eye;
  ctx.beginPath();
  ctx.moveTo(-16, 0);
  ctx.quadraticCurveTo(0, -13, 16, 0);
  ctx.quadraticCurveTo(0, 13, -16, 0);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}


const iconOf = (card) => (card.type === 'load' ? `${card.owner === 'p1' ? 'bullet' : 'arcana'}+` : card.type === 'mend' ? 'arcana+'
  : card.type === 'debuff' ? 'focus' : card.type);
// カードの色。星霊の加護は、陣に付く札と同じ色にする
const colOf = (card) => (card.ench ? ENCH_COL[card.ench] : C[card.type]);

const cardText = (card) => card.text;

export function drawCard(ctx, w, h, card, o) {
  if (!card) {
    rr(ctx, 6, 6, w - 12, h - 12, 12);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }
  const typeCol = colOf(card);
  // 白いカード
  rr(ctx, 2, 2, w - 4, h - 4, 12);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  rr(ctx, 4, 4, w - 8, h - 8, 9);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  // 一人モードでは持ち主のキャラの色で縁取る
  ctx.lineWidth = o.owner ? 5 : 2;
  ctx.strokeStyle = o.owner ? PCOL[card.owner] : '#1a1a1a';
  ctx.stroke();
  const ix = 4;
  // 名前の帯（種類の色）
  ctx.save();
  rr(ctx, ix, ix, w - ix * 2, h - ix * 2, 9);
  ctx.clip();
  ctx.fillStyle = typeCol;
  ctx.fillRect(0, 0, w, 50);
  ctx.fillStyle = mix(typeCol, '#ffffff', 0.86);
  ctx.fillRect(0, 50, w, 106);
  ctx.restore();
  drawIcon(ctx, iconOf(card), w / 2, 100, 1.25, typeCol);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  let fs = 22;
  ctx.font = font(fs);
  while (ctx.measureText(card.name).width > w - 70 && fs > 13) ctx.font = font(--fs);
  ctx.fillText(card.name, w / 2 + 16, 29);
  // コスト
  ctx.beginPath();
  ctx.arc(27, 27, 20, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = o.costOk ? '#1a1a1a' : '#d23a3a';
  ctx.stroke();
  ctx.fillStyle = o.costOk ? '#1a1a1a' : '#d23a3a';
  ctx.font = font(24);
  ctx.fillText(String(card.cost), 27, 28);
  // 種別
  const label = TYPE_LABEL[card.type];
  ctx.font = font(13);
  const lw = ctx.measureText(label).width + 20;
  rr(ctx, w / 2 - lw / 2, 145, lw, 23, 11.5);
  ctx.fillStyle = typeCol;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, w / 2, 157);
  if (o.owner) {
    const name = NAME[card.owner];
    ctx.font = font(13);
    const nw = ctx.measureText(name).width + 18;
    rr(ctx, w - 10 - nw, 58, nw, 22, 11);
    ctx.fillStyle = PCOL[card.owner];
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name, w - 10 - nw / 2, 69);
  }
  // 効果文
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // 効果文が長いカード（v0.41 のルスカー）は字を小さくして6行まで入れる
  ctx.font = font(15, 500);
  ctx.fillStyle = '#1a1a1a';
  let lines = wrapLines(ctx, cardText(card), w - 30);
  let lh = 20;
  if (lines.length > 5) {
    ctx.font = font(13, 500);
    lines = wrapLines(ctx, cardText(card), w - 26);
    lh = 17;
  }
  let y = lines.length > 5 ? 188 : 194;
  for (const line of lines) {
    ctx.fillText(line, 15, y);
    y += lh;
  }
  // 天賦構築の複製（廃棄つき）は、右上に印
  if (card.holder && card.holder !== card.owner) {
    ctx.font = font(12);
    ctx.textAlign = 'center';
    const tw = ctx.measureText('複製・廃棄').width + 14;
    rr(ctx, w - 10 - tw, 58, tw, 20, 10);
    ctx.fillStyle = PCOL[card.owner];
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText('複製・廃棄', w - 10 - tw / 2, 69);
  }
  if (!o.affordable || o.inactive) {
    rr(ctx, 2, 2, w - 4, h - 4, 12);
    ctx.fillStyle = o.inactive ? 'rgba(10, 10, 14, 0.35)' : 'rgba(10, 10, 14, 0.5)';
    ctx.fill();
  }
  // 一人モードでカーソルがない側のキャラのカード（しまっている）にはグレーをかける
  if (o.tucked) {
    rr(ctx, 2, 2, w - 4, h - 4, 12);
    ctx.fillStyle = 'rgba(128, 128, 136, 0.55)';
    ctx.fill();
  }
}

// 場に並べる小さいカード。効果文は省き、名前と種別だけを読める大きさで出す
function drawMiniCard(ctx, w, h, card) {
  const typeCol = colOf(card);
  rr(ctx, 1, 1, w - 2, h - 2, 9);
  ctx.fillStyle = PCOL[card.owner];
  ctx.fill();
  rr(ctx, 5, 5, w - 10, h - 10, 6);
  ctx.fillStyle = C.cream;
  ctx.fill();
  ctx.save();
  rr(ctx, 5, 5, w - 10, h - 10, 6);
  ctx.clip();
  ctx.fillStyle = typeCol;
  ctx.fillRect(5, 5, w - 10, 30);
  ctx.fillStyle = mix(typeCol, '#ffffff', 0.72);
  ctx.fillRect(5, 35, w - 10, 50);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  let fs = 15;
  ctx.font = font(fs);
  while (ctx.measureText(card.name).width > w - 14 && fs > 10) ctx.font = font(--fs);
  ctx.fillText(card.name, w / 2, 21);
  drawIcon(ctx, iconOf(card), w / 2, 60, 0.85, mix(typeCol, '#000000', 0.12));
  const label = TYPE_LABEL[card.type];
  ctx.font = font(12);
  const lw = ctx.measureText(label).width + 14;
  rr(ctx, w / 2 - lw / 2, 92, lw, 20, 10);
  ctx.fillStyle = typeCol;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, w / 2, 102.5);
}

function drawCardGlow(ctx, w, h, color) {
  ctx.shadowColor = color;
  ctx.shadowBlur = 26;
  ctx.fillStyle = color;
  rr(ctx, 25, 25, w - 50, h - 50, 16);
  ctx.fill();
  ctx.fill();
}

function drawEnemyIcon(ctx, card, cx, cy, color = 'rgba(255,255,255,0.92)') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  if (card.id.startsWith('claw') || card.id === 'bite') {
    ctx.lineWidth = 9;
    for (const dx of [-26, 0, 26]) {
      ctx.beginPath();
      ctx.moveTo(dx - 16, -40);
      ctx.quadraticCurveTo(dx + 10, -4, dx - 6, 42);
      ctx.stroke();
    }
  } else if (card.id === 'tail') {
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 30, 62, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 30, 44, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
  } else if (card.id === 'wing') {
    ctx.translate(-64, -48);
    ctx.scale(0.4, 0.45);
    drawWing(ctx, 340, 220, color);
  } else {
    ctx.lineWidth = 7;
    for (const r of [18, 36, 54]) {
      ctx.beginPath();
      ctx.arc(-40, 0, r, -0.7, 0.7);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(-46, 0, 10, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const KIND_TAG = { attack: '攻撃・パリィ可', guard: '防御', special: '特殊' };

export function drawEnemyCard(ctx, w, h, card, dmg) {
  const col = KIND_COL[card.kind];
  rr(ctx, 3, 3, w - 6, h - 6, 18);
  ctx.fillStyle = '#1c1a20';
  ctx.fill();
  rr(ctx, 10, 10, w - 20, h - 20, 12);
  ctx.fillStyle = card.broken ? '#4a4a50' : col;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const g = ctx.createRadialGradient(w / 2, 130, 10, w / 2, 130, 160);
  g.addColorStop(0, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  rr(ctx, 22, 22, w - 44, 34, 17);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2e6ff';
  ctx.font = font(16);
  ctx.fillText(KIND_TAG[card.kind], w / 2, 40);
  drawEnemyIcon(ctx, card, w / 2, 122);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(36);
  ctx.fillText(card.name, w / 2, 196);
  const desc = describeEnemyCard(card, dmg);
  // 1行に収まるなら少し縮めてでも1行にする
  let fs = 18;
  ctx.font = font(fs, 500);
  while (ctx.measureText(desc).width > w - 32 && fs > 15) ctx.font = font(--fs, 500);
  ctx.fillStyle = '#f6eee0';
  wrapLines(ctx, desc, w - 32).slice(0, 2).forEach((line, i) => ctx.fillText(line, w / 2, 232 + i * 24));
  drawHpBar(ctx, 22, h - 46, w - 44, 28, card.hp, card.maxHp, '#e0a33a', 'カード');
  if (card.broken) drawBroken(ctx, w, h, 1.6);
}

// 上に吊るす敵カード（小）。表向きで、カードの HP も出す
function drawEnemySlot(ctx, w, h, card) {
  const col = card.broken ? '#6a6a70' : KIND_COL[card.kind];
  rr(ctx, 2, -12, w - 4, h + 10, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#1a1a1a';
  ctx.stroke();
  ctx.save();
  rr(ctx, 2, -12, w - 4, h + 10, 10);
  ctx.clip();
  ctx.fillStyle = col;
  ctx.fillRect(0, 0, w, 26);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = font(14);
  ctx.fillText(KIND_TAG[card.kind], w / 2, 14);
  ctx.save();
  ctx.translate(w / 2 - 44, 66);
  ctx.scale(0.42, 0.42);
  drawEnemyIcon(ctx, card, 0, 0, col);
  ctx.restore();
  ctx.fillStyle = '#1a1a1a';
  ctx.font = font(22);
  ctx.textAlign = 'left';
  ctx.fillText(card.name, w / 2 - 14, 66);
  drawHpBar(ctx, 12, h - 36, w - 24, 26, card.hp, card.maxHp, '#e0a33a');
  if (card.broken) drawBroken(ctx, w, h, 1);
}

function drawBroken(ctx, w, h, s) {
  ctx.fillStyle = 'rgba(10, 10, 14, 0.55)';
  rr(ctx, 2, 2, w - 4, h - 4, 10 * s);
  ctx.fill();
  ctx.strokeStyle = '#ff7b6b';
  ctx.lineCap = 'round';
  ctx.lineWidth = 7 * s;
  const m = 26 * s;
  ctx.beginPath();
  ctx.moveTo(m, m + 10 * s);
  ctx.lineTo(w - m, h - m - 20 * s);
  ctx.moveTo(w - m, m + 10 * s);
  ctx.lineTo(m, h - m - 20 * s);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(20 * s);
  ctx.textAlign = 'center';
  ctx.fillText('破壊', w / 2, h / 2 - 5 * s);
}

// ------------------------------------------------------------------ 描画: UI

function drawRound(ctx, w, h, round) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = font(20);
  ctx.fillText('ROUND', 28, h / 2 + 2);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(44);
  ctx.fillText(String(round), 122, h / 2 + 2);
}

// 右上の歯車（白い円に黒い歯車）
function drawGear(ctx, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = i % 2 ? 26 : 36;
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

function drawPill(ctx, w, h, text, { bg = 'rgba(10, 30, 36, 0.72)', color = '#ffffff', size = 20 } = {}) {
  if (!text) return;
  ctx.font = font(size);
  const tw = Math.min(w - 4, ctx.measureText(text).width + 40);
  rr(ctx, (w - tw) / 2, 2, tw, h - 4, (h - 4) / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 1);
}

function drawShield(ctx, cx, cy, s, value) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(17, -13);
  ctx.quadraticCurveTo(17, 11, 0, 22);
  ctx.quadraticCurveTo(-17, 11, -17, -13);
  ctx.closePath();
  ctx.fillStyle = value > 0 ? '#3b76c6' : 'rgba(20, 24, 34, 0.55)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = value > 0 ? '#cfe2ff' : 'rgba(255,255,255,0.25)';
  ctx.stroke();
  if (value > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.font = font(value >= 10 ? 15 : 18);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 0, 1);
  }
  ctx.restore();
}

function drawChips(ctx, chips, x, y, maxW) {
  ctx.font = font(14);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let cx = x;
  for (const [text, bg] of chips) {
    const tw = ctx.measureText(text).width + 16;
    if (cx + tw > maxW) break;
    rr(ctx, cx, y, tw, 24, 12);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = bg === C.gold ? '#3a2a00' : '#ffffff';
    ctx.fillText(text, cx + 8, y + 12.5);
    cx += tw + 6;
  }
}

const fmt = (v) => String(Math.round(v * 100) / 100);

function drawHpBar(ctx, x, y, w, h, hp, maxHp, color, label = '') {
  rr(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = 'rgba(16, 14, 26, 0.78)';
  ctx.fill();
  const ratio = Math.max(0, hp / maxHp);
  if (ratio > 0) {
    rr(ctx, x + 3, y + 3, Math.max(h - 6, (w - 6) * ratio), h - 6, (h - 6) / 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = font(h * 0.56);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${label ? `${label}　` : ''}${hp} / ${maxHp}`, x + w / 2, y + h / 2 + 1);
}

// v0.41: ルスカーの状態の札。[文字, 色]。幅に収まらない分は落ちるので、重要なものから並べる
function ruskarChips(p, game) {
  const chips = [];
  const st = p.st;
  const nx = p.next;
  const tn = p.turn;
  if (tn.noFire) chips.push(['撃てない', '#555555']);
  if (nx.pale) chips.push(['ペイルオーバー', C.bullet]);
  if (nx.rapid) chips.push([nx.rapid > 1 ? `速射×${nx.rapid}` : '速射', C.bullet]);
  if (nx.trick) chips.push(['トリック', C.bullet]);
  if (nx.comeback) chips.push(['挽回', C.attack]);
  if (nx.replay) chips.push(['険路', C.attack]);
  if (tn.infinite) chips.push(['無限弾倉', C.load]);
  if (tn.spray) chips.push(['撃つコスト0', C.load]);
  if (p.freeShots) chips.push([`コスト0×${p.freeShots}`, C.load]);
  if (tn.accel) chips.push([`変速${tn.shift ?? 0}`, C.buff]);
  if (tn.sync) chips.push(['周波連動', C.arcana]);
  if (tn.grudge) chips.push(['私怨+7', C.attack]);
  if (st.close) chips.push([`臨戦${st.close}`, C.attack]);
  if (st.breach) chips.push([`突破${st.breach}`, C.attack]);
  if (st.crumble) chips.push([`瓦解${st.crumble}`, C.attack]);
  if (st.urge) chips.push([`衝動${st.urge}`, '#b0306a']);
  if (st.focus) chips.push(['集中', C.focus]);
  if (p.hunt) chips.push([`狩り+3${p.hunt > 1 ? `×${p.hunt}` : ''}`, C.attack]);
  if (st.feast) chips.push([`狂宴${st.feast}`, '#b0306a']);
  if (st.will) chips.push([`遺志${st.will}`, '#5b5b66']);
  if (p.keeper) chips.push(['墓守の枷', '#5b5b66']);
  if (game.lit) chips.push(['着火中', '#d9562c']);
  return chips;
}

// 札を2行まで並べる（下の行から埋める）
function drawChipRows(ctx, chips, x, yBottom, maxW) {
  ctx.font = font(14);
  const rows = [[]];
  let cx = x;
  for (const c of chips) {
    const tw = ctx.measureText(c[0]).width + 22;
    if (cx + tw > maxW) {
      if (rows.length >= 2) break;
      rows.push([]);
      cx = x;
    }
    rows.at(-1).push(c);
    cx += tw;
  }
  rows.forEach((r, i) => drawChips(ctx, r, x, yBottom - i * 28, maxW));
}

function drawCharPanel(ctx, w, h, pid, d, p, game) {
  const chips = [];
  if (d.hp <= 0) chips.push(['戦闘不能', '#555555']);
  if (p.armed.length) chips.push([p.armed.length > 1 ? `構え×${p.armed.length}` : '構え', C.parry]);
  if (p.nextBonus) chips.push([`次の攻撃+${p.nextBonus}`, C.buff]);
  if (pid === 'p1') chips.push(...ruskarChips(p, game));
  // 頭上の HP バー（キャラの色）。札はその上に2行まで
  const top = h - 36;
  drawChipRows(ctx, chips, 34, top - 30, w);
  drawHpBar(ctx, 34, top, w - 88, 30, d.hp, p.maxHp, PCOL[pid]);
  drawShield(ctx, 16, top + 15, 0.95, d.block);
}

// 状況の一言（敵の行動中・パリィ中は赤）
function drawPhasePill(ctx, w, h, phase) {
  const text = {
    player: TURN ? (SOLO ? '「ターン終了」で敵が行動' : '2人とも「ターン終了」か時間切れで敵が行動') : 'カードを使うたびに、敵の行動値 −1', enemy: '敵の行動', parry: 'パリィ！',
  }[phase];
  if (!text) return;
  const calm = phase === 'player';
  drawPill(ctx, w, h, text, { bg: calm ? 'rgba(20, 22, 26, 0.78)' : 'rgba(150, 26, 30, 0.9)', size: calm ? 17 : 22 });
}

// 敵の頭上: 行動値（黒いバーと赤い数字）
function drawActionBar(ctx, w, h, game) {
  if (game.turnBased) return drawTurnStatus(ctx, w, h, game);
  const bx = 40;
  const bw = w - 80;
  const by = h - 34;
  rr(ctx, bx, by, bw, 28, 6);
  ctx.fillStyle = '#111111';
  ctx.fill();
  const n = game.avMax;
  const gap = 6;
  const sw = (bw - 12 - gap * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    rr(ctx, bx + 6 + i * (sw + gap), by + 6, sw, 16, 4);
    ctx.fillStyle = i < game.av ? '#e8463c' : 'rgba(255,255,255,0.12)';
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = font(64);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#ffffff';
  ctx.strokeText(String(game.av), w / 2, by + 10);
  ctx.fillStyle = '#e02a24';
  ctx.fillText(String(game.av), w / 2, by + 10);
  ctx.font = font(14);
  ctx.fillStyle = '#333333';
  ctx.textAlign = 'left';
  ctx.fillText('敵の行動まで', bx, by - 8);
}

function drawTurnStatus(ctx, w, h, game) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = font(14);
  ctx.fillStyle = '#333333';
  const acts = game.enemy.frenzy ? RULES.turn.frenzyEnemyActs : RULES.turn.enemyActs;
  if (game.solo) {
    ctx.fillText(`ターン終了で敵が行動（${acts}回）`, 40, h - 46);
    rr(ctx, 40, h - 38, w - 80, 32, 16);
    ctx.fillStyle = '#3a3226';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(16);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${SOLO_KEY.end} でターン終了`, w / 2, h - 21);
    return;
  }
  ctx.fillText(`2人ともターン終了で敵が行動（${acts}回）`, 40, h - 46);
  PIDS.forEach((pid, i) => {
    const x = 40 + i * ((w - 80) / 2 + 4);
    const bw = (w - 80) / 2 - 4;
    const down = game.players[pid].hp <= 0;
    const done = game.ended[pid] || down;
    rr(ctx, x, h - 38, bw, 32, 16);
    ctx.fillStyle = done ? '#111111' : PCOL[pid];
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(16);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${LABEL[pid]} ${down ? '戦闘不能' : done ? '終了 ✓' : '行動中'}`, x + bw / 2, h - 21);
  });
}

function drawEnemyHp(ctx, w, h, d, e) {
  drawHpBar(ctx, 40, 4, w - 44, 34, d.hp, e.maxHp, '#177d94');
  drawShield(ctx, 20, 21, 1, d.block);
}

// 敵の足もと: 名札と状態
function drawEnemyName(ctx, w, h, e) {
  ctx.font = font(20);
  const nw = ctx.measureText(e.name).width + 56;
  rr(ctx, (w - nw) / 2, 2, nw, 38, 19);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = '#1a1a1a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(e.name, w / 2, 22);
  const chips = [];
  if (e.frenzy) chips.push(['激昂', '#c4473b']);
  if (e.strength) chips.push([`咆哮 攻撃+${e.strength}`, '#9b2c34']);
  if (e.st.break) chips.push([`ブレイク${e.st.break}`, C.debuff]);
  if (e.st.ignite) chips.push([`引火${e.st.ignite}`, '#d9562c']);
  if (e.st.watch) chips.push([`哨戒${e.st.watch}`, C.debuff]);
  if (e.forceAttack) chips.push(['退路妨害', C.debuff]);
  ctx.font = font(14);
  const total = chips.reduce((a, [t]) => a + ctx.measureText(t).width + 22, 0);
  drawChips(ctx, chips, Math.max(0, (w - total) / 2), 48, w);
}

// 手札の上（地面の帯）: 名前と操作
function drawHint(ctx, w, h, hid) {
  const solo = hid === 'solo';
  const k = solo ? SOLO_KEY : KEYS[hid];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(17);
  const name = solo ? '一人モード' : `${LABEL[hid]} ${NAME[hid]}`;
  const keys = solo
    ? `${k.move} 選択　${k.use} 使う　${SOLO_KEYS.p1.stock} 撃つ　${SOLO_KEYS.p2.stock} アルカナ　${TURN ? `${k.end} ターン終了　` : ''}${k.reroll} 引き直し　${k.undo} 取り消し　${ITEM_KEYS[0]}〜${ITEM_KEYS.at(-1)} アイテム`
    : `${k.move} 選択　${k.use} 使う　${TURN ? `${k.end} ターン終了　` : `${k.reroll} 引き直し　`}${TURN && RULES.atb.on && !RULES.atb.undo ? '' : `${k.undo} 取り消し`}`;
  ctx.font = font(15, 500);
  const kw = ctx.measureText(keys).width;
  ctx.font = font(17);
  const nw = ctx.measureText(name).width;
  const x0 = (w - (nw + 18 + kw)) / 2;
  rr(ctx, x0 - 12, 4, nw + 24, h - 8, (h - 8) / 2);
  ctx.fillStyle = solo ? '#3a3226' : PCOL[hid];
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.fillText(name, x0, h / 2 + 1);
  ctx.font = font(15, 500);
  ctx.fillStyle = '#3a3226';
  ctx.fillText(keys, x0 + nw + 26, h / 2 + 1);
}

// 掛け合いの吹き出し: 白い角丸に名札、下にキャラへ向けたしっぽ
function drawBubble(ctx, w, h, pid, text) {
  const bh = h - 16;
  ctx.beginPath();
  const tx = pid === 'p1' ? w * 0.6 : w * 0.28;
  ctx.moveTo(tx - 12, bh - 2);
  ctx.lineTo(tx, h - 1);
  ctx.lineTo(tx + 14, bh - 2);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  rr(ctx, 2, 2, w - 4, bh - 2, 16);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = PCOL[pid];
  ctx.stroke();
  ctx.font = font(15);
  const nw = ctx.measureText(NAME[pid]).width + 20;
  rr(ctx, 14, 10, nw, 24, 12);
  ctx.fillStyle = PCOL[pid];
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(NAME[pid], 24, 23);
  ctx.font = font(22);
  ctx.fillStyle = '#211c28';
  ctx.fillText(text, 18, 54);
}

// 丸アイコン（左右の端の 弾丸／アルカナ・墓地・山札と、アイテム欄の横の引き直し）。同じ大きさの白い丸に、半透明の小さな座布団を敷く
// 下の名札は暗い帯にのせる（地面の上でも黒帯の上でも読めるように）
function slotBase(ctx, w, label, { pad = 'rgba(12, 10, 18, 0.42)', face = '#ffffff' } = {}) {
  const { cx, cy, r } = SLOT;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 12, 0, Math.PI * 2);
  ctx.fillStyle = pad;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = face;
  ctx.fill();
  ctx.font = font(13);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width + 16;
  rr(ctx, cx - tw / 2, SLOT.label - 10, tw, 20, 10);
  ctx.fillStyle = 'rgba(12, 10, 18, 0.62)';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, cx, SLOT.label + 1);
}

// アイコンの右下の枚数
function slotCount(ctx, n, bg = '#111111') {
  const x = SLOT.cx + SLOT.r * 0.74;
  const y = SLOT.cy + SLOT.r * 0.74;
  ctx.beginPath();
  ctx.arc(x, y, 14, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(String(n).length > 1 ? 13 : 15);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y + 1);
}

// コストの量を文字にする（0.5 は「½」）
function costText(a) {
  const w = Math.floor(a + 1e-9);
  const half = a - w >= 0.5 - 1e-9;
  return `${w || !half ? w : ''}${half ? '½' : ''}`;
}

// コスト: 白い丸に赤で「今／上限」。外側の輪と名札がキャラの色。上限を超えているとき（集中など）も、そのまま出す
function drawCostBox(ctx, w, h, pid, cost, max, down, shared = false, regen = null) {
  const cx = w / 2;
  const cy = 50;
  ctx.save();
  if (down) ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  // 共有のときは外側の輪を2人の色で半分ずつ
  if (shared) {
    ctx.fillStyle = PCOL.p1;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 46, -Math.PI / 2, Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = PCOL.p2;
  } else {
    ctx.fillStyle = PCOL[pid];
  }
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 40, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#e02a24';
  ctx.stroke();
  // v0.44: 時間で回復するときは、次の 1 回復までの進みを外側の輪に金色で出す
  if (regen != null && regen > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, 43, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * regen);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffd24a';
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(11);
  ctx.fillStyle = '#6b6470';
  ctx.fillText('コスト', cx, cy - 22);
  // 回復が 0.5（かけら）単位のときは、整数の部分を数字で出し、かけらが1つあれば下に小さな半円を出す
  const whole = Math.floor(cost + 1e-9);
  const shard = cost - whole >= 0.5 - 1e-9;
  const now = String(whole);
  const tail = `/${max}`;
  ctx.font = font(now.length > 1 ? 28 : 32);
  const nw = ctx.measureText(now).width;
  ctx.font = font(17);
  const tw = ctx.measureText(tail).width;
  const x0 = cx - (nw + tw) / 2;
  ctx.textAlign = 'left';
  ctx.font = font(now.length > 1 ? 28 : 32);
  ctx.fillStyle = cost > 0 ? '#e02a24' : '#9a9aa2';
  ctx.fillText(now, x0, cy + 4);
  ctx.font = font(17);
  ctx.fillStyle = '#3a3440';
  ctx.fillText(tail, x0 + nw, cy + 10);
  if (shard) {
    ctx.beginPath();
    ctx.arc(cx, cy + 30, 7, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = '#e02a24';
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.font = font(13);
  const nm = shared ? '2人で共有' : NAME[pid];
  const pw = ctx.measureText(nm).width + 16;
  rr(ctx, cx - pw / 2, h - 24, pw, 20, 10);
  ctx.fillStyle = shared ? '#3a3226' : PCOL[pid];
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(nm, cx, h - 13);
  ctx.restore();
}

// 引き直し（回る矢印）
function drawRerollSlot(ctx, w, h, label) {
  const { cx, cy } = SLOT;
  slotBase(ctx, w, label);
  ctx.strokeStyle = '#111111';
  ctx.fillStyle = '#111111';
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 17, -Math.PI * 0.35, Math.PI * 1.45);
  ctx.stroke();
  const a = -Math.PI * 0.35;
  const ax = cx + Math.cos(a) * 17;
  const ay = cy + Math.sin(a) * 17;
  ctx.beginPath();
  ctx.moveTo(ax + 9, ay - 3);
  ctx.lineTo(ax - 4, ay - 10);
  ctx.lineTo(ax - 2, ay + 6);
  ctx.closePath();
  ctx.fill();
}

// 山札（重なったカード）
function drawDeckSlot(ctx, w, h, n) {
  const { cx, cy } = SLOT;
  slotBase(ctx, w, '山札');
  for (const d of [6, 0, -6]) {
    ctx.save();
    ctx.translate(cx + d * 0.6, cy + d);
    ctx.rotate(-0.12);
    rr(ctx, -12, -16, 24, 32, 4);
    ctx.fillStyle = '#2b2433';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }
  slotCount(ctx, n);
}

// 墓地（捨て札）: 墓石。一番上のカードの種類の色を墓石の帯に出す
function drawGraveSlot(ctx, w, h, cards) {
  const { cx, cy } = SLOT;
  slotBase(ctx, w, '墓地', { face: '#e9e4da' });
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy + 17);
  ctx.lineTo(cx - 14, cy - 6);
  ctx.arc(cx, cy - 6, 14, Math.PI, 0);
  ctx.lineTo(cx + 14, cy + 17);
  ctx.closePath();
  ctx.fillStyle = '#6d6676';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - 2, cy - 12, 4, 16);
  ctx.fillRect(cx - 7, cy - 7, 14, 4);
  rr(ctx, cx - 20, cy + 15, 40, 6, 3);
  const top = cards.at(-1);
  ctx.fillStyle = top ? C[top.type] ?? '#6d6676' : '#b9b2a6';
  ctx.fill();
  slotCount(ctx, cards.length, '#5b5348');
}

// 弾丸／アルカナ: 他のアイコンと見分けがつくよう、キャラの色の丸に弾・アルカナを白抜きで描き、
// 周りを5つの粒の輪で囲む。粒が弾倉／魔法陣の中身で、ルスカーは加護の色、ラティシアは属性の色、発動待ちは金色に光る。
// 白い三角が次に使われる粒。コストは v0.29 から手札のそばの COST_BOX に出す
function drawStockSlot(ctx, w, h, pid, p, active, shotDmg, fireCost = 1) {
  const { cx, cy, r } = SLOT;
  const n = RULES.stockMax;
  ctx.save();
  if (!active) ctx.globalAlpha = 0.7;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 20, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(12, 10, 18, 0.5)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = PCOL[pid];
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = PLIGHT[pid];
  ctx.stroke();
  // 中身の数を大きく出し、その後ろに弾・アルカナを薄く敷く
  ctx.save();
  ctx.globalAlpha *= 0.35;
  if (pid === 'p1') drawBulletShape(ctx, cx, cy, 0.95);
  else drawArcanaShape(ctx, cx, cy, 1, '#ffffff', PCOL.p2);
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(30);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(p.stock.length), cx, cy + 2);
  // 次に使われるもの: 弾倉は一番上（最後）、魔法陣は先頭
  const next = pid === 'p1' ? p.stock.length - 1 : p.stock.length ? 0 : -1;
  for (let i = 0; i < n; i++) {
    const st = p.stock[i];
    const [x, y] = slotNode(i, cx, cy);
    ctx.beginPath();
    ctx.arc(x, y, st ? 8.5 : 6, 0, Math.PI * 2);
    // 複製の弾（トリックリロード）は水色
    ctx.fillStyle = !st ? 'rgba(255,255,255,0.22)' : st.ghost ? '#9be4ff' : pid === 'p1' ? '#f1cf72' : '#d9ccff';
    ctx.fill();
    if (st) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#111111';
      ctx.stroke();
    }
    if (i === next) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / n;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * (r + 25), cy + Math.sin(a) * (r + 25));
      ctx.rotate(a + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(-6, -4);
      ctx.lineTo(6, -4);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
  // 弾丸は、今の陣を通ったときのダメージ（クリティカルでないとき）を添える
  const k = keysOf(pid).stock;
  const label = pid === 'p1'
    ? (shotDmg != null ? `${k} 撃つ(${fireCost})・${shotDmg}` : `${k} 撃つ(${fireCost})`)
    : `${k} 陣を張る(${CARDS.arcana.fireCost})`;
  ctx.font = font(13);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width + 16;
  rr(ctx, cx - tw / 2, SLOT.label - 10, tw, 20, 10);
  ctx.fillStyle = active ? 'rgba(12, 10, 18, 0.85)' : 'rgba(12, 10, 18, 0.5)';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, cx, SLOT.label + 1);
}

// ---- v0.38: 陣・弱点・残り時間

// 加護の札に書く文字。同じ加護が重なっていれば、足した値にする（+3 が2つで +6）
function buffChips(buffs) {
  const groups = [];
  for (const id of buffs) {
    const g = groups.find((x) => x.id === id);
    if (g) g.n++;
    else groups.push({ id, n: 1 });
  }
  return groups.map(({ id, n }) => ({ id, text: ENCHANT[id].add ? `+${ENCHANT[id].add * n}` : buffText(id) }));
}

// 1マスぶん。j は陣（null なら空きマス）、sel はラティシアが選んでいるマスか
function drawJin(ctx, w, h, j, sel) {
  const cx = w / 2;
  const cy = JIN.ey;
  const alive = !!j && j.hp > 0;
  const { rx, ry } = JIN;
  const ellipse = (k = 1) => {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * k, ry * k, 0, 0, Math.PI * 2);
  };
  // 加護の札（上の行）。壊れた陣では効かないので灰色にする
  if (j?.buffs.length) {
    const chips = buffChips(j.buffs);
    ctx.font = font(16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ws = chips.map((c) => ctx.measureText(c.text).width + 16);
    let x = cx - (ws.reduce((a, b) => a + b, 0) + 4 * (chips.length - 1)) / 2;
    chips.forEach((c, i) => {
      rr(ctx, x, 6, ws[i], 26, 13);
      ctx.fillStyle = alive ? ENCH_COL[c.id] : '#77777e';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = alive ? '#ffffff' : '#b9b9c0';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(c.text, x + ws[i] / 2, 20);
      x += ws[i] + 4;
    });
  }
  if (sel) {
    ctx.save();
    ctx.shadowColor = C.gold;
    ctx.shadowBlur = 16;
    ellipse(1.1);
    ctx.lineWidth = 6;
    ctx.strokeStyle = C.gold;
    ctx.stroke();
    ctx.restore();
  }
  if (alive) {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    g.addColorStop(0, '#ffe2c4');
    g.addColorStop(0.55, C.p2Light);
    g.addColorStop(1, C.p2);
    ellipse();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ellipse(0.72);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.stroke();
    // 魔法陣らしく、内側の輪に沿って小さな菱形を並べる
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.3;
      const x = cx + Math.cos(a) * rx * 0.86;
      const y = cy + Math.sin(a) * ry * 0.86;
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(x, y + 4);
      ctx.lineTo(x - 5, y);
      ctx.closePath();
      ctx.fill();
    }
  } else if (j) {
    ellipse();
    ctx.fillStyle = 'rgba(70, 68, 78, 0.62)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 7]);
    ctx.strokeStyle = '#3c3a44';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#26242c';
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.55, cy - 9);
    ctx.lineTo(cx - 12, cy + 3);
    ctx.lineTo(cx + 6, cy - 7);
    ctx.lineTo(cx + rx * 0.5, cy + 10);
    ctx.stroke();
  } else {
    ellipse();
    ctx.fillStyle = 'rgba(30, 26, 44, 0.16)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(40, 34, 60, 0.6)';
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // 体力（陣の真ん中）
  const text = alive ? `${j.hp}/${j.maxHp}` : j ? '破壊' : '';
  if (text) {
    ctx.font = font(alive ? 24 : 18);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = alive ? PDARK.p2 : '#1c1a22';
    ctx.strokeText(text, cx, cy + 1);
    ctx.fillStyle = alive ? '#ffffff' : '#cfcfd6';
    ctx.fillText(text, cx, cy + 1);
  }
}

// ルスカーの照準: 白い十字と輪（明るい背景でも見えるよう濃い縁つき）
function drawReticle(ctx, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  for (const [lw, col] of [[13, 'rgba(20, 16, 30, 0.85)'], [6, '#ffffff']]) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = col;
    ctx.beginPath();
    ctx.arc(cx, cy, 30, 0, Math.PI * 2);
    ctx.moveTo(cx - 52, cy); ctx.lineTo(cx - 14, cy);
    ctx.moveTo(cx + 14, cy); ctx.lineTo(cx + 52, cy);
    ctx.moveTo(cx, cy - 52); ctx.lineTo(cx, cy - 14);
    ctx.moveTo(cx, cy + 14); ctx.lineTo(cx, cy + 52);
    ctx.stroke();
  }
  ctx.fillStyle = '#ff5a3c';
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
}

// 発射待ちの弾の列（ルスカーの頭上）
function drawVolleyRow(ctx, w, h, list) {
  rr(ctx, 2, 4, w - 4, h - 8, 18);
  ctx.fillStyle = 'rgba(30, 22, 52, 0.82)';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(22);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('発射待ち', 18, h / 2 + 1);
  list.slice(0, 8).forEach((crit, i) => {
    ctx.save();
    ctx.translate(130 + i * 28, h / 2);
    if (crit) {
      ctx.shadowColor = '#ffd86a';
      ctx.shadowBlur = 12;
    }
    drawBulletShape(ctx, 0, 0, crit ? 0.42 : 0.36);
    ctx.restore();
  });
}

// 弱点の予兆: 縮んでいく輪
function drawWeakCue(ctx, w, h) {
  // 明るい背景でも見えるよう、濃い縁の上に赤い破線を重ねる
  ctx.setLineDash([30, 16]);
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 20, 0, Math.PI * 2);
  ctx.lineWidth = 13;
  ctx.strokeStyle = 'rgba(40, 10, 10, 0.85)';
  ctx.stroke();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#ff5a3c';
  ctx.stroke();
}

// 弱点: 赤い的と、四方に伸びる光
function drawWeakMark(ctx, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.shadowColor = '#ff5a3c';
  ctx.shadowBlur = 22;
  ctx.fillStyle = '#fff6d8';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 ? 22 : 74;
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#e02a24';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

// 残り時間の秒数
function drawClock(ctx, w, h, sec, col) {
  rr(ctx, 2, 4, w - 4, h - 8, (h - 8) / 2);
  ctx.fillStyle = 'rgba(20, 22, 26, 0.82)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = col;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = font(15);
  ctx.fillStyle = '#cfd8dc';
  ctx.fillText('残り', 16, h / 2 + 1);
  ctx.textAlign = 'right';
  ctx.font = font(32);
  ctx.fillStyle = col;
  ctx.fillText(String(sec), w - 34, h / 2 + 2);
  ctx.font = font(15);
  ctx.fillStyle = '#cfd8dc';
  ctx.fillText('秒', w - 14, h / 2 + 5);
}

// マスを選んでいる間の、選んだマスを指す三角
function drawAimArrow(ctx, w, h) {
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(w / 2, h - 4);
  ctx.lineTo(6, 6);
  ctx.lineTo(w - 6, 6);
  ctx.closePath();
  ctx.fillStyle = C.gold;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
}

// 弾丸／アルカナのアイコンの i 番目の粒の位置（0 が真上、時計回り）
function slotNode(i, cx, cy) {
  const a = -Math.PI / 2 + (i * Math.PI * 2) / RULES.stockMax;
  return [cx + Math.cos(a) * (SLOT.r + 11), cy + Math.sin(a) * (SLOT.r + 11)];
}

// 中央の3つの菱形（画面案の飾り）
function drawLog(ctx, w, h, lines) {
  rr(ctx, 0, 0, w, h, 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.fill();
  ctx.font = font(12);
  ctx.fillStyle = 'rgba(30, 30, 30, 0.55)';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('BATTLE LOG', 14, 14);
  ctx.font = font(14, 500);
  lines.slice(-4).forEach((line, i, arr) => {
    ctx.fillStyle = `rgba(20,20,20,${0.4 + (0.6 * (i + 1)) / arr.length})`;
    ctx.fillText(line, 14, 36 + i * 19);
  });
}

function drawCenterText(ctx, w, h, text, color, size, sub) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = font(size);
  ctx.lineWidth = Math.max(4, size / 7);
  ctx.strokeStyle = 'rgba(16, 12, 22, 0.9)';
  const y = sub ? h / 2 - size * 0.32 : h / 2;
  ctx.strokeText(text, w / 2, y);
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, y);
  if (sub) {
    ctx.font = font(size * 0.4, 800);
    ctx.lineWidth = 6;
    ctx.strokeText(sub, w / 2, y + size * 0.82);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sub, w / 2, y + size * 0.82);
  }
}

function drawBanner(ctx, w, h, text, sub, color) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(10, 14, 20, 0)');
  g.addColorStop(0.2, 'rgba(10, 14, 20, 0.78)');
  g.addColorStop(0.8, 'rgba(10, 14, 20, 0.78)');
  g.addColorStop(1, 'rgba(10, 14, 20, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 30, w, h - 60);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(w * 0.15, 30, w * 0.7, 3);
  ctx.fillRect(w * 0.15, h - 33, w * 0.7, 3);
  ctx.globalAlpha = 1;
  drawCenterText(ctx, w, h, text, color, 76, sub);
}

function drawRing(ctx, w, h, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 10;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 20, 0, Math.PI * 2);
  ctx.stroke();
}

function drawSlash(ctx, w, h) {
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ffe9c2';
  ctx.shadowBlur = 12;
  for (const [o, lw] of [[-36, 7], [0, 10], [36, 7]]) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(30 + o, 40);
    ctx.quadraticCurveTo(w / 2 + o + 30, h / 2, w - 50 + o, h - 30);
    ctx.stroke();
  }
}

function drawParryBand(ctx, w, h, active) {
  ctx.fillStyle = 'rgba(22, 30, 26, 0.92)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(0, 0, w, 4);
  ctx.fillRect(0, h - 4, w, 4);
  const cy = TRACK.top - 100;
  const { x0, x1 } = TRACK;
  const half = (x1 - x0) / 2;
  const cx = (x0 + x1) / 2;
  rr(ctx, x0 - 34, cy - 28, x1 - x0 + 68, 56, 28);
  ctx.fillStyle = '#2c2c2c';
  ctx.fill();
  rr(ctx, x0, cy - 19, x1 - x0, 38, 19);
  ctx.fillStyle = '#9a8070';
  ctx.fill();
  const sz = half * (1 - RULES.parry.successAcc);
  rr(ctx, cx - sz, cy - 14, sz * 2, 28, 14);
  ctx.fillStyle = '#d9686d';
  ctx.fill();
  const pz = half * (1 - RULES.parry.perfectAcc);
  rr(ctx, cx - pz, cy - 9, pz * 2, 18, 9);
  ctx.fillStyle = '#ffb3b6';
  ctx.fill();
  // 一人モードはバー1本（1P のマーカーを使い、止めた位置を構えている全員に適用する）
  for (const [pid, x] of SOLO ? [['p1', 120]] : [['p1', 120], ['p2', w - 120]]) {
    ctx.globalAlpha = active.includes(pid) ? 1 : 0.25;
    ctx.beginPath();
    ctx.arc(x, cy, 54, 0, Math.PI * 2);
    ctx.fillStyle = SOLO ? '#8a6a2a' : pid === 'p1' ? '#7a45d0' : '#c86a38';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(SOLO ? 24 : 30);
    ctx.fillText(SOLO ? 'パリィ' : LABEL[pid], x, cy - 9);
    ctx.font = font(15);
    ctx.fillText(keysOf(pid).use, x, cy + 20);
    ctx.globalAlpha = 1;
  }
}

function drawMarker(ctx, w, h, color) {
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  rr(ctx, w / 2 - 8, 6, 16, h - 12, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 3;
  ctx.strokeStyle = color;
  ctx.stroke();
}

// 操作の一覧の箱。二人モードは 1P／2P の2つ、一人モードは1つ
function drawKeyBox(ctx, x, y, w, { title, col, light, rows, tagline, status, ok }) {
  const h = 124 + rows.length * 34;
  rr(ctx, x, y, w, h, 18);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fill();
  ctx.lineWidth = ok ? 4 : 2;
  ctx.strokeStyle = ok ? '#8ef0b0' : light;
  ctx.stroke();
  rr(ctx, x, y, w, 64, [18, 18, 0, 0]);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = font(32);
  ctx.fillText(title, x + 24, y + 33);
  rows.forEach(([key, desc], i) => {
    const yy = y + 94 + i * 34;
    rr(ctx, x + 24, yy - 14, 110, 28, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = font(17);
    ctx.textAlign = 'center';
    ctx.fillText(key, x + 79, yy + 1);
    ctx.textAlign = 'left';
    ctx.font = font(19, 500);
    ctx.fillText(desc, x + 150, yy + 1);
  });
  ctx.font = font(18);
  ctx.fillStyle = light;
  ctx.fillText(tagline, x + 24, y + h - 24);
  ctx.textAlign = 'right';
  ctx.font = font(20);
  ctx.fillStyle = ok ? '#8ef0b0' : 'rgba(255,255,255,0.65)';
  ctx.fillText(status, x + w - 24, y + 33);
  return y + h;
}

function roleBox(ctx, x, y, pid, ready) {
  const k = KEYS[pid];
  return drawKeyBox(ctx, x, y, 480, {
    title: `${LABEL[pid]}  ${NAME[pid]}`, col: PCOL[pid], light: PLIGHT[pid],
    rows: [
      [k.move, 'カード選択'], [k.use, 'カードを使う／パリィを止める'], [k.stock, pid === 'p1' ? '弾丸を撃つ（光った弱点を狙う）' : 'アルカナで陣を張る／直す'],
      [k.reroll, TURN ? '手札を引き直す（1ターン1回）' : '手札を引き直す'], [k.undo, '直前の行動を取り消す'], ...(TURN ? [[k.end, 'ターン終了']] : []),
    ],
    tagline: pid === 'p1' ? '弱点を見張って、弾丸を撃ち込む' : '陣を張って守り、加護で弾丸を強くする',
    status: ready ? '準備OK ✓' : `${k.use} で準備`, ok: ready,
  });
}

// 一人モードの山札の分け方（タイトル・リザルトで W / S で切り替え）
function drawDeckTabs(ctx, w, y) {
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = font(20, 500);
  ctx.fillStyle = '#b9d3d8';
  const x0 = w / 2 - 230;
  ctx.fillText('山札（W / S）', x0 - 14, y + 22);
  const mixed = TURN ? RULES.turn.soloHandSize : RULES.soloHandSize;
  const half = TURN ? RULES.turn.soloHandSize / 2 : RULES.handSize;
  drawTabs(ctx, x0, y, [[`キャラ別・手札 ${half}:${half}`, SPLIT], [`混ぜる・手札${mixed}枚`, !SPLIT]]);
}

function drawTabs(ctx, x0, y, tabs, tw = 236) {
  tabs.forEach(([text, on], i) => {
    const x = x0 + i * (tw + 14);
    const w = tw;
    rr(ctx, x, y, w, 44, 22);
    ctx.fillStyle = on ? SOLO_COL : 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = on ? SOLO_COL : 'rgba(255,255,255,0.35)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = font(20);
    ctx.fillStyle = on ? '#1a1408' : 'rgba(255,255,255,0.7)';
    ctx.fillText(text, x + w / 2, y + 23);
  });
}

function soloBox(ctx, x, y) {
  const k = SOLO_KEYS;
  return drawKeyBox(ctx, x, y, 620, {
    title: `${NAME.p1}＆${NAME.p2}`, col: '#5a4a2a', light: SOLO_COL,
    rows: [
      [k.solo.move, SPLIT
        ? `カード選択（ルスカー${TURN ? RULES.turn.soloHandSize / 2 : RULES.handSize}枚＋ラティシア${TURN ? RULES.turn.soloHandSize / 2 : RULES.handSize}枚）`
        : `カード選択（2人のカードが混ざった手札${TURN ? RULES.turn.soloHandSize : RULES.soloHandSize}枚）`], [k.solo.use, 'カードを使う／パリィを止める'],
      [`${k.p1.stock} ／ ${k.p2.stock}`, 'ルスカーの弾丸を撃つ／ラティシアのアルカナを発動待ちに'],
      [k.solo.reroll, TURN ? '手札を引き直す（1ターン1回）' : '手札を引き直す（敵の行動までに1回）'], [k.solo.undo, '直前の行動を取り消す'],
      ...(TURN ? [[k.solo.end, 'ターン終了']] : []), [`${ITEM_KEYS[0]}〜${ITEM_KEYS.at(-1)}`, 'アイテムを使う'],
    ],
    tagline: '2人の主人公を1人で操作する',
    status: 'SPACE で開始', ok: false,
  });
}

function drawTitle(ctx, w, h, ready) {
  ctx.fillStyle = 'rgba(8, 14, 18, 0.8)';
  ctx.fillRect(0, 0, w, h);
  drawBird(ctx, w / 2 + 8, 190, 2.4, '#e6dcff');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f4efe2';
  ctx.font = font(96);
  ctx.fillText('BATTLE MOCK', w / 2, 330);
  ctx.font = font(30, 500);
  ctx.fillStyle = '#b9d3d8';
  ctx.fillText('二人モード（1ターン30秒・1P はマウス）　戦闘モック v0.44', w / 2, 398);
  ctx.font = font(22, 500);
  ctx.fillStyle = '#93abb1';
  // v0.35（2026-11-06 会議）: マルチを優先し、一人モードの更新は v0.34 で止める
  ctx.fillText('一人モードは v0.34 で更新停止（URL に ?solo を付けると v0.34 の一人モードが開く）', w / 2, 450);
  let bottom;
  if (SOLO) {
    bottom = soloBox(ctx, w / 2 - 310, 552);
    drawDeckTabs(ctx, w, bottom + 16);
    bottom += 78;
  } else {
    bottom = roleBox(ctx, w / 2 - 500, 560, 'p1', ready.p1);
    roleBox(ctx, w / 2 + 20, 560, 'p2', ready.p2);
  }
  ctx.textAlign = 'center';
  ctx.font = font(30);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(SOLO ? 'SPACE または ENTER で開始' : '1P は SPACE、2P は ENTER で準備 ― 2人そろうと開始', w / 2, bottom + 50);
  ctx.font = font(20, 500);
  ctx.fillStyle = '#8fa7ad';
  ctx.fillText('H または右上の歯車：ルールと操作　／　画像素材は使わず、すべてコードで描画しています', w / 2, bottom + 96);
}

function drawResult(ctx, w, h, info, ready) {
  ctx.fillStyle = 'rgba(8, 12, 16, 0.74)';
  ctx.fillRect(0, 0, w, h);
  const win = info.result === 'win';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(150);
  ctx.fillStyle = win ? C.gold : '#ff6b6b';
  ctx.fillText(win ? 'VICTORY' : 'DEFEAT', w / 2, 390);
  ctx.font = font(38);
  ctx.fillStyle = '#ffffff';
  const how = info.winBy === 'cards' ? '攻撃カードをすべて破壊' : '翼竜を撃破';
  ctx.fillText(win ? `ROUND ${info.round} で${how}` : `ROUND ${info.round} で全滅`, w / 2, 520);
  ctx.font = font(26, 500);
  ctx.fillStyle = '#b9d3d8';
  ctx.fillText(`${info.solo ? `一人モード（${info.turn ? 'ターン制' : '行動値制'}・${info.split ? '山札キャラ別' : '山札まぜる'}）` : '二人モード'}　${NAME.p1} HP ${info.hp1}　／　${NAME.p2} HP ${info.hp2}`, w / 2, 580);
  ctx.font = font(30);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(SOLO ? 'SPACE または ENTER でもう一度' : `1P：SPACE ${ready.p1 ? '✓' : '　'}　　2P：ENTER ${ready.p2 ? '✓' : '　'}　　でもう一度`, w / 2, 780);
}

function drawAsk(ctx, w, h, sel) {
  ctx.fillStyle = 'rgba(8, 12, 16, 0.55)';
  ctx.fillRect(0, 0, w, h);
  const bw = 820;
  const bh = 330;
  const x = (w - bw) / 2;
  const y = 300;
  rr(ctx, x, y, bw, bh, 28);
  ctx.fillStyle = 'rgba(16, 26, 32, 0.96)';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = C.gold;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(48);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('出せるカードがなくなりました！', w / 2, y + 74);
  ctx.font = font(26, 500);
  ctx.fillStyle = '#b9d3d8';
  ctx.fillText('手札を引き直しますか？（いいえ ＝ そのまま敵の行動へ）', w / 2, y + 134);
  ['はい', 'いいえ'].forEach((label, i) => {
    const on = i === sel;
    const bx = w / 2 + (i ? 30 : -270);
    rr(ctx, bx, y + 180, 240, 76, 18);
    ctx.fillStyle = on ? C.gold : 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = on ? '#fff3c4' : 'rgba(255, 255, 255, 0.3)';
    ctx.stroke();
    ctx.font = font(36);
    ctx.fillStyle = on ? C.ink : '#e8eef0';
    ctx.fillText(label, bx + 120, y + 219);
  });
  ctx.font = font(20, 500);
  ctx.fillStyle = '#8fa7ad';
  ctx.fillText('A / D または ← / → で選ぶ　SPACE / ENTER で決定　1〜3 でアイテムも使える', w / 2, y + bh + 36);
}

function drawHelp(ctx, w, h) {
  ctx.fillStyle = 'rgba(8, 14, 18, 0.92)';
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = font(44);
  ctx.fillText(`ルールと操作（${SOLO ? '一人' : '二人'}モード）`, 180, 116);
  ctx.font = font(20, 500);
  ctx.fillStyle = '#8fa7ad';
  ctx.fillText('H／ESC／クリックで閉じる', 1490, 116);
  let y = 166;
  for (const [head, body] of helpRows()) {
    ctx.font = font(20);
    ctx.fillStyle = C.gold;
    ctx.fillText(head, 180, y);
    ctx.font = font(17, 500);
    ctx.fillStyle = '#e8eef0';
    for (const line of wrapLines(ctx, body, 1300)) {
      ctx.fillText(line, 420, y);
      y += 23;
    }
    y += 7;
  }
  y += 4;
  ctx.font = font(20);
  ctx.fillStyle = C.gold;
  ctx.fillText('操作', 180, y);
  ctx.font = font(17, 500);
  ctx.fillStyle = '#e8eef0';
  if (SOLO) {
    const k = SOLO_KEYS;
    ctx.fillText(`${k.solo.move}：カード選択　${k.solo.use}：使う／パリィを止める　${k.p1.stock}：${STOCK_ACT.p1}　${k.p2.stock}：${STOCK_ACT.p2}　${k.solo.reroll}：引き直し　${k.solo.undo}：取り消し${TURN ? `　${k.solo.end}：ターン終了` : ''}　${ITEM_KEYS.join('・')}：アイテム`, 420, y);
    return;
  }
  for (const pid of PIDS) {
    const k = KEYS[pid];
    ctx.fillText(`${LABEL[pid]} ${NAME[pid]}　${k.move}：カード選択　${k.use}：使う／パリィを止める　${k.stock}：${STOCK_ACT[pid]}　${k.reroll}：引き直し　${k.undo}：取り消し${TURN ? `　${k.end}：ターン終了` : ''}`, 420, y);
    y += 24;
  }
  ctx.fillText(`アイテム　${ITEM_KEYS.join('・')}（どちらが押してもよい）`, 420, y);
}

// アイテム欄（各1回）。使ったものは暗くする
function drawItems(ctx, w, h, items, active) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(16);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText('アイテム（各1回）', w / 2, 14);
  items.forEach((it, i) => {
    const y = 30 + i * ITEM_BOX.pitch;
    ctx.globalAlpha = it.used ? 0.35 : active ? 1 : 0.7;
    rr(ctx, 4, y, w - 8, ITEM_BOX.pitch - 6, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#1a1a1a';
    ctx.stroke();
    rr(ctx, 12, y + 7, 28, 28, 7);
    ctx.fillStyle = C.buff;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = font(19);
    ctx.textAlign = 'center';
    ctx.fillText(ITEM_KEYS[i], 26, y + 22);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1a1a1a';
    ctx.font = font(17);
    ctx.fillText(it.name, 48, y + 21);
    ctx.font = font(12, 500);
    ctx.fillStyle = '#3a3a3a';
    ctx.fillText(it.used ? '使用済み' : it.text, 12, y + 47);
    ctx.globalAlpha = 1;
  });
}

// v0.41: 墓守の枷の「山札から1枚選ぶ」画面。左に山札の小さいカード（cols 列、rows 行まで見せる）、右に選んでいるカード
const PICK = { w: 1720, h: 760, cols: 12, rows: 4, pitchX: 98, pitchY: 134, x0: 40, y0: 96 };
export function pickCols() { return PICK.cols; }

function drawPick(ctx, w, h, cards, sel) {
  rr(ctx, 4, 4, w - 8, h - 8, 24);
  ctx.fillStyle = 'rgba(14, 10, 24, 0.94)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = C.p1Light;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(30);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('墓守の枷：山札から1枚選んで手札へ', PICK.x0, 50);
  ctx.font = font(18, 500);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText(`${KEYS.p1.move}・W / S で選ぶ　${KEYS.p1.use} で決定（${cards.length}枚）`, PICK.x0 + 560, 52);
  const row0 = Math.max(0, Math.floor(sel / PICK.cols) - (PICK.rows - 1));
  cards.forEach((card, i) => {
    const r = Math.floor(i / PICK.cols) - row0;
    if (r < 0 || r >= PICK.rows) return;
    const x = PICK.x0 + (i % PICK.cols) * PICK.pitchX;
    const y = PICK.y0 + r * PICK.pitchY;
    ctx.save();
    ctx.translate(x, y);
    drawMiniCard(ctx, MINI_W, MINI_H, card);
    if (i === sel) {
      rr(ctx, -4, -4, MINI_W + 8, MINI_H + 8, 12);
      ctx.lineWidth = 5;
      ctx.strokeStyle = C.gold;
      ctx.stroke();
    }
    ctx.restore();
  });
  const card = cards[sel];
  if (card) {
    ctx.save();
    ctx.translate(PICK.x0 + PICK.cols * PICK.pitchX + 50, 110);
    ctx.scale(1.6, 1.6);
    drawCard(ctx, CARD_W, CARD_H, card, { affordable: true, costOk: true, inactive: false });
    ctx.restore();
  }
}

// ------------------------------------------------------------------ View

export class View {
  constructor(root) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x0d1114, 1);
    root.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(0, W, H, 0, -10, 10);
    this.tweens = [];
    this.queue = [];
    this.processing = false;
    this.idleWaiters = [];
    this.regenDrawn = { p1: 0, p2: 0 };
    this.time = 0;
    this.game = null;
    this.cursor = { p1: 0, p2: 0 };
    this.phase = 'title';
    this.disp = null;
    this.logLines = [];
    this.parry = null;
    this.helpOpen = false;
    this.overlayState = null;
    this.reveal = null; // 敵が使っているカード { slot, card, dmg }
    this.onFrame = null; // 毎フレーム呼ぶ（main.js が残り時間と弱点を進める）
    this.aim = null; // ラティシアが選んでいるマス
    this.jinDisp = []; // 陣の表示用の写し（演出に合わせて書き換える）
    this.clockSec = null;
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    this.renderer.setSize(Math.floor(W * s), Math.floor(H * s));
  }

  async init() {
    await loadFonts();
    this.build();
    this.renderer.domElement.addEventListener('pointerdown', (e) => this.onPointer(e));
    this.renderer.domElement.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.onShoot = null; // main.js: 準備フェーズのクリック（ルスカーが撃つ）。受けたら true
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      this.update(dt);
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // 確認用: requestAnimationFrame を使わずに時間を進める（タブが非表示でも動かせる）
  async step(ms, dt = 16) {
    for (let t = 0; t < ms; t += dt) {
      this.update(dt);
      for (let i = 0; i < 30; i++) await null;
    }
    this.renderer.render(this.scene, this.camera);
  }

  // 確認用: 論理座標の矩形を切り出して PNG にする
  capture(x = 0, y = 0, w = W, h = H, outW = w) {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const k = src.width / W;
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = Math.round((outW * h) / w);
    out.getContext('2d').drawImage(src, x * k, y * k, w * k, h * k, 0, 0, out.width, out.height);
    return new Promise((res) => out.toBlob(res, 'image/png'));
  }

  // ---------------- tween

  tween(target, to, ms, ease = 'out', delay = 0) {
    return new Promise((res) => {
      this.tweens.push({ target, to, ms: Math.max(1, ms), ease: EASE[ease], t: -delay, from: null, res });
    });
  }

  wait(ms) {
    return this.tween({}, {}, ms, 'linear');
  }

  killTweens(target) {
    this.tweens = this.tweens.filter((tw) => {
      if (tw.target !== target) return true;
      tw.res();
      return false;
    });
  }

  updateTweens(dt) {
    const list = this.tweens;
    for (let i = list.length - 1; i >= 0; i--) {
      const tw = list[i];
      tw.t += dt;
      if (tw.t < 0) continue;
      if (!tw.from) {
        tw.from = {};
        for (const k in tw.to) tw.from[k] = tw.target[k];
      }
      const p = Math.min(1, tw.t / tw.ms);
      const e = tw.ease(p);
      for (const k in tw.to) tw.target[k] = tw.from[k] + (tw.to[k] - tw.from[k]) * e;
      if (p >= 1) {
        list.splice(i, 1);
        tw.res();
      }
    }
  }

  // ---------------- 構築

  build() {
    const bg = canvasPlane(W, H, drawBackground, { scale: 1, layer: L.bg });
    at(bg.mesh, W / 2, H / 2);
    this.scene.add(bg.mesh);
    this.buildHeader();
    this.buildEnemy();
    this.buildCharacters();
    this.buildField();
    this.buildPanels();
    this.buildHands();
    this.buildParry();
    this.buildOverlays();
  }

  buildHeader() {
    this.roundPlane = canvasPlane(300, 80, null, { layer: L.header + 3 });
    at(this.roundPlane.mesh, 160, 52);
    this.scene.add(this.roundPlane.mesh);
    this.gear = canvasPlane(124, 124, drawGear, { layer: L.header + 3 });
    at(this.gear.mesh, GEAR.x, GEAR.top);
    this.scene.add(this.gear.mesh);
    this.phasePill = canvasPlane(560, 42, null, { layer: L.header + 2 });
    at(this.phasePill.mesh, 790, 168);
    this.scene.add(this.phasePill.mesh);
    this.logPlane = canvasPlane(360, 112, (ctx, w, h) => drawLog(ctx, w, h, []), { layer: L.log });
    // 吹き出しと重ならないよう左上（ROUND の下）に置く
    at(this.logPlane.mesh, 225, 150);
    this.scene.add(this.logPlane.mesh);
  }

  buildEnemy() {
    // 敵カードは表向きで並べる（HP が変わるので1枚ずつ描く）
    this.enemySlots = [];
    for (let i = 0; i < 5; i++) {
      const plane = canvasPlane(ESLOT.w, ESLOT.h, null, { layer: L.enemyCards, scale: Math.max(RES, 1.5) * 1.5 });
      const m = plane.mesh;
      at(m, ESLOT.xs[i], ESLOT.top);
      m.userData.home = m.position.clone();
      m.userData.plane = plane;
      this.scene.add(m);
      this.enemySlots.push(m);
    }
    this.revealCard = canvasPlane(240, 330, null, { layer: L.reveal, scale: RES * 1.25 });
    this.revealCard.mesh.visible = false;
    this.scene.add(this.revealCard.mesh);

    // 灯火の翼竜（胴・翼・ランタンを別パーツにして動かす）
    this.enemyRig = at(new THREE.Group(), POS.enemy.x, POS.enemy.top);
    this.enemyBob = new THREE.Group();
    // 画面案の竜の大きさに合わせて少し縮める
    this.enemyBob.scale.set(0.85, 0.85, 1);
    this.enemyRig.add(this.enemyBob);
    this.enemyMats = [];
    const wing = (shade, layer, mirror) => {
      const pivot = new THREE.Group();
      const plane = canvasPlane(340, 220, (ctx, w, h) => drawWing(ctx, w, h, shade), { layer });
      plane.mesh.position.set(146, 86, 0);
      pivot.add(plane.mesh);
      if (mirror) pivot.scale.x = -1;
      this.enemyMats.push(plane.mesh.material);
      return pivot;
    };
    this.wingL = wing('#2c2c31', L.enemy - 1, true);
    this.wingL.position.set(12, 18, 0);
    this.wingR = wing('#3b3b41', L.enemy + 1, false);
    this.wingR.position.set(28, 6, 0);
    const body = canvasPlane(420, 430, drawWyvern, { layer: L.enemy });
    this.enemyMats.push(body.mesh.material);
    this.lantern = new THREE.Group();
    this.lantern.position.set(-30, 16, 0);
    const lamp = canvasPlane(90, 130, drawLantern, { layer: L.enemy + 2 });
    lamp.mesh.position.set(0, -61, 0);
    this.enemyMats.push(lamp.mesh.material);
    this.glow = texPlane(glowTexture('90,200,255'), 240, 240, L.enemy + 3, { blending: THREE.AdditiveBlending });
    this.glow.position.set(0, -73, 0);
    this.lantern.add(lamp.mesh, this.glow);
    this.enemyBob.add(this.wingL, body.mesh, this.wingR, this.lantern);
    const shadow = canvasPlane(360, 70, drawShadow, { layer: L.enemy - 2 });
    shadow.mesh.position.set(10, -(GROUND.top - POS.enemy.top), 0);
    this.enemyMats.push(shadow.mesh.material);
    this.enemyFade = { v: 1 };
    this.enemyRig.add(shadow.mesh);
    this.scene.add(this.enemyRig);
    this.enemyHp = canvasPlane(400, 42, null, { layer: L.charUi });
    at(this.enemyHp.mesh, POS.enemy.x, 265);
    this.actionPlane = canvasPlane(320, 100, null, { layer: L.charUi });
    at(this.actionPlane.mesh, POS.enemy.x, 195);
    this.enemyName = canvasPlane(460, 80, null, { layer: L.charUi });
    at(this.enemyName.mesh, POS.enemy.x, 642);
    this.scene.add(this.enemyHp.mesh, this.actionPlane.mesh, this.enemyName.mesh);
  }

  buildCharacters() {
    this.chars = {};
    for (const pid of PIDS) {
      const { x, feet } = POS[pid];
      const root = at(new THREE.Group(), x, feet);
      const shadow = canvasPlane(240, 56, drawShadow, { layer: L.chars - 1 });
      root.add(shadow.mesh);
      const bob = new THREE.Group();
      root.add(bob);
      const sprite = canvasPlane(260, 340, (ctx, w, h) => drawHero(ctx, w, h, pid), { layer: L.chars + (pid === 'p1' ? 1 : 0) });
      sprite.mesh.position.y = 170;
      bob.add(sprite.mesh);
      this.scene.add(root);
      // v0.41: 状態の札を2行出せるよう高くした（HP バーの位置は v0.40 と同じ）
      const panel = canvasPlane(300, 98, null, { layer: L.charUi });
      at(panel.mesh, x + 25, feet - 388);
      this.scene.add(panel.mesh);
      this.chars[pid] = { root, bob, sprite, panel, home: root.position.clone() };
    }
  }

  // v0.38: 陣のマス・弱点・残り時間・マス選びの目印
  buildField() {
    this.jinPlanes = [];
    for (let i = 0; i < RULES.jin.slots; i++) {
      const pl = canvasPlane(JIN.w, JIN.h, null, { layer: L.field, scale: Math.max(RES, 1.5) });
      at(pl.mesh, jinX(i), JIN.cy - JIN.ey + JIN.h / 2);
      pl.mesh.userData.home = pl.mesh.position.clone();
      this.scene.add(pl.mesh);
      this.jinPlanes.push(pl);
    }
    this.aimArrow = canvasPlane(44, 38, drawAimArrow, { layer: L.fx });
    this.aimArrow.mesh.visible = false;
    this.aimHint = canvasPlane(900, 44, null, { layer: L.fx });
    at(this.aimHint.mesh, JIN.cx, 450);
    this.aimHint.mesh.visible = false;
    this.scene.add(this.aimArrow.mesh, this.aimHint.mesh);
    this.weakCue = canvasPlane(240, 240, drawWeakCue, { layer: L.fx });
    this.weakMark = canvasPlane(170, 170, drawWeakMark, { layer: L.fx + 1 });
    this.weakCue.mesh.visible = this.weakMark.mesh.visible = false;
    this.weakAt = { x: POS.enemy.x, top: POS.enemy.top };
    this.scene.add(this.weakCue.mesh, this.weakMark.mesh);
    // v0.39: ルスカーの照準（マウスに付いて動く）と、発射待ちの弾
    this.reticle = canvasPlane(120, 120, drawReticle, { layer: L.popup - 1 });
    this.reticle.mesh.visible = false;
    this.mouse = { x: POS.enemy.x, top: POS.enemy.top };
    this.volleyPlane = canvasPlane(360, 64, null, { layer: L.charUi + 1 });
    at(this.volleyPlane.mesh, POS.p1.x + 40, 300);
    this.volleyPlane.mesh.visible = false;
    this.volleyDisp = [];
    this.scene.add(this.reticle.mesh, this.volleyPlane.mesh);
    // 残り時間: 秒数の札と、減っていくバー（バーは毎フレーム動くので、canvas ではなく板の伸び縮みで出す）
    this.clockPlane = canvasPlane(140, 56, null, { layer: L.header + 2 });
    at(this.clockPlane.mesh, CLOCK.x, CLOCK.top);
    const bar = (color, opacity, layer) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, CLOCK.bar.h),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }),
      );
      m.renderOrder = layer;
      return m;
    };
    this.clockBack = bar(0x14161a, 0.6, L.header + 1);
    this.clockFill = bar(0x55b6cc, 1, L.header + 2);
    const bw = CLOCK.bar.x1 - CLOCK.bar.x0;
    at(this.clockBack, CLOCK.bar.x0 + bw / 2, CLOCK.bar.top);
    this.clockBack.scale.x = bw + 6;
    this.clockBack.scale.y = 1.6;
    this.clockPlane.mesh.visible = this.clockBack.visible = this.clockFill.visible = false;
    this.scene.add(this.clockPlane.mesh, this.clockBack, this.clockFill);
  }

  // 左右の端の丸アイコン（弾丸／アルカナ・墓地・山札・引き直し）と操作のヒント
  buildPanels() {
    this.stocks = {};
    this.trash = {};
    this.hints = {};
    this.piles = {};
    // canvas の中心と丸の中心のずれを足して置く
    const slot = (pid, kind, draw) => {
      const pl = canvasPlane(SLOT.w, SLOT.h, draw, { layer: L.panels });
      at(pl.mesh, SIDE[pid], SIDE.tops[kind] + SLOT.h / 2 - SLOT.cy);
      this.scene.add(pl.mesh);
      return pl;
    };
    for (const pid of PIDS) {
      this.stocks[pid] = slot(pid, 'stock');
      this.piles[pid] = { grave: slot(pid, 'grave'), deck: slot(pid, 'deck') };
      // コスト表示は手札より手前（選んで持ち上げたカードよりは奥）。位置はモードで変わるので applyMode で置く
      const cb = canvasPlane(COST_BOX.w, COST_BOX.h, null, { layer: L.cards + 3.45 });
      this.scene.add(cb.mesh);
      this.costBoxes ??= {};
      this.costBoxes[pid] = cb;
      // 引き直しはアイテム欄の横。位置はモードで変わるので applyMode で置く
      const re = canvasPlane(SLOT.w, SLOT.h, (ctx, w, h) => drawRerollSlot(ctx, w, h, `${KEYS[pid].reroll} 引き直し`), { layer: L.panels });
      this.scene.add(re.mesh);
      this.trash[pid] = re;
      const hint = canvasPlane(640, 40, null, { layer: L.panels });
      this.scene.add(hint.mesh);
      this.hints[pid] = hint;
    }
    // 一人モードの操作ヒントは手札の真上に1本
    const solo = canvasPlane(1180, 40, null, { layer: L.panels });
    this.scene.add(solo.mesh);
    this.hints.solo = solo;
    // 敵が動くときの掛け合いの吹き出し（ターン制）
    this.bubbles = {};
    for (const pid of PIDS) {
      const b = canvasPlane(330, 92, null, { layer: L.banner - 1 });
      at(b.mesh, BUBBLE_X[pid], 255);
      b.mesh.visible = false;
      this.scene.add(b.mesh);
      this.bubbles[pid] = b;
    }
    // v0.6 までの中央の3つの菱形（意味なし）はアイテム欄に置き換えた
    this.itemPlane = canvasPlane(ITEM_BOX.w, ITEM_BOX.h, null, { layer: L.panels });
    this.scene.add(this.itemPlane.mesh);
  }

  buildHands() {
    this.hands = { p1: [], p2: [], solo: [] };
    for (const hid of Object.keys(this.hands)) {
      const n = hid === 'solo'
        ? Math.max(RULES.soloHandSize, RULES.handSize * 2, RULES.turn.soloHandSize)
        : Math.max(RULES.handSize, RULES.turn.handSize) + (hid === 'p1' ? RULES.ruskar.extraSlots : 0);
      const col = hid === 'solo' ? SOLO_COL : PLIGHT[hid];
      for (let i = 0; i < n; i++) {
        const group = at(new THREE.Group(), FAN[hid].cx, FAN.one.top);
        const glow = canvasPlane(CARD_W + 50, CARD_H + 50, (ctx, w, h) => drawCardGlow(ctx, w, h, col), { layer: L.cards - 1 });
        glow.mesh.visible = false;
        const card = canvasPlane(CARD_W, CARD_H, null, { layer: L.cards, scale: Math.min(2.5, RES * 1.3) });
        group.add(glow.mesh, card.mesh);
        this.scene.add(group);
        this.hands[hid].push({ group, glow, card, home: group.position.clone(), lift: 0, slide: { y: 0 }, shake: { x: 0 }, key: null });
      }
    }
  }

  buildParry() {
    const group = new THREE.Group();
    group.visible = false;
    const band = canvasPlane(W, 230, null, { scale: 1, layer: L.parry });
    at(band.mesh, W / 2, 215);
    const title = canvasPlane(1100, 50, null, { layer: L.parry + 4 });
    at(title.mesh, W / 2, 132);
    const markers = {};
    const ratings = {};
    for (const pid of PIDS) {
      markers[pid] = canvasPlane(34, 108, (ctx, w, h) => drawMarker(ctx, w, h, PLIGHT[pid]), { layer: L.parry + 2 });
      ratings[pid] = canvasPlane(300, 64, null, { layer: L.parry + 3 });
      group.add(markers[pid].mesh, ratings[pid].mesh);
    }
    group.add(band.mesh, title.mesh);
    this.scene.add(group);
    this.parryUi = { group, band, title, markers, ratings };
  }

  buildOverlays() {
    this.flashPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false }),
    );
    this.flashPlane.renderOrder = L.flash;
    at(this.flashPlane, W / 2, H / 2);
    this.scene.add(this.flashPlane);
    this.bannerPlane = canvasPlane(1500, 220, null, { layer: L.banner });
    at(this.bannerPlane.mesh, W / 2, 560);
    this.bannerPlane.mesh.visible = false;
    this.scene.add(this.bannerPlane.mesh);
    this.overlay = canvasPlane(W, H, null, { scale: RES, layer: L.overlay });
    at(this.overlay.mesh, W / 2, H / 2);
    this.overlay.mesh.visible = false;
    this.scene.add(this.overlay.mesh);
    // v0.41: 墓守の枷で山札から1枚選ぶ
    this.pickPlane = canvasPlane(PICK.w, PICK.h, null, { layer: L.overlay });
    at(this.pickPlane.mesh, W / 2, 470);
    this.pickPlane.mesh.visible = false;
    this.scene.add(this.pickPlane.mesh);
    this.helpPlane = canvasPlane(W, H, drawHelp, { scale: RES, layer: L.help });
    at(this.helpPlane.mesh, W / 2, H / 2);
    this.helpPlane.mesh.visible = false;
    this.scene.add(this.helpPlane.mesh);
  }

  showPick(cards, sel) {
    this.pickPlane.mesh.visible = true;
    this.pickPlane.draw((ctx, w, h) => drawPick(ctx, w, h, cards, sel));
  }

  hidePick() {
    this.pickPlane.mesh.visible = false;
  }

  // ---------------- 毎フレーム

  update(dt) {
    this.time += dt;
    const t = this.time / 1000;
    this.updateTweens(dt);

    for (const pid of PIDS) {
      const c = this.chars[pid];
      const ph = pid === 'p1' ? 0 : 1.9;
      c.bob.position.y = Math.sin(t * 2.2 + ph) * 4;
      c.sprite.mesh.scale.y = 1 + Math.sin(t * 2.2 + ph + 0.8) * 0.012;
    }

    this.enemyBob.position.y = Math.sin(t * 1.5) * 12;
    const flap = Math.sin(t * 3.4);
    this.wingR.rotation.z = 0.1 + flap * 0.28;
    this.wingL.rotation.z = 0.05 + flap * 0.25;
    this.lantern.rotation.z = Math.sin(t * 1.8 + 0.5) * 0.2;
    this.glow.material.opacity = (0.5 + Math.sin(t * 5.1) * 0.08 + Math.sin(t * 12.7) * 0.04) * this.enemyFade.v;
    this.enemySlots.forEach((m, i) => {
      if (!m.userData.busy) m.rotation.z = Math.sin(t * 1.2 + i * 1.1) * 0.03;
    });

    if (this.game) for (const hid of this.game.handIds()) this.updateFan(hid, dt);

    if (this.parry?.active) this.updateParry(dt);
    if (this.aim) this.aimArrow.mesh.position.y = H - 578 + Math.sin(t * 7) * 5;
    this.onFrame?.(dt);
  }

  // ---------------- 残り時間・弱点・マス選び（v0.38）

  // left が null なら隠す
  setClock(left, total) {
    const show = left != null;
    this.clockPlane.mesh.visible = this.clockBack.visible = this.clockFill.visible = show;
    if (!show) {
      this.clockSec = null;
      return;
    }
    const sec = Math.ceil(left / 1000);
    const hex = sec <= 5 ? 0xe8463c : sec <= 10 ? 0xf0a13a : 0x55b6cc;
    const bw = CLOCK.bar.x1 - CLOCK.bar.x0;
    const f = Math.max(0.0001, Math.min(1, left / total));
    this.clockFill.scale.x = bw * f;
    at(this.clockFill, CLOCK.bar.x0 + (bw * f) / 2, CLOCK.bar.top);
    this.clockFill.material.color.setHex(hex);
    if (sec === this.clockSec) return;
    this.clockSec = sec;
    this.clockPlane.draw((ctx, w, h) => drawClock(ctx, w, h, sec, `#${hex.toString(16).padStart(6, '0')}`));
    // 残り 5 秒からは1秒ごとに札を弾ませる
    if (sec <= 5) {
      const m = this.clockPlane.mesh;
      this.killTweens(m.scale);
      m.scale.set(1.25, 1.25, 1);
      this.tween(m.scale, { x: 1, y: 1 }, 220, 'out');
    }
  }

  // 弱点。state: 'cue' = 予兆（輪が縮む）/ 'show' = 見えている / それ以外 = 出ていない。k はその状態の進み具合 0..1
  // pos は敵の体のどこか（-1..1）。位置は見た目だけ
  setWeak(state, k, pos) {
    const cue = this.weakCue.mesh;
    const mark = this.weakMark.mesh;
    cue.visible = state === 'cue';
    mark.visible = state === 'show';
    if (!cue.visible && !mark.visible) return;
    const x = POS.enemy.x - 15 + pos.x * 85;
    const top = POS.enemy.top - 5 + pos.y * 75;
    this.weakAt = { x, top };
    at(cue, x, top);
    at(mark, x, top);
    if (cue.visible) {
      const sc = 1.7 - 1.25 * k;
      cue.scale.set(sc, sc, 1);
      cue.rotation.z = k * 1.6;
      cue.material.opacity = 0.3 + 0.7 * k;
    } else {
      const sc = 1.25 - 0.25 * Math.min(1, k * 3);
      mark.scale.set(sc, sc, 1);
    }
  }

  // 照準を出すか（準備フェーズでルスカーが動けるときだけ）。出している間はマウスのカーソルを消す
  setReticle(on) {
    if (this.reticle.mesh.visible === on) return;
    this.reticle.mesh.visible = on;
    this.renderer.domElement.style.cursor = on ? 'none' : '';
  }

  onPointerMove(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse = { x: ((e.clientX - rect.left) / rect.width) * W, top: ((e.clientY - rect.top) / rect.height) * H };
    at(this.reticle.mesh, this.mouse.x, this.mouse.top);
  }

  // 発射待ちの弾（金色＝クリティカル）。list は crit の並び
  drawVolley(list = this.volleyDisp) {
    this.volleyDisp = list;
    this.volleyPlane.mesh.visible = list.length > 0;
    if (!list.length) return;
    this.volleyPlane.draw((ctx, w, h) => drawVolleyRow(ctx, w, h, list));
  }

  // 弱点以外を撃った: 狙った所に小さな跡
  shotMark(at) {
    this.ring(at.x, at.top, '#ffffff', 0.8);
  }

  // 弱点を撃ち抜いた
  weakHit() {
    this.weakCue.mesh.visible = this.weakMark.mesh.visible = false;
    this.flash('#fff0c0', 0.3);
    this.ring(this.weakAt.x, this.weakAt.top, C.gold, 1.5);
    this.ring(this.weakAt.x, this.weakAt.top, '#ffffff', 0.8);
  }

  // ラティシアのマス選び。a = { kind: 'arcana' | 'bless', slot, id } か null
  setAim(a) {
    this.aim = a;
    this.aimArrow.mesh.visible = this.aimHint.mesh.visible = !!a;
    if (this.game) this.drawJins();
    if (!a) return;
    at(this.aimArrow.mesh, jinX(a.slot), 578);
    const g = this.game;
    const j = g.jins[a.slot];
    const err = a.kind === 'arcana' ? g.checkJin(a.slot) : g.checkBless(a.slot, a.id);
    const what = err ? DENY[err]
      : a.kind === 'bless' ? `「${ENCHANT[a.id].name}」を付ける` : !j ? '陣を張る' : j.hp === 0 ? '壊れた陣を直す' : '陣を全快にする';
    const k = KEYS[a.pid ?? 'p2'];
    const text = `マス${a.slot + 1}：${what}　　${k.move} 選ぶ　${k.use} 決定　${k.undo} やめる`;
    this.aimHint.draw((ctx, w, h) => drawPill(ctx, w, h, text, { bg: err ? 'rgba(120, 30, 34, 0.92)' : 'rgba(70, 36, 12, 0.92)', size: 21 }));
  }

  drawJins() {
    this.jinPlanes.forEach((pl, i) => pl.draw((ctx, w, h) => drawJin(ctx, w, h, this.jinDisp[i], this.aim?.slot === i)));
  }

  jinPoint(i) {
    return { x: jinX(i), top: JIN.cy };
  }

  denyJin(slot, err) {
    const p = this.jinPoint(slot);
    this.popText(p.x, p.top - 70, DENY[err] ?? '使えない', '#ff8a8a', 30);
    const m = this.jinPlanes[slot].mesh;
    this.shake(m, m.userData.home, 8);
  }

  // 扇: 各枠の位置 u を並べ、選んでいるカードの方へ扇を向ける。d は真上からどれだけ離れているか
  // 手札が全部 reach の内に収まるよう、扇の向きは [最後の u - reach, reach] の範囲に止める
  // 一人モードの山札キャラ別は、カーソルがない側のキャラのカードを「しまう」。扇の端から先を、もっと小さな円（tuck.R）で
  // 急に曲がり下りるように並べる（扇の線に沿った向きのまま、カードどうしは詰めて重ね、少し暗くする）
  updateFan(hid, dt) {
    const fan = FAN[hid];
    const cfg = SOLO ? FAN.one : FAN.duo;
    const tk = cfg.tuck;
    const n = this.game.holder(hid).hand.length;
    if (!n) return;
    // v0.43: 天賦構築の複製（6枚目）にカーソルを置いたままターンが変わると、手札が5枚に戻ってもカーソルが6枚目を指し、
    // 位置が NaN になってルスカーの手札が消えたままになった。カーソルは手札の範囲に収めて使う
    const cur = Math.max(0, Math.min(n - 1, this.cursor[hid] ?? 0));
    const split = SPLIT && hid === 'solo';
    const half = n / 2;
    const side = (k) => (k < half ? 0 : 1);
    const focus = side(cur);
    const tucked = (k) => split && side(k) !== focus;
    const u = [0];
    for (let k = 1; k < n; k++) {
      let step = 1;
      if (split && side(k) !== side(k - 1)) step = 1 + cfg.gap;
      else if (tucked(k)) step = tk.spacing;
      u.push(u[k - 1] + step);
    }
    const last = u[n - 1];
    const lo = last - fan.reach;
    const hi = fan.reach;
    const center = lo > hi ? last / 2 : Math.max(lo, Math.min(hi, u[cur]));
    // 扇（大きな円）の上の、角度 a の位置。y は画面の上からの高さ
    const onFan = (a) => ({ x: fan.cx + fan.R * Math.sin(a), y: cfg.top + fan.R * (1 - Math.cos(a)), a });
    // しまう側: 境目のカード（カーソル側の端）から sign の向きに、扇に接する小さな円で曲がり下りる
    let tuckAt = null;
    if (split) {
      const sign = focus === 0 ? 1 : -1;
      const edge = focus === 0 ? Math.floor(half) - 1 : Math.ceil(half);
      const p0 = onFan((u[edge] - center + sign * tk.first) * fan.step);
      const cx = p0.x - tk.R * Math.sin(p0.a);
      const cy = p0.y - tk.R * (1 - Math.cos(p0.a));
      tuckAt = (k) => {
        const a = p0.a + sign * k * tk.step;
        return { x: cx + tk.R * Math.sin(a), y: cy + tk.R * (1 - Math.cos(a)), a };
      };
    }
    const ease = Math.min(1, dt * 0.018);
    let redraw = false;
    this.hands[hid].forEach((s, i) => {
      if (i >= n) return;
      const isTucked = tucked(i);
      if (s.isTucked !== isTucked) {
        s.isTucked = isTucked;
        redraw = true;
      }
      const k = isTucked ? Math.abs(i - (focus === 0 ? Math.floor(half) : Math.ceil(half) - 1)) : 0;
      const t = isTucked ? tuckAt(k) : onFan((u[i] - center) * fan.step);
      if (isTucked) t.y += tk.drop;
      // 位置・向き・しまい具合は少しずつ目標へ寄せる（並びが変わるときもなめらかに動く）
      if (s.fx == null || !Number.isFinite(s.fx)) Object.assign(s, { fx: t.x, fy: t.y, fa: t.a, tuck: isTucked ? 1 : 0 });
      s.fx += (t.x - s.fx) * ease;
      s.fy += (t.y - s.fy) * ease;
      s.fa += (t.a - s.fa) * ease;
      s.tuck += ((isTucked ? 1 : 0) - s.tuck) * ease;
      const d = s.fa / fan.step;
      const sel = this.phase === 'player' && cur === i && this.game.canAct(hid);
      s.lift += ((sel ? 1 : 0) - s.lift) * Math.min(1, dt * 0.016);
      s.home.x = s.fx;
      s.home.y = H - s.fy;
      s.group.position.x = s.home.x + s.shake.x;
      s.group.position.y = s.home.y + s.lift * cfg.lift + s.slide.y;
      s.group.rotation.z = -s.fa * (1 - s.lift);
      const sc = fan.scale * (1 + s.lift * cfg.zoom) * (1 - 0.06 * Math.min(1, Math.abs(d))) * (1 - s.tuck * (tk?.shrink ?? 0));
      s.group.scale.set(sc, sc, 1);
      const shade = 1 - s.tuck * (tk?.dim ?? 0);
      s.card.mesh.material.color.setRGB(shade, shade, shade);
      s.glow.mesh.visible = sel;
      // 選んでいるカードを一番手前に、残りは真上に近いほど手前に、しまっている側は境目から遠いほど奥に描く
      s.card.mesh.renderOrder = sel ? L.cards + 3.5 : isTucked ? L.cards + 1 - k * 0.2 : L.cards + 3 - Math.min(3, Math.abs(d)) * 0.6;
      s.glow.mesh.renderOrder = L.cards + 3.4;
    });
    if (redraw) this.refreshHands();
  }

  // ---------------- 状態の反映

  bindGame(game, cursor) {
    this.game = game;
    this.cursor = cursor;
    this.logLines = [];
    this.reveal = null;
    this.aim = null;
    this.aimArrow.mesh.visible = this.aimHint.mesh.visible = false;
    this.setWeak('idle', 0, { x: 0, y: 0 });
    this.drawVolley([]);
    this.syncDisp();
    this.applyMode();
    for (const pid of PIDS) {
      const c = this.chars[pid];
      c.sprite.mesh.material.opacity = 1;
      c.root.rotation.z = 0;
    }
    this.enemyMats.forEach((m) => {
      m.color.setRGB(1, 1, 1);
      m.opacity = 1;
    });
    this.enemyFade.v = 1;
    at(this.enemyRig, POS.enemy.x, POS.enemy.top);
    this.enemyRig.scale.set(1, 1, 1);
    this.enemySlots.forEach((m, i) => {
      m.visible = true;
      m.material.opacity = 1;
      m.scale.set(1, 1, 1);
      m.position.copy(m.userData.home);
      m.userData.busy = false;
      this.drawEnemySlot(i);
    });
    this.drawLogPlane();
    this.refresh();
  }

  // 一人／二人で、手札・ヒント・山札ボタン・アイテム欄の出し方を切り替える
  applyMode() {
    SOLO = this.game.solo;
    SPLIT = this.game.split;
    TURN = this.game.turnBased;
    const ids = this.game.handIds();
    // 手札は扇に並べる。枚数はモード・進行・山札の分け方で変わるので、使わない枠は隠す
    for (const [hid, slots] of Object.entries(this.hands)) {
      const n = ids.includes(hid) ? this.game.holder(hid).hand.length : 0;
      slots.forEach((s, i) => {
        s.group.visible = i < n;
        s.key = null;
      });
      // 扇の位置としまい具合は updateFan が最初のフレームで目標どおりに置く
      for (const s of slots) s.fx = null;
    }
    at(this.hints.p1.mesh, FAN.p1.cx, 742);
    at(this.hints.p2.mesh, FAN.p2.cx, 742);
    at(this.hints.solo.mesh, FAN.solo.cx, 742);
    for (const [hid, hint] of Object.entries(this.hints)) {
      hint.mesh.visible = ids.includes(hid);
      hint.draw((ctx, w, h) => drawHint(ctx, w, h, hid));
    }
    // 一人モードの山札・引き直しは左下の1組だけ
    this.trash.p2.mesh.visible = !SOLO;
    for (const pid of PIDS) at(this.trash[pid].mesh, SOLO ? REROLL.solo : REROLL[pid], REROLL.top + SLOT.h / 2 - SLOT.cy);
    const cbPos = SOLO ? COST_BOX.solo : COST_BOX.duo;
    for (const pid of PIDS) at(this.costBoxes[pid].mesh, cbPos[pid], cbPos.top);
    this.costBoxes.p2.mesh.visible = !this.game.pool;
    this.piles.p2.deck.mesh.visible = this.piles.p2.grave.mesh.visible = !SOLO || SPLIT;
    const box = SOLO ? ITEM_BOX.solo : ITEM_BOX.duo;
    at(this.itemPlane.mesh, box.x, box.top);
    this.helpPlane.draw(drawHelp);
  }

  syncDisp() {
    const g = this.game;
    this.disp = {
      p1: { hp: g.players.p1.hp, block: g.players.p1.block },
      p2: { hp: g.players.p2.hp, block: g.players.p2.block },
      enemy: { hp: g.enemy.hp, block: g.enemy.block },
    };
    this.jinDisp = g.jins.map((_, i) => g.jinSnap(i));
  }

  setPhase(phase) {
    this.phase = phase;
    this.refresh();
  }

  refresh() {
    if (!this.game) return;
    this.refreshHands();
    for (const pid of PIDS) this.drawPanel(pid);
    for (const pid of PIDS) this.drawCharPanel(pid);
    this.drawEnemyPanel();
    this.drawStocks();
    this.drawJins();
    this.drawAction();
    this.drawItemPlane();
    this.roundPlane.draw((ctx, w, h) => drawRound(ctx, w, h, this.game.round));
  }

  drawItemPlane() {
    const active = this.phase === 'player' && !this.game.over;
    this.itemPlane.draw((ctx, w, h) => drawItems(ctx, w, h, this.game.items, active));
  }

  drawAction() {
    this.phasePill.draw((ctx, w, h) => drawPhasePill(ctx, w, h, this.phase));
    this.actionPlane.draw((ctx, w, h) => drawActionBar(ctx, w, h, this.game));
  }

  drawStocks() {
    const g = this.game;
    const active = this.phase === 'player';
    for (const pid of PIDS) {
      this.stocks[pid].draw((ctx, w, h) => drawStockSlot(ctx, w, h, pid, g.players[pid], active && g.canAct(pid), this.shotPreview(), g.fireCost(pid)));
    }
  }

  // 次弾を今撃ったときのダメージ（クリティカルでないとき）。弾倉が空なら null
  shotPreview() {
    const g = this.game;
    const top = g.topBullet();
    const p1 = g.players.p1;
    return top ? g.shotDamage(top.card).dmg + p1.nextBonus + (p1.st.urge ?? 0) + g.crumbleBonus() : null;
  }

  drawEnemySlot(i) {
    const card = this.game.enemy.cards[i];
    this.enemySlots[i].userData.plane.draw((ctx, w, h) => drawEnemySlot(ctx, w, h, card));
  }

  drawReveal() {
    const { card, dmg } = this.reveal;
    this.revealCard.draw((ctx, w, h) => drawEnemyCard(ctx, w, h, card, dmg));
  }

  refreshHands() {
    const g = this.game;
    for (const hid of g.handIds()) {
      const hand = g.holder(hid).hand;
      // 天賦構築・墓守の枷で手札が増減するので、枠の表示を合わせる
      this.hands[hid].forEach((s, i) => { s.group.visible = i < hand.length; });
      hand.forEach((card, i) => {
        const s = this.hands[hid][i];
        // コストと使えるかどうかはカードの持ち主のキャラで見る（一人モードは混ざっている）
        const pid = card?.owner ?? hid;
        const err = card ? g.checkCard(pid, card) : null;
        const o = {
          affordable: !err,
          costOk: !card || card.cost <= g.players[pid].cost,
          inactive: this.phase !== 'player' || !g.canAct(hid),
          owner: g.solo,
          tucked: !!s.isTucked,
        };
        const key = `${card?.uid}|${o.affordable}|${o.costOk}|${o.inactive}|${o.owner}|${o.tucked}`;
        if (s.key === key) return;
        s.key = key;
        s.card.draw((ctx, w, h) => drawCard(ctx, w, h, card, o));
      });
    }
  }

  // 山札・墓地と弾丸／アルカナのアイコン（コストはその左上の赤丸）
  // 一人モードで山札を混ぜたときは、共通の山札・墓地を左の1組だけに出す
  drawPanel(pid) {
    const p = this.game.players[pid];
    const pile = this.game.pile(pid);
    const pl = this.piles[pid];
    pl.deck.draw((ctx, w, h) => drawDeckSlot(ctx, w, h, pile.deck.length));
    pl.grave.draw((ctx, w, h) => drawGraveSlot(ctx, w, h, pile.discard));
    this.stocks[pid].draw((ctx, w, h) => drawStockSlot(ctx, w, h, pid, p, this.phase === 'player' && this.game.canAct(pid), this.shotPreview(), this.game.fireCost(pid)));
    // 共有のときは p1 の枠に1つだけ（倒れていても、もう一人が生きていれば使える）
    const shared = !!this.game.pool;
    if (shared && pid === 'p2') return;
    const down = shared ? !this.game.alivePids().length : p.hp <= 0;
    this.drawCost(pid, down, shared);
  }

  drawCost(pid, down, shared = false) {
    const p = this.game.players[pid];
    const regen = this.game.atb ? this.game.regenFrac(pid) : null;
    this.regenDrawn[pid] = regen ?? 0;
    this.costBoxes[pid].draw((ctx, w, h) => drawCostBox(ctx, w, h, pid, p.cost, this.costMax(pid), down, shared, regen));
  }

  // v0.44: 時間でコストが 1 回復した（手札の使える・使えないも変わる）
  costTicked() {
    for (const pid of PIDS) this.drawPanel(pid);
    this.refreshHands();
  }

  // v0.44: 回復の輪を進める（少し動いたときだけ描き直す）
  drawRegen() {
    if (!this.game?.atb) return;
    for (const pid of PIDS) {
      const f = this.game.regenFrac(pid);
      if (Math.abs(f - (this.regenDrawn[pid] ?? 0)) >= 0.02 || (f === 0 && this.regenDrawn[pid])) this.drawCost(pid, this.game.players[pid].hp <= 0);
    }
  }

  // コストの上限: 行動値制は RULES.costMax、ターン制はこのターンの予算
  costMax(pid) {
    const g = this.game;
    return g.turnBased ? g.turnCost(g.round, pid) : g.costCap();
  }

  // コスト表示の画面上の位置（回復の演出に使う）
  costPoint(pid) {
    const pos = SOLO ? COST_BOX.solo : COST_BOX.duo;
    return { x: pos[pid], top: pos.top - COST_BOX.h / 2 + 50 };
  }

  drawCharPanel(pid) {
    this.chars[pid].panel.draw((ctx, w, h) => drawCharPanel(ctx, w, h, pid, this.disp[pid], this.game.players[pid], this.game));
    this.chars[pid].sprite.mesh.material.opacity = this.disp[pid].hp > 0 ? 1 : 0.4;
  }

  drawEnemyPanel() {
    this.enemyHp.draw((ctx, w, h) => drawEnemyHp(ctx, w, h, this.disp.enemy, this.game.enemy));
    this.enemyName.draw((ctx, w, h) => drawEnemyName(ctx, w, h, this.game.enemy));
  }

  addLog(text) {
    this.logLines.push(text);
    if (this.logLines.length > 30) this.logLines.shift();
    this.drawLogPlane();
  }

  drawLogPlane() {
    this.logPlane.draw((ctx, w, h) => drawLog(ctx, w, h, this.logLines));
  }

  // ---------------- イベント演出キュー

  enqueue(events) {
    if (!events?.length) return;
    this.queue.push(...events);
    if (!this.processing) this.runQueue();
  }

  async runQueue() {
    this.processing = true;
    while (this.queue.length) await this.playEvent(this.queue.shift());
    this.processing = false;
    this.syncDisp();
    this.refresh();
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach((r) => r());
  }

  idle() {
    if (!this.processing && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  targetPoint(target) {
    if (target === 'enemy') return { x: POS.enemy.x - 20, top: POS.enemy.top - 30 };
    return { x: POS[target].x, top: POS[target].feet - 190 };
  }

  applySnap(target, e) {
    this.disp[target] = { hp: e.hp, block: e.block };
    if (target === 'enemy') this.drawEnemyPanel();
    else this.drawCharPanel(target);
  }

  async playEvent(e) {
    switch (e.type) {
      case 'log':
        this.addLog(e.text);
        return;
      case 'damage': {
        this.applySnap(e.target, e);
        const p = this.targetPoint(e.target);
        if (e.blocked) this.popText(p.x - 90, p.top - 50, `防御 -${e.blocked}`, C.block, 28);
        const big = e.amount >= 20;
        const col = e.crit ? C.gold : e.dot ? '#d8b8ff' : e.amount > 0 ? '#ffffff' : '#9aa4b0';
        if (e.crit && e.amount > 0) this.popText(p.x, p.top - 95, 'CRITICAL!', C.gold, 46);
        this.popText(p.x + (Math.random() - 0.5) * 70, p.top, String(e.amount), col, e.crit ? 96 : big ? 84 : e.dot ? 48 : 60);
        if (e.amount > 0) this.hitFx(e.target);
        await this.wait(e.target === 'enemy' ? 170 : 280);
        return;
      }
      case 'block': {
        this.applySnap(e.target, e);
        const p = this.targetPoint(e.target);
        this.popText(p.x, p.top - 70, `+${e.amount} 防御`, C.block, 34);
        this.ring(p.x, p.top + 40, C.block);
        await this.wait(150);
        return;
      }
      case 'heal': {
        this.applySnap(e.target, e);
        if (e.amount <= 0) return;
        const p = this.targetPoint(e.target);
        this.popText(p.x, p.top - 30, `+${e.amount} HP`, C.heal, 36);
        this.ring(p.x, p.top + 40, C.heal);
        await this.wait(140);
        return;
      }
      case 'cost':
        for (const pid of PIDS) this.drawPanel(pid);
        this.refreshHands();
        return;
      case 'costGain': {
        this.drawPanel(e.pid);
        this.refreshHands();
        // コスト表示の上に「+2」を出し、輪を光らせる
        const box = this.game.pool ? 'p1' : e.pid;
        const cp = this.costPoint(box);
        this.popText(cp.x, cp.top - 56, `+${costText(e.amount)}`, '#e02a24', 40);
        this.ring(cp.x, cp.top, '#ff8a7a');
        const m = this.costBoxes[box].mesh;
        this.killTweens(m.scale);
        m.scale.set(1.18, 1.18, 1);
        this.tween(m.scale, { x: 1, y: 1 }, 260, 'out');
        return;
      }
      case 'av':
        this.drawAction();
        if (e.av === 0) await this.banner('行動値 0', '翼竜が動く！', '#ff8f7a', 380);
        return;
      case 'stock': {
        this.drawStocks();
        this.refreshHands();
        const sp = stockPoint(e.pid);
        this.ring(sp.x, sp.top, PLIGHT[e.pid]);
        if (e.add) await this.wait(120);
        return;
      }
      // ---- 陣（v0.38）。e.snap はその時点の陣の写し
      case 'jin': {
        this.jinDisp[e.slot] = e.snap;
        this.drawJins();
        const p = this.jinPoint(e.slot);
        this.ring(p.x, p.top, PLIGHT.p2, 1.2);
        this.popText(p.x, p.top - 60, { form: '陣を張った', repair: '修復', heal: '全快' }[e.kind], '#ffe0c0', 32);
        const m = this.jinPlanes[e.slot].mesh;
        this.killTweens(m.scale);
        m.scale.set(1.3, 1.3, 1);
        this.tween(m.scale, { x: 1, y: 1 }, 260, 'back');
        await this.wait(150);
        return;
      }
      case 'jinBuff': {
        this.jinDisp[e.slot] = e.snap;
        this.drawJins();
        const p = this.jinPoint(e.slot);
        this.ring(p.x, p.top, ENCH_COL[e.id], 1.1);
        this.popText(p.x, p.top - 70, `${ENCHANT[e.id].name} ${buffText(e.id)}`, '#ffe48a', 32);
        await this.wait(140);
        return;
      }
      case 'jinHit': {
        const p = this.jinPoint(e.slot);
        if (e.half) {
          this.popText(p.x, p.top - 110, '半減！', '#9be4ff', 36);
          this.ring(p.x, p.top, ENCH_COL.resist, 1.3);
          await this.wait(200);
        }
        this.jinDisp[e.slot] = e.snap;
        this.drawJins();
        this.popText(p.x + 30, p.top - 60, `-${e.amount}`, '#ffffff', 46);
        const m = this.jinPlanes[e.slot].mesh;
        this.shake(m, m.userData.home, 12);
        if (e.broken) {
          this.ring(p.x, p.top, '#ff7b6b', 1.4);
          this.popText(p.x - 30, p.top - 20, '破壊', '#ff8a7a', 30);
        }
        await this.wait(e.broken ? 300 : 220);
        return;
      }
      case 'guarded':
        this.popText(JIN.cx, JIN.cy - 150, '完全防御！', C.gold, 58);
        this.flash('#ffe9b0', 0.25);
        await this.wait(320);
        return;
      case 'cardHit':
        await this.cardHitFx(e);
        return;
      case 'item': {
        this.drawItemPlane();
        const box = SOLO ? ITEM_BOX.solo : ITEM_BOX.duo;
        this.ring(box.x, box.top - ITEM_BOX.h / 2 + 60 + e.index * ITEM_BOX.pitch, C.buff);
        await this.wait(120);
        return;
      }
      case 'reserve':
        this.drawStocks();
        this.drawVolley(e.list);
        return;
      case 'volley':
        this.shotSeq = 0;
        await this.banner('攻撃フェーズ', `発射待ちの弾 ${e.n}発`, '#ffe9a8', 320);
        return;
      case 'volleyEnd':
        await this.wait(650);
        return;
      case 'shot':
        this.drawStocks();
        this.drawVolley(this.volleyDisp.slice(1));
        await this.shotFx(e);
        return;
      case 'broken':
        this.drawEnemySlot(e.slot);
        if (this.reveal?.slot === e.slot) {
          this.drawReveal();
          this.flash('#ffd0c0', 0.5);
          this.shake(this.revealCard.mesh, { x: REVEAL.x }, 18);
          await this.banner('破壊！', `「${e.card.name}」は使えなくなった`, '#ff9a7a', 600);
        }
        return;
      case 'status': {
        if (e.target === 'enemy') this.drawEnemyPanel();
        else if (e.target) this.drawCharPanel(e.target);
        if (e.text) {
          const p = this.targetPoint(e.target);
          this.popText(p.x, p.top - 90, e.text, e.target === 'enemy' ? '#d9b8ff' : '#ffe48a', 32);
          await this.wait(140);
        }
        return;
      }
      case 'handAdd':
        this.refreshHands();
        this.handRerolled(e.hid);
        return;
      case 'armed': {
        this.drawCharPanel(e.pid);
        const p = this.targetPoint(e.pid);
        this.popText(p.x, p.top - 40, '構え', C.block, 34);
        return;
      }
      case 'down':
        this.drawCharPanel(e.pid);
        await this.tween(this.chars[e.pid].root.rotation, { z: e.pid === 'p1' ? 0.12 : -0.12 }, 300, 'out');
        return;
      case 'over':
        if (e.result === 'win') {
          for (const m of this.enemyMats) this.tween(m, { opacity: 0 }, 900, 'in');
          this.tween(this.enemyFade, { v: 0 }, 900, 'in');
          this.tween(this.enemyRig.position, { y: this.enemyRig.position.y - 90 }, 900, 'in');
        }
        return;
      case 'frenzy':
        this.drawEnemyPanel();
        this.drawAction();
        await this.banner('激昂！', this.game.turnBased ? `次のターンから1ターンに${RULES.turn.frenzyEnemyActs}回行動する` : `翼竜の行動値が${RULES.frenzyActionValue}になる`, '#ff7b6b', 650);
        return;
      case 'turnEnd':
        this.drawAction();
        this.drawStocks();
        this.refreshHands();
        if (e.all) await this.banner(e.timeUp ? '時間切れ' : 'ターン終了', e.volley ? '攻撃フェーズへ' : '翼竜が動く！', '#ff8f7a', 380);
        return;
      case 'newTurn':
        this.drawAction();
        for (const pid of PIDS) this.drawPanel(pid);
        this.refreshHands();
        for (const hid of this.game.handIds()) this.handRerolled(hid);
        await this.banner(`ターン ${this.game.round}`, e.costs ? `手札を引いた　コスト ${PIDS.filter((q) => e.costs[q] != null).map((q) => `${NAME[q]} ${e.costs[q]}`).join('・')}` : `手札を引いた　コスト ${e.cost}`, '#e8fbff', 360);
        return;
      default:
    }
  }

  // ---------------- 演出部品

  popText(x, top, text, color, size) {
    const p = canvasPlane(420, size * 1.6, (ctx, w, h) => drawCenterText(ctx, w, h, text, color, size), { layer: L.popup });
    at(p.mesh, x, top);
    p.mesh.scale.set(0.5, 0.5, 1);
    this.scene.add(p.mesh);
    this.tween(p.mesh.scale, { x: 1, y: 1 }, 220, 'back');
    this.tween(p.mesh.position, { y: p.mesh.position.y + 80 }, 950, 'out');
    this.tween(p.mesh.material, { opacity: 0 }, 380, 'in', 620).then(() => disposeMesh(p.mesh));
  }

  ring(x, top, color, size = 1) {
    const p = canvasPlane(220, 220, (ctx, w, h) => drawRing(ctx, w, h, color), { layer: L.fx });
    at(p.mesh, x, top);
    p.mesh.scale.set(0.3 * size, 0.3 * size, 1);
    this.scene.add(p.mesh);
    this.tween(p.mesh.scale, { x: 1.3 * size, y: 1.3 * size }, 420, 'out');
    this.tween(p.mesh.material, { opacity: 0 }, 420, 'in').then(() => disposeMesh(p.mesh));
  }

  async shake(obj, home, amp = 14) {
    this.killTweens(obj.position);
    for (const k of [1, -1, 0.6, -0.4, 0]) await this.tween(obj.position, { x: home.x + amp * k }, 45, 'linear');
  }

  hitFx(target) {
    if (target === 'enemy') {
      for (const m of this.enemyMats) {
        m.color.setRGB(1, 0.35, 0.35);
        this.tween(m.color, { r: 1, g: 1, b: 1 }, 260, 'in');
      }
      const s = canvasPlane(260, 260, drawSlash, { layer: L.fx });
      at(s.mesh, POS.enemy.x + (Math.random() - 0.5) * 80, POS.enemy.top - 40 + (Math.random() - 0.5) * 60);
      s.mesh.rotation.z = (Math.random() - 0.5) * 1.2;
      this.scene.add(s.mesh);
      this.tween(s.mesh.scale, { x: 1.25, y: 1.25 }, 220, 'out');
      this.tween(s.mesh.material, { opacity: 0 }, 220, 'in', 60).then(() => disposeMesh(s.mesh));
      this.shake(this.enemyRig, at(new THREE.Object3D(), POS.enemy.x, POS.enemy.top).position, 12);
    } else {
      const c = this.chars[target];
      const m = c.sprite.mesh.material;
      m.color.setRGB(1, 0.35, 0.35);
      this.tween(m.color, { r: 1, g: 1, b: 1 }, 300, 'in');
      this.shake(c.root, c.home, 16);
    }
  }

  async lunge(pid, dx = 70) {
    const c = this.chars[pid];
    this.killTweens(c.root.position);
    await this.tween(c.root.position, { x: c.home.x + dx }, 110, 'out');
    await this.tween(c.root.position, { x: c.home.x }, 240, 'inOut');
  }

  async pulse(pid) {
    const b = this.chars[pid].bob;
    this.killTweens(b.scale);
    await this.tween(b.scale, { x: 1.08, y: 1.08 }, 120, 'out');
    await this.tween(b.scale, { x: 1, y: 1 }, 200, 'inOut');
  }

  flash(color, peak = 0.6) {
    const m = this.flashPlane.material;
    m.color.set(color);
    m.opacity = peak;
    this.killTweens(m);
    this.tween(m, { opacity: 0 }, 450, 'out');
  }

  async banner(text, sub, color, hold = 700) {
    const b = this.bannerPlane;
    b.draw((ctx, w, h) => drawBanner(ctx, w, h, text, sub, color));
    b.mesh.visible = true;
    b.mesh.material.opacity = 1;
    b.mesh.scale.set(0.75, 0.75, 1);
    this.killTweens(b.mesh.scale);
    this.killTweens(b.mesh.material);
    await this.tween(b.mesh.scale, { x: 1, y: 1 }, 260, 'back');
    await this.wait(hold);
    await this.tween(b.mesh.material, { opacity: 0 }, 200, 'in');
    b.mesh.visible = false;
  }

  // 弾丸: ルスカーから翼竜へ、陣の上を左から順に通って飛ぶ。加護の付いた陣の上で、拾った分と途中の値を出す
  async shotFx(e) {
    const from = { x: POS.p1.x + 70, top: POS.p1.feet - 150 };
    const center = this.targetPoint('enemy');
    const to = e.at && Math.hypot(e.at.x - center.x, e.at.top - center.top) < 300 ? e.at : center;
    const topAt = (x) => from.top + ((to.top - from.top) * (x - from.x)) / (to.x - from.x);
    const b = canvasPlane(90, 40, (ctx) => {
      if (e.crit) {
        ctx.shadowColor = '#ffd86a';
        ctx.shadowBlur = 14;
      }
      ctx.translate(45, 20);
      ctx.rotate(Math.PI / 2);
      drawBulletShape(ctx, 0, 0, e.crit ? 0.62 : 0.5);
    }, { layer: L.fx + 2 });
    at(b.mesh, from.x, from.top);
    b.mesh.rotation.z = Math.atan2(from.top - to.top, to.x - from.x);
    this.scene.add(b.mesh);
    this.lunge('p1', 30);
    let px = from.x;
    const fly = (x, ease = 'linear') => {
      const ms = Math.max(30, (x - px) * 0.2);
      px = x;
      return this.tween(b.mesh.position, { x, y: H - topAt(x) }, ms, ease);
    };
    const slots = [...new Set(e.steps.map((st) => st.slot))];
    // 続けて飛ぶ弾の数字が重ならないよう、1発ごとに高さを変える
    const lift = ((this.shotSeq = (this.shotSeq ?? 0) + 1) % 2 === 0) ? 52 : 0;
    for (const slot of slots) {
      const steps = e.steps.filter((st) => st.slot === slot);
      const x = jinX(slot);
      await fly(x);
      const col = ENCH_COL[steps.at(-1).id];
      this.ring(x, JIN.cy, col, 0.9);
      this.ring(x, topAt(x), col, 0.5);
      this.popText(x, topAt(x) - 62 - lift, `${steps.map((st) => st.text).join(' ')} ▶ ${steps.at(-1).value}`, e.crit ? C.gold : '#ffffff', e.crit ? 40 : 34);
      await this.wait(90);
    }
    await fly(to.x, 'in');
    disposeMesh(b.mesh);
  }

  // 陣が完全に防いだとき: 陣から、敵が使っているカードへ光が飛んで、カードの HP を削る
  async cardHitFx(e) {
    const a = canvasPlane(70, 70, (ctx) => drawArcanaShape(ctx, 35, 35, 1, '#fff3cf'), { layer: L.reveal + 2 });
    at(a.mesh, JIN.cx, JIN.cy);
    this.scene.add(a.mesh);
    await this.tween(a.mesh.position, { x: REVEAL.x, y: H - REVEAL.top }, 300, 'in');
    disposeMesh(a.mesh);
    if (this.reveal) {
      this.reveal.card.hp = e.hp;
      this.drawReveal();
      this.shake(this.revealCard.mesh, { x: REVEAL.x }, 10);
    }
    this.popText(REVEAL.x + 60, REVEAL.top - 120, `カードに ${e.amount}`, '#ffe9a8', 48);
    this.ring(REVEAL.x, REVEAL.top, '#ffe9a8');
    await this.wait(260);
  }

  // ---------------- 味方の操作に対する即時演出

  // 使ったカードは手札から対象へ飛んで消える
  cardPlayed(pid, slot, card, target = null) {
    const s = this.hands[pid][slot];
    const mini = canvasPlane(MINI_W, MINI_H, (ctx, w, h) => drawMiniCard(ctx, w, h, card), { layer: L.fly, scale: Math.min(2.5, RES * 1.3) });
    mini.mesh.position.copy(s.group.position);
    mini.mesh.scale.set(s.group.scale.x * (CARD_W / MINI_W), s.group.scale.y * (CARD_H / MINI_H), 1);
    this.scene.add(mini.mesh);
    const dest = target != null ? this.jinPoint(target) : this.cardDest(card.owner, card);
    (async () => {
      await Promise.all([
        this.tween(mini.mesh.position, { y: mini.mesh.position.y + 120 }, 160, 'out'),
        this.tween(mini.mesh.scale, { x: 1.2, y: 1.2 }, 160, 'out'),
      ]);
      await Promise.all([
        this.tween(mini.mesh.position, { x: dest.x, y: H - dest.top }, 260, 'in'),
        this.tween(mini.mesh.scale, { x: 0.7, y: 0.7 }, 260, 'in'),
        this.tween(mini.mesh.material, { opacity: 0 }, 120, 'in', 150),
      ]);
      disposeMesh(mini.mesh);
    })();
    this.killTweens(s.slide);
    s.slide.y = -280;
    this.tween(s.slide, { y: 0 }, 300, 'out', 140);
    this.pulse(card.owner);
  }

  cardDest(pid, card) {
    if (card.type === 'attack' || card.type === 'debuff') return this.targetPoint('enemy');
    if (card.type === 'load' || card.type === 'arcana' || card.type === 'bullet') return stockPoint(pid);
    if (card.type === 'enchant' || card.type === 'mend') return { x: JIN.cx, top: JIN.cy };
    return this.targetPoint(pid);
  }

  denyCard(pid, slot, err) {
    const s = this.hands[pid][slot];
    this.killTweens(s.shake);
    (async () => {
      for (const k of [1, -1, 0.6, -0.4, 0]) await this.tween(s.shake, { x: 10 * k }, 45, 'linear');
    })();
    this.popText(s.home.x, H - s.home.y - 150, DENY[err] ?? '使えない', '#ff8a8a', 30);
  }

  denyStock(pid, err) {
    const m = this.stocks[pid].mesh;
    const x = m.position.x;
    (async () => {
      for (const k of [1, -1, 0.6, -0.4, 0]) await this.tween(m.position, { x: x + 8 * k }, 45, 'linear');
    })();
    const sp = stockPoint(pid);
    this.popText(sp.x + (pid === 'p1' ? 90 : -90), sp.top - 70, DENY[err] ?? '使えない', '#d23a3a', 28);
  }

  handRerolled(pid) {
    this.hands[pid].forEach((s, i) => {
      this.killTweens(s.slide);
      s.slide.y = -280;
      this.tween(s.slide, { y: 0 }, 300, 'out', 60 + i * 70);
    });
    const t = this.trash[pid === 'solo' ? 'p1' : pid].mesh;
    this.killTweens(t.rotation);
    t.rotation.z = 0;
    this.tween(t.rotation, { z: Math.PI * 2 }, 420, 'out').then(() => { t.rotation.z = 0; });
  }

  // 取り消し: 残っている演出を捨てて、状態をそのまま描き直す
  undone() {
    this.queue.length = 0;
    this.syncDisp();
    for (const slots of Object.values(this.hands)) for (const s of slots) s.key = null;
    this.enemySlots.forEach((m, i) => this.drawEnemySlot(i));
    this.refresh();
  }

  // 理由だけを出す拒否（ターン制の2回目の引き直しなど）
  denyText(pid, err) {
    const text = err === 'rerolled' && !TURN ? '引き直しは敵の行動までに1回' : DENY[err] ?? '使えない';
    this.popText(this.hints[pid].mesh.position.x, 690, text, '#d23a3a', 26);
  }

  denyItem(i) {
    const box = SOLO ? ITEM_BOX.solo : ITEM_BOX.duo;
    this.popText(box.x, box.top - ITEM_BOX.h / 2 + 40 + i * ITEM_BOX.pitch, '使用済み', '#d23a3a', 26);
  }

  denyUndo(pid) {
    this.popText(this.hints[pid].mesh.position.x, 690, '取り消せない', '#d23a3a', 26);
  }

  // ---------------- 敵の行動

  async revealEnemyCard(slot, card, dmg) {
    const m = this.enemySlots[slot];
    m.userData.busy = true;
    m.rotation.z = 0;
    await this.tween(m.position, { y: m.position.y - 24 }, 120, 'out');
    const target = { x: REVEAL.x, y: H - REVEAL.top };
    await Promise.all([
      this.tween(m.position, target, 320, 'inOut'),
      this.tween(m.scale, { x: 2.14, y: 2.14 }, 320, 'inOut'),
    ]);
    await this.tween(m.scale, { x: 0 }, 110, 'in');
    m.visible = false;
    const r = this.revealCard;
    // HP はアルカナの演出に合わせて減らすので、表示用の写しを持つ
    this.reveal = { slot, card: { ...card }, dmg };
    this.drawReveal();
    r.mesh.visible = true;
    r.mesh.position.set(target.x, target.y, 0);
    r.mesh.scale.set(0, 1, 1);
    r.mesh.material.opacity = 1;
    await this.tween(r.mesh.scale, { x: 1 }, 140, 'out');
    await this.wait(650);
  }

  // 敵のカードの種類に合わせた掛け合い。倒れている人の台詞は出さない
  async banter(kind) {
    const sets = BANTER[kind];
    if (!sets?.length) return;
    const lines = sets[Math.floor(Math.random() * sets.length)].filter(([pid]) => this.game.alive(pid));
    const shown = [];
    for (const [pid, text] of lines) {
      const b = this.bubbles[pid];
      b.draw((ctx, w, h) => drawBubble(ctx, w, h, pid, text));
      this.killTweens(b.mesh.scale);
      this.killTweens(b.mesh.material);
      b.mesh.visible = true;
      b.mesh.material.opacity = 1;
      b.mesh.scale.set(0.6, 0.6, 1);
      this.tween(b.mesh.scale, { x: 1, y: 1 }, 200, 'back');
      shown.push(b);
      await this.wait(950);
    }
    await this.wait(250);
    await Promise.all(shown.map((b) => this.tween(b.mesh.material, { opacity: 0 }, 220, 'in')));
    for (const b of shown) b.mesh.visible = false;
  }

  async enemyAct(card) {
    const home = at(new THREE.Object3D(), POS.enemy.x, POS.enemy.top).position;
    if (card.dmg != null) {
      await this.tween(this.enemyRig.position, { x: home.x - 130 }, 160, 'in');
      await this.tween(this.enemyRig.position, { x: home.x }, 260, 'out');
    } else {
      this.ring(POS.enemy.x, POS.enemy.top, card.selfBlock ? C.block : '#ff7b6b');
      await this.tween(this.enemyRig.scale, { x: 1.08, y: 1.08 }, 160, 'out');
      await this.tween(this.enemyRig.scale, { x: 1, y: 1 }, 220, 'inOut');
    }
  }

  async dismissEnemyCard(slot) {
    const r = this.revealCard;
    await Promise.all([
      this.tween(r.mesh.material, { opacity: 0 }, 220, 'in'),
      this.tween(r.mesh.scale, { x: 0.8, y: 0.8 }, 220, 'in'),
    ]);
    r.mesh.visible = false;
    this.reveal = null;
    this.drawEnemySlot(slot);
    const m = this.enemySlots[slot];
    const home = m.userData.home;
    m.visible = true;
    m.scale.set(1, 1, 1);
    m.position.set(home.x, home.y + 140, 0);
    m.material.opacity = 0;
    await Promise.all([
      this.tween(m.position, { y: home.y }, 300, 'back'),
      this.tween(m.material, { opacity: 1 }, 200, 'out'),
    ]);
    m.userData.busy = false;
  }

  // ---------------- パリィ

  async runParry(pids) {
    const ui = this.parryUi;
    ui.band.draw((ctx, w, h) => drawParryBand(ctx, w, h, pids));
    const ready = this.game.sharedParry() ? 'パリィ準備… 全員でパリィ！' : 'パリィ準備…';
    ui.title.draw((ctx, w, h) => drawCenterText(ctx, w, h, ready, '#ffffff', 30));
    const st = { pids, active: false, acc: {}, m: {}, finish: null };
    for (const pid of PIDS) {
      st.m[pid] = { pos: pid === 'p1' ? 0 : 1, dir: pid === 'p1' ? 1 : -1, stopped: !pids.includes(pid) };
      ui.markers[pid].mesh.visible = pids.includes(pid);
      ui.ratings[pid].mesh.visible = false;
    }
    this.parry = st;
    this.placeMarkers();
    ui.group.visible = true;
    ui.group.position.y = 40;
    await this.tween(ui.group.position, { y: 0 }, 220, 'out');
    await this.wait(600);
    ui.title.draw((ctx, w, h) => drawCenterText(ctx, w, h, `${SOLO ? keysOf('solo').use : pids.map((pid) => `${LABEL[pid]}：${KEYS[pid].use}`).join('　')}　で中央に止めろ！`, C.gold, 30));
    await new Promise((res) => {
      st.finish = res;
      st.active = true;
    });
    await this.wait(800);
    await this.tween(ui.group.position, { y: 40 }, 160, 'in');
    ui.group.visible = false;
    this.parry = null;
    return st.acc;
  }

  updateParry(dt) {
    const st = this.parry;
    for (const pid of st.pids) {
      const m = st.m[pid];
      if (m.stopped) continue;
      m.pos += (m.dir * dt) / RULES.parry.sweepMs;
      if (m.pos >= 1 || m.pos <= 0) {
        m.pos = Math.max(0, Math.min(1, m.pos));
        this.stopMarker(pid);
      }
    }
    this.placeMarkers();
  }

  placeMarkers() {
    const st = this.parry;
    for (const pid of PIDS) at(this.parryUi.markers[pid].mesh, markerX(st.m[pid].pos), TRACK.top);
  }

  parryStop(pid) {
    const st = this.parry;
    if (st?.active && st.pids.includes(pid) && !st.m[pid].stopped) this.stopMarker(pid);
  }

  stopMarker(pid) {
    const st = this.parry;
    const m = st.m[pid];
    m.stopped = true;
    const acc = Math.max(0, 1 - Math.abs(m.pos - 0.5) / 0.5);
    st.acc[pid] = acc;
    const gr = grade(acc);
    const col = gr === 'PERFECT' ? C.gold : gr === '成功' ? '#ff9aa0' : '#c0c0c0';
    const r = this.parryUi.ratings[pid];
    r.draw((ctx, w, h) => drawCenterText(ctx, w, h, `${SOLO ? '' : `${LABEL[pid]} `}${gr === 'PERFECT' ? 'PERFECT!' : gr}`, col, 28));
    // 中央より外側に、1P は少し上・2P は少し下にずらして重なりを避ける
    at(r.mesh, markerX(m.pos) + (m.pos < 0.5 ? -160 : 160), TRACK.top + (pid === 'p1' ? -20 : 20));
    r.mesh.visible = true;
    r.mesh.scale.set(0.6, 0.6, 1);
    this.tween(r.mesh.scale, { x: 1, y: 1 }, 200, 'back');
    if (st.pids.every((p) => st.m[p].stopped)) {
      st.active = false;
      st.finish();
    }
  }

  // ---------------- オーバーレイ

  showTitle(ready) {
    this.overlayState = { kind: 'title' };
    this.updateStartReady(ready);
  }

  showResult(game, ready) {
    this.overlayState = {
      kind: 'result',
      info: { result: game.over, winBy: game.winBy, round: game.round, hp1: game.players.p1.hp, hp2: game.players.p2.hp, solo: game.solo, split: game.split, turn: game.turnBased },
    };
    this.updateStartReady(ready);
  }

  // リザルト画面でのモード切り替え（盤面は次の戦闘開始時に作り直す）
  setSolo(solo, split, turn) {
    SOLO = solo;
    SPLIT = split;
    TURN = turn;
    this.helpPlane.draw(drawHelp);
  }

  // 出せるカードがなくなったときの「引き直すか」（sel: 0 = はい、1 = いいえ）
  showAsk(sel) {
    this.overlayState = { kind: 'ask' };
    this.updateStartReady(sel);
  }

  updateStartReady(ready) {
    const st = this.overlayState;
    if (!st) return;
    const draw = { title: drawTitle, ask: drawAsk }[st.kind];
    this.overlay.draw((ctx, w, h) => (draw ? draw(ctx, w, h, ready) : drawResult(ctx, w, h, st.info, ready)));
    const m = this.overlay.mesh;
    if (!m.visible) {
      m.visible = true;
      m.material.opacity = 0;
      this.tween(m.material, { opacity: 1 }, 300, 'out');
    }
  }

  async hideOverlay() {
    const m = this.overlay.mesh;
    this.overlayState = null;
    await this.tween(m.material, { opacity: 0 }, 260, 'in');
    // 消えている間に別の表示（引き直しの確認など）が出たら残す
    if (!this.overlayState) m.visible = false;
  }

  toggleHelp() {
    this.helpOpen = !this.helpOpen;
    this.helpPlane.mesh.visible = this.helpOpen;
  }

  onPointer(e) {
    if (this.helpOpen) {
      this.toggleHelp();
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const top = ((e.clientY - rect.top) / rect.height) * H;
    if (Math.hypot(x - GEAR.x, top - GEAR.top) < 56) this.toggleHelp();
    else if (e.button === 0) this.onShoot?.({ x, top });
  }
}

// 弾倉・魔法陣に何かが入る（出る）ときの演出の位置
function stockPoint(pid) {
  return { x: SIDE[pid], top: SIDE.tops.stock };
}

const DENY = {
  rerolled: '引き直しは1ターン1回', cost: 'コスト不足', full: 'もう置けない', noBullet: '弾倉が空', noArcana: '魔法陣が空',
  noFire: 'このターンは撃てない', notEmpty: '弾倉が空のときだけ', noUrge: '衝動がない', noCard: '相方の手札がない', exclusive: '乱れ打ちと無限弾倉は同じターンに使えない',
  jinFull: '陣は満タン', noJin: '陣がない', buffFull: 'これ以上付けられない', hasBuff: 'その加護は付いている', noMend: '減っている陣がない', noSlot: '使えない',
};

function markerX(pos) {
  return TRACK.x0 + pos * (TRACK.x1 - TRACK.x0);
}

// 弾丸／アルカナのアイコンの i 番目の粒の画面上の位置
function stockNode(pid, i) {
  const [x, y] = slotNode(i, SLOT.cx, SLOT.cy);
  return { x: SIDE[pid] + x - SLOT.cx, top: SIDE.tops.stock + y - SLOT.cy };
}
