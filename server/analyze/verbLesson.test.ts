import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verbLesson } from '../../shared/verbLesson.ts';
import { analyze } from './index.ts';

async function check(path: string, sentence?: string) {
  const expected = path.split('→');
  const surface = expected.at(-1)!;
  const { words, text } = await analyze(sentence ?? `${surface}。`);
  assert.equal(words.map(w => w.surface).join(''), text);
  const word = words.find(w => w.surface === surface);
  assert.ok(word, `未合并「${surface}」：${words.map(w => w.surface).join(' / ')}`);
  const lesson = verbLesson(word);
  assert.ok(lesson, surface);
  assert.deepEqual(lesson.steps.map(step => step.text), expected);
  assert.equal(word.subTokens.map(t => t.surface).join(''), word.surface);
  assert.equal(text.slice(word.start, word.end), word.surface);
  assert.ok(lesson.steps.every(step => step.note.trim()));
  return { ...lesson, word };
}

test('只解释动词；辞書形无需再变形', async () => {
  const { words } = await analyze('猫はかわいい。');
  for (const word of words) assert.equal(verbLesson(word), undefined);
  const read = await check('読む', '毎晩、本を読む。');
  assert.equal(read.group, '五段动词 · マ行');
  assert.match(read.form, /辞書形.*非过去肯定/);
  assert.match((await check('来る')).group, /カ变动词/);
});

test('ます、ません、ました、ませんでした：不造「ませんです」，不重复敬体', async () => {
  const read = await check('読む→読みます→読みません→読みませんでした', '昨日は本を読みませんでした。');
  assert.match(read.stem, /連用形.*読み.*む→み/);
  assert.match(read.form, /敬体.*过去否定/);
  assert.deepEqual(read.word.inflection?.steps, read.steps.map(s => s.text).reverse());
  assert.equal(read.word.inflection?.form, '敬体·过去否定');
  assert.match((await check('読む→読みます')).form, /ます形.*非过去肯定/);
  assert.match((await check('読む→読みます→読みません')).form, /非过去否定/);
  const eat = await check('食べる→食べます→食べました');
  assert.equal(eat.group, '一段动词');
  assert.match(eat.stem, /去词尾「る」/);
  assert.match(eat.form, /敬体.*过去肯定/);
});

test('五段音便与「行く」例外；过去「だ」不是断定', async () => {
  const go = await check('行く→行った');
  assert.match(go.stem, /例外/);
  assert.match(go.form, /た形.*过去肯定/);
  for (const [path, rule] of [['書く→書いて', 'く→い'], ['泳ぐ→泳いで', 'ぐ→い'], ['待つ→待って', 'つ→っ'], ['読む→読んで', 'む→ん'], ['話す→話して', 'す→し']]) {
    const te = await check(path);
    assert.ok(te.stem.includes(rule), te.stem);
    assert.equal(te.form, 'て形');
  }
  for (const path of ['読む→読んだ', '泳ぐ→泳いだ']) {
    const past = await check(path);
    assert.match(past.form, /过去肯定/);
    assert.equal(past.word.inflection?.form, '过去');
    assert.equal(past.word.subTokens.at(-1)?.role, '过去/完了');
  }
  const { words } = await analyze('学生だ。');
  assert.equal(words[0].inflection?.form, '断定');
});

test('未然形、愿望与不规则变化：保留サ变名词，说明「来」的读音', async () => {
  const buy = await check('買う→買わない→買わなかった');
  assert.match(buy.stem, /未然形.*う→わ/);
  assert.match(buy.form, /过去否定/);
  const doIt = await check('する→します');
  assert.equal(doIt.group, 'サ变动词');
  assert.match(doIt.stem, /する→し/);
  assert.equal((await check('勉強する→勉強します→勉強しました')).group, 'サ变动词');
  assert.match((await check('来る→来ます→来ました')).stem, /くる→き/);
  assert.match((await check('来る→来ない→来なかった')).stem, /くる→こ/);
  assert.match((await check('読む→読みたい→読みたくない→読みたくなかった')).form, /愿望.*过去否定/);
});

test('て形后是补助动词在变化，不把「くれる」解释成进行', async () => {
  const ongoing = await check('読む→読んで→読んでいる→読んでいた');
  assert.match(ongoing.form, /进行.*状态.*过去肯定/);
  assert.match(ongoing.steps.at(-1)!.note, /いる.*いた/);
  const favor = await check('作る→作って→作ってくれる→作ってくれた', '彼が作ってくれたお弁当。');
  assert.match(favor.form, /授受（内向）.*过去肯定/);
  assert.match(favor.steps[2].note, /他人.*说话人/);
  assert.match(favor.steps[3].note, /くれる.*くれた/);
  assert.doesNotMatch(favor.form, /进行/);
  const polite = await check('見る→見て→見ている→見ています→見ていません→見ていませんでした');
  assert.match(polite.form, /进行.*敬体.*过去否定/);
  assert.match((await check('待つ→待って→待ってください')).form, /请求/);
  assert.match((await check('行く→行かない→行かないで→行かないでください')).form, /否定.*请求/);
});

