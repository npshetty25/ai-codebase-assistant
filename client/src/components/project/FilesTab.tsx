import { useEffect, useState } from 'react';
import FileTree from '../FileTree';
import CodeViewer from '../CodeViewer';
import { projectsAPI } from '../../services/api';
import { errorMessage, type CodeLocation, type FileEntry, type FileWithContent } from '../../types';

interface Props {
  projectId: string;
  files: FileEntry[];
  location: CodeLocation | null;
  onOpen: (loc: CodeLocation) => void;
}

export default function FilesTab({ projectId, files, location, onOpen }: Props) {
  // Result of the last file load, tagged with the path it belongs to
  const [loaded, setLoaded] = useState<{ path: string; file?: FileWithContent; error?: string } | null>(null);

  const path = location?.path;
  const loading = Boolean(path) && loaded?.path !== path;
  const file = loaded?.path === path ? loaded?.file ?? null : null;
  const error = loaded?.path === path ? loaded?.error ?? '' : '';

  useEffect(() => {
    if (!path || loaded?.path === path) return;
    let cancelled = false;
    projectsAPI
      .file(projectId, path)
      .then((res) => !cancelled && setLoaded({ path, file: res.data.data.file }))
      .catch((err) => !cancelled && setLoaded({ path, error: errorMessage(err, 'Could not load this file.') }));
    return () => {
      cancelled = true;
    };
  }, [projectId, path, loaded?.path]);

  const highlight =
    location?.startLine && file?.path === location.path
      ? { start: location.startLine, end: location.endLine ?? location.startLine }
      : undefined;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 h-[72vh]">
      <div className="card !p-4 h-full overflow-hidden">
        <FileTree files={files} selectedPath={path} onSelect={(p) => onOpen({ path: p })} />
      </div>

      <div className="card !p-0 h-full overflow-hidden flex flex-col">
        {!path ? (
          <div className="flex-1 flex items-center justify-center text-gray-500 text-sm">
            Select a file to view its content
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white font-mono truncate">{path}</h3>
                {file && file.path === path && (
                  <span className="text-xs text-gray-500">
                    {file.language} • {(file.sizeBytes / 1024).toFixed(1)} KB
                    {highlight && ` • lines ${highlight.start}–${highlight.end}`}
                  </span>
                )}
              </div>
            </div>
            <div className="flex-1 min-h-0 p-2">
              {loading ? (
                <div className="h-full flex items-center justify-center">
                  <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : error ? (
                <p className="text-sm text-red-400 p-4">{error}</p>
              ) : file && file.path === path ? (
                <CodeViewer code={file.content} language={file.language} highlight={highlight} />
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
