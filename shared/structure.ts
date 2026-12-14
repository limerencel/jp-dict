import type { Word } from './types.ts';

export type StructurePart = { role: string; text: string; wordId?: number; note?: string };

// 先记区间，最后才拼原文。收起小句时只回收它自己的区间，不反复拼接或扫描整句。
type Span = { start: number; end: number; head: Word; role: string; note?: string };

const times = new Set([
  '昨日', '今日', '明日', '一昨日', '明後日', '今', '今朝', '今晩', '今夜', '昨夜',
  '毎朝', '毎晩', '毎日', '毎週', '毎月', '毎年', '午前', '午後', '夕方', '週末',
  '先週', '今週', '来週', '先月', '今月', '来月', '去年', '今年', '来年', '最近',
  'きのう', 'きょう', 'あした', 'いつ',
]);

function isTime(w: Word): boolean {
  return times.has(w.surface) || /曜日$/.test(w.surface) ||
    (w.pos === 'counter' && /(?:時半|時|分|秒|日|月|年|週|時間|日間|週間)$/.test(w.surface));
}

function noun(w: Word): boolean {
  return ['noun', 'pronoun', 'propernoun', 'number', 'counter'].includes(w.pos);
}

function predicate(w: Word): boolean {
  if (['verb', 'i-adjective', 'na-adjective', 'auxiliary'].includes(w.pos)) return true;
  // 「学生です」「先生でした」的粗词性仍是名词，不能把裸名词也当成谓语。
  const tail = w.subTokens.at(-1);
  return tail?.posJa === '助動詞' && tail.conjForm === '基本形';
}

// 优先沿用助词面板已经区分的语义，如「道を」「学校で」「電車で」。
const roles: Record<string, string> = {
  path: '路径', departure: '起点', duration: '时间', 'causative-agent': '动作执行者',
  time: '时间', frequency: '频率', 'time-limit': '时间', place: '地点', location: '地点',
  goal: '目的地', destination: '目的地', direction: '方向', recipient: '对象', agent: '动作执行者',
  source: '来源', 'source-person': '来源', 'start-point': '起点', 'end-point': '终点',
  means: '方式', material: '材料', cause: '原因', purpose: '目的', result: '结果',
  companion: '同伴', comparison: '比较对象', criterion: '比较对象', quote: '引用',
  conditional: '条件', concession: '让步', after: '先行动作', 'conjunction-contrast': '转折', preface: '铺垫',
};

function particleRole(p: Word, head: Word): string {
  const key = p.particle?.sense.key ?? '';
  if (key === 'agent' && p.particle?.before?.role === '要求者') return '要求者';
  if (p.surface === 'は') return '主题';
  if (p.surface === 'が' && p.particle?.category !== 'conjunctive') {
    // 「のが」的复合助词义项覆盖了单独的が，原判定还保留在 before 中。
    const object = key === 'object' || (key === 'no-ga' && p.particle?.before?.role === '对象语');
    return object ? '对象' : '主语';
  }
  if (p.surface === 'に' && isTime(head)) return '时间';
  if (p.surface === 'に' && head.pos === 'na-adjective' && key !== 'result') return '修饰语';
  if (roles[key]) return roles[key];
  if (p.surface === 'を') return '宾语';
  if (p.surface === 'へ') return '方向';
  if (p.surface === 'も') return '并列';
  return '短语';
}

// 「ではない」「じゃありません」可能分成多个 Word；な形容词也可能已吸收了「で」。
function predicateEnding(head: Word, particles: string, next: Word): boolean {
  if (next.pos === 'auxiliary' && ['だ', 'です'].includes(next.lemma)) {
    return !particles || particles === 'の' || particles === 'ん';
  }
  if (next.lemma !== 'ない' && !next.surface.startsWith('ありません')) return false;
  if (particles === 'では' || particles === 'じゃ') return true;
  return (!particles || particles === 'は') &&
    ((head.pos === 'i-adjective' && head.surface.endsWith('く')) || head.surface.endsWith('で'));
}

function punctuation(w: Word): boolean {
  // ASCII 问号等有时被 kuromoji 标成名词。
  return w.pos === 'symbol' || /^[\s\p{P}\p{S}]+$/u.test(w.surface);
}

function joinsNoun(head: Word, next: Word): boolean {
  if (head.pos === 'prenominal' || head.pos === 'prefix') return true;
  if (!noun(next)) return false;
  if (noun(head)) return !predicate(head);
  if (head.pos === 'i-adjective') return head.subTokens.at(-1)?.conjForm === '基本形';
  return head.subTokens.at(-1)?.surface === 'な';
}

// 「私も」「私、〜」都可能已说出主语。拿不准时，宁可不提示省略。
function possibleSubject(s: Span): boolean {
  if (s.role === '主题') return !isTime(s.head);
  return s.role === '主语' || s.role === '并列' || s.role === '短语';
}

