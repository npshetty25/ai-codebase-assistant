import { useEffect, useState } from 'react';
import { projectsAPI } from '../services/api';
import { errorMessage, type FileWithContent } from '../types';

// Recently opened files, so flipping between citations doesn't refetch.
// Keyed by project and path; cleared when a project's files change.
const cache = new Map<string, FileWithContent>();
const MAX_CACHED = 50;
const key = (projectId: string, path: string) => `${projectId}\u0000${path}`;

/** Forget cached files of a project (after a new version or sync). */
export function forgetProjectFiles(projectId: string) {
  for (const k of cache.keys()) if (k.startsWith(`${projectId}\u0000`)) cache.delete(k);
}

/**
 * Load one file of a project (with content). Returns the file once it's
 * loaded for this exact path, so a stale file is never shown for a new path.
 */
export function useProjectFile(projectId: string, path: string | undefined) {
  const [loaded, setLoaded] = useState<{ path: string; file?: FileWithContent; error?: string } | null>(null);
  const cached = path ? cache.get(key(projectId, path)) : undefined;

  useEffect(() => {
    if (!path || cached || loaded?.path === path) return;
    let cancelled = false;
    projectsAPI
      .file(projectId, path)
      .then((res) => {
        const file: FileWithContent = res.data.data.file;
        cache.set(key(projectId, path), file);
        if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
        if (!cancelled) setLoaded({ path, file });
      })
      .catch((err) => !cancelled && setLoaded({ path, error: errorMessage(err, 'Could not load this file.') }));
    return () => {
      cancelled = true;
    };
  }, [projectId, path, cached, loaded?.path]);

  if (!path) return { file: null, error: '', loading: false };
  if (cached) return { file: cached, error: '', loading: false };
  const mine = loaded?.path === path ? loaded : null;
  return { file: mine?.file ?? null, error: mine?.error ?? '', loading: !mine };
}
