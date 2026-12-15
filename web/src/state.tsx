/**
 * 全局状态：单个 reducer + 两个 context（值 / dispatch 分开，避免只用 dispatch 的
 * 组件跟着状态变化重渲染）。刻意不引第三方状态库。
 *
 * 注意：高频变化的状态（hover）**不放在这里**，
 * 否则几千个词 chip 会跟着整树 reconcile。
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import type { AnalysisResult, Word } from '@shared/types';
import type { AppConfig } from './api';

export type FuriganaMode = 'all' | 'unknown' | 'off';
export type Theme = 'dark' | 'light';

export interface Settings {
  furigana: FuriganaMode;
  showTranslation: boolean;
  showArcs: boolean;
  /** 词性图例是否展开 */
  showLegend: boolean;
  theme: Theme;
  leftOpen: boolean;
  /** 右侧详情栏是否展开 */
  rightOpen: boolean;
  /** 右侧详情栏宽度（仅宽屏生效） */
  sidebarWidth: number;
}

export interface AppState {
  config: AppConfig | null;
  configLoaded: boolean;
  configError: string | null;
  text: string;
  analysis: AnalysisResult | null;
  analyzing: boolean;
  analyzeError: string | null;
  /** 当前结果来自内置演示数据 */
  demo: boolean;
  selectedWordId: number | null;
  dictManagerOpen: boolean;
  settings: Settings;
}

export type Action =
  | { type: 'config/loaded'; config: AppConfig }
  | { type: 'config/error'; message: string }
  | { type: 'config/patch'; patch: Partial<AppConfig> }
  | { type: 'text/set'; text: string }
  | { type: 'analyze/start' }
  | { type: 'analyze/success'; result: AnalysisResult; demo: boolean }
  | { type: 'analyze/error'; message: string }
  | { type: 'analyze/clear' }
  | { type: 'word/select'; wordId: number | null }
  | { type: 'dict/open'; open: boolean }
  | { type: 'settings/patch'; patch: Partial<Settings> };

const SETTINGS_KEY = 'jp-sentence.settings';
const TEXT_KEY = 'jp-sentence.text';
const THEME_KEY = 'jp-sentence.theme';

const DEFAULT_SETTINGS: Settings = {
  furigana: 'all',
  showTranslation: true,
  showArcs: false,
  showLegend: false,
  theme: 'dark',
  leftOpen: true,
  rightOpen: false,
  sidebarWidth: 440,
};

export const SIDEBAR_MIN = 340;
export const SIDEBAR_MAX = 720;

function clampWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_SETTINGS.sidebarWidth;
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(px)));
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_SETTINGS;
    const rawObj = parsed as Record<string, unknown>;
    const merged: Settings = {
      furigana:
        rawObj.furigana === 'all' || rawObj.furigana === 'unknown' || rawObj.furigana === 'off'
          ? rawObj.furigana
          : DEFAULT_SETTINGS.furigana,
      showTranslation:
        typeof rawObj.showTranslation === 'boolean' ? rawObj.showTranslation : DEFAULT_SETTINGS.showTranslation,
      showArcs: typeof rawObj.showArcs === 'boolean' ? rawObj.showArcs : DEFAULT_SETTINGS.showArcs,
      showLegend: typeof rawObj.showLegend === 'boolean' ? rawObj.showLegend : DEFAULT_SETTINGS.showLegend,
      theme: rawObj.theme === 'dark' || rawObj.theme === 'light' ? rawObj.theme : DEFAULT_SETTINGS.theme,
      leftOpen: typeof rawObj.leftOpen === 'boolean' ? rawObj.leftOpen : DEFAULT_SETTINGS.leftOpen,
      rightOpen: typeof rawObj.rightOpen === 'boolean' ? rawObj.rightOpen : DEFAULT_SETTINGS.rightOpen,
      sidebarWidth: clampWidth(
        typeof rawObj.sidebarWidth === 'number' ? rawObj.sidebarWidth : DEFAULT_SETTINGS.sidebarWidth,
      ),
    };
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadText(): string {
  try {
    return localStorage.getItem(TEXT_KEY) ?? '';
  } catch {
    return '';
  }
}

