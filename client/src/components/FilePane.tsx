import type { ReactNode } from 'react';
import CodeViewer from './CodeViewer';
import { useProjectFile } from '../hooks/useProjectFile';
import type { CodeLocation } from '../types';

interface Props {
  projectId: string;
  location: CodeLocation;
  /** Buttons shown at the right of the header. */
  actions?: ReactNode;
}

/** One project file: a header with its path and details, and the code. */
export default function FilePane({ projectId, location, actions }: Props) {
  const { file, error, loading } = useProjectFile(projectId, location.path);
  const highlight =
    location.startLine && file
      ? { start: location.startLine, end: location.endLine ?? location.startLine }
      : undefined;

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-800">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white font-mono truncate" title={location.path}>
            {location.path}
          </h3>
          {file && (
            <span className="text-xs text-gray-500">
              {file.language} • {(file.sizeBytes / 1024).toFixed(1)} KB
              {highlight && ` • lines ${highlight.start}–${highlight.end}`}
            </span>
          )}
        </div>
        {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
      </div>
      <div className="flex-1 min-h-0 p-2">
        {loading ? (
          <div className="h-full flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : error ? (
          <p className="text-sm text-red-400 p-4">{error}</p>
        ) : file ? (
          <CodeViewer code={file.content} language={file.language} highlight={highlight} />
        ) : null}
      </div>
    </div>
  );
}
