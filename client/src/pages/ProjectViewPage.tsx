import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { projectsAPI, aiAPI } from '../services/api';

interface ProjectFile {
  filename: string;
  path: string;
  content: string;
  language: string;
  sizeBytes: number;
}

interface Project {
  _id: string;
  name: string;
  description: string;
  language: string;
  status: string;
  files: ProjectFile[];
  metadata: {
    totalFiles: number;
    totalLines: number;
    lastAnalyzed?: string;
  };
  createdAt: string;
}

export default function ProjectViewPage() {
  const { id } = useParams<{ id: string }>();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'files' | 'analysis' | 'search'>('files');
  const [selectedFile, setSelectedFile] = useState<ProjectFile | null>(null);

  // Analysis state
  const [analysis, setAnalysis] = useState<any>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [embedding, setEmbedding] = useState(false);
  const [embedded, setEmbedded] = useState(false);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (id) fetchProject();
  }, [id]);

  const fetchProject = async () => {
    try {
      const res = await projectsAPI.get(id!);
      setProject(res.data.data.project);
    } catch (err) {
      console.error('Failed to fetch project:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyze = async () => {
    if (!id) return;
    setAnalyzing(true);
    setAnalysisError('');
    try {
      const res = await aiAPI.analyze(id);
      setAnalysis(res.data.data.analysis);
    } catch (err: any) {
      setAnalysisError(err.response?.data?.message || 'Analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleEmbed = async () => {
    if (!id) return;
    setEmbedding(true);
    setSearchError('');
    try {
      await aiAPI.embed(id);
      setEmbedded(true);
    } catch (err: any) {
      setSearchError(err.response?.data?.message || 'Embedding failed.');
    } finally {
      setEmbedding(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !searchQuery.trim()) return;
    setSearching(true);
    setSearchError('');
    try {
      const res = await aiAPI.query(id, searchQuery.trim());
      setSearchResults(res.data.data.results);
    } catch (err: any) {
      setSearchError(err.response?.data?.message || 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="pt-24 px-6 max-w-7xl mx-auto text-center">
        <h1 className="text-2xl font-bold text-white mb-4">Project Not Found</h1>
        <Link to="/dashboard" className="btn-primary">Back to Dashboard</Link>
      </div>
    );
  }

  // Build a simple directory tree from file paths
  const dirTree = new Set<string>();
  project.files.forEach((f) => {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirTree.add(parts.slice(0, i).join('/'));
    }
  });

  return (
    <div className="pt-20 pb-12 px-6 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-gray-500 mb-6">
        <Link to="/dashboard" className="hover:text-brand-400 transition-colors">Projects</Link>
        <span>/</span>
        <span className="text-gray-300">{project.name}</span>
      </div>

      {/* Header */}
      <div className="card mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">{project.name}</h1>
            {project.description && (
              <p className="text-gray-400 mt-1">{project.description}</p>
            )}
            <div className="flex items-center gap-4 mt-3 text-sm text-gray-500">
              <span className="bg-brand-500/20 text-brand-400 px-2.5 py-0.5 rounded-full text-xs font-medium">
                {project.language}
              </span>
              <span>📄 {project.metadata.totalFiles} files</span>
              <span>📝 {project.metadata.totalLines.toLocaleString()} lines</span>
              {project.metadata.lastAnalyzed && (
                <span>🔍 Analyzed {new Date(project.metadata.lastAnalyzed).toLocaleDateString()}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-surface-800/50 p-1 rounded-xl border border-gray-800 w-fit">
        {(['files', 'analysis', 'search'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-all ${
              activeTab === tab
                ? 'bg-brand-600 text-white shadow-lg shadow-brand-600/25'
                : 'text-gray-400 hover:text-gray-200 hover:bg-surface-700/50'
            }`}
          >
            {tab === 'files' ? '📁 Files' : tab === 'analysis' ? '📊 Analysis' : '🔍 Search'}
          </button>
        ))}
      </div>

      {/* Files Tab */}
      {activeTab === 'files' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* File Tree */}
          <div className="card lg:col-span-1 max-h-[70vh] overflow-y-auto">
            <h3 className="text-sm font-semibold text-gray-300 mb-3 uppercase tracking-wider">File Tree</h3>
            <div className="space-y-0.5">
              {project.files.map((file) => (
                <button
                  key={file.path}
                  onClick={() => setSelectedFile(file)}
                  className={`w-full text-left px-3 py-1.5 rounded-lg text-sm font-mono transition-colors truncate ${
                    selectedFile?.path === file.path
                      ? 'bg-brand-600/20 text-brand-400'
                      : 'text-gray-400 hover:bg-surface-700/50 hover:text-gray-200'
                  }`}
                >
                  <span className="opacity-50">{file.path.substring(0, file.path.lastIndexOf('/') + 1)}</span>
                  {file.filename}
                </button>
              ))}
            </div>
          </div>

          {/* File Content */}
          <div className="card lg:col-span-2 max-h-[70vh] overflow-y-auto">
            {selectedFile ? (
              <>
                <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-800">
                  <div>
                    <h3 className="text-sm font-semibold text-white font-mono">{selectedFile.path}</h3>
                    <span className="text-xs text-gray-500">{selectedFile.language} • {(selectedFile.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                </div>
                <pre className="text-sm text-gray-300 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto">
                  {selectedFile.content}
                </pre>
              </>
            ) : (
              <div className="flex items-center justify-center h-64 text-gray-500">
                Select a file to view its content
              </div>
            )}
          </div>
        </div>
      )}

      {/* Analysis Tab */}
      {activeTab === 'analysis' && (
        <div className="space-y-6">
          {!analysis && (
            <div className="card text-center py-12">
              <div className="text-5xl mb-4 opacity-40">📊</div>
              <h2 className="text-xl font-semibold text-gray-300 mb-2">Analyze your codebase</h2>
              <p className="text-gray-500 mb-6 max-w-md mx-auto">
                Get a comprehensive breakdown of your project's structure, languages, and metrics.
              </p>
              {analysisError && (
                <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3 mb-4 max-w-md mx-auto">
                  {analysisError}
                </div>
              )}
              <button onClick={handleAnalyze} disabled={analyzing} className="btn-primary">
                {analyzing ? (
                  <span className="flex items-center gap-2">
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Analyzing...
                  </span>
                ) : (
                  '🤖 Run Analysis'
                )}
              </button>
            </div>
          )}

          {analysis && (
            <>
              {/* Summary */}
              <div className="card">
                <h3 className="text-lg font-semibold text-white mb-3">Summary</h3>
                <p className="text-gray-300 leading-relaxed">{analysis.summary}</p>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'Total Files', value: analysis.total_files, icon: '📄' },
                  { label: 'Total Lines', value: analysis.total_lines?.toLocaleString(), icon: '📝' },
                  { label: 'Languages', value: Object.keys(analysis.languages || {}).length, icon: '🌐' },
                  { label: 'Avg File Size', value: `${analysis.avg_file_size_lines} lines`, icon: '📏' },
                ].map((stat) => (
                  <div key={stat.label} className="card text-center">
                    <div className="text-2xl mb-1">{stat.icon}</div>
                    <div className="text-2xl font-bold text-white">{stat.value}</div>
                    <div className="text-xs text-gray-500 mt-1">{stat.label}</div>
                  </div>
                ))}
              </div>

              {/* Language Breakdown */}
              {analysis.language_breakdown && (
                <div className="card">
                  <h3 className="text-lg font-semibold text-white mb-4">Language Breakdown</h3>
                  <div className="space-y-3">
                    {analysis.language_breakdown.map((lang: any) => (
                      <div key={lang.language} className="flex items-center gap-3">
                        <span className="text-sm text-gray-300 w-24 truncate">{lang.language}</span>
                        <div className="flex-1 bg-surface-700 rounded-full h-2.5 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-brand-500 to-purple-500 rounded-full transition-all duration-500"
                            style={{ width: `${lang.percentage}%` }}
                          />
                        </div>
                        <span className="text-xs text-gray-500 w-16 text-right">
                          {lang.file_count} files ({lang.percentage}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Search Tab */}
      {activeTab === 'search' && (
        <div className="space-y-6">
          {/* Embed first */}
          {!embedded && (
            <div className="card border-yellow-500/20">
              <div className="flex items-start gap-4">
                <div className="text-2xl">⚡</div>
                <div className="flex-1">
                  <h3 className="text-white font-semibold mb-1">Enable Semantic Search</h3>
                  <p className="text-sm text-gray-400 mb-3">
                    Generate embeddings for your codebase to enable natural language search.
                    This only needs to be done once per project.
                  </p>
                  {searchError && (
                    <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3 mb-3">
                      {searchError}
                    </div>
                  )}
                  <button onClick={handleEmbed} disabled={embedding} className="btn-primary text-sm">
                    {embedding ? (
                      <span className="flex items-center gap-2">
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Generating Embeddings...
                      </span>
                    ) : (
                      '🧠 Generate Embeddings'
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Search Form */}
          <form onSubmit={handleSearch} className="card">
            <h3 className="text-lg font-semibold text-white mb-3">🔍 Semantic Code Search</h3>
            <div className="flex gap-3">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input-field flex-1"
                placeholder="e.g., 'function that handles user authentication'..."
              />
              <button type="submit" disabled={searching} className="btn-primary whitespace-nowrap">
                {searching ? 'Searching...' : 'Search'}
              </button>
            </div>
            {searchError && !embedding && (
              <p className="text-sm text-red-400 mt-2">{searchError}</p>
            )}
          </form>

          {/* Search Results */}
          {searchResults.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
                {searchResults.length} Results
              </h3>
              {searchResults.map((result, i) => (
                <div key={i} className="card hover:border-brand-500/20 transition-colors">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-mono text-brand-400">{result.path}</span>
                    <span className="text-xs text-gray-500 bg-surface-700 px-2 py-0.5 rounded-full">
                      Score: {(result.score * 100).toFixed(1)}%
                    </span>
                  </div>
                  <pre className="text-sm text-gray-300 font-mono whitespace-pre-wrap bg-surface-900/50 rounded-lg p-4 overflow-x-auto max-h-48">
                    {result.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
