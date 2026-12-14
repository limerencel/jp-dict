import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sentenceStructure, type StructurePart } from '../../shared/structure.ts';
import { analyze } from './index.ts';

// 校验显示的短语和实际可点击的词；不能把数组下标或最后一个助词当作中心词。
type Expected = [role: string, text: string, head: string];
async function check(text: string, expected: Expected[]): Promise<StructurePart[]> {
  const { words } = await analyze(text);
  const parts = sentenceStructure(words);
  const heads = new Map(words.map(w => [w.id, w.surface]));
  assert.deepEqual(parts.map(p => [p.role, p.text, heads.get(p.wordId!)]), expected, text);
  return parts;
}

function checkOmission(part: StructurePart) {
  assert.match(part.note ?? '', /主语/);
  assert.match(part.note ?? '', /省略|没说|未明说/);
  assert.doesNotMatch(part.note ?? '', /我|私/);
}

test('从句里的「が」不是主句的主语，修饰语能点到从句动词', async () => {
  const parts = await check('昨日、友達が貸してくれた本を読みました。', [
    ['时间', '昨日', '昨日'], ['修饰语', '友達が貸してくれた', '貸してくれた'],
    ['宾语', '本を', '本'], ['谓语', '読みました', '読みました'],
  ]);
  for (const clue of ['友達', '主语', '貸してくれた', '本', '修饰']) {
    assert.ok(parts[1].note?.includes(clue), clue);
  }
  checkOmission(parts[3]);
});

test('换词、无逗号、主句有主题时仍能识别修饰小句', async () => {
  const parts = await check('私は母が作ったケーキを食べます。', [
    ['主题', '私は', '私'], ['修饰语', '母が作った', '作った'],
    ['宾语', 'ケーキを', 'ケーキ'], ['谓语', '食べます', '食べます'],
  ]);
  assert.match(parts[1].note ?? '', /ケーキ/);
  assert.equal(parts[3].note, undefined);
});

test('原因从句整体收起，区分动作连接和动词内部的「ていた」', async () => {
  const parts = await check('雨が降っていたので、傘を持って出かけました。', [
    ['原因', '雨が降っていたので', '降っていた'], ['宾语', '傘を', '傘'],
    ['连接动作', '持って', '持って'], ['谓语', '出かけました', '出かけました'],
  ]);
  checkOmission(parts[3]);
  await check('雨が降るから家にいます。', [
    ['原因', '雨が降るから', '降る'], ['地点', '家に', '家'], ['谓语', 'います', 'います'],
  ]);
});

test('时间短语和移动目的地；不把出发点「から」当原因', async () => {
  await check('私は毎朝七時に学校へ行きます。', [
    ['主题', '私は', '私'], ['时间', '毎朝七時に', '七時'],
    ['目的地', '学校へ', '学校'], ['谓语', '行きます', '行きます'],
  ]);
  await check('東京から大阪まで新幹線で行きます。', [
    ['起点', '東京から', '東京'], ['终点', '大阪まで', '大阪'],
    ['方式', '新幹線で', '新幹線'], ['谓语', '行きます', '行きます'],
  ]);
});

test('主题、主语、喜好的对象各不相同，不拆开サ变和进行体', async () => {
  const cat = await check('猫が魚を食べました。', [
    ['主语', '猫が', '猫'], ['宾语', '魚を', '魚'], ['谓语', '食べました', '食べました'],
  ]);
  assert.equal(cat[2].note, undefined);
  await check('私は日本語を勉強しています。', [
    ['主题', '私は', '私'], ['宾语', '日本語を', '日本語'],
    ['谓语', '勉強しています', '勉強しています'],
  ]);
  await check('私は猫が好きです。', [
    ['主题', '私は', '私'], ['对象', '猫が', '猫'], ['谓语', '好きです', '好きです'],
  ]);
});

test('名词谓语和否定判断句，「では」中的「は」不是新主题', async () => {
  await check('私は学生です。', [['主题', '私は', '私'], ['谓语', '学生です', '学生です']]);
  await check('私は学生ではありません。', [
    ['主题', '私は', '私'], ['谓语', '学生ではありません', '学生'],
  ]);
  await check('彼は元気じゃないです。', [
    ['主题', '彼は', '彼'], ['谓语', '元気じゃないです', '元気'],
  ]);
});

