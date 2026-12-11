import { useEffect, useRef, useState } from 'react';
import Markdown from '../Markdown';
import { aiAPI } from '../../services/api';
import { errorMessage, type AskSource, type CodeLocation } from '../../types';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  sources?: AskSource[];
}

interface Props {
  projectId: string;
  embedded: boolean;
  onEmbedNeeded: () => void;
  onOpen: (loc: CodeLocation) => void;
}

const SUGGESTIONS = [
  'Give me an overview of how this project is structured.',
  'Where is authentication handled?',
  'What are the main entry points?',
  'Are there any obvious bugs or security issues?',
];

export default function AskTab({ projectId, embedded, onEmbedNeeded, onOpen }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, asking]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || asking) return;
    setError('');
    setInput('');
    const history = turns.map(({ role, content }) => ({ role, content }));
    setTurns((prev) => [...prev, { role: 'user', content: q }]);
    setAsking(true);
    try {
      const res = await aiAPI.question(projectId, q, history);
      const { answer, sources } = res.data.data;
      setTurns((prev) => [...prev, { role: 'assistant', content: answer, sources }]);
    } catch (err) {
      setError(errorMessage(err, 'Could not get an answer.'));
      setTurns((prev) => prev.slice(0, -1)); // drop the unanswered question
      setInput(q);
    } finally {
      setAsking(false);
    }
  };

  if (!embedded) {
    return (
      <div className="card text-center py-12">
        <div className="text-5xl mb-4 opacity-40">🧠</div>
        <h2 className="text-xl font-semibold text-gray-300 mb-2">Index this project first</h2>
        <p className="text-gray-500 mb-6 max-w-md mx-auto">
          Claude answers using the most relevant parts of your code. Generate embeddings once so
          it can find them.
        </p>
        <button onClick={onEmbedNeeded} className="btn-primary">Go to Search to index</button>
      </div>
    );
  }

  return (
    <div className="card !p-0 flex flex-col h-[72vh]">
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {turns.length === 0 && (
          <div className="text-center pt-8">
            <div className="text-4xl mb-3 opacity-40">💬</div>
            <h2 className="text-lg font-semibold text-gray-300 mb-1">Ask Claude about this codebase</h2>
            <p className="text-sm text-gray-500 mb-6">Answers cite the files and lines they're based on. Click a citation to open it.</p>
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
          ) : (
            <div key={i} className="flex gap-3">
              <div className="w-7 h-7 shrink-0 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-xs">🤖</div>
              <div className="min-w-0 flex-1">
                <Markdown onCitation={(path, startLine, endLine) => onOpen({ path, startLine, endLine })}>
                  {turn.content}
                </Markdown>
                {turn.sources && turn.sources.length > 0 && (
                  <SourceList sources={turn.sources} onOpen={onOpen} />
                )}
              </div>
            </div>
          )
        )}

        {asking && (
          <div className="flex items-center gap-3 text-sm text-gray-400">
            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center text-xs">🤖</div>
            <span className="flex gap-1">
              <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce" />
              <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:150ms]" />
              <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce [animation-delay:300ms]" />
            </span>
            Reading the code…
          </div>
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
        {turns.length > 0 && (
          <button type="button" onClick={() => setTurns([])} className="btn-secondary !px-3" disabled={asking}>
            Clear
          </button>
        )}
        <button type="submit" disabled={!input.trim() || asking} className="btn-primary disabled:opacity-40">
          Ask
        </button>
      </form>
    </div>
  );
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
