export interface ResearchStep {
  id: string;
  tool: string;
  label: string;
  /** What Claude wrote before this step, if anything */
  note?: string;
  /** Result summary, once the tool has run */
  summary?: string;
  isError?: boolean;
}

const ICONS: Record<string, string> = {
  search_code: '🔎',
  find_text: '🔤',
  list_files: '📂',
  read_file: '📄',
};

/**
 * What Claude looked at while researching an answer (deep mode). Open while
 * it works; folded into one line once the answer is done.
 */
export default function ResearchSteps({ steps, active }: { steps: ResearchStep[]; active: boolean }) {
  if (!steps.length) return null;
  const list = (
    <ol className="mt-2 space-y-1.5 border-l border-gray-800 pl-3">
      {steps.map((s) => (
        <li key={s.id} className="text-xs">
          {s.note && <p className="text-gray-500 italic mb-1 whitespace-pre-wrap">{s.note}</p>}
          <div className="flex items-baseline gap-2">
            <span aria-hidden>{ICONS[s.tool] ?? '•'}</span>
            <span className={s.isError ? 'text-amber-400/90' : 'text-gray-300'}>{s.label}</span>
            {s.summary === undefined ? (
              <span className="inline-block w-3 h-3 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin self-center" aria-label="Running" />
            ) : (
              <span className="text-gray-500">· {s.summary}</span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );

  const title = `${active ? 'Researching' : 'Researched'} · ${steps.length} step${steps.length === 1 ? '' : 's'}`;
  if (active) {
    return (
      <div className="mb-3" aria-live="polite">
        <div className="text-xs font-medium text-emerald-400/90">{title}…</div>
        {list}
      </div>
    );
  }
  return (
    <details className="mb-3 group">
      <summary className="cursor-pointer select-none text-xs text-gray-500 hover:text-gray-300">{title}</summary>
      {list}
    </details>
  );
}
