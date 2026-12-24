import { useCallback, useEffect, useState } from 'react';

const FAVORITES_KEY = 'openrank:favorites';
const NOTES_KEY = 'openrank:notes';

export function readFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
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
      try {
        window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // localStorage 不可用时仅保留内存状态
      }
      return next;
    });
  }, []);

  return { favorites, toggleFavorite };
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
