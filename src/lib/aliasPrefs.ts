/**
 * Alias-aware local preference helpers (favorites, notes, compare).
 * A repository's canonical full_name and all of its renamed aliases form one
 * preference group; unknown/unrelated entries are always preserved.
 */
export const NOTE_CONFLICT_SEPARATOR = '\n\n---\n\n';

export interface RepoAliasRef {
  full_name: string;
  aliases?: string[];
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.includes('/') ? trimmed : null;
}

/** All names in a repository alias group (canonical first, case-insensitive dedupe). */
export function repoAliasGroup(repo: string | RepoAliasRef | null | undefined): string[] {
  if (!repo) return [];
  if (typeof repo === 'string') {
    const name = cleanName(repo);
    return name ? [name] : [];
  }
  const canonical = cleanName(repo.full_name);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const candidate of [canonical, ...(Array.isArray(repo.aliases) ? repo.aliases : [])]) {
    const name = cleanName(candidate);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

function groupKeySet(repo: string | RepoAliasRef | null | undefined): Set<string> {
  return new Set(repoAliasGroup(repo).map((name) => name.toLowerCase()));
}

export function isRepoInList(
  list: ReadonlyArray<string>,
  repo: string | RepoAliasRef | null | undefined,
): boolean {
  const keys = groupKeySet(repo);
  if (keys.size === 0) return false;
  return list.some((item) => typeof item === 'string' && keys.has(item.trim().toLowerCase()));
}

export function removeRepoFromList(
  list: ReadonlyArray<string>,
  repo: string | RepoAliasRef | null | undefined,
): string[] {
  const keys = groupKeySet(repo);
  return list.filter((item) => typeof item === 'string' && !keys.has(item.trim().toLowerCase()));
}

/**
 * Toggle one alias group in a name list: removing removes every alias spelling
 * (never adding a canonical duplicate); adding writes only the canonical name.
 */
export function toggleRepoInList(
  list: ReadonlyArray<string>,
  repo: string | RepoAliasRef | null | undefined,
  max = Number.POSITIVE_INFINITY,
): { list: string[]; added: boolean; limitReached: boolean } {
  const group = repoAliasGroup(repo);
  if (group.length === 0) return { list: [...list], added: false, limitReached: false };
  const canonical = group[0];
  const keys = new Set(group.map((name) => name.toLowerCase()));
  const present = list.some((item) => typeof item === 'string' && keys.has(item.trim().toLowerCase()));
  if (present) {
    return { list: removeRepoFromList(list, repo), added: false, limitReached: false };
  }
  const distinctExisting = new Set(
    list.map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : '')).filter(Boolean),
  );
  if (distinctExisting.size >= max) {
    return { list: [...list], added: false, limitReached: true };
  }
  return { list: [...list, canonical], added: true, limitReached: false };
}

export interface NoteEntry {
  key: string;
  value: string;
}

/** Collect non-empty note entries belonging to a canonical+alias group (case-insensitive keys). */
export function collectRepoNoteEntries(
  notes: Record<string, string>,
  repo: string | RepoAliasRef | null | undefined,
): NoteEntry[] {
  const keys = groupKeySet(repo);
  if (keys.size === 0) return [];
  const entries: NoteEntry[] = [];
  for (const [key, value] of Object.entries(notes)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (keys.has(key.trim().toLowerCase())) entries.push({ key, value });
  }
  return entries;
}

/** Resolve one logical note for an alias group; distinct notes are merged, never dropped. */
export function resolveRepoNote(
  notes: Record<string, string>,
  repo: string | RepoAliasRef | null | undefined,
): { value: string; conflict: boolean; entries: NoteEntry[] } {
  const entries = collectRepoNoteEntries(notes, repo);
  const distinct: string[] = [];
  for (const entry of entries) {
    if (!distinct.includes(entry.value)) distinct.push(entry.value);
  }
  if (distinct.length === 0) return { value: '', conflict: false, entries };
  return {
    value: distinct.join(NOTE_CONFLICT_SEPARATOR),
    conflict: distinct.length > 1,
    entries,
  };
}

/** Build a view keyed by canonical full_name with merged alias notes (unknown keys untouched). */
export function buildAliasNoteView(
  notes: Record<string, string>,
  repos: ReadonlyArray<RepoAliasRef>,
): Record<string, string> {
  const view: Record<string, string> = { ...notes };
  for (const repo of repos) {
    const resolved = resolveRepoNote(notes, repo);
    if (resolved.value) view[repo.full_name] = resolved.value;
  }
  return view;
}

/** Write/clear one logical note across its whole alias group, preserving unrelated notes. */
export function setRepoNote(
  notes: Record<string, string>,
  repo: string | RepoAliasRef | null | undefined,
  text: string,
): Record<string, string> {
  const group = repoAliasGroup(repo);
  const keys = new Set(group.map((name) => name.toLowerCase()));
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(notes)) {
    if (keys.has(key.trim().toLowerCase())) continue;
    next[key] = value;
  }
  if (group.length > 0 && text.length > 0) next[group[0]] = text;
  return next;
}

/** Canonicalize and dedupe a list of names through a repository map (unknown names preserved). */
export function canonicalizeRepoNameList(
  list: ReadonlyArray<string>,
  resolve: (name: string) => RepoAliasRef | null | undefined,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    if (!name) continue;
    const repo = resolve(name);
    const target = repo && typeof repo.full_name === 'string' ? repo.full_name : name;
    const key = target.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(target);
  }
  return result;
}
