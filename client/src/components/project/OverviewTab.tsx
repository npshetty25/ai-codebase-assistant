import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Markdown from '../Markdown';
import CodePeek from '../CodePeek';
import { StreamingCursor } from './AskTab';
import { aiAPI } from '../../services/api';
import { errorMessage, isOverviewOutdated, type CodeLocation, type Project, type ProjectOverview } from '../../types';

interface Props {
  project: Project;
  /** Editors can generate the overview; viewers only read it. */
  canGenerate: boolean;
  onGenerated: (overview: ProjectOverview) => void;
  onOpen: (loc: CodeLocation) => void;
}

const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
};

/**
 * Claude's architecture overview of the project: what it is, its parts (with
 * a diagram), how it works and where to start reading. Generated once by an
 * editor and saved, so everyone else sees it straight away.
 */
export default function OverviewTab({ project, canGenerate, onGenerated, onOpen }: Props) {
  const [draft, setDraft] = useState<string | null>(null); // text being written
  const [error, setError] = useState('');
  const [peek, setPeek] = useState<CodeLocation | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const knownPaths = useMemo(() => new Set(project.files.map((f) => f.path)), [project.files]);
  const generating = draft !== null;
  const overview = project.overview;

  const generate = async () => {
    if (generating) return;
    setError('');
    setDraft('');
    const controller = new AbortController();
    abortRef.current = controller;
    let failure = '';
    try {
      await aiAPI.overviewStream(
        project._id,
        (event) => {
          if (event.type === 'delta') setDraft((d) => (d ?? '') + event.text);
          else if (event.type === 'done') {
            onGenerated({ content: event.answer, model: event.model, generatedAt: event.generatedAt });
          } else if (event.type === 'error') failure = event.message;
        },
        controller.signal
      );
    } catch (err) {
      if (!controller.signal.aborted) failure = errorMessage(err, 'Could not write the overview.');
    } finally {
      abortRef.current = null;
      setDraft(null);
    }
    if (failure) setError(failure);
  };

  const body = generating ? draft : overview?.content;

  if (!body && !generating) {
    return (
      <div className="card text-center py-14">
        <div className="text-5xl mb-4 opacity-40">🗺️</div>
        <h2 className="text-xl font-semibold text-gray-300 mb-2">No overview yet</h2>
        <p className="text-gray-500 mb-6 max-w-lg mx-auto">
          Claude reads the README, manifests, entry points and file tree, then writes a guide to
          the project: what it is, its main parts with a diagram, how they work together and
          where to start reading.
        </p>
        {error && <p className="text-sm text-red-400 mb-4">{error}</p>}
        {canGenerate ? (
          <button onClick={generate} className="btn-primary">✨ Generate overview</button>
        ) : (
          <p className="text-sm text-gray-400">Ask an editor or the project owner to generate it.</p>
        )}
      </div>
    );
  }

  return (
    <div className={`grid gap-4 ${peek ? 'lg:grid-cols-2' : ''}`}>
      <article className="card !p-0 min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-gray-800 text-xs text-gray-500">
          <span>
            {generating ? (
              <span className="text-emerald-400">Claude is reading the project and writing…</span>
            ) : (
              overview && (
                <>
                  Written by Claude {ago(overview.generatedAt)}
                  {isOverviewOutdated(project) && (
                    <span className="ml-2 text-amber-400" title="Files changed after this was written">◐ files changed since</span>
                  )}
                </>
              )
            )}
          </span>
          {canGenerate &&
            (generating ? (
              <button onClick={() => abortRef.current?.abort()} className="btn-secondary !py-1 !px-3 text-xs">
                Stop
              </button>
            ) : (
              <button onClick={generate} className="btn-secondary !py-1 !px-3 text-xs">
                ↻ Regenerate
              </button>
            ))}
        </header>
        {error && (
          <div className="mx-6 mt-4 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-2">{error}</div>
        )}
        <div className="px-6 py-5 max-w-none">
          <Markdown
            knownPaths={knownPaths}
            streaming={generating}
            onCitation={(path, startLine, endLine) => setPeek({ path, startLine, endLine })}
          >
            {body ?? ''}
          </Markdown>
          {generating && <StreamingCursor />}
        </div>
      </article>

      {peek && (
        <div className="fixed inset-0 z-40 bg-black/70 p-3 lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:p-0 lg:sticky lg:top-20 lg:h-[calc(100vh-6rem)] min-h-0">
          <CodePeek projectId={project._id} location={peek} onClose={closePeek} onOpenInFiles={onOpen} />
        </div>
      )}
    </div>
  );
}
