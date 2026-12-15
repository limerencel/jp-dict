/**
 * 助词语境判定：为每个助词单位选出最可能的义项，并指出它前后各是什么成分。
 *
 * 判定策略是「务实优先」：先用可靠的形态线索（谓语的活用要素、kuromoji 的细分词性），
 * 再用有限的语义词表（移动动词、场所名词、时间名词……）。
 * 每条结论都带 reason，说明依据，判不准时退回该助词的首选义项。
 */
import type { ParticleArgument, ParticleCategory, ParticleInfo, ParticleSense, Word } from '../../shared/types.ts';
import { toRomaji } from '../../shared/kana.ts';
import {
  CATEGORY_LABEL,
  COMPOUND_MAP,
  JA_CATEGORY_MAP,
  fallbackDef,
  getParticleDef,
} from './particleData.ts';

/* ────────────────────────────── 语义词表 ────────────────────────────── */

const set = (...xs: string[]): Set<string> => new Set(xs);

/** 移动动词：与「に／へ」构成归着点 */
const MOVEMENT_VERBS = set(
  '行く', 'いく', 'ゆく', '来る', 'くる', '帰る', '戻る', '入る', '出る', '着く', '到着する',
  '向かう', '通う', '登る', '上がる', '下りる', '乗る', '移る', '引っ越す', '届く', '寄る', '通る', '進む',
);

/** 存在·居住动词：与「に」构成存在场所 */
const EXISTENCE_VERBS = set('ある', 'いる', 'おる', '住む', '座る', '立つ', '泊まる', '勤める', '残る', '置く', '並ぶ', '書く');

/** 经过点动词：与「を」构成通过的场所 */
const PATH_VERBS = set('歩く', '走る', '通る', '渡る', '散歩する', '飛ぶ', '泳ぐ', '曲がる', '登る', '越える', '横切る');

/** 离脱动词：与「を」构成起点 */
const LEAVE_VERBS = set('出る', '降りる', '卒業する', '離れる', '去る', '発つ', '出発する', '退く');

/** 引用动词：与「と／って」构成引用 */
const QUOTE_VERBS = set(
  '言う', 'いう', '思う', '考える', '聞く', '答える', '話す', '書く', '呼ぶ', '叫ぶ', '感じる',
  '決める', '伝える', '教える', '発表する', '主張する', '報告する', '返事する',
);

/** 授受·传达动词：与「に」构成接受者 */
const RECIPIENT_VERBS = set(
  'あげる', 'やる', 'くれる', 'くださる', 'さしあげる', '貸す', '送る', '教える', '見せる', '渡す',
  '売る', '話す', '書く', '電話する', '会う', '相談する', '聞く', '言う', '伝える', '払う', '返す', '紹介する',
);

/** 来源动词：与「に／から」构成来源 */
const SOURCE_VERBS = set('習う', 'もらう', 'いただく', '借りる', '教わる', '受ける', '聞く', '学ぶ');

/** 变化动词：与「に／と」构成变化结果 */
const BECOME_VERBS = set('なる', 'する', '変わる', '変える', '決まる', '決める');

/** 感情·能力谓语：前面的「が」是对象语 */
// 注：「ある・いる」故意不收——「四季がある」里的「が」按主语理解对学习者更自然，
// 它们已在 PHENOMENON_VERBS 里处理。
const OBJECT_PREDICATES = set(
  '好き', '嫌い', '上手', '下手', '得意', '苦手', '欲しい', 'ほしい', '必要', '大切', '心配', '嫌',
  'わかる', '分かる', 'できる', '見える', '聞こえる', '要る', '上手い', 'うまい',
);

/** 自然现象·出现类动词：前面的「が」多为现象描写 */
const PHENOMENON_VERBS = set('降る', '吹く', '咲く', '鳴る', '光る', '起きる', '起こる', '始まる', '終わる', '来る', 'ある', 'いる', '見える', '聞こえる');

/** 比较·基准谓语 */
const CRITERION_PREDICATES = set('近い', '遠い', '似る', '慣れる', '比べる', '対する', '当たる', '反対する', '賛成する', '強い', '弱い', '詳しい');

/** 共同动作动词：与「と」构成共同者 */
const COMPANION_VERBS = set('話す', '会う', '結婚する', '遊ぶ', '相談する', 'けんかする', '喧嘩する', '付き合う', '出会う', '別れる', '一緒', '暮らす');

/** 比较谓语：与「と」构成比较对象 */
const COMPARISON_PREDICATES = set('同じ', '違う', '異なる', '比べる', '似る', '等しい');

/** 制作动词：与「で／から」构成材料 */
const MAKE_VERBS = set('作る', 'つくる', 'できる', '造る', '建てる', '焼く');

const TIME_NOUNS = set(
  '今日', '明日', '昨日', '今朝', '今晩', '今夜', '毎朝', '毎日', '毎晩', '毎年', '毎週', '毎月',
  '朝', '昼', '夜', '晩', '夕方', '午前', '午後', '春', '夏', '秋', '冬', '今', '昔', '将来', '最近',
  '来年', '去年', '今年', '来週', '先週', '今週', '今月', '来月', '先月', '週末', '正月', '誕生日',
  '時', '時間', '瞬間', '当時', '以前', '以後', '後', '前', '間', '頃', 'ころ', '休み', '夏休み',
);

/** 时间量词 */
const TIME_COUNTERS = set('時', '分', '秒', '日', '月', '年', '週', '週間', '時間', '日間', 'ヶ月', 'か月', 'カ月', '年間', '歳', '才', '日目');

const PLACE_NOUNS = set(
  '学校', '公園', '家', 'うち', '駅', '会社', '教室', '図書館', '店', '部屋', '町', '国', '日本', '中国',
  '東京', '大阪', '京都', 'レストラン', '病院', '大学', '銀行', '空港', '海', '山', '川', '道', '街',
  '職場', '事務所', '工場', '教会', '神社', '寺', 'ホテル', '喫茶店', 'スーパー', 'コンビニ', '台所',
  '庭', '外', '中', '上', '下', '前', '後ろ', '隣', '近く', 'そば', 'ここ', 'そこ', 'あそこ', 'どこ',
);

