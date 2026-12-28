/**
 * Safe writing helpers for static SEO alias pages.
 * Pure-ish module with injectable filesystem operations so the case-insensitive
 * filesystem collision guard can be regression-tested on any platform.
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function defaultFileKey(filePath) {
  return path.resolve(filePath);
}

/**
 * Return true when an alias target could overwrite or alias the canonical page.
 * - same resolved path
 * - explicit fileKey equality (used by tests to simulate case-insensitive FS)
 * - alias path already exists alongside the canonical file (on a case-insensitive
 *   filesystem the canonical path is also reachable through the alias spelling)
 * - existing path shares device/inode with the canonical file
 */
export function aliasConflictsWithCanonical(aliasFile, canonicalFile, ops = {}) {
  const fileKey = ops.fileKey ?? defaultFileKey;
  const pathExists = ops.existsSync ?? existsSync;
  const stat = ops.statSync ?? statSync;

  if (fileKey(aliasFile) === fileKey(canonicalFile)) return true;

  if (pathExists(aliasFile)) {
    try {
      const aliasStat = stat(aliasFile, { bigint: true });
      const canonicalStat = stat(canonicalFile, { bigint: true });
      if (
        aliasStat &&
        canonicalStat &&
        aliasStat.dev !== undefined &&
        canonicalStat.dev !== undefined &&
        aliasStat.dev === canonicalStat.dev &&
        aliasStat.ino === canonicalStat.ino
      ) {
        return true;
      }
    } catch {
      return true;
    }
    // Never overwrite a pre-existing target that was not created by this alias pass.
    return true;
  }
  return false;
}

/**
 * Write an alias file only if it cannot touch the canonical file.
 * Returns 'written' or 'skipped'; never overwrites the canonical target.
 */
export function writeAliasSafely(aliasFile, canonicalFile, content, options = {}) {
  const ops = options.ops ?? {};
  if (aliasConflictsWithCanonical(aliasFile, canonicalFile, ops)) return 'skipped';
  const mkdir = options.mkdirSyncImpl ?? mkdirSync;
  const write = options.writeFileSyncImpl ?? writeFileSync;
  mkdir(path.dirname(aliasFile), { recursive: true });
  write(aliasFile, content);
  return 'written';
}
