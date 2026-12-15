import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, MAX_TEXT_LENGTH } from './config.ts';
import { splitSentences, type RawSentence } from './analyze/tokenizer.ts';
import type { TranslationResult } from '../shared/types.ts';

// Keep translation separate: a slow provider must never block the local reader.
const azureEndpoint = 'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=ja&to=zh-Hant&includeSentenceLength=true';
const keyFile = process.env.JP_TRANSLATOR_KEY_FILE;
const monthlyCap = Number(process.env.JP_TRANSLATOR_MONTHLY_CHARS ?? 500_000);
const region = process.env.JP_TRANSLATOR_REGION;
const provider = (process.env.JP_TRANSLATOR_PROVIDER || 'azure').trim().toLowerCase();
const magpieUrl = process.env.JP_MAGPIE_URL || 'http://127.0.0.1:3425/v1/chat/completions';
const magpieModel = process.env.JP_MAGPIE_MODEL || 'txhy-translate/hy:selection';
const MAGPIE_MAX_CHARS = 9_000;
const MAGPIE_CONCURRENCY = 4;
let ledger: DatabaseSync | undefined;
const cache = new Map<string, { expires: number; result: TranslationResult }>();
const pending = new Map<string, Promise<TranslationResult>>();
const clients = new Map<string, { until: number; count: number }>();
const errors = {
  400: '请提供有效的日语原文。', 403: '请从本站发起翻译。', 413: '原文太长，请分段翻译。',
  429: '翻译请求过多或额度不足，请稍后再试。', 502: '暂时无法获取完整译文。', 503: '翻译服务暂未就绪。',
};
export class TranslationError extends Error {
  readonly status: number;
  constructor(status: keyof typeof errors) { super(errors[status]); this.status = status; }
}

function azureKey(): string | null {
  if (!keyFile) return null;
  try {
    const key = readFileSync(keyFile, 'utf8').trim();
    return key || null;
  } catch {
    return null;
  }
}

// Only monthly totals go to disk. Reserve synchronously before every outbound call,
// including retries: timed-out calls can still consume the shared Azure allowance.
export function reserve(db: DatabaseSync, n: number, cap: number): boolean {
  if (!Number.isSafeInteger(cap) || n > cap || n < 1) return false;
  db.exec('CREATE TABLE IF NOT EXISTS usage(month TEXT PRIMARY KEY, chars INTEGER NOT NULL)');
  const month = new Date().toISOString().slice(0, 7);
  return db.prepare(`INSERT INTO usage VALUES (?, ?) ON CONFLICT(month) DO UPDATE
    SET chars = chars + excluded.chars WHERE chars + excluded.chars <= ?`).run(month, n, cap).changes === 1;
}

export function paragraphs(lines: RawSentence[]): RawSentence[][] {
  const groups: RawSentence[][] = [];
  let group: RawSentence[] = [];
  for (const line of lines) {
    if (!group.length) groups.push(group);
    group.push(line);
    if (/\n\s*$/u.test(line.text)) group = [];
  }
  return groups;
}

// The response supplies lengths, not offsets. Never guess alignment from punctuation
// or just the number of segments. Verify *every* original boundary, including emoji.
function slices(value: string, lengths: number[]): string[] | null {
  if (!lengths.every(n => Number.isSafeInteger(n) && n > 0)) return null;
  const size = lengths.reduce((n, k) => n + k, 0);
  const chars = size === value.length ? null : Array.from(value);
  if (chars && chars.length !== size) return null;
  let i = 0;
  return lengths.map(n => {
    const s = chars ? chars.slice(i, i + n).join('') : value.slice(i, i + n);
    i += n;
    return s.trim();
  });
}
export function align(group: RawSentence[], translated: string, src: number[], dst: number[]): string[] | null {
  if (src.length !== group.length || dst.length !== group.length) return null;
  const originals = slices(source(group), src);
  if (!originals?.every((line, i) => line === group[i].text.trim())) return null;
  const values = slices(translated, dst);
  return values?.every(Boolean) ? values : null;
}
function source(group: RawSentence[]): string { return group.map(s => s.text).join('').trim(); }