/** 场所性后缀，用于兜底判断 */
const PLACE_SUFFIXES = ['校', '館', '店', '室', '場', '屋', '園', '駅', '院', '社', '国', '市', '町', '村', '山', '川', '海', '道', '県', '府', '区'];

const TOOL_NOUNS = set(
  'バス', '電車', '車', '自転車', 'バイク', '飛行機', '船', 'タクシー', '新幹線', '地下鉄', '徒歩',
  '箸', 'ペン', '鉛筆', 'ナイフ', 'はさみ', '手', '足', '目', '頭', 'パソコン', 'スマホ', '電話',
  'メール', 'インターネット', '日本語', '英語', '中国語', '声', '現金', 'カード', '写真', '機械',
);

const CAUSE_NOUNS = set('病気', '風邪', '事故', '地震', '台風', '火事', '仕事', '用事', '都合', '理由', '雨', '雪', '疲れ', '寝坊', '渋滞', 'ストレス');

const PERSON_NOUNS = set(
  '人', '先生', '学生', '友達', '母', '父', '子供', '彼', '彼女', '私', 'わたし', '僕', '俺', '君',
  'あなた', 'みんな', '皆', '兄', '姉', '弟', '妹', '家族', '親', '両親', '息子', '娘', '妻', '夫',
  '社長', '部長', '医者', '警察', '客', '相手', '誰', 'だれ', '自分', '祖母', '祖父', '先輩', '後輩', '同僚',
);

const PERSON_SUFFIXES = ['人', '者', '員', '師', '生', '家', '士', '長', '君', 'さん', '様', 'ちゃん', '達', 'たち', 'ら'];

const INTERROGATIVES = set('何', 'なに', 'なん', '誰', 'だれ', 'どこ', 'いつ', 'どれ', 'どちら', 'どう', 'なぜ', 'どんな', 'いくら', 'いくつ', 'どの');

/* ────────────────────────────── 词判定小工具 ────────────────────────────── */

function isContent(w: Word): boolean {
  return w.pos !== 'symbol' && w.pos !== 'whitespace';
}

function isPredicateWord(w: Word): boolean {
  if (w.pos === 'verb' || w.pos === 'i-adjective' || w.pos === 'na-adjective' || w.pos === 'auxiliary') return true;
  // 名词 + 断定助动词（学生だ / つもりだ）
  const tail = w.subTokens[w.subTokens.length - 1];
  return Boolean(tail && tail.posJa === '助動詞');
}

function endsWithAny(s: string, list: string[]): boolean {
  return list.some((suf) => s.length > suf.length && s.endsWith(suf));
}

function isTimeWord(w: Word): boolean {
  if (TIME_NOUNS.has(w.lemma) || TIME_NOUNS.has(w.surface)) return true;
  if (w.pos === 'counter') {
    const tail = w.subTokens[w.subTokens.length - 1];
    if (tail && TIME_COUNTERS.has(tail.surface)) return true;
  }
  return /^[0-9０-９一二三四五六七八九十百千]+(年|月|日|時|分|秒|時間|週間|ヶ月)$/.test(w.surface);
}

function isPlaceWord(w: Word): boolean {
  if (PLACE_NOUNS.has(w.lemma) || PLACE_NOUNS.has(w.surface)) return true;
  if (w.posLabel.includes('地名')) return true;
  return endsWithAny(w.lemma, PLACE_SUFFIXES);
}

function isPersonWord(w: Word): boolean {
  if (w.pos === 'pronoun') return true;
  if (PERSON_NOUNS.has(w.lemma) || PERSON_NOUNS.has(w.surface)) return true;
  if (w.posLabel.includes('人名')) return true;
  return endsWithAny(w.lemma, PERSON_SUFFIXES);
}

function isQuantity(w: Word): boolean {
  return w.pos === 'number' || w.pos === 'counter';
}

function hasFeature(w: Word | undefined, ...features: string[]): boolean {
  if (!w?.inflection) return false;
  return features.some((f) => w.inflection!.features.some((x) => x.includes(f)));
}

function isNegative(w: Word | undefined): boolean {
  return hasFeature(w, '否定');
}

/** 谓语的核心词（去掉附属成分后的辞書形） */
function predLemma(w: Word | undefined): string {
  return w?.lemma ?? '';
}

/* ────────────────────────────── 上下文 ────────────────────────────── */

interface Ctx {
  words: Word[];
  index: number;
  self: Word;
  /** kuromoji 给出的助词细分（格助詞 / 係助詞 …） */
  detailJa: string;
  prev?: Word;
  next?: Word;
  /** 向后最近的谓语单位 */
  predicate?: Word;
  /** 同句词 */
  sentence: Word[];
}

function buildCtx(words: Word[], index: number): Ctx {
  const self = words[index];
  const sentence = words.filter((w) => w.sentenceIndex === self.sentenceIndex);
  const pos = sentence.indexOf(self);

  let prev: Word | undefined;
  for (let i = pos - 1; i >= 0; i--) {
    if (isContent(sentence[i])) {
      prev = sentence[i];
      break;
    }
  }
  // 复合助词（には / のは …）时，把「前接成分」继续往前找到实词
  if (prev?.isParticle && COMPOUND_MAP.has(`${prev.surface}\u0000${self.surface}`)) {
    const prevPos = sentence.indexOf(prev);
    for (let i = prevPos - 1; i >= 0; i--) {
      if (isContent(sentence[i]) && !sentence[i].isParticle) {
        prev = sentence[i];
        break;
      }
    }
  }

  let next: Word | undefined;
  for (let i = pos + 1; i < sentence.length; i++) {
    if (isContent(sentence[i])) {
      next = sentence[i];
      break;
    }
  }

  let predicate: Word | undefined;
  for (let i = pos + 1; i < sentence.length; i++) {
    const w = sentence[i];
    if (!isContent(w) || w.isParticle) continue;
    if (isPredicateWord(w)) {
      predicate = w;
      break;
    }
  }

  return {
    words,
    index,
    self,
    detailJa: self.subTokens[0]?.posDetail[0] ?? '',
    prev,
    next,
    predicate,
    sentence,
  };
}

/* ────────────────────────────── 判定结果 ────────────────────────────── */

