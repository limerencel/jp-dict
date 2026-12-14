import type { SubToken, Word } from './types.ts';

export type VerbLesson = {
  group: string;
  form: string;
  stem: string;
  steps: { text: string; note: string }[];
};

function verbGroup(type: string): string | undefined {
  const row = /^五段・(.行)/.exec(type)?.[1];
  if (row) return `五段动词 · ${row}`;
  if (type.startsWith('一段')) return '一段动词';
  if (type.startsWith('サ変')) return 'サ变动词';
  if (type.startsWith('カ変')) return 'カ变动词';
}

/** 用实际读音和词尾说明变化，不能从「る」猜一段，也不能把「来」一律读成き。 */
function explainStem(head: SubToken, base: string, stem: string): string {
  if (stem === base) return `辞書形「${base}」：原形不变。`;
  const { conjType, conjForm, lemma, surface } = head;
  const kind = conjForm.match(/^(連用|未然|仮定|命令)/)?.[1] ?? '活用';
  const label = `${kind}形「${stem}」`;
  if (conjType.startsWith('カ変')) return `${label}：くる→${head.reading}（不规则变化）`;
  if (conjType.startsWith('サ変')) return `${label}：${lemma}→${surface}（不规则变化）`;
  if (conjType.startsWith('一段')) {
    const rest = surface.slice(lemma.length - 1);
    return `${label}：去掉词尾「る」${rest ? `，换成「${rest}」` : ''}`;
  }
  const change = `${lemma.slice(-1)}→${surface.slice(lemma.length - 1)}`;
  if (conjForm === '連用形' && surface.endsWith('い') && !lemma.endsWith('い')) {
    return `${label}：${change}（特殊变化）`;
  }
  if (conjForm === '連用タ接続') {
    const sound = surface.endsWith('っ') ? '促音便' : surface.endsWith('ん') ? '拨音便' : 'イ音便';
    const exception = conjType.startsWith('五段・カ行促音便') ? '，这是例外' : '';
    return `${label}：${change}（${sound}${exception}）`;
  }
  const row = conjForm === '連用形' ? 'い段' : conjForm === '未然形' ? 'あ段' : '';
  return `${label}：${change}${row ? `（${row}）` : ''}`;
}

// 只在补助动词位置解释这些意思，比如「見ている」与单独的「いる」不同。
const HELPERS: Record<string, [string, string]> = {
  いる: ['进行／状态持续', '动作正在进行，或动作后的状态仍在持续。'],
  ある: ['状态持续', '有人做了这件事，结果保留至今。'],
  くれる: ['受益', '别人为我或我方做这件事。'],
  くださる: ['受益', '别人为我方做这件事，比「くれる」更尊敬。'],
  もらう: ['受益', '我方得到别人的帮助。'],
  もらえる: ['可能／受益', '能请别人帮忙。'],
  いただく: ['受益', '请别人帮忙的谦逊说法。'],
  いただける: ['可能／受益', '能请别人帮忙，是谦逊的说法。'],
  あげる: ['为他人做', '为别人做这件事。'],
  みる: ['尝试', '试着做做看。'],
  おく: ['准备', '先做好准备，或让结果保持原样。'],
  しまう: ['完成／遗憾', '做完了，有时带遗憾的语气。'],
  くる: ['趋向', '朝这边来，或变化一直持续到现在。'],
  いく: ['趋向', '往那边去，或变化还会持续下去。'],
};

// 词典把可能动词单独收作一段。只提示明确的常用词，不把所有「える」逆推成五段。
const POTENTIAL: Record<string, string> = {
  読める: '読む', 書ける: '書く', 話せる: '話す', 行ける: '行く', 買える: '買う',
  飲める: '飲む', 泳げる: '泳ぐ', 使える: '使う', 帰れる: '帰る', 会える: '会う',
};