test('名词短语、い形容词和な形容词；「が」接两句时不标主语', async () => {
  await check('この本は面白くなかったです。', [
    ['主题', 'この本は', '本'], ['谓语', '面白くなかったです', '面白くなかったです'],
  ]);
  await check('私の町は静かです。', [['主题', '私の町は', '町'], ['谓语', '静かです', '静かです']]);
  await check('今日は寒くありません。', [['主题', '今日は', '今日'], ['谓语', '寒くありません', '寒く']]);
  const { words } = await analyze('日本語は難しいですが、楽しいです。');
  assert.ok(!sentenceStructure(words).some(p => p.role === '主语'));
});

test('形容词作状语时不并入地点，也不误判为另一个谓语', async () => {
  await check('今朝は早く学校へ行きました。', [
    ['主题', '今朝は', '今朝'], ['修饰语', '早く', '早く'],
    ['目的地', '学校へ', '学校'], ['谓语', '行きました', '行きました'],
  ]);
  await check('静かに本を読みました。', [
    ['修饰语', '静かに', '静か'], ['宾语', '本を', '本'], ['谓语', '読みました', '読みました'],
  ]);
});

test('名词化小句保留内部宾语；主语可能由「も」或停顿提示时不说它省略了', async () => {
  await check('日本語を勉強するのが好きです。', [
    ['对象', '日本語を勉強するのが', '勉強する'], ['谓语', '好きです', '好きです'],
  ]);
  for (const text of ['彼も行きます。', '私、学校へ行きます。']) {
    const parts = sentenceStructure((await analyze(text)).words);
    assert.equal(parts.at(-1)?.role, '谓语');
    assert.ok(!parts.some(p => p.note?.includes('省略')));
  }
});

test('同伴、并列、使役被动及许可，不套用字面的动作执行者或让步', async () => {
  await check('友達と映画を見に行きます。', [
    ['同伴', '友達と', '友達'], ['宾语', '映画を', '映画'], ['目的', '見に', '見'], ['谓语', '行きます', '行きます'],
  ]);
  await check('猫と犬がいます。', [['主语', '猫と犬が', '犬'], ['谓语', 'います', 'います']]);
  const { words } = await analyze('先生に本を読ませられなかった。');
  assert.equal(sentenceStructure(words)[0].role, '要求者');
  const permit = await check('ここで写真を撮ってもいいですか。', [
    ['地点', 'ここで', 'ここ'], ['宾语', '写真を', '写真'], ['谓语', '撮ってもいいですか', '撮って'],
  ]);
  assert.match(permit.at(-1)?.note ?? '', /许可/);
});

test('句末疑问助词留在谓语，只有问号时也能识别', async () => {
  const question = await check('何を食べますか？', [
    ['宾语', '何を', '何'], ['谓语', '食べますか', '食べます'],
  ]);
  assert.match(question[1].note ?? '', /疑问|提问/);
  checkOmission(question[1]);
  const plain = await check('明日学校に行く？', [
    ['时间', '明日', '明日'], ['目的地', '学校に', '学校'], ['谓语', '行く', '行く'],
  ]);
  assert.match(plain[2].note ?? '', /疑问|提问/);
  const negative = await check('本を読みませんでした。', [
    ['宾语', '本を', '本'], ['谓语', '読みませんでした', '読みませんでした'],
  ]);
  checkOmission(negative[1]);
});

test('没有谓语线索时不编造主谓关系，忽略标点和空白', async () => {
  for (const text of ['', '　。', '？！']) assert.deepEqual(sentenceStructure((await analyze(text)).words), []);
  for (const text of ['こんにちは。', '赤い花。', '春の花。', '図書館で。']) {
    const parts = sentenceStructure((await analyze(text)).words);
    assert.equal(parts.map(p => p.text).join(''), text.slice(0, -1));
    assert.ok(!parts.some(p => p.role === '谓语' || p.role === '主语' || p.note?.includes('省略')));
  }
});

test('单句可以从整段中截取；保留原始 id，重复调用不改变输入', async () => {
  const { words } = await analyze('今日は晴れです。猫が 魚を 食べました。');
  const sentence = words.filter(w => w.sentenceIndex === 1);
  const copy = structuredClone(sentence);
  const parts = sentenceStructure(sentence);
  assert.deepEqual(parts.map(p => p.text), ['猫が', '魚を', '食べました']);
  assert.deepEqual(parts.map(p => p.wordId), sentence.filter(w => ['noun', 'verb'].includes(w.pos)).map(w => w.id));
  assert.deepEqual(sentenceStructure(sentence), parts);
  assert.deepEqual(sentence, copy);
});
