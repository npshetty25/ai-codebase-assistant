import { useState } from 'react';
import { aiAPI } from '../../services/api';
import { errorMessage, type Analysis } from '../../types';

interface Props {
  projectId: string;
  analysis?: Analysis;
  lastAnalyzed?: string;
  onAnalyzed: (analysis: Analysis) => void;
  /** Analysis is saved on the project, so only editors and the owner can run it. */
  canEdit: boolean;
}

export default function AnalysisTab({ projectId, analysis, lastAnalyzed, onAnalyzed, canEdit }: Props) {
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    setAnalyzing(true);
    setError('');
    try {
      const res = await aiAPI.analyze(projectId);
      onAnalyzed(res.data.data.analysis);
    } catch (err) {
      setError(errorMessage(err, 'Analysis failed.'));
    } finally {
      setAnalyzing(false);
    }
  };

  const runButton = !canEdit ? (
    <span className="text-xs text-gray-500">Only editors and the owner can run the analysis.</span>
  ) : (
    <button onClick={run} disabled={analyzing} className={analysis ? 'btn-secondary text-sm' : 'btn-primary'}>
      {analyzing ? (
        <span className="flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          Analyzing…
        </span>
      ) : analysis ? 'Run again' : '📊 Run Analysis'}
    </button>
  );

  if (!analysis) {
    return (
      <div className="card text-center py-12">
        <div className="text-5xl mb-4 opacity-40">📊</div>
        <h2 className="text-xl font-semibold text-gray-300 mb-2">Analyze your codebase</h2>
        <p className="text-gray-500 mb-6 max-w-md mx-auto">
          Get a breakdown of the project's languages, size and structure.
        </p>
        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3 mb-4 max-w-md mx-auto">
            {error}
          </div>
        )}
        {runButton}
      </div>
    );
  }

  const stats = [
    { label: 'Total Files', value: analysis.total_files, icon: '📄' },
    { label: 'Total Lines', value: analysis.total_lines?.toLocaleString(), icon: '📝' },
    { label: 'Languages', value: Object.keys(analysis.languages || {}).length, icon: '🌐' },
    { label: 'Avg File Size', value: `${analysis.avg_file_size_lines} lines`, icon: '📏' },
  ];

  return (
    <div className="space-y-6">
      <div className="card">
        <div className="flex items-start justify-between gap-4 mb-3">
          <h3 className="text-lg font-semibold text-white">Summary</h3>
          {runButton}
        </div>
        <p className="text-gray-300 leading-relaxed">{analysis.summary}</p>
        {lastAnalyzed && (
          <p className="text-xs text-gray-500 mt-3">Analyzed {new Date(lastAnalyzed).toLocaleString()}</p>
        )}
        {error && <p className="text-sm text-red-400 mt-3">{error}</p>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <div key={stat.label} className="card text-center">
            <div className="text-2xl mb-1">{stat.icon}</div>
            <div className="text-2xl font-bold text-white">{stat.value}</div>
            <div className="text-xs text-gray-500 mt-1">{stat.label}</div>
          </div>
        ))}
      </div>

      {analysis.language_breakdown?.length > 0 && (
        <div className="card">
          <h3 className="text-lg font-semibold text-white mb-4">Language Breakdown</h3>
          <div className="space-y-3">
            {analysis.language_breakdown.map((lang) => (
              <div key={lang.language} className="flex items-center gap-3">
                <span className="text-sm text-gray-300 w-24 truncate">{lang.language}</span>
                <div className="flex-1 bg-surface-700 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-brand-500 to-purple-500 rounded-full transition-all duration-500"
                    style={{ width: `${lang.percentage}%` }}
                  />
                </div>
                <span className="text-xs text-gray-500 w-40 text-right">
                  {lang.file_count} files · {lang.line_count.toLocaleString()} lines ({lang.percentage}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