interface Resolution {
  key: string;
  reason: string;
  beforeRole?: string;
  afterRole?: string;
  /** 覆盖默认的 after 目标（默认取向后最近的谓语） */
  afterTarget?: Word;
  /** 完全自定义的结构说明 */
  structure?: string;
}

const FINAL_ROLE = { beforeRole: '陳述內容', afterRole: '' };

/* ────────────────────────────── 各助词的判定 ────────────────────────────── */

/** 判断某个助词是否紧跟在另一个助词后面（即复合助词的后半） */
function followsParticle(sentence: Word[], w: Word): boolean {
  const idx = sentence.indexOf(w);
  for (let i = idx - 1; i >= 0; i--) {
    if (!isContent(sentence[i])) continue;
    return sentence[i].isParticle;
  }
  return false;
}

function resolveWa(c: Ctx): Resolution {
  // 「には」「では」这类复合形式里的は，不参与「句中多个は→对比」的计数
  const count = c.sentence.filter(
    (w) => w.isParticle && w.surface === 'は' && !followsParticle(c.sentence, w),
  ).length;
  const pred = c.predicate;
  if (count >= 2) {
    return {
      key: 'contrast',
      reason: `本句中出現了 ${count} 個「は」，彼此形成對照，因此判定為對比用法。`,
      beforeRole: '對比的一方',
      afterRole: '對該項的陳述',
    };
  }
  // 否定的焦点只能有一个：若自己与否定谓语之间还夹着另一个は，则本位置仍是主题
  const laterWa =
    pred !== undefined &&
    c.sentence.some(
      (w) => w.isParticle && w.surface === 'は' && w.start > c.self.start && w.start < pred.start,
    );
  if (isNegative(pred) && !laterWa) {
    return {
      key: 'negative-scope',
      reason: `後面的謂語「${pred?.surface}」是否定形，「は」把否定限定在「${c.prev?.surface ?? ''}」這一項上（暗示別的未必如此）。`,
      beforeRole: '否定所針對的項',
      afterRole: '否定謂語',
    };
  }
  return {
    key: 'topic',
    reason: `「${c.prev?.surface ?? ''}」被提為全句話題，後面的「${pred?.surface ?? ''}」是對它的陳述。`,
    beforeRole: '主題',
    afterRole: '對主題的陳述',
  };
}

function resolveGa(c: Ctx): Resolution {
  if (c.detailJa === '接続助詞') {
    const before = c.prev;
    if (before && /^(すみません|失礼|恐れ入り)/.test(before.surface)) {
      return { key: 'preface', reason: '前接客套語，屬於引出正題的前置鋪墊，並無轉折含義。', beforeRole: '鋪墊句', afterRole: '正題' };
    }
    return {
      key: 'conjunction-contrast',
      reason: '接在活用詞終止形之後，連接前後兩個小句，表示逆接。',
      beforeRole: '前句（讓步）',
      afterRole: '後句（轉折）',
    };
  }
  const pred = c.predicate;
  const lemma = predLemma(pred);
  if (pred && (OBJECT_PREDICATES.has(lemma) || OBJECT_PREDICATES.has(pred.surface))) {
    return {
      key: 'object',
      reason: `謂語「${pred.surface}」屬於感情／能力／存在類，它前面的「が」標示的是對象而非施事。`,
      beforeRole: '對象語',
      afterRole: '感情／能力謂語',
    };
  }
  const hasTopic = c.sentence.some((w) => w.isParticle && w.surface === 'は' && w.start < c.self.start);
  if (pred && PHENOMENON_VERBS.has(lemma) && !hasTopic) {
    return {
      key: 'phenomenon',
      reason: `謂語「${pred.surface}」描述自然現象或事態出現，整句是對眼前情況的客觀描寫。`,
      beforeRole: '現象的主體',
      afterRole: '現象謂語',
    };
  }
  return {
    key: 'subject',
    reason: pred
      ? `「${c.prev?.surface ?? ''}」是「${pred.surface}」的动作／状态主体。`
      : '标示动作或状态的主体。',
    beforeRole: '動作主體',
    afterRole: '謂語',
  };
}

function resolveO(c: Ctx): Resolution {
  const pred = c.predicate;
  const lemma = predLemma(pred);
  if (pred && PATH_VERBS.has(lemma)) {
    return {
      key: 'path',
      reason: `謂語「${pred.surface}」是移動動詞，「を」在這裡表示經過、穿行的場所，而不是賓語。`,
      beforeRole: '經過的場所',
      afterRole: '移動動詞',
    };
  }
  if (pred && LEAVE_VERBS.has(lemma)) {
    return {
      key: 'departure',
      reason: `謂語「${pred.surface}」表示脫離，「を」標示離開的起點。`,
      beforeRole: '離開的場所',
      afterRole: '離脫動詞',
    };
  }
  if (pred && hasFeature(pred, '使役') && c.prev && isPersonWord(c.prev)) {
    return {
      key: 'causative-agent',
      reason: `謂語「${pred.surface}」是使役形，前面的「${c.prev.surface}」是被驅使去做動作的一方。`,
      beforeRole: '被使役者',
      afterRole: '使役謂語',
    };
  }
  if (c.prev && isTimeWord(c.prev) && /過ごす|送る/.test(lemma)) {
    return { key: 'duration', reason: '前接時間名詞、後接「過ごす／送る」，表示度過的時間。', beforeRole: '經歷的時間', afterRole: '謂語' };
  }
  return {
    key: 'direct-object',
    reason: pred ? `「${c.prev?.surface ?? ''}」是他动词「${pred.surface}」直接作用的对象。` : '标示他动词的直接宾语。',
    beforeRole: '動作對象',
    afterRole: '他動詞謂語',
  };
}

