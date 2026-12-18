import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Markdown from '../Markdown';
import CodePeek from '../CodePeek';
import ResearchSteps, { type ResearchStep } from './ResearchSteps';
import { aiAPI } from '../../services/api';
import { errorMessage, type AskSource, type CodeLocation, type FileEntry } from '../../types';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  sources?: AskSource[];
  /** Deep mode: the tool calls the AI made while researching */
  steps?: ResearchStep[];
  /** True while the AI is still writing this answer. */
  streaming?: boolean;
}

const DEEP_KEY = 'aica:ask-deep';

/** Replace the last turn (the answer being streamed). */
const updateLast = (turns: Turn[], fn: (t: Turn) => Turn) =>
  turns.length ? [...turns.slice(0, -1), fn(turns[turns.length - 1])] : turns;

interface Props {
  projectId: string;
  embedded: boolean;
  /** The project's files: paths named in answers become clickable */
  files?: FileEntry[];
  /** Opens the Search tab to index. Omitted for viewers, who can't index. */
  onEmbedNeeded?: () => void;
  onOpen: (loc: CodeLocation) => void;
}

const SUGGESTIONS = [
  'Give me an overview of how this project is structured.',
  'Where is authentication handled?',
  'What are the main entry points?',
  'Are there any obvious bugs or security issues?',
];

