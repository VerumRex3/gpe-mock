// カードと数値の定義（モック用の仮データ。調整はここだけで完結させる）

export const RULES = {
  playerMaxHp: 70,
  enemyMaxHp: 80, // 行動値制（一人モード）の敵 HP。v0.30 で 90→75、v0.31（共有コスト）で 67、v0.32（引き直しの回復なし・敵の行動で+2）で 80
  handSize: 3, // 二人モードの1人あたりの手札
  soloHandSize: 5, // 一人モード（山札を混ぜる場合）の手札
  // 一人モードの山札: 'split' = キャラ別のまま手札は 3:3（handSize ずつ） / 'mixed' = 2人のデッキを1つに混ぜる
  soloDeck: 'split',
  // 行動値制のコスト: 初期値 startCost、回復（costGain）しても costMax を超えない（v0.27 から上限あり。v0.30 から回復は 0.5 =「かけら」。2つでコスト1）
  startCost: 3,
  costMax: 3,
  // 行動値制のコスト回復: 相方がカードを使ったとき・手札を引き直したとき（2人とも）・敵が行動したとき（2人とも）
  // v0.32: 引き直しは回復しない（コストも行動値も使わず、敵の行動までに1回）
  costGain: { partner: 0.5, reroll: 0, enemy: 1 },
  // 一人モード（行動値制）はコストを2人で共有する（v0.31）。start・max は2人分。相方の回復（costGain.partner）は、
  // 直前と違うキャラのカードを使ったときだけ（片方のキャラばかり使わせないため）
  soloCost: { shared: true, start: 6, max: 6 },
  // 行動値制の敵カードの補正（ダメージと HP に足す）。v0.30 で回復をかけら（0.5）にしたぶん少し弱くした
  av: { dmgBonus: -2, cardHpBonus: 0 },
  // 行動値: 味方がカードを使う・手札を引き直すたびに1減り、0で敵が行動して元に戻る
  actionValue: 4,
  frenzyActionValue: 3, // 激昂後の行動値
  frenzyRatio: 0.5, // 敵HPがこの割合以下で激昂
  // 進行: 'turn' = ターン制（ターン終了で敵が行動） / 'av' = 行動値制（v0.3〜v0.10）
  duoProgress: 'turn',
  soloProgress: 'av', // 一人モードは行動値制（v0.27 で確定。比較用に ?progress=turn でターン制も動く）
  // ターン制（v0.12 から資料「戦闘システム改」に合わせる）: ターン開始時に手札を全部捨てて引き直す。
  // refill なら使ったカードの枠はすぐ引いて埋める（v0.27 から二人モード）。コストは毎ターン戻り、1ターン目 cost、以後 costStep ずつ増える
  turn: {
    refill: true,
    cost: 3, // 1ターン目のコスト（使い残しは持ち越さない）
    costStep: 1, // 毎ターン増える量
    costMax: 6, // コストの上限（0 = 上限なし）
    handSize: 5, // 二人モードの1人あたりの手札
    soloHandSize: 6, // 一人モードの手札（山札キャラ別なら 3:3）
    // v0.38: 1ターン1回（激昂後2回）だと、陣3つ＋抵抗でほぼ全部受け止められて負け筋が無かった。2回にすると、
    // 1回目は陣で防げても2回目は壊れた陣の上から届くので、陣を張り直す・防御を積む、の判断が要る
    enemyActs: 2, // 1ターンの敵の行動回数
    frenzyEnemyActs: 3, // 激昂後
    // 行動値制とは1ターンの手数が違うので、敵の HP と攻撃はターン制用に別に持つ
    // v0.12: 手札5枚・コストが毎ターン増える分、v0.11（HP140・+2）より敵を硬く強くした
    // v0.27: 使うたびに引くようにして手が増えたので、さらに硬く強く（HP190・+6・+6 から）。敵カードは柔らかめにして全破壊も残す
    // v0.35: 加護・属性が全弾／全アルカナに付き、アルカナが一斉に当たるようになって強くなったぶん、HP320・+10・+4 から上げた
    // v0.36: アルカナが敵カードの効果の後に当たり、壊しても今の攻撃は止まらなくなったので、+16・+8 から下げた
    //       （カード HP を下げてアルカナでの全破壊を増やし、アルカナの見せ場を残す）
    // v0.38: 陣3つ（体力5ずつ）＋抵抗で 30 まで受け止められるので、敵の攻撃はその前後になるよう dmg でカードごとに決め直した
    //       （dmgBonus は 0）。弾丸は陣の特攻・増幅とクリティカルで 1発 5 → 数十まで伸びるので、敵 HP は 500 → 1400
    //       カード HP は、陣が完全に防いだときの1〜2回で壊れる大きさ（+4 → −3）
    enemyHp: 1400,
    dmgBonus: 0, // 敵の攻撃カードのダメージに足す
    dmg: { claw: 24, tail: 16, bite: 32 }, // ターン制（二人モード）の敵の攻撃カードのダメージ。無ければ ENEMY.cards の dmg
    cardHpBonus: -3, // 敵カードの HP に足す
    // v0.38（資料「戦闘システムまとめ」）: 1ターンは 30 秒。0 になると2人ともターン終了になる（敵の行動中・パリィ中は止まる）
    timeLimitMs: 30000,
    // 一人モードのターン制だけ違う値にするもの（手札の配分が違うので、二人モードと同じ値では難しさがそろわない）
    // cardHpBonus は 2→3 でアルカナが1発余分に要るようになり、勝率が段差で下がる
    solo: { enemyHp: 110, dmgBonus: 3, cardHpBonus: 3 },
  },
  stockMax: 5, // 弾倉・魔法陣に置ける数
  // v0.38: 敵と味方の間のマス。アルカナを使うと、選んだマスに「陣」ができる
  // slots = マスの数（資料は 3〜5。図に合わせて 3）、hp = 陣の体力、maxBuffs = 1つの陣に付けられるバフの数
  jin: { slots: 3, hp: 5, maxBuffs: 3 },
  // 弱点（v0.39）: 1ターン（準備フェーズ 30 秒）に perTurn 回、敵のどこかに showMs だけ出る。30 秒の頭 leadMs と終わり tailMs を除いた
  // 時間を perTurn 等分し、それぞれの区間のランダムな時刻に1回ずつ出す（前半をラティシアの操作に使うと、その間の弱点を取り逃がす）
  // マウスの照準を弱点の hitR（px、1920×1080 換算）以内に合わせてクリックするとクリティカル（消えた直後の graceMs まで有効）
  // cueMs は出る前の予兆（縮む輪）。仕組みは残し、ユーザー指定で 0（予兆なし）
  weak: { perTurn: 4, leadMs: 1500, tailMs: 1500, cueMs: 0, showMs: 300, graceMs: 60, hitR: 75 },
  // クリティカル: 弾丸の火力が dmgMul 倍、陣のバフの効果が buffMul 倍（+3 → +6、×1.5 → ×2）
  crit: { dmgMul: 2, buffMul: 2 },
  parry: {
    successAcc: 0.65, // 中央からの近さ(0..1)がこれ以上で「成功」
    perfectAcc: 0.92,
    sweepMs: 1300, // マーカーがバーの端から端まで動く時間
  },
};

