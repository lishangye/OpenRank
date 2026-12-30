import { useCallback, useEffect, useState } from 'react';
import { MAX_COMPARE, type ToggleCompareResult } from '../lib/compare';
import {
  ACTION_PLAN_KEY,
  loadActionPlan,
  parseActionPlan,
  saveActionPlan,
  toggleActionPlanItem,
  type ActionPlanState,
  type StorageLike,
} from '../lib/recommendations';
import type { WatchSnapshot, WatchSnapshotEntry } from '../lib/watchlist';
import type { VerdictKey } from '../types';
import { setRepoNote, toggleRepoInList } from '../lib/aliasPrefs';

export const FAVORITES_KEY = 'openrank:favorites';
export const NOTES_KEY = 'openrank:notes';
export const COMPARE_KEY = 'openrank:compare';
export const SNAPSHOT_KEY = 'openrank:favorites-snapshot';
export const USER_DATA_VERSION = 1;
export const USER_DATA_EVENT = 'openrank:user-data-changed';
const MAX_COMPARE_ITEMS = 3;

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
    function onUserData() {
      setFavorites(readFavorites());
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(USER_DATA_EVENT, onUserData);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(USER_DATA_EVENT, onUserData);
    };
  }, []);

  const toggleFavorite = useCallback((fullName: string, aliases: string[] = []) => {
    setFavorites((previous) => {
      const result = toggleRepoInList(previous, { full_name: fullName, aliases });
      writeStringArray(FAVORITES_KEY, result.list);
      return result.list;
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
    function onUserData() {
      setActionPlan(readActionPlan());
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(USER_DATA_EVENT, onUserData);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(USER_DATA_EVENT, onUserData);
    };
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
    function onUserData() {
      setCompare(readCompare());
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(USER_DATA_EVENT, onUserData);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(USER_DATA_EVENT, onUserData);
    };
  }, []);

  const toggleCompare = useCallback(
    (fullName: string, aliases: string[] = []): ToggleCompareResult => {
      const result = toggleRepoInList(compare, { full_name: fullName, aliases }, MAX_COMPARE);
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

  const removeCompare = useCallback((fullName: string, aliases: string[] = []) => {
    setCompare((previous) => {
      const group = new Set(
        [fullName, ...aliases]
          .map((name) => (typeof name === 'string' ? name.trim().toLowerCase() : ''))
          .filter(Boolean),
      );
      const next = previous.filter((item) => !group.has(item.trim().toLowerCase()));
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
    function onUserData() {
      setNotes(readNotes());
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(USER_DATA_EVENT, onUserData);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(USER_DATA_EVENT, onUserData);
    };
  }, []);

  const setNote = useCallback((fullName: string, text: string, aliases: string[] = []) => {
    setNotes((previous) => {
      const next = setRepoNote(previous, { full_name: fullName, aliases }, text);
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


// ---------------------------------------------------------------------------
// Portable local user data export / import (favorites, notes, compare, action plan)
// ---------------------------------------------------------------------------

export interface UserDataExport {
  version: typeof USER_DATA_VERSION;
  exportedAt: string;
  favorites: string[];
  notes: Record<string, string>;
  compare: string[];
  actionPlan: ActionPlanState;
}

export type UserDataImportMode = 'merge' | 'overwrite';

export interface UserDataValidationOk {
  ok: true;
  data: UserDataExport;
}

export interface UserDataValidationError {
  ok: false;
  error: string;
  errorKey:
    | 'userData.invalidPayload'
    | 'userData.invalidField'
    | 'userData.invalidRepo'
    | 'userData.tooManyCompare'
    | 'userData.invalidJson';
  field?: string;
  name?: string;
}

export type UserDataValidationResult = UserDataValidationOk | UserDataValidationError;

const REPO_NAME_PATTERN = /^[^/\s]+\/[^/\s]+$/;

function isValidRepoName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed !== value || !REPO_NAME_PATTERN.test(value)) return false;
  const [owner, repo] = value.split('/');
  return Boolean(owner && repo && owner !== '.' && owner !== '..' && repo !== '.' && repo !== '..');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateRepoList(value: unknown, field: string): string[] | UserDataValidationError {
  if (!Array.isArray(value)) {
    return { ok: false, error: `${field} must be an array`, errorKey: 'userData.invalidField', field };
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return { ok: false, error: `${field} entries must be strings`, errorKey: 'userData.invalidField', field };
    }
    if (!isValidRepoName(item)) {
      return {
        ok: false,
        error: `Invalid repository name in ${field}: ${item}`,
        errorKey: 'userData.invalidRepo',
        field,
        name: item,
      };
    }
    if (!seen.has(item)) {
      seen.add(item);
      list.push(item);
    }
  }
  return list;
}

/** Strictly validate an imported user-data payload. Rejects malformed shapes and unsafe repo names. */
export function validateUserDataPayload(input: unknown): UserDataValidationResult {
  if (!isPlainObject(input)) {
    return { ok: false, error: 'Payload must be a JSON object', errorKey: 'userData.invalidPayload' };
  }
  if (input.version !== USER_DATA_VERSION) {
    return {
      ok: false,
      error: `Unsupported user data version: ${String(input.version)}`,
      errorKey: 'userData.invalidField',
      field: 'version',
    };
  }
  if (input.exportedAt !== undefined && typeof input.exportedAt !== 'string') {
    return {
      ok: false,
      error: 'exportedAt must be a string',
      errorKey: 'userData.invalidField',
      field: 'exportedAt',
    };
  }
  const favoritesResult = validateRepoList(input.favorites, 'favorites');
  if (!Array.isArray(favoritesResult)) return favoritesResult;
  const compareResult = validateRepoList(input.compare, 'compare');
  if (!Array.isArray(compareResult)) return compareResult;
  if (compareResult.length > MAX_COMPARE_ITEMS) {
    return {
      ok: false,
      error: `compare can contain at most ${MAX_COMPARE_ITEMS} repositories`,
      errorKey: 'userData.tooManyCompare',
      field: 'compare',
    };
  }
  if (!isPlainObject(input.notes)) {
    return {
      ok: false,
      error: 'notes must be an object',
      errorKey: 'userData.invalidField',
      field: 'notes',
    };
  }
  const notes: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.notes)) {
    if (!isValidRepoName(key)) {
      return {
        ok: false,
        error: `Invalid repository name in notes: ${key}`,
        errorKey: 'userData.invalidRepo',
        field: 'notes',
        name: key,
      };
    }
    if (typeof value !== 'string') {
      return {
        ok: false,
        error: `notes.${key} must be a string`,
        errorKey: 'userData.invalidField',
        field: 'notes',
      };
    }
    if (value.length > 10000) {
      return {
        ok: false,
        error: `notes.${key} is too long`,
        errorKey: 'userData.invalidField',
        field: 'notes',
      };
    }
    if (value.length > 0) notes[key] = value;
  }
  if (!isPlainObject(input.actionPlan)) {
    return {
      ok: false,
      error: 'actionPlan must be an object',
      errorKey: 'userData.invalidField',
      field: 'actionPlan',
    };
  }
  const actionPlan: ActionPlanState = {};
  for (const [key, value] of Object.entries(input.actionPlan)) {
    if (!isValidRepoName(key)) {
      return {
        ok: false,
        error: `Invalid repository name in actionPlan: ${key}`,
        errorKey: 'userData.invalidRepo',
        field: 'actionPlan',
        name: key,
      };
    }
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
      return {
        ok: false,
        error: `actionPlan.${key} must be an array of non-empty strings`,
        errorKey: 'userData.invalidField',
        field: 'actionPlan',
      };
    }
    const ids = Array.from(new Set(value as string[]));
    if (ids.length > 0) actionPlan[key.toLowerCase()] = ids;
  }
  return {
    ok: true,
    data: {
      version: USER_DATA_VERSION,
      exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
      favorites: favoritesResult,
      notes,
      compare: compareResult,
      actionPlan,
    },
  };
}

function currentStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStringArrayFrom(storage: StorageLike | null, key: string): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function readNotesFrom(storage: StorageLike | null): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(NOTES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/** Collect current local user data into a portable JSON object. */
export function exportUserData(storage: StorageLike | null = currentStorage()): UserDataExport {
  const actionPlan = loadActionPlan(storage);
  return {
    version: USER_DATA_VERSION,
    exportedAt: new Date().toISOString(),
    favorites: readStringArrayFrom(storage, FAVORITES_KEY),
    notes: readNotesFrom(storage),
    compare: readStringArrayFrom(storage, COMPARE_KEY),
    actionPlan,
  };
}

export function serializeUserData(storage: StorageLike | null = currentStorage()): string {
  return `${JSON.stringify(exportUserData(storage), null, 2)}\n`;
}

/** Parse and validate raw JSON text for import. */
export function parseUserDataImport(raw: string): UserDataValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON', errorKey: 'userData.invalidJson' };
  }
  return validateUserDataPayload(parsed);
}

export function mergeUserData(
  existing: UserDataExport,
  incoming: UserDataExport,
): UserDataExport {
  const favorites = Array.from(new Set([...existing.favorites, ...incoming.favorites]));
  const compare = Array.from(new Set([...existing.compare, ...incoming.compare])).slice(
    0,
    MAX_COMPARE_ITEMS,
  );
  const notes = { ...existing.notes, ...incoming.notes };
  const actionPlan: ActionPlanState = { ...existing.actionPlan };
  for (const [key, ids] of Object.entries(incoming.actionPlan)) {
    actionPlan[key] = Array.from(new Set([...(actionPlan[key] ?? []), ...ids]));
  }
  return {
    version: USER_DATA_VERSION,
    exportedAt: new Date().toISOString(),
    favorites,
    notes,
    compare,
    actionPlan,
  };
}

function notifyUserDataChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(USER_DATA_EVENT));
  } catch {
    // Ignore environments without Event support.
  }
}

export interface UserDataImportResult {
  ok: boolean;
  mode: UserDataImportMode;
  error?: string;
  errorKey?: UserDataValidationError['errorKey'];
  field?: string;
  name?: string;
  rollbackFailed?: boolean;
  data?: UserDataExport;
}

const IMPORT_STORAGE_KEYS = [FAVORITES_KEY, NOTES_KEY, COMPARE_KEY, ACTION_PLAN_KEY] as const;
type ImportStorageKey = (typeof IMPORT_STORAGE_KEYS)[number];

interface ImportStorageSnapshot {
  present: boolean;
  value: string | null;
}

function parseStringArrayRaw(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function parseNotesRaw(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function restoreSnapshotKey(
  storage: StorageLike,
  key: ImportStorageKey,
  snapshot: ImportStorageSnapshot,
): void {
  if (snapshot.present) {
    storage.setItem(key, snapshot.value ?? '');
    return;
  }
  if (typeof storage.removeItem !== 'function') {
    throw new Error(`removeItem unavailable for ${key}`);
  }
  storage.removeItem(key);
}

/**
 * Validate and apply a user data payload (JSON text or parsed object).
 * `merge` unions favorites/compare/action-plan and merges notes (imported wins);
 * `overwrite` replaces all four local stores. Existing values are snapshotted
 * before writing and restored on failure; a rollback failure is reported as a
 * failed import because Web Storage has no cross-key transaction.
 */
export function importUserData(
  payload: string | unknown,
  mode: UserDataImportMode = 'merge',
  storage: StorageLike | null = currentStorage(),
): UserDataImportResult {
  if (mode !== 'merge' && mode !== 'overwrite') {
    return {
      ok: false,
      mode,
      error: 'mode must be merge or overwrite',
      errorKey: 'userData.invalidField',
      field: 'mode',
    };
  }
  const validation =
    typeof payload === 'string' ? parseUserDataImport(payload) : validateUserDataPayload(payload);
  if (!validation.ok) {
    return {
      ok: false,
      mode,
      error: validation.error,
      errorKey: validation.errorKey,
      field: validation.field,
      name: validation.name,
    };
  }
  if (!storage) {
    return { ok: false, mode, error: 'localStorage unavailable', errorKey: 'userData.invalidPayload' };
  }

  let snapshot: Record<ImportStorageKey, ImportStorageSnapshot>;
  try {
    snapshot = {} as Record<ImportStorageKey, ImportStorageSnapshot>;
    for (const key of IMPORT_STORAGE_KEYS) {
      const raw = storage.getItem(key);
      snapshot[key] = { present: raw !== null, value: raw };
    }
  } catch {
    return { ok: false, mode, error: 'localStorage read failed', errorKey: 'userData.invalidPayload' };
  }

  const existing: UserDataExport = {
    version: USER_DATA_VERSION,
    exportedAt: new Date().toISOString(),
    favorites: parseStringArrayRaw(snapshot[FAVORITES_KEY].value),
    notes: parseNotesRaw(snapshot[NOTES_KEY].value),
    compare: parseStringArrayRaw(snapshot[COMPARE_KEY].value),
    actionPlan: parseActionPlan(snapshot[ACTION_PLAN_KEY].value),
  };
  const incoming = validation.data;
  const next = mode === 'overwrite' ? incoming : mergeUserData(existing, incoming);
  const pendingWrites: Array<{ key: ImportStorageKey; value: string }> = [
    { key: FAVORITES_KEY, value: JSON.stringify(next.favorites) },
    { key: NOTES_KEY, value: JSON.stringify(next.notes) },
    { key: COMPARE_KEY, value: JSON.stringify(next.compare.slice(0, MAX_COMPARE_ITEMS)) },
  ];
  const writtenKeys: ImportStorageKey[] = [];
  let failed = false;
  for (const { key, value } of pendingWrites) {
    try {
      storage.setItem(key, value);
    } catch {
      failed = true;
      break;
    }
    writtenKeys.push(key);
  }
  if (!failed) {
    if (saveActionPlan(storage, next.actionPlan)) {
      writtenKeys.push(ACTION_PLAN_KEY);
    } else {
      failed = true;
    }
  }

  if (failed) {
    const rollbackFailedKeys: ImportStorageKey[] = [];
    for (const key of [...writtenKeys].reverse()) {
      try {
        restoreSnapshotKey(storage, key, snapshot[key]);
      } catch {
        rollbackFailedKeys.push(key);
      }
    }
    if (rollbackFailedKeys.length > 0) {
      return {
        ok: false,
        mode,
        error: `localStorage write failed; rollback failed for ${rollbackFailedKeys.join(', ')}`,
        errorKey: 'userData.invalidPayload',
        rollbackFailed: true,
      };
    }
    return {
      ok: false,
      mode,
      error: 'localStorage write failed; rollback restored original data',
      errorKey: 'userData.invalidPayload',
    };
  }

  notifyUserDataChanged();
  return { ok: true, mode, data: next };
}
