import fs from 'fs';
import path from 'path';

/**
 * Resolves a repository-root relative file path safely across both:
 * - Local workspace dev (`services/api` as cwd, `../../<rel>`)
 * - Docker container runtime (`/app` as cwd, `<rel>`, or relative to compiled `__dirname`)
 */
export function resolveRepoFile(relativeFromRepoRoot: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), relativeFromRepoRoot),
    path.resolve(process.cwd(), '..', '..', relativeFromRepoRoot),
    path.resolve(__dirname, '..', '..', '..', '..', relativeFromRepoRoot),
    path.resolve(__dirname, '..', '..', '..', relativeFromRepoRoot),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}
