/**
 * Shared canonical filename mapping for per-repository data shards.
 * Used by the sync/summarize scripts and imported by the frontend loader
 * (via src/lib/data.ts) so both sides always agree on case and escaping.
 *
 * Output: `<owner>__<repo>.json` lowercased, with any character outside
 * [a-z0-9._-] escaped as `-<hex codepoint>-`. Segments made only of dots are
 * prefixed with `dot` to prevent `.`/`..` path traversal. Slashes and
 * backslashes are rejected outright.
 */
function safePart(part, label) {
  if (typeof part !== 'string') throw new Error(`Invalid repository ${label}`);
  const trimmed = part.trim();
  if (!trimmed) throw new Error(`Empty repository ${label}`);
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new Error(`Unsafe repository ${label}`);
  }
  let slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, (ch) => `-${ch.codePointAt(0).toString(16)}-`);
  if (/^\.+$/.test(slug)) slug = `dot${slug.length}`;
  return slug;
}

export function repoShardSlug(fullNameOrOwner, maybeRepo) {
  let owner;
  let repo;
  if (maybeRepo === undefined) {
    if (typeof fullNameOrOwner !== 'string') throw new Error('Invalid repository name');
    const parts = fullNameOrOwner.trim().split('/');
    if (parts.length !== 2) throw new Error('Repository name must be owner/repo');
    [owner, repo] = parts;
  } else {
    owner = fullNameOrOwner;
    repo = maybeRepo;
  }
  return `${safePart(owner, 'owner')}__${safePart(repo, 'repo')}`;
}

export function repoShardFilename(fullNameOrOwner, maybeRepo) {
  return `${repoShardSlug(fullNameOrOwner, maybeRepo)}.json`;
}
