import { createStore, del, get, keys, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import type { StudyMeta } from './lichess';
import { type LineOutcome, updateStats } from './progress';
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

export async function saveCachedStudy(study: CachedStudy, opts: { addToRecent?: boolean } = {}): Promise<void> {
  await set(`study:${study.id}`, study, db);
  if (opts.addToRecent === false) return;
  const recent = (await getRecentStudies()).filter((r) => r.id !== study.id);
  recent.unshift({ id: study.id, name: study.name, source: study.source, openedAt: Date.now() });
  await set('recent', recent.slice(0, 20), db);
}

/** Ids of all studies saved on this device. */
export async function cachedStudyIds(): Promise<Set<string>> {
  const all = (await keys(db)).map(String);
  return new Set(all.filter((k) => k.startsWith('study:')).map((k) => k.slice('study:'.length)));
}

/** Last fetched study list per Lichess user, so it can be shown offline. */
export async function saveStudyList(owner: string, studies: StudyMeta[]): Promise<void> {
  await set(`studylist:${owner.toLowerCase()}`, studies, db);
}

export async function loadStudyList(owner: string): Promise<StudyMeta[] | undefined> {
  return get<StudyMeta[]>(`studylist:${owner.toLowerCase()}`, db);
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

export async function recordLineResult(studyId: string, lineId: string, outcome: LineOutcome): Promise<void> {
  const stats = await loadStats(studyId);
  stats[lineId] = updateStats(stats[lineId], outcome);
  await set(`stats:${studyId}`, stats, db);
  void requestPersistentStorage();
}

export async function resetStats(studyId: string): Promise<void> {
  await del(`stats:${studyId}`, db);
}

let persistRequested = false;

/**
 * Asks the browser not to evict this site's data (study cache and progress) when space is low.
 * Installed home-screen apps usually get this automatically.
 */
async function requestPersistentStorage(): Promise<void> {
  if (persistRequested || !navigator.storage?.persist) return;
  persistRequested = true;
  if (!(await navigator.storage.persisted())) await navigator.storage.persist().catch(() => false);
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