function resolveNi(c: Ctx): Resolution {
  const pred = c.predicate;
  const lemma = predLemma(pred);
  const prev = c.prev;

  if (pred && hasFeature(pred, '被动', '使役') && prev && isPersonWord(prev)) {
    const kind = hasFeature(pred, '使役') && hasFeature(pred, '被动') ? '使役被动' : hasFeature(pred, '使役') ? '使役' : '被动';
    return {
      key: 'agent',
      reason: kind === '使役被动'
        ? `谓语「${pred.surface}」为使役被动形，「${prev.surface}」标示指令或要求一方。`
        : `谓语「${pred.surface}」为${kind}形，「${prev.surface}」标示实际施事。`,
      beforeRole: kind === '使役被动' ? '要求者' : '动作主体（施事）',
      afterRole: `${kind}謂語`,
    };
  }
  if (prev && isTimeWord(prev)) {
    const nextQ = c.next;
    if (nextQ && isQuantity(nextQ) && /^(週|月|年|日|時間)/.test(prev.surface)) {
      return { key: 'frequency', reason: `「${prev.surface}に${nextQ.surface}」是「單位時間內幾次」的頻率表達。`, beforeRole: '時間單位', afterRole: '次數' };
    }
    return {
      key: 'time',
      reason: `「${prev.surface}」是具體時間，「に」指出動作發生的時刻。`,
      beforeRole: '時間點',
      afterRole: '謂語',
    };
  }
  if (pred && BECOME_VERBS.has(lemma)) {
    return { key: 'result', reason: `謂語「${pred.surface}」表示變化，「に」標示變成的結果。`, beforeRole: '變化結果', afterRole: '變化動詞' };
  }
  if (prev && (prev.pos === 'verb' || prev.posLabel.includes('サ变')) && pred && MOVEMENT_VERBS.has(lemma)) {
    return { key: 'purpose', reason: `「${prev.surface}に${pred.surface}」是「去做某事」的目的表達。`, beforeRole: '目的（動作）', afterRole: '移動動詞' };
  }
  if (pred && MOVEMENT_VERBS.has(lemma)) {
    return { key: 'goal', reason: `謂語「${pred.surface}」是移動動詞，「に」標示到達點。`, beforeRole: '歸著點', afterRole: '移動動詞' };
  }
  if (pred && EXISTENCE_VERBS.has(lemma)) {
    return { key: 'location', reason: `謂語「${pred.surface}」是存在／狀態動詞，「に」標示存在的場所。`, beforeRole: '存在場所', afterRole: '存在動詞' };
  }
  if (pred && SOURCE_VERBS.has(lemma)) {
    return { key: 'source', reason: `謂語「${pred.surface}」表示獲得，「に」標示來源方。`, beforeRole: '來源', afterRole: '獲得動詞' };
  }
  if (pred && RECIPIENT_VERBS.has(lemma)) {
    return { key: 'recipient', reason: `謂語「${pred.surface}」需要一個接受方，「${prev?.surface ?? ''}」就是動作指向的對象。`, beforeRole: '接受者', afterRole: '謂語' };
  }
  if (pred && CRITERION_PREDICATES.has(lemma)) {
    return { key: 'criterion', reason: `謂語「${pred.surface}」需要一個參照對象。`, beforeRole: '比較基準', afterRole: '謂語' };
  }
  if (prev && isPlaceWord(prev)) {
    return { key: 'location', reason: `「${prev.surface}」是場所名詞，缺少更強線索時按存在／歸著場所理解。`, beforeRole: '場所', afterRole: '謂語' };
  }
  if (prev && isPersonWord(prev)) {
    return { key: 'recipient', reason: `「${prev.surface}」指人，「に」最可能標示動作指向的對象。`, beforeRole: '對象', afterRole: '謂語' };
  }
  return { key: 'goal', reason: '缺少更強線索，按最常見的歸著點／對象理解。', beforeRole: '歸著點／對象', afterRole: '謂語' };
}

function resolveE(c: Ctx): Resolution {
  if (c.next?.surface === 'の') {
    return { key: 'recipient', reason: '後接「の」構成「〜への」，修飾名詞，表示送達的對象。', beforeRole: '送達對象', afterRole: '被修飾名詞' };
  }
  const pred = c.predicate;
  if (pred && MOVEMENT_VERBS.has(predLemma(pred))) {
    return {
      key: 'destination',
      reason: `謂語「${pred.surface}」是移動動詞，「へ」標示前往的目的地（比「に」更側重方向）。`,
      beforeRole: '目的地',
      afterRole: '移動動詞',
    };
  }
  return { key: 'direction', reason: '「へ」標示移動的方向。', beforeRole: '方向', afterRole: '謂語' };
}

function resolveDe(c: Ctx): Resolution {
  if (c.detailJa === '接続助詞') {
    return { key: 'conjunctive', reason: '这是て形的浊化形式，用於連接前後動作。', beforeRole: '前項動作', afterRole: '後項動作' };
  }
  const prev = c.prev;
  const pred = c.predicate;
  const lemma = predLemma(pred);
  // 「〇ではない／ではありません」：这里的「で」实际是断定助动词「だ」的连用形
  if (c.next?.surface === 'は' && (lemma === 'ある' || lemma === 'ない' || lemma === 'ござる')) {
    return {
      key: 'copula-negation',
      reason: `後面是「は＋${pred?.surface ?? 'ない'}」，三者合起來是斷定助動詞「だ」的否定形「ではない」，而不是格助詞。`,
      beforeRole: '被否定的判斷內容',
      afterRole: '否定的系動詞',
    };
  }
  if (prev && CAUSE_NOUNS.has(prev.lemma)) {
    return { key: 'cause', reason: `「${prev.surface}」是表示事態的名詞，「で」說明後項的起因。`, beforeRole: '原因', afterRole: '結果／謂語' };
  }
  if (prev && MAKE_VERBS.has(lemma) && !isPlaceWord(prev) && !TOOL_NOUNS.has(prev.lemma)) {
    return { key: 'material', reason: `謂語「${pred?.surface}」是製作類動詞，「${prev.surface}」是可見的原材料。`, beforeRole: '材料', afterRole: '製作動詞' };
  }
  if (prev && isQuantity(prev)) {
    if (isTimeWord(prev)) {
      return { key: 'time-limit', reason: `「${prev.surface}で」表示在這段時間內完成。`, beforeRole: '所需時間', afterRole: '謂語' };
    }
    return { key: 'scope', reason: `「${prev.surface}で」限定人數／金額等範圍或總計。`, beforeRole: '範圍／總計', afterRole: '謂語' };
  }
  if (prev && isPlaceWord(prev)) {
    return {
      key: 'place',
      reason: `「${prev.surface}」是場所名詞，且後項「${pred?.surface ?? ''}」是動作動詞，因此「で」標示動作發生的地點。`,
      beforeRole: '動作場所',
      afterRole: '動作謂語',
    };
  }
  if (prev && TOOL_NOUNS.has(prev.lemma)) {
    return { key: 'means', reason: `「${prev.surface}」是交通工具／器具／語言一類，「で」標示手段。`, beforeRole: '手段／工具', afterRole: '謂語' };
  }
  return { key: 'means', reason: '缺少更強線索，按最常見的手段／方式理解。', beforeRole: '手段／方式', afterRole: '謂語' };
}