export const TYPE_LABEL = {
  attack: '攻撃', parry: 'パリィ', buff: 'バフ', guard: '防御', focus: '集中',
  bullet: '弾丸', arcana: 'アルカナ', load: '装填', enchant: '加護', mend: '修復',
};

// 敵カードの種類
export const KIND_LABEL = { attack: '攻撃', guard: '防御', special: '特殊' };

// 陣に付く星霊の加護（v0.38。それまでは弾倉の弾に付いていた）。1つの陣に違う種類を重ねられ、付けた順に効く
// add・mul は弾丸が陣の上を通るとき（左の陣から順に）、half は敵の攻撃がその陣に届いたときに効く
// once: 倍率の加護（増幅・抵抗）は1つの陣に1つまでで、1発の弾丸・1回の攻撃につき1回だけ効く
//       （増幅は一番敵側の生きている陣、抵抗は攻撃が最初に届いた陣）。特攻は同じ陣にも重ねられ、通った数だけ足される
export const ENCHANT = {
  power: { name: '特攻', short: '+3', add: 3 },
  amp: { name: '増幅', short: '×1.5', mul: 1.5, once: true },
  resist: { name: '抵抗', short: '半減', half: true, once: true },
};

// free: 行動値を消費しない（相方のコストも回復しない） / load: 弾倉・魔法陣に入れる数
// hits: 敵へのダメージ列 / block: パリィの防御値 [バーの端, 中央] / success: パリィ成功時効果
// blockAll: 構えていると味方全員がバーに参加し、それぞれ自分の止めた位置で決まる防御値を得る
// fx: 発動時効果
// v0.27〜v0.29 は 0 コスト以外を倍にしていたが、v0.30 で元に戻し、コストの上限・予算の方で調整する
export const CARDS = {
  // ---- 1P ルスカー（弱点を見張って撃つ係。カードは単純にしてある）----
  // 手札の弾丸は 0 コストで弾倉に入る。撃つのが fireCost
  bullet: { name: '弾丸', owner: 'p1', type: 'bullet', cost: 0, fireCost: 1, free: true, dmg: 5, text: '弾倉に装填\n撃つとき（コスト1）\n敵に5ダメージ\n陣の上を通ると強くなる' },
  reload: {
    name: '再型', owner: 'p1', type: 'load', cost: 0, free: true, load: 1,
    text: '弾丸を1発装填',
  },
  guardA: { name: '防御', owner: 'p1', type: 'guard', cost: 1, gain: 5, text: '防御値+5' },
  rapid: { name: '速射', owner: 'p1', type: 'buff', cost: 1, fx: { rapid: 1 }, text: '次に弾丸を撃つとき\n次弾も続けて撃つ' },
  focusA: { name: '集中', owner: 'p1', type: 'focus', cost: 0, fx: { selfCost: 2 }, text: '自分のコスト+2' },
  riposte: {
    name: '受け流し', owner: 'p1', type: 'parry', cost: 1, block: [0, 4], success: { counter: 8 },
    text: '防御0〜4\n成功：反撃8ダメージ',
  },
  crowClaw: {
    name: '渡鴉の爪', owner: 'p1', type: 'attack', cost: 2, hits: [8],
    text: '敵に8ダメージ',
  },

  // ---- 2P ラティシア（陣の世話係。手札で考えることを多くしてある）----
  // 手札のアルカナは 0 コストで魔法陣に入る。マスを選んで陣を張るのが fireCost
  arcana: { name: 'アルカナ', owner: 'p2', type: 'arcana', cost: 0, fireCost: 1, free: true, text: '魔法陣に充填\n使うとき（コスト1）\nマスに陣を張る／直す' },
  astro: {
    name: '占星統治', owner: 'p2', type: 'load', cost: 1, free: true, load: 2,
    text: 'アルカナを2つ補填',
  },
  guardB: { name: '防御', owner: 'p2', type: 'guard', cost: 1, gain: 5, text: '防御値+5' },
  // 星霊の加護は、マスを選んでその陣に付ける（壊れた陣にも付けられ、直すと効きはじめる）
  blessPower: {
    name: '星霊の加護：特攻', owner: 'p2', type: 'enchant', cost: 1, ench: 'power',
    text: '選んだ陣に特攻\n通る弾丸の火力+3',
  },
  blessAmp: {
    name: '星霊の加護：増幅', owner: 'p2', type: 'enchant', cost: 1, ench: 'amp',
    text: '選んだ陣に増幅\n通る弾丸の火力×1.5',
  },
  blessResist: {
    name: '星霊の加護：抵抗', owner: 'p2', type: 'enchant', cost: 1, ench: 'resist',
    text: '選んだ陣に抵抗\n届いた敵の攻撃を半減',
  },
  mend: {
    name: '星の繕い', owner: 'p2', type: 'mend', cost: 1,
    text: '壊れていない陣の\n体力をすべて全快',
  },
  focusB: { name: '集中', owner: 'p2', type: 'focus', cost: 0, fx: { selfCost: 2 }, text: '自分のコスト+2' },
  aegis: {
    name: '守護の盾', owner: 'p2', type: 'parry', cost: 1, block: [0, 4], blockAll: true, success: { p1Bonus: 5 },
    text: '全員でパリィ\n各自に防御0〜4\n自分成功でルスカーの\n次の攻撃+5',
  },
  resonance: {
    name: '共鳴', owner: 'p2', type: 'buff', cost: 2, fx: { healAll: 6 },
    text: '味方全員のHP+6',
  },
  echoShield: {
    name: '共鳴の盾', owner: 'p2', type: 'parry', cost: 2, block: [0, 5], blockAll: true,
    success: { healAll: 4 },
    text: '全員でパリィ\n各自に防御0〜5\n自分成功で全員HP+4',
  },
};