/** 单句的入门读法，不补写原文里没有的主语，也不依赖词典释义。 */
export function sentenceStructure(words: Word[]): StructurePart[] {
  const ws = words.filter(w => w.pos !== 'whitespace');
  const parts: Span[] = [];
  const lastPredicate = ws.findLastIndex(predicate);
  const lastWord = ws.findLastIndex(w => !punctuation(w));
  let boundary = 0;
  let start = 0;

  for (let i = 0; i < ws.length;) {
    const head = ws[i++];
    if (punctuation(head) || head.isParticle) {
      boundary = parts.length;
      start = i;
      continue;
    }

    // 助词跟前面的实词走。否定、说明语气的助动词仍属于同一谓语。
    let marker = i;
    while (ws[i]?.isParticle) i++;
    const particles = ws.slice(marker, i).map(w => w.surface).join('');
    const permission = ws[i - 1]?.particle?.sense.key === 'permission';
    const ending = i < ws.length && (permission || predicateEnding(head, particles, ws[i]));
    if (ending) {
      marker = ++i;
      while (ws[i]?.isParticle) i++;
    }
    const p = i > marker ? ws[i - 1] : undefined;
    const next = ws[i] && !punctuation(ws[i]) ? ws[i] : undefined;
    const key = p?.particle?.sense.key;
    const pred = ending || predicate(head);
    const tail = head.subTokens.at(-1);
    const te = tail?.posJa === '助詞' && (tail.surface === 'て' || tail.surface === 'で');
    let role: string;
    let note: string | undefined = permission ? '「〜てもいい」表示许可。' : undefined;

    const reason = p?.surface === 'ので' || (p?.surface === 'から' && key === 'reason');
    const relative = !p && head.pos === 'verb' && tail?.conjForm === '基本形' && next && noun(next);
    const nominalized = pred && p && ['のは', 'のが', 'のを'].includes(particles);
    if (reason || relative || nominalized) {
      // 只收起当前小句。逗号、主题和前一个已完成的小句都是边界。
      let subject: Word | undefined;
      while (parts.length > boundary) {
        const arg = parts.pop()!;
        start = arg.start;
        if (arg.role === '主语') subject ??= arg.head;
      }
      if (relative) {
        role = '修饰语';
        note = `前面的小句修饰「${next.lemma}」。`;
        if (subject) note = `「${subject.surface}」是「${head.surface}」的主语，整个小句修饰「${next.lemma}」。`;
      } else {
        role = reason ? '原因' : particleRole(p!, head);
      }
    } else if (p && next && (p.surface === 'の' || p.surface === 'や' || (key === 'parallel' && p.surface === 'と'))) {
      continue; // 私の町、パンと牛乳：等到后面的名词再确定中心词和外层助词。
    } else if (p && p.particle?.category !== 'final' && !(p.surface === 'か' && !next)) {
      role = particleRole(p, head);
    } else if (!p && !ending && isTime(head)) {
      if (next && isTime(next) && !predicate(next)) continue;
      role = '时间';
    } else if (!p && !ending && next && joinsNoun(head, next)) {
      continue; // 这个片段尚未结束，如「この本」「赤い花」「静かな町」。
    } else if (te && i <= lastPredicate) {
      role = '连接动作';
    } else if (!ending && (head.pos === 'adverb' || (next && head.pos === 'i-adjective' && head.surface.endsWith('く')))) {
      role = '修饰语';
    } else if (pred) {
      role = '谓语';
    } else {
      role = head.pos === 'interjection' ? '感叹语' : head.pos === 'conjunction' ? '连接词' : '短语';
    }

    parts.push({ start, end: i, head, role, note });
    start = i;
    if (reason || relative || ['主题', '谓语', '连接词', '转折', '连接动作'].includes(role)) {
      boundary = parts.length;
    }
  }

  const main = parts.at(-1);
  if (main && main.end === lastWord + 1) {
    const notes: string[] = main.note ? [main.note] : [];
    if (ws[lastWord].isParticle && ws[lastWord].surface === 'か') notes.push('句末的「か」表示疑问。');
    else if (ws.slice(main.end).some(w => /[?？]/.test(w.surface))) notes.push('问号表示疑问。');
    if (main.role === '谓语' && main.head.pos === 'verb' && !parts.some(possibleSubject)) {
      notes.push('主句省略了主语，要看上下文。');
    }
    if (notes.length) main.note = notes.join('');
  }

  return parts.map(({ start, end, head, role, note }) => {
    const text = ws.slice(start, end).map(w => w.surface).join('');
    return { role, text, wordId: head.id, ...(note && { note }) };
  });
}
