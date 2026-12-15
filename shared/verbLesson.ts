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
  if (stem === base) return `辞書形「${base}」，词形不变。`;
  const { conjType, conjForm, lemma, surface } = head;
  const kind = conjForm.match(/^(連用|未然|仮定|命令)/)?.[1] ?? '活用';
  const label = `${kind}形「${stem}」`;
  if (conjType.startsWith('カ変')) return `${label}：くる→${head.reading}（不规则活用）`;
  if (conjType.startsWith('サ変')) return `${label}：${lemma}→${surface}（不规则活用）`;
  if (conjType.startsWith('一段')) {
    const rest = surface.slice(lemma.length - 1);
    return `${label}：去词尾「る」${rest ? `，改作「${rest}」` : ''}`;
  }
  const change = `${lemma.slice(-1)}→${surface.slice(lemma.length - 1)}`;
  if (conjForm === '連用形' && surface.endsWith('い') && !lemma.endsWith('い')) {
    return `${label}：${change}（特殊连用）`;
  }
  if (conjForm === '連用タ接続') {
    const sound = surface.endsWith('っ') ? '促音便' : surface.endsWith('ん') ? '拨音便' : 'イ音便';
    const exception = conjType.startsWith('五段・カ行促音便') ? '，属例外' : '';
    return `${label}：${change}（${sound}${exception}）`;
  }
  const row = conjForm === '連用形' ? 'い段' : conjForm === '未然形' ? 'あ段' : '';
  return `${label}：${change}${row ? `（${row}）` : ''}`;
}