test('可能与被动不武断二选一；使役被动及缩约形按一个动作解释', async () => {
  assert.match((await check('読む→読まれる→読まれた')).form, /被动.*过去肯定/);
  assert.match((await check('食べる→食べられる→食べられます')).form, /被动.*可能.*敬体/);
  assert.match((await check('読める→読めます')).form, /可能/);
  const come = await check('来る→来られる→来られます', '明日来られますか。');
  assert.equal(come.group, 'カ变动词');
  assert.equal(come.word.reading, 'こられます');
  assert.equal((await check('来る→来させる')).word.reading, 'こさせる');
  assert.match((await check('食べる→食べさせる')).form, /使役/);
  const long = await check('読む→読ませる→読ませられる→読ませられない→読ませられなかった');
  assert.match(long.form, /使役被动.*过去否定/);
  const short = await check('読む→読ます→読まされる→読まされた', '先生に本を読まされた。');
  assert.match(short.form, /使役被动.*过去肯定/);
  assert.equal(short.word.inflection?.form, '使役被动·过去');
});

test('省音、条件、提议和请求不按普通过去式硬拆', async () => {
  for (const path of ['飲む→飲んでる→飲んでた', '見る→見てる→見てた', '読む→読んでる→読んでない→読んでなかった']) {
    const lesson = await check(path);
    assert.match(lesson.form, /进行.*过去/);
    assert.match(lesson.steps[1].note, /省略.*い/);
  }
  assert.match((await check('行く→行きます→行きましょう')).form, /劝诱/);
  assert.match((await check('行く→行かない→行かなけれ', '行かなければいけません。')).form, /假定/);
  const ask = await check('教える→教えて→教えていただける→教えていただけます→教えていただけません', '教えていただけませんか。');
  assert.match(ask.form, /受益.*敬体.*否定/);
  const only = await check('勉強する→勉強して→勉強している→勉強していた', '彼は勉強していただけです。');
  assert.match(only.form, /进行/);
});

test('区分「てみたい」和「たみたい」；推测语尾不拆成「行くだ」「来るです」', async () => {
  const wish = await check('行く→行って→行ってみる→行ってみたい→行ってみたいです');
  assert.match(wish.form, /尝试.*愿望.*敬体/);
  await check('食べる→食べた', '彼は食べたみたいです。');
  await check('帰る→帰って→帰って来る→帰って来た');
  for (const path of ['行く→行くだろう', '来る→来るでしょう']) {
    const guess = await check(path);
    assert.match(guess.form, /推量/);
    assert.deepEqual(guess.word.inflection?.steps, path.split('→').reverse());
  }
});


test('名词「終わり／変わり」不被误当成五段动词连用形：終わりない 不是 終わる 的否定', async () => {
  const { words } = await analyze('終わりないものはないから。');
  assert.deepEqual(words.map(w => w.surface), ['終わり', 'ない', 'もの', 'は', 'ない', 'から', '。']);
  const owari = words[0];
  assert.equal(owari.pos, 'noun');
  assert.equal(owari.posLabel, '名词');
  assert.equal(owari.lemma, '終わり');
  assert.equal(owari.inflection, undefined);
  assert.equal(verbLesson(owari), undefined);
  assert.equal(words[1].pos, 'i-adjective');
  assert.equal(words[1].lemma, 'ない');

  for (const [text, first, lemma] of [
    ['終わりがない。', '終わり', '終わり'],
    ['終わりにしたい。', '終わり', '終わり'],
    ['終わりです。', '終わりです', '終わり'],
    ['終わり。', '終わり', '終わり'],
    ['変わりない。', '変わり', '変わり'],
    ['変わりはない。', '変わり', '変わり'],
  ]) {
    const result = await analyze(text);
    assert.equal(result.words[0].surface, first, text);
    assert.equal(result.words[0].lemma, lemma, text);
    assert.notEqual(result.words[0].pos, 'verb', text);
    assert.equal(verbLesson(result.words[0]), undefined, text);
  }

  // 真正的动词否定仍然必须用未然形，不能被误修。
  const neg = await check('終わる→終わらない');
  assert.match(neg.stem, /未然形.*る→ら/);
  assert.doesNotMatch(neg.stem, /連用形/);
  assert.match((await check('終わる→終わります')).stem, /連用形.*る→り/);
});

test('名词性词干＋ない 是词汇化い形容词，不标成动词否定', async () => {
  for (const [text, surface, stem] of [
    ['限りない愛。', '限りない', '限り'],
    ['違いない。', '違いない', '違い'],
    ['間違いない。', '間違いない', '間違い'],
    ['仕方ない。', '仕方ない', '仕方'],
  ]) {
    const { words } = await analyze(text);
    const word = words.find(w => w.surface === surface);
    assert.ok(word, text);
    assert.equal(word.pos, 'i-adjective', text);
    assert.equal(word.posLabel, 'い形容词', text);
    assert.equal(word.lemma, surface, text);
    assert.equal(verbLesson(word), undefined, text);
    assert.ok(word.inflection, text);
    assert.equal(word.inflection?.form, '辞書形', text);
    assert.ok(!word.inflection?.features.includes('否定'), text);
    assert.match(word.inflection?.notes ?? '', /不是动词的未然形否定/, text);
    assert.ok(word.inflection?.notes.includes(`「${stem}」`), text);
  }
});