function resolveTo(c: Ctx): Resolution {
  const pred = c.predicate;
  const lemma = predLemma(pred);
  const prev = c.prev;
  const next = c.next;

  if (c.detailJa === '引用' || (pred && QUOTE_VERBS.has(lemma))) {
    return {
      key: 'quote',
      reason: `後面的「${pred?.surface ?? ''}」是引用動詞，「と」把前面的內容作為說話或思考的內容引出來。`,
      beforeRole: '引用內容',
      afterRole: '引用動詞',
    };
  }
  if (pred && COMPARISON_PREDICATES.has(lemma)) {
    return { key: 'comparison', reason: `謂語「${pred.surface}」表示異同比較，「と」標示比較的另一方。`, beforeRole: '比較對象', afterRole: '比較謂語' };
  }
  if (pred && BECOME_VERBS.has(lemma)) {
    return { key: 'change', reason: `「〜となる」是書面語的變化表達。`, beforeRole: '變化結果', afterRole: '變化動詞' };
  }
  if (pred && COMPANION_VERBS.has(lemma)) {
    return { key: 'companion', reason: `謂語「${pred.surface}」是需要對方參與的動作，「${prev?.surface ?? ''}」是共同者。`, beforeRole: '共同者', afterRole: '共同動作' };
  }
  if (prev && prev.pos === 'verb' && !prev.inflection?.features.length) {
    return { key: 'conditional', reason: `前接動詞終止形「${prev.surface}」，表示「一……就……」的必然結果。`, beforeRole: '條件', afterRole: '必然結果' };
  }
  if (prev && next && isPersonWord(prev) && !isPersonWord(next) && next.pos === 'noun' &&
      c.sentence[c.sentence.indexOf(next) + 1]?.surface === 'を' && pred) {
    return { key: 'companion', reason: `「${next.surface}を」已標示動作對象，「${prev.surface}と」在此表共同動作的同伴。`, beforeRole: '共同者', afterRole: '謂語' };
  }
  if (next && ['noun', 'pronoun', 'propernoun', 'number', 'counter'].includes(next.pos) && prev && ['noun', 'pronoun', 'propernoun', 'number', 'counter'].includes(prev.pos)) {
    return {
      key: 'parallel',
      reason: `「と」前後都是體言（${prev.surface} / ${next.surface}），構成窮盡列舉。`,
      beforeRole: '並列項',
      afterRole: '並列項',
      afterTarget: next,
    };
  }
  if (prev && isPersonWord(prev)) {
    return { key: 'companion', reason: `「${prev.surface}」指人，最可能是一起做動作的對方。`, beforeRole: '共同者', afterRole: '謂語' };
  }
  return { key: 'parallel', reason: '缺少更強線索，按並列理解。', beforeRole: '並列項', afterRole: '並列項', afterTarget: next };
}

function resolveNo(c: Ctx): Resolution {
  const prev = c.prev;
  const next = c.next;

  // 准体助词（kuromoji 标为名詞非自立）
  if (c.self.posJa === '名詞') {
    if (prev && (prev.pos === 'verb' || prev.pos === 'auxiliary')) {
      return {
        key: 'nominalizer',
        reason: `前接動詞單位「${prev.surface}」，「の」把這個小句整體名詞化，使它能充當主語或賓語。`,
        beforeRole: '被名詞化的小句',
        afterRole: '對名詞化內容的陳述',
      };
    }
    if (prev && (prev.pos === 'i-adjective' || prev.pos === 'na-adjective' || prev.pos === 'prenominal')) {
      return {
        key: 'substitute',
        reason: `前接修飾成分「${prev.surface}」，「の」代替上下文中已知的名詞。`,
        beforeRole: '修飾語',
        afterRole: '謂語',
      };
    }
    return { key: 'nominalizer', reason: '「の」在此充當形式名詞，把前面的內容體言化。', beforeRole: '被名詞化的內容', afterRole: '謂語' };
  }

  if (c.detailJa === '終助詞') {
    return { key: 'final', reason: '位於句末，表示疑問或柔和的說明語氣。', ...FINAL_ROLE };
  }
  if (next && (next.pos === 'verb' || next.pos === 'i-adjective') ) {
    return {
      key: 'subject-in-clause',
      reason: `「の」後面緊跟活用詞「${next.surface}」，說明這是連體修飾節內部代替「が」的小主語。`,
      beforeRole: '從句主語',
      afterRole: '從句謂語',
      afterTarget: next,
    };
  }
  if (prev && next && isPersonWord(next) && (isPersonWord(prev) || prev.pos === 'noun')) {
    return {
      key: 'apposition',
      reason: `「${prev.surface}」與「${next.surface}」指同一個人／事物，構成同位語。`,
      beforeRole: '限定語',
      afterRole: '被修飾名詞',
      afterTarget: next,
    };
  }
  return {
    key: 'possession',
    reason: `「${prev?.surface ?? ''}」限定後面的「${next?.surface ?? ''}」，表示所屬、屬性等關係。`,
    beforeRole: '所有者／限定語',
    afterRole: '被修飾名詞',
    afterTarget: next,
  };
}