// 只在补助动词位置解释这些意思，比如「見ている」与单独的「いる」不同。
const HELPERS: Record<string, [string, string]> = {
  いる: ['进行／结果状态', '表动作持续进行，或动作完成后的结果状态。'],
  ある: ['状态存续', '表人为动作完成后留存的状态。'],
  くれる: ['授受（内向）', '表他人为说话人一方施行动作。'],
  くださる: ['授受（内向·尊敬）', '「くれる」的尊敬形，表上位者为说话人一方施行动作。'],
  もらう: ['授受（受益）', '表说话人一方接受他人的动作或帮助。'],
  もらえる: ['可能／受益', '「もらう」的可能形，表得以受惠于他人。'],
  いただく: ['授受（受益·谦让）', '「もらう」的谦让形，表接受上位者的动作或帮助。'],
  いただける: ['可能／受益（谦让）', '「いただく」的可能形，常用于委婉请求。'],
  あげる: ['授受（外向）', '表说话人一方为他人施行动作。'],
  みる: ['尝试', '表尝试施行某动作。'],
  おく: ['预备／维持', '表预先处置，或维持动作后的状态。'],
  しまう: ['完成／遗憾', '表动作彻底完成，或兼含遗憾、非本意之语气。'],
  くる: ['趋向（近向）', '表动作向说话人靠近，或变化持续至今。'],
  いく: ['趋向（远向）', '表动作离说话人远去，或变化延续至将来。'],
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
  // 五段/一段动词的否定「ない」只能接未然形；若紧接在非未然形后，宁可不出教学卡，也不编错误接续。
  if (tail[0]?.lemma === 'ない' && tail[0].posJa === '助動詞' && head.conjForm !== '未然形') return;
  let prefix = w.subTokens.slice(0, i + 1).map(t => t.surface).join('');
  let stem = explainStem(head, w.lemma, prefix);
  if (tail[0]?.lemma === 'ます' && head.conjType.startsWith('五段') && head.conjForm === '連用形') {
    stem = `連用形「${prefix}」：词尾 ${head.lemma.slice(-1)}→${head.surface.slice(-1)}（同行い段），后接「ます」。`;
  }
  const potential = POTENTIAL[w.lemma];
  const labels = potential ? ['可能形'] : [];
  const steps = [{ text: w.lemma, note: potential
    ? `「${potential}」的可能动词，表能力或可能性，按一段动词活用。`
    : '辞書形（基本形）。' }];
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
      note = prev.lemma === 'ない' ? `「ない」作「${prev.surface}${key}」，用于中顿或接续后项。`
        : `接续助词「${key}」构成て形，用于中顿或连接后续成分。`;
      if (!next) ending = 'て形';
    } else if (t.surface === 'ください') {
      ending = '敬体请求';
      note = negative ? '「ないでください」表敬体否定请求（请勿……）。' : 'て形后接「ください」，表敬体请求。';
    } else if (key === 'てる' || key === 'でる') {
      labels.push('进行／结果状态（口语）');
      note = `「〜${key[0]}いる」省略「い」的口语缩约形，表进行或状态持续。`;
    } else if (key === 'ちゃう' || key === 'じゃう') {
      labels.push('完成／遗憾（口语）');
      note = `「〜${key === 'ちゃう' ? 'て' : 'で'}しまう」的口语缩约形，表完成或遗憾。`;
    } else if (t.posDetail[0] === '非自立' && HELPERS[helper]) {
      const [tag, meaning] = HELPERS[helper];
      labels.push(`て形＋${key}（${tag}）`);
      note = `补助动词「${key}」：${meaning}`;
    } else if (key === 'ます') {
      polite = 'ます形（敬体）';
      note = j ? `「${prev.lemma}」连用形接「ます」，构成敬体。` : `连用形「${text.slice(0, -2)}」接「ます」，构成敬体。`;
    } else if (key === 'ん' && prev.lemma === 'ます') {
      negative = true;
      note = '「ます」接否定助动词「ん」作「ません」，表敬体否定。';
    } else if ((t.surface === 'だろ' || t.surface === 'でしょ') && next?.lemma === 'う') {
      continue;
    } else if (key === 'う' && (prev.surface === 'だろ' || prev.surface === 'でしょ')) {
      if (prev.surface === 'でしょ') polite = '敬体';
      labels.push('推量／确认');
      note = `「${prev.surface}う」表推量、推测或征询确认。`;
    } else if (key === 'です') {
      if (t.surface === 'でし' && prev.lemma === 'ん' && next?.lemma === 'た') continue;
      if (t.surface !== 'です') return;
      polite = '敬体';
      note = '后接「です」，构成敬体。';
    } else if (key === 'ない') {
      negative = true;
      note = prev.lemma === 'たい' ? '「たい」接「ない」作「たくない」，表愿望的否定。' : '未然形后接助动词「ない」，表否定。';
    } else if (t.conjType === '特殊・タ') {
      if (t.conjForm === '仮定形') {
        ending = '假定条件（たら）';
        note = '「たら／だら」表假定条件或动作先后继起。';
      } else {
        past = true;
        note = prev.lemma === 'です' ? '「ません」后接「でした」，构成敬体过去否定。'
          : prev.lemma === 'ます' ? '「ます」连用形「まし」接过去助动词「た」，构成敬体过去形「ました」。'
          : j ? `「${prev.lemma}」变为「${prev.surface}${key}」，表过去或完了。`
          : `接助动词「${key}」构成た形，表过去或完了。`;
      }
    } else if (key === 'たい') {
      labels.push('愿望');
      note = '连用形后接助动词「たい」，表愿望。';
    } else if (key === 'せる' || key === 'させる' || key === 'す') {
      labels.push('使役');
      note = `未然形后接使役助动词「${key}」，表使役。`;
    } else if (key === 'れる' || key === 'られる') {
      if (labels.at(-1) === '使役') {
        labels[labels.length - 1] = '使役被动';
        note = '使役形后接被动助动词，构成使役被动（受驱使、被迫）。';
      } else if (key === 'られる') {
        labels.push('被动／可能／尊敬');
        note = '助动词「られる」兼表被动、可能、自发与尊敬，具体义项依语境而定。';
      } else if (prev.conjType.startsWith('一段')) {
        labels.push('可能形（口语）');
        note = '「られる」省略「ら」的口语缩约形，表可能。';
      } else {
        labels.push('被动／尊敬');
        note = '助动词「れる」兼表被动、自发或尊敬，具体义项依语境而定。';
      }
    } else if (key === 'う' || key === 'よう') {
      ending = polite ? '意志／劝诱（敬体）' : '意向形';
      note = polite ? '「ます」作「ましょう」，表意志或劝诱。' : '未然形接推量助动词构成意向形，表意志或劝诱。';
    } else return;
    if (!next && !ending && text !== prefix) {
      if (t.conjForm.startsWith('仮定')) ending = '假定形';
      else if (t.conjForm.startsWith('連用')) ending = '连用形';
      else return;
      steps.push({ text, note });
      note = `「${key}」活用为${ending}「${t.surface}」，以接续后续成分。`;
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
