export type Route =
  | { name: 'home' }
  | { name: 'repo'; owner: string; repo: string }
  | { name: 'compare'; repos: string[] }
  | { name: 'dev'; username: string | null };

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Parse the `repos=a/b,c/d` query into unique, shape-valid full names. */
export function parseCompareRepos(raw: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const chunk of raw.split(',')) {
    const decoded = safeDecode(chunk.trim());
    if (!decoded) continue;
    const parts = decoded.split('/');
    if (parts.length !== 2) continue;
    const [owner, repo] = parts.map((part) => part.trim());
    if (!owner || !repo) continue;
    const fullName = `${owner}/${repo}`;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(fullName);
  }
  return result;
}

export function parseHashRoute(hash: string): Route {
  const withoutHash = hash.replace(/^#/, '');
  const [pathPart, queryPart = ''] = withoutHash.split('?');
  const parts = pathPart.split('/').filter(Boolean).map((part) => safeDecode(part) ?? part);

  if (parts[0] === 'compare') {
    const params = new URLSearchParams(queryPart);
    return { name: 'compare', repos: parseCompareRepos(params.get('repos') ?? '') };
  }
  if (parts[0] === 'dev') {
    const username = parts[1]?.trim() || null;
    return { name: 'dev', username };
  }
  if (parts[0] === 'repo' && parts.length >= 3 && parts[1] && parts[2]) {
    return {
      name: 'repo',
      owner: parts[1],
      repo: parts[2],
    };
  }
  return { name: 'home' };
}

export function repoHash(fullName: string): string {
  const [owner, repo] = fullName.split('/');
  return `#/repo/${encodeURIComponent(owner ?? '')}/${encodeURIComponent(repo ?? '')}`;
}

function encodeFullName(fullName: string): string {
  return fullName
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function compareHash(fullNames: string[]): string {
  return `#/compare?repos=${fullNames.map(encodeFullName).join(',')}`;
}

export function devHash(username?: string | null): string {
  const trimmed = username?.trim();
  if (!trimmed) return '#/dev';
  return `#/dev/${encodeURIComponent(trimmed)}`;
}
