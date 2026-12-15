import { useEffect, useState } from 'react';
import type { AnalysisResult } from '@shared/types';
import { translate, ApiError } from '../api';

type Translation = { owner: AnalysisResult; lines?: string[]; error?: string };

/** A result belongs to one exact analysis, never to the currently edited textarea.
 * Keep a successful result on hide/show; never persist the translation in storage. */
export function useTranslations(analysis: AnalysisResult | null, enabled: boolean) {
  const [last, setLast] = useState<Translation>();
  const current = last?.owner === analysis ? last : undefined;
  useEffect(() => {
    if (!analysis || !enabled || current) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 30_000);
    let live = true;
    translate(analysis, ctrl.signal).then(
      lines => { if (live) setLast({ owner: analysis, lines }); },
      (err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError && [413, 429, 503].includes(err.status)
          ? err.message : '暂时无法获取译文，仍可查看语法分析与词典。';
        setLast({ owner: analysis, error });
      },
    ).finally(() => window.clearTimeout(timer));
    return () => { live = false; window.clearTimeout(timer); ctrl.abort(); };
  }, [analysis, enabled, current]);
  return { lines: enabled ? current?.lines : undefined, error: enabled ? current?.error : undefined,
    loading: !!analysis && enabled && !current, retry: () => setLast(undefined) };
}