export const initialState: AppState = {
  config: null,
  configLoaded: false,
  configError: null,
  text: loadText(),
  analysis: null,
  analyzing: false,
  analyzeError: null,
  demo: false,
  selectedWordId: null,
  dictManagerOpen: false,
  settings: loadSettings(),
};

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'config/loaded':
      return { ...state, config: action.config, configLoaded: true, configError: null };
    case 'config/error':
      return { ...state, configLoaded: true, configError: action.message };
    case 'config/patch':
      return state.config ? { ...state, config: { ...state.config, ...action.patch } } : state;
    case 'text/set':
      return { ...state, text: action.text };
    case 'analyze/start':
      return { ...state, analyzing: true, analyzeError: null };
    case 'analyze/success':
      return {
        ...state,
        analyzing: false,
        analyzeError: null,
        analysis: action.result,
        demo: action.demo,
        selectedWordId: null,
        settings: { ...state.settings, rightOpen: false },
      };
    case 'analyze/error':
      return { ...state, analyzing: false, analyzeError: action.message };
    case 'analyze/clear':
      return {
        ...state,
        analyzing: false,
        analysis: null,
        analyzeError: null,
        selectedWordId: null,
        demo: false,
        settings: { ...state.settings, rightOpen: false },
      };
    case 'word/select': {
      // 选词即展开侧栏；重复点同一个词也能把收起的侧栏重新拉出来
      const wantOpen = action.wordId != null;
      const needOpen = wantOpen && !state.settings.rightOpen;
      if (state.selectedWordId === action.wordId && !needOpen) return state;
      return {
        ...state,
        selectedWordId: action.wordId,
        settings: needOpen ? { ...state.settings, rightOpen: true } : state.settings,
      };
    }
    case 'dict/open':
      return { ...state, dictManagerOpen: action.open };
    case 'settings/patch': {
      const next = { ...state.settings, ...action.patch };
      if (action.patch.sidebarWidth !== undefined) next.sidebarWidth = clampWidth(next.sidebarWidth);
      return { ...state, settings: next };
    }
    default:
      return state;
  }
}

const StateContext = createContext<AppState>(initialState);
const DispatchContext = createContext<Dispatch<Action>>(() => undefined);

export function AppProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
      localStorage.setItem(THEME_KEY, state.settings.theme);
    } catch {
      /* 隐私模式下 localStorage 可能不可写 */
    }
    document.documentElement.dataset.theme = state.settings.theme;
  }, [state.settings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(TEXT_KEY, state.text.slice(0, 20000));
      } catch {
        /* 忽略 */
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [state.text]);

  return (
    <DispatchContext.Provider value={dispatch}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </DispatchContext.Provider>
  );
}

export function useAppState(): AppState {
  return useContext(StateContext);
}

export function useDispatch(): Dispatch<Action> {
  return useContext(DispatchContext);
}

/* ────────────────────────────── 派生数据 ────────────────────────────── */

export interface WordIndex {
  byId: Map<number, Word>;
  /** 句子 index → 该句的词（按出现顺序） */
  bySentence: Map<number, Word[]>;
}

export function useWordIndex(analysis: AnalysisResult | null): WordIndex {
  return useMemo(() => {
    const byId = new Map<number, Word>();
    const bySentence = new Map<number, Word[]>();
    if (analysis) {
      for (const w of analysis.words) {
        byId.set(w.id, w);
        const list = bySentence.get(w.sentenceIndex);
        if (list) list.push(w);
        else bySentence.set(w.sentenceIndex, [w]);
      }
    }
    return { byId, bySentence };
  }, [analysis]);
}
