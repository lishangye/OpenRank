import { useCallback, useEffect, useState } from 'react';
import { MAX_COMPARE, toggleCompareList, type ToggleCompareResult } from '../lib/compare';
import {
  ACTION_PLAN_KEY,
  loadActionPlan,
  saveActionPlan,
  toggleActionPlanItem,
  type ActionPlanState,
} from '../lib/recommendations';
import type { WatchSnapshot, WatchSnapshotEntry } from '../lib/watchlist';
import type { VerdictKey } from '../types';

const FAVORITES_KEY = 'openrank:favorites';
const NOTES_KEY = 'openrank:notes';
const COMPARE_KEY = 'openrank:compare';
const SNAPSHOT_KEY = 'openrank:favorites-snapshot';

function readStringArray(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeStringArray(key: string, values: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // localStorage 不可用时仅保留内存状态
  }
}

export function readFavorites(): string[] {
  return readStringArray(FAVORITES_KEY);
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<string[]>(readFavorites);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === FAVORITES_KEY) setFavorites(readFavorites());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleFavorite = useCallback((fullName: string) => {
    setFavorites((previous) => {
      const next = previous.includes(fullName)
        ? previous.filter((item) => item !== fullName)
        : [...previous, fullName];
      writeStringArray(FAVORITES_KEY, next);
      return next;
    });
  }, []);

  return { favorites, toggleFavorite };
}

export function readActionPlan(): ActionPlanState {
  if (typeof window === 'undefined') return {};
  return loadActionPlan(window.localStorage);
}

export function useActionPlan() {
  const [actionPlan, setActionPlan] = useState<ActionPlanState>(readActionPlan);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === ACTION_PLAN_KEY) setActionPlan(readActionPlan());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleAction = useCallback((fullName: string, itemId: string) => {
    setActionPlan((previous) => {
      const next = toggleActionPlanItem(previous, fullName, itemId);
      saveActionPlan(window.localStorage, next);
      return next;
    });
  }, []);

  return { actionPlan, toggleAction };
}

export function readCompare(): string[] {
  return readStringArray(COMPARE_KEY);
}

export function useCompare() {
  const [compare, setCompare] = useState<string[]>(readCompare);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === COMPARE_KEY) setCompare(readCompare());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleCompare = useCallback(
    (fullName: string): ToggleCompareResult => {
      const result = toggleCompareList(compare, fullName, MAX_COMPARE);
      if (!result.limitReached) {
        setCompare(result.list);
        writeStringArray(COMPARE_KEY, result.list);
      }
      return result;
    },
    [compare],
  );

  const clearCompare = useCallback(() => {
    setCompare([]);
    writeStringArray(COMPARE_KEY, []);
  }, []);

  const removeCompare = useCallback((fullName: string) => {
    setCompare((previous) => {
      const next = previous.filter((item) => item !== fullName);
      writeStringArray(COMPARE_KEY, next);
      return next;
    });
  }, []);

  return { compare, toggleCompare, clearCompare, removeCompare };
}

export function readNotes(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(NOTES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

export function useNotes() {
  const [notes, setNotes] = useState<Record<string, string>>(readNotes);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === NOTES_KEY) setNotes(readNotes());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setNote = useCallback((fullName: string, text: string) => {
    setNotes((previous) => {
      const next = { ...previous };
      if (text.length === 0) delete next[fullName];
      else next[fullName] = text;
      try {
        window.localStorage.setItem(NOTES_KEY, JSON.stringify(next));
      } catch {
        // localStorage 不可用时仅保留内存状态
      }
      return next;
    });
  }, []);

  return { notes, setNote };
}

const VALID_VERDICTS: VerdictKey[] = ['excellent', 'good', 'fair', 'caution', 'insufficient'];

export function readWatchSnapshot(): WatchSnapshot {
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: WatchSnapshot = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const entry = value as Partial<WatchSnapshotEntry>;
      if (typeof entry.verdict !== 'string' || !VALID_VERDICTS.includes(entry.verdict as VerdictKey)) continue;
      result[key] = {
        score: typeof entry.score === 'number' && Number.isFinite(entry.score) ? entry.score : null,
        verdict: entry.verdict as VerdictKey,
        openrank:
          typeof entry.openrank === 'number' && Number.isFinite(entry.openrank) ? entry.openrank : null,
        savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : '',
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function writeWatchSnapshot(snapshot: WatchSnapshot): void {
  try {
    window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // localStorage 不可用时忽略
  }
}
