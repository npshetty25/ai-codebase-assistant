import { useMemo, useState } from 'react';
import { aiAPI } from '../../services/api';
import { errorMessage, type CodeLocation, type CppAnalysis } from '../../types';

interface Props {
  projectId: string;
  onOpen: (loc: CodeLocation) => void;
}

const SEVERITY_STYLE: Record<string, string> = {
  error: 'bg-red-500/15 text-red-400 border-red-500/30',
  warning: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
  info: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
};

const TYPE_LABEL: Record<string, string> = {
  unused_variable: 'Unused variable',
  long_function: 'Long function',
  high_complexity: 'High complexity',
};

export default function QualityTab({ projectId, onOpen }: Props) {
  const [result, setResult] = useState<CppAnalysis | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      const res = await aiAPI.cppAnalyze(projectId);
      setResult(res.data.data.analysis);
    } catch (err) {
      setError(errorMessage(err, 'Static analysis failed.'));
    } finally {
      setRunning(false);
    }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    result?.issues.forEach((i) => (c[i.type] = (c[i.type] ?? 0) + 1));
    return c;
  }, [result]);

  const issues = result?.issues.filter((i) => typeFilter === 'all' || i.type === typeFilter) ?? [];

  const topFiles = useMemo(
    () => [...(result?.metrics ?? [])].sort((a, b) => b.codeLines - a.codeLines).slice(0, 10),
    [result]
  );

  if (!result) {
    return (
      <div className="card text-center py-12">
        <div className="text-5xl mb-4 opacity-40">🧪</div>
        <h2 className="text-xl font-semibold text-gray-300 mb-2">Code quality check</h2>
        <p className="text-gray-500 mb-6 max-w-md mx-auto">
          Runs the fast native analyzer to flag unused variables, long functions and complex files,
          and to count code, comment and blank lines. It uses heuristics, so treat results as hints.
        </p>
        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3 mb-4 max-w-lg mx-auto">
            {error}
          </div>
        )}
        <button onClick={run} disabled={running} className="btn-primary">
          {running ? 'Analyzing…' : '🧪 Run Code Quality Check'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Files checked" value={result.summary.totalFiles} />
        <Stat label="Issues found" value={result.summary.totalIssues} />
        <Stat label="Unused variables" value={counts.unused_variable ?? 0} />
        <Stat label="Long functions" value={counts.long_function ?? 0} />
      </div>

      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-semibold text-white">Issues</h3>
          <div className="flex items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="input-field !py-1.5 !w-auto text-sm"
            >
              <option value="all">All types</option>
              {Object.keys(counts).map((t) => (
                <option key={t} value={t}>{TYPE_LABEL[t] ?? t} ({counts[t]})</option>
              ))}
            </select>
            <button onClick={run} disabled={running} className="btn-secondary text-sm !py-1.5">
              {running ? 'Running…' : 'Run again'}
            </button>
          </div>
        </div>
        {error && <p className="text-sm text-red-400 mb-3">{error}</p>}

        {issues.length === 0 ? (
          <p className="text-sm text-gray-500">No issues found. 🎉</p>
        ) : (
          <div className="divide-y divide-gray-800 max-h-[50vh] overflow-y-auto">
            {issues.map((issue, i) => (
              <div key={i} className="py-3 flex items-start gap-3">
                <span className={`text-[11px] uppercase tracking-wide border rounded px-1.5 py-0.5 shrink-0 ${SEVERITY_STYLE[issue.severity] ?? SEVERITY_STYLE.info}`}>
                  {issue.severity}
                </span>
                <div className="min-w-0">
                  <button
                    onClick={() => onOpen({ path: issue.file, startLine: issue.line, endLine: issue.line })}
                    className="font-mono text-xs text-brand-400 hover:underline"
                  >
                    {issue.file}:{issue.line}
                  </button>
                  <p className="text-sm text-gray-200">{issue.message}</p>
                  <p className="text-xs text-gray-500">{issue.suggestion}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {topFiles.length > 0 && (
        <div className="card overflow-x-auto">
          <h3 className="text-lg font-semibold text-white mb-4">Largest files</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 text-xs uppercase tracking-wider">
                <th className="pb-2 font-medium">File</th>
                <th className="pb-2 font-medium text-right">Code</th>
                <th className="pb-2 font-medium text-right">Comments</th>
                <th className="pb-2 font-medium text-right">Blank</th>
                <th className="pb-2 font-medium text-right">Functions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800">
              {topFiles.map((m) => (
                <tr key={m.filename}>
                  <td className="py-2 pr-4">
                    <button onClick={() => onOpen({ path: m.filename })} className="font-mono text-xs text-gray-300 hover:text-brand-400">
                      {m.filename}
                    </button>
                  </td>
                  <td className="py-2 text-right text-gray-300">{m.codeLines}</td>
                  <td className="py-2 text-right text-gray-400">{m.commentLines}</td>
                  <td className="py-2 text-right text-gray-500">{m.blankLines}</td>
                  <td className="py-2 text-right text-gray-400">{m.functionCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="card text-center !p-4">
      <div className="text-2xl font-bold text-white">{value.toLocaleString()}</div>
      <div className="text-xs text-gray-500 mt-1">{label}</div>
    </div>
  );
}