function resolveKara(c: Ctx): Resolution {
  const prev = c.prev;
  const pred = c.predicate;
  const lemma = predLemma(pred);
  if (c.detailJa === '接続助詞' || (prev && isPredicateWord(prev) && !isTimeWord(prev) && !isPlaceWord(prev))) {
    if (prev && hasFeature(prev, 'て形')) {
      return { key: 'after', reason: `前接て形「${prev.surface}」，「〜てから」表示做完前項之後。`, beforeRole: '先行動作', afterRole: '後續動作' };
    }
    return { key: 'reason', reason: `前接活用詞終止形「${prev?.surface ?? ''}」，「から」說明主觀理由。`, beforeRole: '原因', afterRole: '結果' };
  }
  if (pred && MAKE_VERBS.has(lemma)) {
    return { key: 'material', reason: `謂語「${pred.surface}」是製作類動詞，「から」表示看不出原形的原料。`, beforeRole: '原料', afterRole: '製作動詞' };
  }
  if (prev && isPersonWord(prev)) {
    return { key: 'source-person', reason: `「${prev.surface}」指人／機構，「から」標示來源方。`, beforeRole: '來源方', afterRole: '謂語' };
  }
  return { key: 'start-point', reason: `「${prev?.surface ?? ''}」是時間或空間的出發點。`, beforeRole: '起點', afterRole: '謂語' };
}

function resolveMo(c: Ctx): Resolution {
  const prev = c.prev;
  const count = c.sentence.filter((w) => w.isParticle && w.surface === 'も').length;
  if (prev && hasFeature(prev, 'て形') && c.next && ['いい', 'よい', '良い'].includes(c.next.lemma) &&
      !hasFeature(c.next, '否定')) {
    return { key: 'permission', reason: '动词て形接「もいい」表允許；句末接「か」表徵求許可。', beforeRole: '動作', afterRole: '許可' };
  }
  // て形＋も → 「〇ても」的逆接让步（kuromoji 会把て归入前面的动词单位）
  if (prev && hasFeature(prev, 'て形')) {
    return {
      key: 'concession',
      reason: `前接て形「${prev.surface}」，兩者合成「〇ても」，表示即使前項成立後項依然不變。`,
      beforeRole: '讓步條件',
      afterRole: '結論',
    };
  }
  if (prev && INTERROGATIVES.has(prev.lemma) && isNegative(c.predicate)) {
    return { key: 'total-negation', reason: '「疑問詞＋も＋否定」表示全面否定。', beforeRole: '被否定的範圍', afterRole: '否定謂語' };
  }
  if (prev && isQuantity(prev)) {
    return { key: 'emphasis-quantity', reason: `接在數量詞「${prev.surface}」後，強調數量之多／出乎意料。`, beforeRole: '數量', afterRole: '謂語' };
  }
  if (count >= 2) {
    return { key: 'parallel', reason: `本句出現 ${count} 個「も」，構成「AもBも」的並舉。`, beforeRole: '並列項', afterRole: '謂語' };
  }
  return { key: 'also', reason: `「${prev?.surface ?? ''}」被歸入與前文相同的範疇，相當於「也」。`, beforeRole: '類同項', afterRole: '謂語' };
}

function resolveKa(c: Ctx): Resolution {
  const isSentenceEnd = !c.next || c.next.pos === 'symbol';
  if (isSentenceEnd) return { key: 'question', reason: '位於句末，構成疑問句。', ...FINAL_ROLE };
  if (c.prev && INTERROGATIVES.has(c.prev.lemma)) {
    return { key: 'uncertain', reason: `前接疑問詞「${c.prev.surface}」，表示不特定的某個。`, beforeRole: '疑問詞', afterRole: '謂語' };
  }
  if (c.next && ['noun', 'pronoun', 'propernoun', 'number'].includes(c.next.pos)) {
    return { key: 'alternative', reason: '前後都是體言，表示二者擇一。', beforeRole: '選項', afterRole: '選項', afterTarget: c.next };
  }
  return { key: 'embedded', reason: '引導間接疑問從句。', beforeRole: '疑問內容', afterRole: '主句謂語' };
}

function resolveNa(c: Ctx): Resolution {
  const prev = c.prev;
  if (prev && prev.pos === 'verb' && !prev.inflection?.features.length) {
    return { key: 'prohibition', reason: `前接動詞終止形「${prev.surface}」，構成禁止形「〜な」。`, beforeRole: '被禁止的動作', afterRole: '' };
  }
  if (prev && prev.pos === 'verb' && hasFeature(prev, '连用形')) {
    return { key: 'command', reason: `前接動詞連用形「${prev.surface}」，是「〜なさい」的口語省略。`, beforeRole: '要求的動作', afterRole: '' };
  }
  return { key: 'exclamation', reason: '位於句末抒發感慨或自我確認。', ...FINAL_ROLE };
}

function resolveBakari(c: Ctx): Resolution {
  if (c.prev && isQuantity(c.prev)) return { key: 'approx', reason: `接在數量詞「${c.prev.surface}」後表示概數。`, beforeRole: '數量', afterRole: '謂語' };
  if (hasFeature(c.prev, '过去')) return { key: 'just-done', reason: `前接過去形「${c.prev?.surface}」，「〜たばかり」表示剛做完。`, beforeRole: '剛完成的動作', afterRole: '謂語' };
  return { key: 'only', reason: '限定範圍，含說話人「淨是如此」的評價。', beforeRole: '被限定項', afterRole: '謂語' };
}

function resolveHodo(c: Ctx): Resolution {
  if (isNegative(c.predicate)) return { key: 'negative-comparison', reason: `後接否定謂語「${c.predicate?.surface}」，構成「〜ほど〜ない」的比較否定。`, beforeRole: '比較基準', afterRole: '否定謂語' };
  if (c.prev && isQuantity(c.prev)) return { key: 'approx', reason: `接在數量詞「${c.prev.surface}」後表示概數。`, beforeRole: '數量', afterRole: '謂語' };
  return { key: 'extent', reason: '通過前項說明後項的程度。', beforeRole: '程度的比喻', afterRole: '謂語' };
}

function resolveKurai(c: Ctx): Resolution {
  if (c.prev && isQuantity(c.prev)) return { key: 'approx', reason: `接在數量詞「${c.prev.surface}」後表示概數。`, beforeRole: '數量', afterRole: '謂語' };
  return { key: 'extent', reason: '舉例說明程度。', beforeRole: '程度的比喻', afterRole: '謂語' };
}