// バフアイテム（仮）。どちらのモードでも1戦に各1回、行動値を消費しない
// fx は CARDS と同じ書き方（guardAll: 味方全員に防御 / costAll: 味方全員のコスト）
export const ITEMS = [
  { id: 'incense', name: '闘志の香', fx: { p1Bonus: 6 }, text: 'ルスカーの次の攻撃+6' },
  { id: 'charm', name: '守りの護符', fx: { guardAll: 6 }, text: '2人とも防御+6' },
  // costShared: 一人モード（共有のコスト）で足す量。2人分の +4 は強すぎ、+2 では元の強さに届かないので間の +3
  { id: 'crystal', name: '魔力の結晶', fx: { costAll: 2, costShared: 3 }, text: 'コスト+2ずつ（一人は+3）' },
];

// 弾丸とアルカナは初期デッキに入らない（再型・占星統治で生まれ、使うと捨て札を経てデッキに混ざる）
const times = (id, n) => Array(n).fill(id);
export const DECKS = {
  p1: [...times('reload', 6), ...times('guardA', 5), ...times('rapid', 2), 'focusA', 'riposte', ...times('crowClaw', 2)],
  p2: [...times('astro', 5), ...times('guardB', 3), ...times('blessPower', 2), ...times('blessAmp', 2), ...times('blessResist', 2), 'mend', 'focusB', 'aegis', 'resonance', 'echoShield'],
};

