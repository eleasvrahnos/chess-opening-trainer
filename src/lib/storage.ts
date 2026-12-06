import { createStore, del, get, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import type { StudySource } from './study';
import type { LineStats, OrderSetting, SideSetting } from './trainer';

export type Theme = 'system' | 'dark' | 'light';
export type BoardTheme = 'brown' | 'blue' | 'green' | 'grey';

export interface Settings {
  theme: Theme;
  boardTheme: BoardTheme;
  side: SideSetting;
  order: OrderSetting;
  maxPly: number;
  autoAdvance: boolean;
  opponentDelayMs: number;
  revealAfter: number;
  showDests: boolean;
  showStudyShapes: boolean;
  showComments: boolean;
  sound: boolean;
  animationMs: number;
  geminiKey: string;
  geminiModel: string;
  /** Models the saved key can use, as loaded by "Test" in settings. */
  geminiModels: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  boardTheme: 'brown',
  side: 'auto',
  order: 'random',
  maxPly: 0,
  autoAdvance: true,
  opponentDelayMs: 450,
  revealAfter: 2,
  showDests: true,
  showStudyShapes: true,
  showComments: true,
  sound: true,
  animationMs: 200,
  geminiKey: '',
  geminiModel: 'gemini-4-hydrogen',
  geminiModels: [],
};

const SETTINGS_KEY = 'cot.settings';
const listeners = new Set<() => void>();

function readSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let current = readSettings();

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
  listeners.forEach((l) => l());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSettings,
  );
}

const db = createStore('chess-opening-trainer', 'kv');

export interface CachedStudy {
  id: string;
  name: string;
  source: StudySource;
  pgn: string;
  fetchedAt: number;
}

export interface RecentStudy {
  id: string;
  name: string;
  source: StudySource;
  openedAt: number;
}

export async function loadCachedStudy(id: string): Promise<CachedStudy | undefined> {
  return get<CachedStudy>(`study:${id}`, db);
}

export async function saveCachedStudy(study: CachedStudy): Promise<void> {
  await set(`study:${study.id}`, study, db);
  const recent = (await getRecentStudies()).filter((r) => r.id !== study.id);
  recent.unshift({ id: study.id, name: study.name, source: study.source, openedAt: Date.now() });
  await set('recent', recent.slice(0, 20), db);
}

export async function getRecentStudies(): Promise<RecentStudy[]> {
  return (await get<RecentStudy[]>('recent', db)) ?? [];
}

export async function forgetStudy(id: string): Promise<void> {
  await del(`study:${id}`, db);
  await del(`stats:${id}`, db);
  await set('recent', (await getRecentStudies()).filter((r) => r.id !== id), db);
}

export async function loadStats(studyId: string): Promise<Record<string, LineStats>> {
  return (await get<Record<string, LineStats>>(`stats:${studyId}`, db)) ?? {};
}

export async function recordLineResult(studyId: string, lineId: string, failed: boolean): Promise<void> {
  const stats = await loadStats(studyId);
  const prev = stats[lineId] ?? { attempts: 0, failures: 0, lastSeen: 0, lastFailed: false };
  stats[lineId] = {
    attempts: prev.attempts + 1,
    failures: prev.failures + (failed ? 1 : 0),
    lastSeen: Date.now(),
    lastFailed: failed,
  };
  await set(`stats:${studyId}`, stats, db);
}

export async function getCachedExplanation(key: string): Promise<string | undefined> {
  return get<string>(`ai:${key}`, db);
}

export async function saveExplanation(key: string, text: string): Promise<void> {
  await set(`ai:${key}`, text, db);
}

const CHAPTER_SEL_KEY = 'cot.chapterSelection';

export function loadChapterSelection(studyId: string): string[] | undefined {
  try {
    return JSON.parse(localStorage.getItem(CHAPTER_SEL_KEY) ?? '{}')[studyId];
  } catch {
    return undefined;
  }
}

export function saveChapterSelection(studyId: string, chapterIds: string[]) {
  let all: Record<string, string[]> = {};
  try {
    all = JSON.parse(localStorage.getItem(CHAPTER_SEL_KEY) ?? '{}');
  } catch {
    /* ignore corrupt data */
  }
  all[studyId] = chapterIds;
  localStorage.setItem(CHAPTER_SEL_KEY, JSON.stringify(all));
}
