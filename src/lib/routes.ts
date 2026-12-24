export type Route = { name: 'home' } | { name: 'repo'; owner: string; repo: string };

export function parseHashRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);
  if (parts[0] === 'repo' && parts.length >= 3) {
    try {
      return {
        name: 'repo',
        owner: decodeURIComponent(parts[1]),
        repo: decodeURIComponent(parts[2]),
      };
    } catch {
      return { name: 'home' };
    }
  }
  return { name: 'home' };
}

export function repoHash(fullName: string): string {
  const [owner, repo] = fullName.split('/');
  return `#/repo/${encodeURIComponent(owner ?? '')}/${encodeURIComponent(repo ?? '')}`;
}
