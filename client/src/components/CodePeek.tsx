import { useEffect } from 'react';
import FilePane from './FilePane';
import type { CodeLocation } from '../types';

interface Props {
  projectId: string;
  location: CodeLocation;
  onClose: () => void;
  /** Open the same place in the Files tab. */
  onOpenInFiles: (loc: CodeLocation) => void;
}

/**
 * The code behind a citation, shown beside the answer so the reader can
 * check it without leaving the conversation. Esc closes it.
 */
export default function CodePeek({ projectId, location, onClose, onOpenInFiles }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside className="card !p-0 h-full overflow-hidden" aria-label={`Code: ${location.path}`}>
      <FilePane
        projectId={projectId}
        location={location}
        actions={
          <>
            <button
              type="button"
              onClick={() => onOpenInFiles(location)}
              className="text-xs text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-800"
              title="Open in the Files tab"
            >
              Open in Files ↗
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-gray-400 hover:text-white w-7 h-7 rounded hover:bg-gray-800"
              aria-label="Close code panel"
              title="Close (Esc)"
            >
              ✕
            </button>
          </>
        }
      />
    </aside>
  );
}
