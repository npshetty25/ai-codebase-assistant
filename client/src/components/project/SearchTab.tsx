import { useState } from 'react';
import { aiAPI } from '../../services/api';
import { highlightCode } from '../../lib/highlight';
import { errorMessage, type CodeLocation, type EmbedResult, type SearchResult } from '../../types';

interface Props {
  projectId: string;
  embeddedAt?: string;
  embeddedChunks?: number;
  /** Files changed since the last embed */
  outdated: boolean;
  onEmbedded: (embeddedAt: string, chunks: number) => void;
  onOpen: (loc: CodeLocation) => void;
  /** Viewers can search but not (re)build the index. */
  canEdit: boolean;
}

export default function SearchTab({ projectId, embeddedAt, embeddedChunks, outdated, onEmbedded, onOpen, canEdit }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [embedding, setEmbedding] = useState(false);
  const [embedNote, setEmbedNote] = useState('');
  const [error, setError] = useState('');

  const handleEmbed = async (full = false) => {
    setEmbedding(true);
    setError('');
    setEmbedNote('');
    try {
      const res = await aiAPI.embed(projectId, { full });
      const result: EmbedResult = res.data.data;
      onEmbedded(result.embeddedAt, result.totalChunks);
      setEmbedNote(result.message);
    } catch (err) {
      setError(errorMessage(err, 'Embedding failed.'));
    } finally {
      setEmbedding(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError('');
    try {
      const res = await aiAPI.query(projectId, query.trim());
      setResults(res.data.data.results);
    } catch (err) {
      setError(errorMessage(err, 'Search failed.'));
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className={`card ${!embeddedAt ? 'border-yellow-500/20' : outdated ? 'border-amber-500/30' : ''}`}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="text-2xl">{!embeddedAt ? '⚡' : outdated ? '🔄' : '✅'}</div>
          <div className="flex-1">
            <h3 className="text-white font-semibold mb-1">
              {!embeddedAt ? 'Index this project' : outdated ? 'Index outdated' : 'Project indexed'}
            </h3>
            <p className="text-sm text-gray-400">
              {!embeddedAt
                ? 'Generate embeddings to enable semantic search and Ask AI. Large projects can take a few minutes.'
                : outdated
                  ? 'Files changed since the last index, so search and Ask AI may miss the changes. Updating re-embeds only the changed files.'
                  : `${embeddedChunks ?? '?'} code chunks indexed on ${new Date(embeddedAt).toLocaleString()}. Updating re-embeds only files that changed.`}
            </p>
            {embedNote && <p className="text-sm text-emerald-400 mt-2">{embedNote}</p>}
          </div>
          {canEdit ? (
            <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
              <button
                onClick={() => handleEmbed()}
                disabled={embedding}
                className={!embeddedAt || outdated ? 'btn-primary text-sm' : 'btn-secondary text-sm'}
              >
                {embedding ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Indexing…
                  </span>
                ) : embeddedAt ? 'Update index' : '🧠 Generate Embeddings'}
              </button>
              {embeddedAt && !embedding && (
                <button
                  onClick={() => handleEmbed(true)}
                  className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
                  title="Re-embed every file, e.g. if search results look wrong"
                >
                  Rebuild from scratch
                </button>
              )}
            </div>
          ) : (
            <span className="text-xs text-gray-500 max-w-[14rem]">
              {!embeddedAt
                ? 'Ask an editor or the owner to index this project.'
                : outdated
                  ? 'Ask an editor or the owner to update the index.'
                  : ''}
            </span>
          )}
        </div>
      </div>

      <form onSubmit={handleSearch} className="card">
        <h3 className="text-lg font-semibold text-white mb-3">🔍 Semantic Code Search</h3>
        <div className="flex gap-3">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="input-field flex-1"
            placeholder="e.g. function that validates user passwords"
            disabled={!embeddedAt}
          />
          <button type="submit" disabled={searching || !embeddedAt || !query.trim()} className="btn-primary whitespace-nowrap disabled:opacity-40">
            {searching ? 'Searching…' : 'Search'}
          </button>
        </div>
        {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
      </form>

      {results && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
            {results.length} result{results.length === 1 ? '' : 's'}
          </h3>
          {results.map((r, i) => (
            <div key={i} className="card !p-4 hover:border-brand-500/30 transition-colors">
              <div className="flex items-center justify-between gap-3 mb-3">
                <button
                  onClick={() => onOpen({ path: r.path, startLine: r.start_line, endLine: r.end_line })}
                  className="text-sm font-mono text-brand-400 hover:underline truncate"
                  title="Open in file viewer"
                >
                  {r.path}:{r.start_line}-{r.end_line}
                </button>
                <span className="text-xs text-gray-500 bg-surface-700 px-2 py-0.5 rounded-full shrink-0">
                  {(r.score * 100).toFixed(0)}% match
                </span>
              </div>
              <pre className="text-xs font-mono bg-surface-900/60 rounded-lg p-3 overflow-auto max-h-56">
                <code className="hljs !bg-transparent !p-0" dangerouslySetInnerHTML={{ __html: highlightCode(r.content, r.language) }} />
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