type Segment = { text: string; to: string; sentLen?: { srcSentLen: number[]; transSentLen: number[] } };
async function requestAzure(input: string[], key: string, signal: AbortSignal): Promise<Segment[]> {
  const values: Segment[] = [];
  // The reader accepts at most 20k characters; Azure also limits arrays to 1000 items.
  for (let i = 0; i < input.length; i += 1000) {
    signal.throwIfAborted();
    const batch = input.slice(i, i + 1000);
    ledger ??= new DatabaseSync(join(DATA_DIR, 'translator-usage.db'));
    if (!reserve(ledger, batch.reduce((n, s) => n + s.length, 0), monthlyCap)) throw new TranslationError(429);
    const response = await fetch(azureEndpoint, {
      method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'Ocp-Apim-Subscription-Key': key,
        ...(region && region !== 'global' ? { 'Ocp-Apim-Subscription-Region': region } : {}) },
      body: JSON.stringify(batch.map(Text => ({ Text }))),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new TranslationError(response.status === 429 ? 429 : 502);
    }
    const data = await response.json() as { translations: Segment[] }[];
    if (!Array.isArray(data) || data.length !== batch.length) throw new TranslationError(502);
    for (const item of data) {
      const value = item?.translations?.[0];
      if (value?.to !== 'zh-Hant' || typeof value.text !== 'string' || !value.text.trim()) throw new TranslationError(502);
      values.push(value);
    }
  }
  return values;
}

async function translateAzure(text: string): Promise<TranslationResult> {
  const key = azureKey();
  if (!key) throw new TranslationError(503);
  const signal = AbortSignal.timeout(16_000);
  const lines = splitSentences(text);
  const groups = paragraphs(lines);
  const values = await requestAzure(groups.map(source), key, signal);
  const fallback: RawSentence[] = [];
  const translations = lines.map(({ index, start, end }) => ({ index, start, end, text: '' }));
  groups.forEach((group, i) => {
    const { text, sentLen } = values[i];
    const mapped = group.length === 1 ? [text.trim()] :
      align(group, text, sentLen?.srcSentLen ?? [], sentLen?.transSentLen ?? []);
    if (mapped) group.forEach((line, j) => { translations[line.index].text = mapped[j]; });
    else fallback.push(...group);
  });
  if (fallback.length) {
    const direct = await requestAzure(fallback.map(s => s.text.trim()), key, signal);
    fallback.forEach((line, i) => { translations[line.index].text = direct[i].text.trim(); });
  }
  return { translations, realigned: fallback.length };
}

/* ────────────────────────────── Magpie · Tencent Hy ────────────────────────────── */

export type MagpieOptions = {
  url: string;
  model: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  concurrency?: number;
};

type ChatCompletion = { choices?: { message?: { content?: unknown } }[] };