function resolveDemo(c: Ctx): Resolution {
  if (c.detailJa === '接続助詞') return { key: 'concession', reason: '連接前後小句，表示即使前項成立後項也不變。', beforeRole: '讓步條件', afterRole: '結論' };
  if (c.prev && INTERROGATIVES.has(c.prev.lemma)) return { key: 'any', reason: `前接疑問詞「${c.prev.surface}」，表示無論哪個都可以。`, beforeRole: '疑問詞', afterRole: '謂語' };
  return { key: 'suggestion', reason: '隨便舉一個例子，語氣委婉。', beforeRole: '例示項', afterRole: '謂語' };
}

function resolveTte(c: Ctx): Resolution {
  const pred = c.predicate;
  if (pred && QUOTE_VERBS.has(predLemma(pred))) {
    return { key: 'quote', reason: `後接引用動詞「${pred.surface}」，「って」是口語的「と」。`, beforeRole: '引用內容', afterRole: '引用動詞' };
  }
  if (!c.next || c.next.pos === 'symbol') return { key: 'hearsay', reason: '位於句末，表示聽說來的信息。', ...FINAL_ROLE };
  return { key: 'topic', reason: '口語中代替「は」提示話題或下定義。', beforeRole: '主題', afterRole: '對主題的陳述' };
}

function resolveNoni(c: Ctx): Resolution {
  const pred = c.predicate;
  if (pred && /使う|便利|役立つ|要る|かかる|必要/.test(pred.lemma + pred.surface)) {
    return { key: 'purpose', reason: `後項「${pred.surface}」表示用途／所需，「のに」是「為了做……」。`, beforeRole: '用途（動作）', afterRole: '評價' };
  }
  return { key: 'contrary', reason: '連接語義相悖的前後項，帶有意外或不滿的情緒。', beforeRole: '前提', afterRole: '意外的結果' };
}

function resolveSae(c: Ctx): Resolution {
  const after = c.sentence.slice(c.sentence.indexOf(c.self) + 1);
  if (after.some((w) => w.surface === 'ば' || hasFeature(w, '假定形'))) {
    return { key: 'minimum-condition', reason: '與後面的「ば」呼應，構成「〜さえ〜ば」的唯一條件。', beforeRole: '唯一條件', afterRole: '結果' };
  }
  return { key: 'even', reason: '舉出極端例子類推其餘。', beforeRole: '極端例子', afterRole: '謂語' };
}

function resolveMade(c: Ctx): Resolution {
  if (c.next?.surface === 'に') return { key: 'limit', reason: '後接「に」構成「〜までに」，表示期限。', beforeRole: '期限', afterRole: '謂語' };
  if (c.prev && (isTimeWord(c.prev) || isPlaceWord(c.prev))) {
    return { key: 'end-point', reason: `「${c.prev.surface}」是時間或場所，「まで」標示終點。`, beforeRole: '終點', afterRole: '謂語' };
  }
  return { key: 'extent', reason: '舉出令人意外的例子，相當於「甚至連……」。', beforeRole: '極端例子', afterRole: '謂語' };
}

function resolveYori(c: Ctx): Resolution {
  const pred = c.predicate;
  if (pred && (pred.pos === 'i-adjective' || pred.pos === 'na-adjective')) {
    return { key: 'comparison', reason: `後項謂語「${pred.surface}」是形容詞，「より」標示比較的基準。`, beforeRole: '比較基準', afterRole: '比較結果' };
  }
  if (c.prev && isTimeWord(c.prev)) return { key: 'start-point', reason: '書面語中代替「から」表示起點。', beforeRole: '起點', afterRole: '謂語' };
  return { key: 'comparison', reason: '標示比較的對象。', beforeRole: '比較基準', afterRole: '比較結果' };
}

/** 接续助词的通用处理：前项小句 → 后项小句 */
function resolveConjunctive(c: Ctx, key: string, reason: string, beforeRole: string, afterRole: string): Resolution {
  return { key, reason, beforeRole, afterRole };
}

/* ────────────────────────────── 分派 ────────────────────────────── */

function resolve(c: Ctx): Resolution {
  const p = c.self.surface;
  switch (p) {
    case 'は': return resolveWa(c);
    case 'が': return resolveGa(c);
    case 'を': return resolveO(c);
    case 'に': return resolveNi(c);
    case 'へ': return resolveE(c);
    case 'で': return resolveDe(c);
    case 'と': return resolveTo(c);
    case 'の': return resolveNo(c);
    case 'から': return resolveKara(c);
    case 'も': return resolveMo(c);
    case 'か': return resolveKa(c);
    case 'な': return resolveNa(c);
    case 'ばかり': return resolveBakari(c);
    case 'ほど': return resolveHodo(c);
    case 'くらい':
    case 'ぐらい': return resolveKurai(c);
    case 'でも': return resolveDemo(c);
    case 'って': return resolveTte(c);
    case 'のに': return resolveNoni(c);
    case 'さえ': return resolveSae(c);
    case 'まで': return resolveMade(c);
    case 'より': return resolveYori(c);
    case 'ので':
      return resolveConjunctive(c, 'reason', '「ので」陳述客觀原因，語氣比「から」柔和。', '原因（客觀）', '結果');
    case 'けど':
    case 'けれど':
    case 'けれども':
      return resolveConjunctive(c, 'contrast', '連接語義相反的前後兩句。', '前句', '轉折後的後句');
    case 'し':
      return resolveConjunctive(c, 'reasons', '並列舉出若干理由，暗示還有其他。', '理由之一', '結論');
    case 'ば':
      return resolveConjunctive(c, 'conditional', '接假定形，表示「如果……就……」。', '假定條件', '結果');
    case 'たら':
      return resolveConjunctive(c, 'conditional', '前項完成後後項才成立。', '條件', '結果');
    case 'なら':
      return resolveConjunctive(c, 'topic-condition', '承接話題作條件，後項多為建議或判斷。', '話題條件', '建議／判斷');
    case 'ても':
      return resolveConjunctive(c, 'concession', '即使前項成立，後項依然不變。', '讓步條件', '結論');
    case 'ながら':
      return resolveConjunctive(c, 'simultaneous', '接動詞連用形，表示同一主體同時進行兩個動作（後項為主）。', '附帶動作', '主要動作');
    case 'つつ':
      return resolveConjunctive(c, 'simultaneous', '書面語的「ながら」。', '附帶動作', '主要動作');
    case 'ものの':
      return resolveConjunctive(c, 'contrast', '書面語的逆接。', '前提', '不如預期的結果');
    case 'たり':
      return resolveConjunctive(c, 'list-actions', '從若干動作中舉例，常成對使用。', '列舉的動作', '總括謂語');
    case 'とか':
      return resolveConjunctive(c, 'examples', '口語的部分列舉。', '列舉項', '謂語');
    case 'や':
      return { key: 'partial-list', reason: '舉出若干代表項，暗示還有其他同類。', beforeRole: '列舉項', afterRole: '列舉項', afterTarget: c.next };
    case 'て':
      return resolveConjunctive(c, 'sequence', '把前後動作按順序連接。', '前項動作', '後項動作');
    case 'ね':
    case 'よ':
    case 'ぞ':
    case 'なあ':
    case 'わ':
    case 'さ':
    case 'かしら':
    case 'かな':
    case 'とも':
      return { key: '', reason: '位於句末，為整句附加語氣。', ...FINAL_ROLE };
    default:
      return { key: '', reason: '按該助詞的首選義項理解。' };
  }
}