/** 按词素由内到外教学；没把握的组合留给原有的词素分析，不臆造中间形式。 */
export function verbLesson(w: Word): VerbLesson | undefined {
  if (w.pos !== 'verb') return;
  const i = w.subTokens.findIndex(t => t.posJa === '動詞');
  const head = w.subTokens[i];
  if (!head || w.subTokens[0].posJa === '接頭詞') return;
  const group = verbGroup(head.conjType);
  if (!group) return;
  const tail = w.subTokens.slice(i + 1);
  let prefix = w.subTokens.slice(0, i + 1).map(t => t.surface).join('');
  let stem = explainStem(head, w.lemma, prefix);
  if (tail[0]?.lemma === 'ます' && head.conjType.startsWith('五段') && head.conjForm === '連用形') {
    stem = `接「ます」前，先变成連用形「${prefix}」：${head.lemma.slice(-1)}→${head.surface.slice(-1)}（换到同一行的い段）。`;
  }
  const potential = POTENTIAL[w.lemma];
  const labels = potential ? ['可能形'] : [];
  const steps = [{ text: w.lemma, note: potential
    ? `「${potential}」的可能形，表示能做，后面按一段动词变化。`
    : '辞书形，也就是查词典时用的原形。' }];
  if (!tail.length) {
    if (w.surface === w.lemma) labels.push('辞書形', '普通体', '非过去肯定');
    else if (head.conjForm.startsWith('連用')) labels.push('连用形');
    else if (head.conjForm.startsWith('仮定')) labels.push('假定形');
    else if (head.conjForm.startsWith('命令')) labels.push('命令形');
    else return;
    if (w.surface !== w.lemma) steps.push({ text: w.surface, note: stem });
    return { group, stem, form: labels.join(' · '), steps };
  }

  let negative = false, past = false, polite = '', ending = '';
  for (const [j, t] of tail.entries()) {
    const prev = tail[j - 1] ?? head;
    const next = tail[j + 1];
    const text = prefix + t.lemma;
    prefix += t.surface;
    const key = t.lemma;
    const helper = key === '来る' ? 'くる' : key === '行く' ? 'いく' : key;
    let note: string;
    if (t.posJa === '助詞' && (key === 'て' || key === 'で')) {
      note = prev.lemma === 'ない' ? `「ない」变成「${prev.surface}${key}」，连接后面的内容。`
        : `接「${key}」构成て形，用来连接后面的动作或说法。`;
      if (!next) ending = 'て形';
    } else if (t.surface === 'ください') {
      ending = '礼貌请求';
      note = negative ? '「ないでください」表示“请不要……”。' : 'て形后接「ください」，表示“请……”。';
    } else if (key === 'てる' || key === 'でる') {
      labels.push('进行／状态持续（口语）');
      note = `「〜${key[0]}いる」省略「い」，表示动作或状态在持续。`;
    } else if (key === 'ちゃう' || key === 'じゃう') {
      labels.push('完成／遗憾（口语）');
      note = `「〜${key === 'ちゃう' ? 'て' : 'で'}しまう」的口语缩写，表示做完，有时带遗憾。`;
    } else if (t.posDetail[0] === '非自立' && HELPERS[helper]) {
      const [tag, meaning] = HELPERS[helper];
      labels.push(`て形＋${key}（${tag}）`);
      note = `补助动词「${key}」：${meaning}`;
    } else if (key === 'ます') {
      polite = 'ます形（礼貌体）';
      note = j ? `把「${prev.lemma}」变成「${prev.surface}ます」，语气更礼貌。` : `「${text.slice(0, -2)}」加上「ます」，语气更礼貌。`;
    } else if (key === 'ん' && prev.lemma === 'ます') {
      negative = true;
      note = '「ます」换成「ません」，表示礼貌的否定。';
    } else if ((t.surface === 'だろ' || t.surface === 'でしょ') && next?.lemma === 'う') {
      continue;
    } else if (key === 'う' && (prev.surface === 'だろ' || prev.surface === 'でしょ')) {
      if (prev.surface === 'でしょ') polite = '礼貌体';
      labels.push('推测／确认');
      note = `「${prev.surface}う」表示“大概……”或向对方确认。`;
    } else if (key === 'です') {
      if (t.surface === 'でし' && prev.lemma === 'ん' && next?.lemma === 'た') continue;
      if (t.surface !== 'です') return;
      polite = '礼貌体';
      note = '加「です」，让语气更礼貌。';
    } else if (key === 'ない') {
      negative = true;
      note = prev.lemma === 'たい' ? '「たい」变成「たくない」，表示不想做。' : '未然形后接「ない」，表示否定。';
    } else if (t.conjType === '特殊・タ') {
      if (t.conjForm === '仮定形') {
        ending = '条件形（たら）';
        note = '用「たら／だら」表示“如果……”或“……之后”。';
      } else {
        past = true;
        note = prev.lemma === 'です' ? '「ません」后接「でした」，表示过去没做。'
          : prev.lemma === 'ます' ? '「ます」接过去的「た」时，先变成「まし」。まし＋た＝ました，礼貌地说过去的事。'
          : j ? `「${prev.lemma}」变成「${prev.surface}${key}」，表示过去。`
          : `接「${key}」构成た形，表示过去或动作完成。`;
      }
    } else if (key === 'たい') {
      labels.push('愿望');
      note = '连用形后接「たい」，表示想做这件事。';
    } else if (key === 'せる' || key === 'させる' || key === 'す') {
      labels.push('使役');
      note = `接「${key}」，表示让别人做这件事。`;
    } else if (key === 'れる' || key === 'られる') {
      if (labels.at(-1) === '使役') {
        labels[labels.length - 1] = '使役被动';
        note = '使役后再变被动，表示被要求或被迫做这件事。';
      } else if (key === 'られる') {
        labels.push('被动／可能／尊敬');
        note = '「られる」可以表示“被……”“能……”，也可表尊敬，要看上下文。';
      } else if (prev.conjType.startsWith('一段')) {
        labels.push('可能形（口语）');
        note = '口语中「られる」省去「ら」，表示能做。';
      } else {
        labels.push('被动／尊敬');
        note = '「れる」常表示“被……”，也可能表示尊敬。';
      }
    } else if (key === 'う' || key === 'よう') {
      ending = polite ? '礼貌邀请／提议' : '意向形';
      note = polite ? '「ます」换成「ましょう」，表示“……吧”。' : '表示自己的打算，或提议一起做。';
    } else return;
    if (!next && !ending && text !== prefix) {
      if (t.conjForm.startsWith('仮定')) ending = '假定形';
      else if (t.conjForm.startsWith('連用')) ending = '连用形';
      else return;
      steps.push({ text, note });
      note = `「${key}」变成「${t.surface}」，用${ending}接后面的成分。`;
    }
    steps.push({ text: next ? text : prefix, note });
  }

  if (ending) {
    if (negative) labels.push('否定');
    labels.push(ending);
  } else {
    if (!polite && tail.length === 1 && (past || negative)) labels.push(past ? 'た形' : 'ない形');
    labels.push(polite || '普通体', (past ? '过去' : '非过去') + (negative ? '否定' : '肯定'));
  }
  return { group, stem, form: labels.join(' · '), steps };
}