async function magpieRequest(text: string, opts: MagpieOptions): Promise<string> {
  const fetcher = opts.fetcher ?? fetch;
  const response = await fetcher(opts.url, {
    method: 'POST',
    signal: opts.signal,
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: opts.model,
      stream: false,
      messages: [
        { role: 'system', content: '翻譯成繁體中文' },
        { role: 'user', content: text },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Magpie HTTP ${response.status}`);
  }
  const data = await response.json() as ChatCompletion;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim() || /<\/?x\d+(?:\s[^>]*)?>/i.test(content)) {
    throw new Error('Magpie invalid translation output');
  }
  return content.trim();
}

async function magpieParagraph(group: RawSentence[], opts: MagpieOptions): Promise<string[]> {
  const input = source(group);
  if (!input) throw new Error('Magpie empty input');
  if (input.length > MAGPIE_MAX_CHARS) throw new Error('Magpie text too long');
  const out = await magpieRequest(input, opts);
  if (group.length === 1) return [out];
  const parts = splitSentences(out).map(s => s.text.trim()).filter(Boolean);
  if (parts.length !== group.length) throw new Error('Magpie sentence count mismatch');
  return parts;
}

// Magpie does not expose sentence offsets. Translate each paragraph in one context-rich
// call and only accept its split when the translated sentence count matches the source.
// Otherwise retry those sentences one-by-one, so a translation can never silently attach
// to the wrong original sentence.
export async function translateMagpie(text: string, opts: MagpieOptions): Promise<TranslationResult> {
  const lines = splitSentences(text);
  if (!lines.length) return { translations: [], realigned: 0 };
  const groups = paragraphs(lines);
  const limit = Math.max(1, Math.min(8, opts.concurrency ?? MAGPIE_CONCURRENCY));
  const signal = opts.signal ?? new AbortController().signal;
  const runOpts = { ...opts, signal };
  const texts = new Array<string>(lines.length).fill('');
  const groupResults = new Array<string[] | null>(groups.length).fill(null);

  let nextGroup = 0;
  async function groupWorker(): Promise<void> {
    while (true) {
      const i = nextGroup++;
      if (i >= groups.length) return;
      try {
        groupResults[i] = await magpieParagraph(groups[i], runOpts);
      } catch {
        groupResults[i] = null;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, groups.length) }, groupWorker));

  const retry: RawSentence[] = [];
  groups.forEach((group, i) => {
    const result = groupResults[i];
    if (result) group.forEach((line, j) => { texts[line.index] = result[j]; });
    else retry.push(...group);
  });

  let realigned = 0;
  if (retry.length) {
    if (signal.aborted) throw new Error('Magpie aborted');
    const single = new Array<string | null>(retry.length).fill(null);
    let nextLine = 0;
    async function lineWorker(): Promise<void> {
      while (true) {
        const i = nextLine++;
        if (i >= retry.length) return;
        try {
          single[i] = await magpieRequest(retry[i].text.trim(), runOpts);
        } catch {
          single[i] = null;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, retry.length) }, lineWorker));
    retry.forEach((line, i) => {
      if (single[i]) {
        texts[line.index] = single[i]!;
        realigned++;
      }
    });
    if (retry.some((_, i) => !single[i])) throw new Error('Magpie incomplete translation');
  }

  return {
    translations: lines.map(({ index, start, end }) => ({ index, start, end, text: texts[index] })),
    realigned,
  };
}

async function translateMagpiePrimary(text: string): Promise<TranslationResult> {
  const azureAvailable = azureKey() !== null;
  // Very long text is faster and cheaper to align through the fallback provider.
  if (azureAvailable && text.length > MAGPIE_MAX_CHARS) return translateAzure(text);
  try {
    return await translateMagpie(text, {
      url: magpieUrl,
      model: magpieModel,
      signal: AbortSignal.timeout(25_000),
    });
  } catch (error) {
    if (!azureAvailable) throw new TranslationError(502);
    console.warn('[translate] Magpie Tencent Hy failed, using Azure fallback:', error instanceof Error ? error.message : error);
    return translateAzure(text);
  }
}

async function translate(text: string): Promise<TranslationResult> {
  if (provider === 'magpie') return translateMagpiePrimary(text);
  if (provider === 'azure') return translateAzure(text);
  throw new TranslationError(503);
}

export async function translateReader(raw: unknown, client: string): Promise<TranslationResult> {
  if (typeof raw !== 'string' || !raw.trim()) throw new TranslationError(400);
  if (raw.length > Math.min(20_000, MAX_TEXT_LENGTH)) throw new TranslationError(413);
  const now = Date.now();
  const digest = createHash('sha256').update(raw).digest('hex');
  const cached = cache.get(digest);
  if (cached && cached.expires > now) return cached.result;
  const current = pending.get(digest);
  if (current) return current;
  for (const [k,v] of clients) if (v.until <= now) clients.delete(k);
  const meter = clients.get(client) ?? { until: now + 60_000, count: 0 };
  if (++meter.count > 20 || pending.size >= 5 || clients.size >= 4096) throw new TranslationError(429);
  clients.set(client, meter);
  const job = translate(raw);
  pending.set(digest, job);
  try {
    const result = await job;
    if (cache.size >= 48) cache.delete(cache.keys().next().value!);
    cache.set(digest, { result, expires: now + 300_000 });
    return result;
  } finally { pending.delete(digest); }
}
