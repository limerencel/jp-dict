import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { splitSentences } from './analyze/tokenizer.ts';
import { align, reserve, paragraphs, translateMagpie } from './translation.ts';
import { analyze } from './analyze/index.ts';

test('paragraph boundaries, duplicate sentences and blank lines keep original IDs', () => {
  const lines = splitSentences('\n猫です。猫です。\n\n次です！\n最後');
  assert.deepEqual(paragraphs(lines).map(p => p.map(s => s.index)), [[0, 1], [2], [3]]);
  assert.deepEqual(align(lines.slice(0, 2), '猫。 猫。', [4, 4], [3, 2]), ['猫。', '猫。']);
});
test('even equal counts must not hide an off-by-one split; refuse incomplete or empty output', () => {
  const lines = splitSentences('猫です。犬です。');
  assert.equal(align(lines, '猫。犬。', [3, 5], [2, 2]), null);
  assert.equal(align(lines, '猫。犬。', [4, 4], [2, 1]), null);
  assert.equal(align(lines, '猫。  ', [4, 4], [2, 2]), null);
  assert.equal(align(lines, '猫和狗。', [8], [4]), null);
});
test('keep pauses and reported speech together but split distinct quoted turns', () => {
  const chunks = (s: string) => splitSentences(s).map(item => item.text);
  assert.deepEqual(chunks('今日は…少し疲れました。もう寝ます。'), ['今日は…少し疲れました。','もう寝ます。']);
  assert.deepEqual(chunks('「こんにちは。」「元気ですか？」と聞いた。'), ['「こんにちは。」', '「元気ですか？」と聞いた。']);
  assert.deepEqual(chunks('彼は「明日行きます。」と言った。'), ['彼は「明日行きます。」と言った。']);
  assert.deepEqual(chunks('「先生は『元気ですか？』と聞きました。」次は誰ですか？'), ['「先生は『元気ですか？』と聞きました。」', '次は誰ですか？']);
});
test('handles Unicode scalar and UTF-16 counts including non-BMP characters', () => {
  const lines = splitSentences('猫🐈。犬。');
  for (const n of [3,4]) assert.deepEqual(align(lines, '猫🐈。狗。', [n,2], [n,2]), ['猫🐈。','狗。']);
});
test('reserve before sending; account for retry, never exceed cap', () => {
  const db = new DatabaseSync(':memory:');
  assert.ok(reserve(db, 60, 100));
  assert.equal(reserve(db, 41, 100), false);
  assert.ok(reserve(db, 40, 100));
  assert.equal(reserve(db, 1, 100), false);
  db.close();
});
test('ので links the entire result, not a stranded て form or the following sentence', async () => {
  const { words } = await analyze('雨が降っていたので、傘を持って出かけました。帰りました。');
  const info = words.find(w => w.surface === 'ので')!.particle!;
  assert.equal(info.before?.surface, '雨が降っていた');
  assert.equal(info.after?.surface, '傘を持って出かけました');
  assert.equal(words[info.after!.wordId].surface, '出かけました');
});


function jsonResponse(content: unknown, status = 200): Response {
  return new Response(JSON.stringify(content), { status, headers: { 'content-type': 'application/json' } });
}

test('Magpie translates a paragraph in Traditional Chinese and keeps sentence order', async () => {
  const calls: { url: string; model: string; messages: { role: string; content: string }[] }[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(input), model: body.model, messages: body.messages });
    return jsonResponse({ choices: [{ message: { content: '昨天，我讀了朋友借給我的書。因為當時在下雨，所以我帶著傘出了門。' } }] });
  }) as unknown as typeof fetch;
  const text = '昨日、友達が貸してくれた本を読みました。雨が降っていたので、傘を持って出かけました。';
  const result = await translateMagpie(text, {
    url: 'http://magpie.test/v1/chat/completions',
    model: 'txhy-translate/hy:selection',
    fetcher: fakeFetch,
  });
  assert.deepEqual(result.translations.map(t => t.text), [
    '昨天，我讀了朋友借給我的書。',
    '因為當時在下雨，所以我帶著傘出了門。',
  ]);
  assert.equal(result.realigned, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'txhy-translate/hy:selection');
  assert.equal(calls[0].messages[0].role, 'system');
  assert.equal(calls[0].messages[0].content, '翻譯成繁體中文');
  assert.equal(calls[0].messages[1].content, text);
});

test('Magpie falls back to one-by-one sentence requests when paragraph boundaries disagree', async () => {
  const calls: string[] = [];
  const fakeFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const content = body.messages[1].content as string;
    calls.push(content);
    if (content === '猫です。犬です。') return jsonResponse({ choices: [{ message: { content: '只有一句。' } }] });
    return jsonResponse({ choices: [{ message: { content: content === '猫です。' ? '貓。' : '狗。' } }] });
  }) as unknown as typeof fetch;
  const result = await translateMagpie('猫です。犬です。', {
    url: 'http://magpie.test/v1/chat/completions',
    model: 'txhy-translate/hy:selection',
    fetcher: fakeFetch,
    concurrency: 1,
  });
  assert.deepEqual(result.translations.map(t => t.text), ['貓。', '狗。']);
  assert.equal(result.realigned, 2);
  assert.deepEqual(calls, ['猫です。犬です。', '猫です。', '犬です。']);
});

test('Magpie rejects empty output or leaked placeholder tags', async () => {
  const fakeFetch = (async () => jsonResponse({ choices: [{ message: { content: '<x0></x0>' } }] })) as unknown as typeof fetch;
  await assert.rejects(translateMagpie('猫です。', {
    url: 'http://magpie.test/v1/chat/completions',
    model: 'txhy-translate/hy:selection',
    fetcher: fakeFetch,
  }));
});