export default function AskTab({ projectId, embedded, files, onEmbedNeeded, onOpen }: Props) {
  const knownPaths = useMemo(() => new Set((files ?? []).map((f) => f.path)), [files]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  // Quick by default: a deep answer makes several AI requests, which free plans limit
  const [deep, setDeep] = useState(() => localStorage.getItem(DEEP_KEY) === 'on');
  const toggleDeep = () =>
    setDeep((d) => {
      localStorage.setItem(DEEP_KEY, d ? 'off' : 'on');
      return !d;
    });
  // The citation open beside the answers, if any
  const [peek, setPeek] = useState<CodeLocation | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Stop streaming if the tab is closed mid-answer
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, asking]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || asking) return;
    setError('');
    setInput('');
    const history = turns.map(({ role, content }) => ({ role, content }));
    setTurns((prev) => [
      ...prev,
      { role: 'user', content: q },
      { role: 'assistant', content: '', streaming: true },
    ]);
    setAsking(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let received = false;
    let failure = '';

    try {
      await aiAPI.questionStream(
        projectId,
        q,
        history,
        (event) => {
          if (event.type === 'sources') {
            setTurns((prev) => updateLast(prev, (t) => ({ ...t, sources: event.sources })));
          } else if (event.type === 'delta') {
            received = true;
            setTurns((prev) => updateLast(prev, (t) => ({ ...t, content: t.content + event.text })));
          } else if (event.type === 'step') {
            // Text so far was narration before a tool call: it moves into the step
            setTurns((prev) =>
              updateLast(prev, (t) => ({
                ...t,
                content: '',
                steps: [...(t.steps ?? []), { id: event.id, tool: event.tool, label: event.label, note: event.note || undefined }],
              }))
            );
          } else if (event.type === 'step_done') {
            setTurns((prev) =>
              updateLast(prev, (t) => ({
                ...t,
                steps: (t.steps ?? []).map((s) =>
                  s.id === event.id ? { ...s, summary: event.summary, isError: event.is_error } : s
                ),
              }))
            );
          } else if (event.type === 'reset') {
            setTurns((prev) => updateLast(prev, (t) => ({ ...t, content: '' })));
          } else if (event.type === 'done') {
            // The final answer wins (on a refusal it replaces the partial text)
            setTurns((prev) => updateLast(prev, (t) => ({ ...t, content: event.answer, streaming: false })));
          } else if (event.type === 'error') {
            failure = event.message;
          }
        },
        controller.signal,
        { agent: deep }
      );
    } catch (err) {
      if (!controller.signal.aborted) failure = errorMessage(err, 'Could not get an answer.');
    } finally {
      abortRef.current = null;
      setAsking(false);
    }

    if (failure && !received) {
      // Nothing useful arrived: drop the question so it can be asked again
      setError(failure);
      setTurns((prev) => prev.slice(0, -2));
      setInput(q);
    } else if (failure) {
      setError(failure);
      setTurns((prev) =>
        updateLast(prev, (t) => ({ ...t, streaming: false, content: `${t.content}\n\n_(Answer interrupted.)_` }))
      );
    } else if (controller.signal.aborted) {
      setTurns((prev) =>
        updateLast(prev, (t) => ({ ...t, streaming: false, content: t.content || '_(Stopped before answering.)_' }))
      );
    } else {
      setTurns((prev) => updateLast(prev, (t) => (t.streaming ? { ...t, streaming: false } : t)));
    }
  };

  const stop = () => abortRef.current?.abort();

  if (!embedded) {
    return (
      <div className="card text-center py-12">
        <div className="text-5xl mb-4 opacity-40">🧠</div>
        <h2 className="text-xl font-semibold text-gray-300 mb-2">Index this project first</h2>
        <p className="text-gray-500 mb-6 max-w-md mx-auto">
          The AI answers using the most relevant parts of your code. Generate embeddings once so
          it can find them.
        </p>
        {onEmbedNeeded ? (
          <button onClick={onEmbedNeeded} className="btn-primary">Go to Search to index</button>
        ) : (
          <p className="text-sm text-gray-400">Ask an editor or the project owner to index it.</p>
        )}
      </div>
    );
  }

  return (
    <div className={`grid gap-4 h-[72vh] ${peek ? 'lg:grid-cols-2' : ''}`}>
    <div className="card !p-0 flex flex-col h-full min-h-0">
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {turns.length === 0 && (
          <div className="text-center pt-8">
            <div className="text-4xl mb-3 opacity-40">💬</div>
            <h2 className="text-lg font-semibold text-gray-300 mb-1">Ask AI about this codebase</h2>
            <p className="text-sm text-gray-500 mb-6">Answers cite the files and lines they're based on. Click a citation to see the code beside the answer.</p>
            <div className="flex flex-wrap justify-center gap-2 max-w-2xl mx-auto">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => ask(s)} className="text-sm text-gray-300 bg-surface-700/60 hover:bg-surface-700 border border-gray-700 rounded-full px-3 py-1.5 transition-colors">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, i) =>
          turn.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <div className="max-w-[75%] bg-brand-600 text-white rounded-2xl rounded-br-md px-4 py-2.5 text-sm whitespace-pre-wrap">
                {turn.content}
              </div>
            </div>
          ) : turn.streaming && !turn.content && !turn.steps?.length ? (
            <div key={i} className="flex items-center gap-3 text-sm text-gray-400">
              <div className="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-xs">🤖</div>
              <span className="flex gap-1">
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce" />
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:300ms]" />
              </span>
              {deep ? 'Planning how to research this…' : 'Reading the code…'}
            </div>
          ) : (
            <div key={i} className="flex gap-3">
              <div className="w-7 h-7 shrink-0 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-xs">🤖</div>
              <div className="min-w-0 flex-1">
                <ResearchSteps steps={turn.steps ?? []} active={Boolean(turn.streaming)} />
                <Markdown
                  knownPaths={knownPaths}
                  streaming={turn.streaming}
                  onCitation={(path, startLine, endLine) => setPeek({ path, startLine, endLine })}
                >
                  {turn.content}
                </Markdown>
                {turn.streaming && turn.content && <StreamingCursor />}
                {!turn.streaming && turn.sources && turn.sources.length > 0 && (
                  <SourceList sources={turn.sources} onOpen={setPeek} />
                )}
              </div>
            </div>
          )
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="mx-6 mb-2 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-2">
          {error}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="flex items-end gap-3 px-6 py-4 border-t border-gray-800"
      >
        <button
          type="button"
          onClick={toggleDeep}
          disabled={asking}
          aria-pressed={deep}
          title={
            deep
              ? 'Deep research: the AI searches and reads the code over several steps before answering (slower, more thorough). Click for quick answers.'
              : 'Quick answer: one search, then the answer. Click for deep research.'
          }
          className={`shrink-0 self-stretch flex flex-col items-center justify-center px-3 rounded-lg border text-xs transition-colors disabled:opacity-50 ${
            deep
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-gray-700 text-gray-400 hover:text-gray-200'
          }`}
        >
          <span aria-hidden>{deep ? '🔬' : '⚡'}</span>
          {deep ? 'Deep' : 'Quick'}
        </button>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              ask(input);
            }
          }}
          rows={2}
          placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
          className="input-field resize-none flex-1"
          disabled={asking}
        />
        {turns.length > 0 && !asking && (
          <button type="button" onClick={() => setTurns([])} className="btn-secondary !px-3">
            Clear
          </button>
        )}
        {asking ? (
          <button type="button" onClick={stop} className="btn-secondary">
            Stop
          </button>
        ) : (
          <button type="submit" disabled={!input.trim()} className="btn-primary disabled:opacity-40">
            Ask
          </button>
        )}
      </form>
    </div>

    {peek && (
      // Beside the answers on wide screens; over them on narrow ones
      <div className="fixed inset-0 z-40 bg-black/70 p-3 lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:p-0 min-h-0">
        <CodePeek projectId={projectId} location={peek} onClose={closePeek} onOpenInFiles={onOpen} />
      </div>
    )}
    </div>
  );
}

/** Blinking caret shown under an answer that's still being written. */
export function StreamingCursor() {
  return <span className="inline-block w-2 h-4 align-middle bg-emerald-400/80 animate-pulse rounded-sm" aria-label="Writing…" />;
}

export function SourceList({
  sources,
  onOpen,
}: {
  sources: { path: string; start_line?: number; end_line?: number; startLine?: number; endLine?: number }[];
  onOpen: (loc: CodeLocation) => void;
}) {
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer text-gray-500 hover:text-gray-300 select-none">
        {sources.length} code excerpt{sources.length === 1 ? '' : 's'} used
      </summary>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {sources.map((s, i) => {
          const start = s.start_line ?? s.startLine;
          const end = s.end_line ?? s.endLine;
          return (
            <button
              key={i}
              onClick={() => onOpen({ path: s.path, startLine: start, endLine: end })}
              className="font-mono bg-surface-700/70 hover:bg-surface-700 text-gray-300 rounded px-2 py-1 transition-colors"
            >
              {s.path}:{start}-{end}
            </button>
          );
        })}
      </div>
    </details>
  );
}
