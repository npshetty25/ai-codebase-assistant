import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { projectsAPI } from '../services/api';
import { canEdit, isIndexOutdated, type Analysis, type CodeLocation, type Project } from '../types';
import FilesTab from '../components/project/FilesTab';
import AskTab from '../components/project/AskTab';
import SearchTab from '../components/project/SearchTab';
import AnalysisTab from '../components/project/AnalysisTab';
import QualityTab from '../components/project/QualityTab';
import TeamTab from '../components/project/TeamTab';
import UpdateCodebase from '../components/project/UpdateCodebase';
import OverviewTab from '../components/project/OverviewTab';
import { PROJECT_TABS as TABS, type ProjectTabId as TabId } from '../lib/projectTabs';

/**
 * The open tab and file live in the URL (?tab=files&file=src/a.ts&lines=10-20)
 * so code locations can be linked to, e.g. from AI answers in the chat.
 */
export default function ProjectViewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [project, setProject] = useState<Project | null>(null);
  // Which project id the current `project` state belongs to
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const loading = loadedId !== id;

  const requestedTab = TABS.find((t) => t.id === params.get('tab'))?.id;
  const filePath = params.get('file');
  const [startLine, endLine] = (params.get('lines') ?? '').split('-').map((n) => Number(n) || undefined);
  const location: CodeLocation | null = filePath ? { path: filePath, startLine, endLine } : null;

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    projectsAPI
      .get(id)
      .then((res) => !cancelled && setProject(res.data.data.project))
      .catch((err) => {
        console.error('Failed to fetch project:', err);
        if (!cancelled) setProject(null);
      })
      .finally(() => !cancelled && setLoadedId(id));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const setTab = useCallback(
    (next: TabId) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set('tab', next);
          return p;
        },
        { replace: true }
      ),
    [setParams]
  );

  // Alt+1… switches tabs (by physical key, so it works on every layout)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = /^Digit([1-9])$/.exec(e.code);
      if (!n || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const next = TABS[Number(n[1]) - 1];
      if (!next) return;
      e.preventDefault();
      setTab(next.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setTab]);

  const openLocation = useCallback(
    (loc: CodeLocation) => {
      const p = new URLSearchParams();
      p.set('tab', 'files');
      p.set('file', loc.path);
      if (loc.startLine) p.set('lines', `${loc.startLine}-${loc.endLine ?? loc.startLine}`);
      setParams(p);
    },
    [setParams]
  );

  const patchProject = (patch: (p: Project) => Project) =>
    setProject((prev) => (prev ? patch(prev) : prev));

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!project || !id) {
    return (
      <div className="pt-24 px-6 max-w-7xl mx-auto text-center">
        <h1 className="text-2xl font-bold text-white mb-4">Project Not Found</h1>
        <Link to="/dashboard" className="btn-primary">Back to Dashboard</Link>
      </div>
    );
  }

  // Without ?tab=, open the overview if there is one, else the files
  const tab: TabId = requestedTab ?? (project.overview ? 'overview' : 'files');
  const embedded = Boolean(project.metadata.embeddedAt);
  const outdated = isIndexOutdated(project.metadata);
  const role = project.role ?? 'owner';
  const editor = canEdit(role);

  return (
    <div className="pt-20 pb-12 px-6 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-gray-500 mb-4">
        <Link to="/dashboard" className="hover:text-brand-400 transition-colors">Projects</Link>
        <span>/</span>
        <span className="text-gray-300">{project.name}</span>
      </div>

      {/* Header */}
      <div className="card mb-6 !py-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-white truncate">{project.name}</h1>
            {project.description && <p className="text-gray-400 mt-1">{project.description}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-sm text-gray-500">
              <span className="bg-brand-500/20 text-brand-400 px-2.5 py-0.5 rounded-full text-xs font-medium">
                {project.language}
              </span>
              <span>📄 {project.metadata.totalFiles} files</span>
              <span>📝 {project.metadata.totalLines.toLocaleString()} lines</span>
              {project.repoUrl?.startsWith('https://github.com/') && (
                <a
                  href={project.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs hover:text-brand-400 transition-colors"
                  title="Imported from GitHub"
                >
                  🐙 {project.repoUrl.replace('https://github.com/', '')}
                  {project.repoRef ? `@${project.repoRef}` : ''}
                </a>
              )}
              {outdated ? (
                <span className="text-amber-400" title="Files changed since the last index. Update it on the Search tab.">
                  ◐ Index outdated
                </span>
              ) : (
                <span className={embedded ? 'text-emerald-400' : 'text-yellow-500'}>
                  {embedded ? '● Indexed for AI' : '○ Not indexed yet'}
                </span>
              )}
              {role !== 'owner' && (
                <span className="bg-emerald-500/15 text-emerald-400 px-2.5 py-0.5 rounded-full text-xs" title="Your role in this shared project">
                  you're a {role}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col md:flex-row md:items-start gap-2 shrink-0">
            {editor && <UpdateCodebase project={project} onUpdated={setProject} />}
            <Link to={`/project/${id}/chat`} className="btn-secondary text-sm text-center whitespace-nowrap">
              💬 Team Chat
            </Link>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 mb-6 bg-surface-800/50 p-1 rounded-xl border border-gray-800 w-fit">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            title={`${t.title} (Alt+${TABS.indexOf(t) + 1})`}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              tab === t.id
                ? 'bg-brand-600 text-white shadow-lg shadow-brand-600/25'
                : 'text-gray-400 hover:text-gray-200 hover:bg-surface-700/50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <OverviewTab
          project={project}
          canGenerate={editor}
          onGenerated={(overview) => patchProject((p) => ({ ...p, overview }))}
          onOpen={openLocation}
        />
      )}
      {tab === 'files' && (
        <FilesTab projectId={id} files={project.files} location={location} onOpen={openLocation} />
      )}
      {tab === 'ask' && (
        <AskTab
          projectId={id}
          embedded={embedded}
          files={project.files}
          onEmbedNeeded={editor ? () => setTab('search') : undefined}
          onOpen={openLocation}
        />
      )}
      {tab === 'search' && (
        <SearchTab
          projectId={id}
          embeddedAt={project.metadata.embeddedAt}
          embeddedChunks={project.metadata.embeddedChunks}
          outdated={outdated}
          onEmbedded={(embeddedAt, chunks) =>
            patchProject((p) => ({
              ...p,
              metadata: { ...p.metadata, embeddedAt, embeddedChunks: chunks },
            }))
          }
          onOpen={openLocation}
          canEdit={editor}
        />
      )}
      {tab === 'analysis' && (
        <AnalysisTab
          projectId={id}
          canEdit={editor}
          analysis={project.analysis}
          lastAnalyzed={project.metadata.lastAnalyzed}
          onAnalyzed={(analysis: Analysis) =>
            patchProject((p) => ({
              ...p,
              analysis,
              metadata: { ...p.metadata, lastAnalyzed: new Date().toISOString() },
            }))
          }
        />
      )}
      {tab === 'quality' && <QualityTab projectId={id} onOpen={openLocation} />}
      {tab === 'team' && (
        <TeamTab
          key={role}
          projectId={id}
          role={role}
          onLeft={() => navigate('/dashboard')}
          onTransferred={() => projectsAPI.get(id).then((res) => setProject(res.data.data.project))}
        />
      )}
    </div>
  );
}