// ターン制で敵のターンが始まるときの2人の掛け合い（仮）。敵が選んだカードの種類で変わり、候補から1つ選ぶ
// 1行目がその種類で最初に話す人。片方が倒れているときは、生きている方の台詞だけを出す
export const BANTER = {
  attack: [
    [['p1', '来るぞ、構えろ！'], ['p2', '見えてる。合わせて！']],
    [['p2', '爪が光った……！'], ['p1', '下がってろ、受け止める']],
    [['p1', 'チッ、本気で来やがった'], ['p2', '大丈夫、読めてるから']],
  ],
  guard: [
    [['p2', '翼で守りに入ったね'], ['p1', '殻ごと撃ち抜いてやる']],
    [['p1', '固まりやがったか'], ['p2', '今のうちに準備しよう']],
  ],
  special: [
    [['p2', '空気が変わった……'], ['p1', '吼える前に黙らせる']],
    [['p1', '何か仕掛けてくるぞ'], ['p2', '星が騒いでる。気をつけて']],
  ],
};

// 敵のカード。上に5枚とも表向きで並び、敵は使えるものから1枚を選ぶ
// kind: attack = 攻撃（パリィ可） / guard = 防御 / special = 特殊。hp が0になったカードは使えなくなる
export const ENEMY = {
  name: '灯火の翼竜',
  cards: {
    claw: { name: '爪撃', kind: 'attack', target: 'random', dmg: 20, hp: 13 },
    tail: { name: '尾薙ぎ', kind: 'attack', target: 'all', dmg: 13, hp: 13 },
    bite: { name: '噛みつき', kind: 'attack', target: 'highHp', dmg: 24, hp: 15 },
    wing: { name: '羽ばたき', kind: 'guard', selfBlock: 12, hp: 12 },
    roar: { name: '咆哮', kind: 'special', strength: 2, hp: 12 },
  },
  lineup: ['claw', 'tail', 'bite', 'wing', 'roar'],
};