/* ────────────────────────────── 组装 ParticleInfo ────────────────────────────── */

function arg(w: Word | undefined, role: string): ParticleArgument | undefined {
  if (!w || !role) return undefined;
  return { wordId: w.id, surface: w.surface, role };
}

function categoryOf(word: Word, fallback: ParticleCategory): ParticleCategory {
  if (word.posJa === '名詞') return 'other'; // 准体助词「の」
  const detail = word.subTokens[0]?.posDetail[0] ?? '';
  if (detail === '格助詞' && word.subTokens[0]?.posDetail[1] === '引用') return 'quotation';
  return JA_CATEGORY_MAP[detail] ?? fallback;
}

/**
 * 为 words 中所有助词单位填充 particle 字段（就地修改）。
 */
export function annotateParticles(words: Word[]): void {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.isParticle) continue;

    const c = buildCtx(words, i);
    const def = getParticleDef(w.surface) ?? fallbackDef(w.surface, toRomaji(w.reading || w.surface), categoryOf(w, 'other'));
    const category = categoryOf(w, def.category);
    const categoryLabel = w.posJa === '名詞' ? '準體助詞（名詞化）' : CATEGORY_LABEL[category];

    const res = resolve(c);

    /* 复合助词：与前一个助词连写时，整体另有含义 */
    let compoundSense: ParticleSense | undefined;
    let compoundNote = '';
    const prevWord = c.sentence[c.sentence.indexOf(w) - 1];
    // 前一个「で」已被判为断定助动词时，「では」不是格助词的主题化复合形
    const prevIsCopula = prevWord?.particle?.sense.key === 'copula-negation';
    if (prevWord?.isParticle && !prevIsCopula) {
      const cd = COMPOUND_MAP.get(`${prevWord.surface}\u0000${w.surface}`);
      if (cd) {
        compoundSense = cd.sense;
        compoundNote = `與前面的「${prevWord.surface}」連寫成複合助詞「${cd.surface}」（${cd.romaji}）。`;
      }
    }
    const nextWord = c.sentence[c.sentence.indexOf(w) + 1];
    if (!compoundSense && nextWord?.isParticle) {
      const cd = COMPOUND_MAP.get(`${w.surface}\u0000${nextWord.surface}`);
      if (cd) compoundNote = `與後面的「${nextWord.surface}」連寫成複合助詞「${cd.surface}」（${cd.romaji}）。`;
    }

    const allSenses = compoundSense ? [compoundSense, ...def.senses] : def.senses;
    const sense =
      (compoundSense ?? def.senses.find((x) => x.key === res.key)) ?? def.senses[0] ?? {
        key: 'generic',
        label: categoryLabel,
        detail: `「${w.surface}」的用法尚未收錄。`,
      };

    const beforeRole = res.beforeRole ?? '前接成分';
    const afterRole = res.afterRole ?? '';
    const afterWord = res.afterTarget ?? c.predicate;

    const before = arg(c.prev, beforeRole);
    let after = arg(afterWord, afterRole);

    // A reason modifies a whole clause. Surface the full span in the inspector,
    // retaining a single predicate anchor for navigation and the particle diagram.
    if (res.key === 'reason' && (w.surface === 'ので' || w.surface === 'から')) {
      const pos = c.sentence.indexOf(w);
      const left = c.sentence.slice(0, pos);
      const from = left.findLastIndex(t => /^[、，,。！？]$/.test(t.surface)) + 1;
      const right = c.sentence.slice(pos + 1).filter(isContent);
      const head = right.findLast(t => !t.isParticle && isPredicateWord(t)) ?? afterWord;
      const clause = (ws: Word[]) => ws.map(t => t.surface).join('').trim()
        .replace(/^[、，,\s]+|[、，,。！？?!\s]+$/gu, '');
      const cause = clause(left.slice(from));
      const result = clause(c.sentence.slice(pos + 1));
      if (before && cause) before.surface = cause;
      if (head && result) after = { wordId: head.id, surface: result, role: afterRole };
    }

    let structureNote = res.structure ?? '';
    if (!structureNote) {
      if (before && after) {
        structureNote = `「${before.surface} ${w.surface} ${after.surface}」：「${before.surface}」是${beforeRole}，「${after.surface}」是${afterRole}。`;
      } else if (before) {
        structureNote = `「${before.surface} ${w.surface}」：「${before.surface}」是${beforeRole}，「${w.surface}」為整句附加「${sense.label}」的作用。`;
      } else {
        structureNote = `「${w.surface}」在此表示${sense.label}。`;
      }
    }
    if (compoundNote) structureNote += compoundNote;

    w.particle = {
      particle: w.surface,
      romaji: def.romaji,
      category,
      categoryLabel,
      sense,
      allSenses,
      before,
      after,
      structureNote,
      reason: compoundSense ? `${compoundNote}${res.reason}` : res.reason,
    };
  }
}
