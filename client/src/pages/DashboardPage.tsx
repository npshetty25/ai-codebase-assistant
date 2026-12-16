import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { invitesAPI, projectsAPI, uploadAPI } from '../services/api';
import { daysUntil, errorMessage, type MyInvite, type ProjectRole } from '../types';

interface Project {
  _id: string;
  name: string;
  description: string;
  language: string;
  status: string;
  role?: ProjectRole;
  metadata: {
    totalFiles: number;
    totalLines: number;
    lastAnalyzed?: string;
  };
  createdAt: string;
}

export default function DashboardPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [invites, setInvites] = useState<MyInvite[]>([]);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [source, setSource] = useState<'zip' | 'github'>('zip');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchProjects();
    invitesAPI
      .mine()
      .then((res) => setInvites(res.data.data.invites))
      .catch((err) => console.error('Failed to fetch invites:', err));
  }, []);

  const respond = async (invite: MyInvite, accept: boolean) => {
    setInviteBusy(invite.id);
    setInviteError('');
    try {
      if (accept) {
        await invitesAPI.accept(invite.id);
        fetchProjects();
      } else {
        await invitesAPI.decline(invite.id);
      }
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (err) {
      setInviteError(errorMessage(err, 'Could not respond to the invite.'));
    } finally {
      setInviteBusy(null);
    }
  };

  const fetchProjects = async () => {
    try {
      const res = await projectsAPI.list();
      setProjects(res.data.data.projects);
    } catch (err) {
      console.error('Failed to fetch projects:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');

    if (source === 'github') {
      if (!repoUrl.trim()) {
        setUploadError('Please enter a GitHub repository link.');
        return;
      }
      setUploading(true);
      try {
        await uploadAPI.github({
          repoUrl: repoUrl.trim(),
          branch: branch.trim() || undefined,
          name: uploadName.trim() || undefined,
          description: uploadDesc.trim() || undefined,
        });
        setShowUpload(false);
        setRepoUrl('');
        setBranch('');
        setUploadName('');
        setUploadDesc('');
        fetchProjects();
      } catch (err) {
        setUploadError(errorMessage(err, 'Import failed.'));
      } finally {
        setUploading(false);
      }
      return;
    }

    const file = fileRef.current?.files?.[0];
    if (!file) {
      setUploadError('Please select a .zip file.');
      return;
    }
    if (!uploadName.trim()) {
      setUploadError('Project name is required.');
      return;
    }

    setUploading(true);

    try {
      const formData = new FormData();
      formData.append('codebase', file);
      formData.append('name', uploadName.trim());
      formData.append('description', uploadDesc.trim());

      await uploadAPI.codebase(formData);
      setShowUpload(false);
      setUploadName('');
      setUploadDesc('');
      if (fileRef.current) fileRef.current.value = '';
      fetchProjects();
    } catch (err) {
      setUploadError(errorMessage(err, 'Upload failed.'));
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this project?')) return;
    try {
      await projectsAPI.delete(id);
      setProjects(projects.filter((p) => p._id !== id));
    } catch (err) {
      console.error('Delete failed:', err);
    }
  };

  const langColors: Record<string, string> = {
    javascript: 'bg-yellow-500/20 text-yellow-400',
    typescript: 'bg-blue-500/20 text-blue-400',
    python: 'bg-green-500/20 text-green-400',
    java: 'bg-orange-500/20 text-orange-400',
    go: 'bg-cyan-500/20 text-cyan-400',
    rust: 'bg-red-500/20 text-red-400',
    ruby: 'bg-rose-500/20 text-rose-400',
    default: 'bg-gray-500/20 text-gray-400',
  };

  return (
    <div className="pt-24 pb-12 px-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold text-white">Projects</h1>
          <p className="text-gray-400 mt-1">Your codebases and the ones shared with you</p>
        </div>
        <button onClick={() => setShowUpload(!showUpload)} className="btn-primary">
          + Add Codebase
        </button>
      </div>

      {/* Pending invites */}
      {invites.length > 0 && (
        <div className="card mb-8 border-emerald-500/30">
          <h2 className="text-lg font-semibold text-white mb-1">Invitations</h2>
          <p className="text-sm text-gray-400 mb-4">You've been invited to these projects.</p>
          {inviteError && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-2 mb-3">
              {inviteError}
            </div>
          )}
          <ul className="divide-y divide-gray-800">
            {invites.map((invite) => (
              <li key={invite.id} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-gray-200 truncate">{invite.project.name}</div>
                  <div className="text-xs text-gray-500">
                    {invite.invitedBy} invited you as <span className="text-gray-300">{invite.role}</span> · expires {daysUntil(invite.expiresAt)}
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    onClick={() => respond(invite, true)}
                    disabled={inviteBusy === invite.id}
                    className="btn-primary text-sm !py-1.5 disabled:opacity-40"
                  >
                    Accept
                  </button>
                  <button
                    onClick={() => respond(invite, false)}
                    disabled={inviteBusy === invite.id}
                    className="btn-secondary text-sm !py-1.5 disabled:opacity-40"
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Upload Form */}
      {showUpload && (
        <div className="card mb-8 border-brand-500/30">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-lg font-semibold text-white">Add a Codebase</h2>
            <div className="flex gap-1 bg-surface-800/60 p-1 rounded-lg border border-gray-800 text-sm" role="tablist">
              {(['zip', 'github'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={source === s}
                  onClick={() => {
                    setSource(s);
                    setUploadError('');
                  }}
                  className={`px-3 py-1.5 rounded-md transition-colors ${
                    source === s ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {s === 'zip' ? '📦 Zip file' : '🐙 GitHub repo'}
                </button>
              ))}
            </div>
          </div>
          <form onSubmit={handleUpload} className="space-y-4">
            {uploadError && (
              <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3">
                {uploadError}
              </div>
            )}
            {source === 'github' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="label">Public GitHub repository *</label>
                  <input
                    type="text"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    className="input-field font-mono text-sm"
                    placeholder="https://github.com/owner/repo"
                    required
                  />
                </div>
                <div>
                  <label className="label">Branch or tag</label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="input-field font-mono text-sm"
                    placeholder="default branch"
                  />
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label">Project Name {source === 'zip' ? '*' : ''}</label>
                <input
                  type="text"
                  value={uploadName}
                  onChange={(e) => setUploadName(e.target.value)}
                  className="input-field"
                  placeholder={source === 'zip' ? 'My Awesome Project' : 'Defaults to the repo name'}
                  required={source === 'zip'}
                />
              </div>
              <div>
                <label className="label">Description</label>
                <input
                  type="text"
                  value={uploadDesc}
                  onChange={(e) => setUploadDesc(e.target.value)}
                  className="input-field"
                  placeholder={source === 'zip' ? 'Brief description...' : "Defaults to the repo's description"}
                />
              </div>
            </div>
            {source === 'zip' ? (
              <div>
                <label className="label">Zip File * (max 50MB)</label>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".zip"
                  className="block w-full text-sm text-gray-400 file:mr-4 file:py-2.5 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-brand-600 file:text-white hover:file:bg-brand-500 file:cursor-pointer file:transition-colors"
                />
              </div>
            ) : (
              <p className="text-xs text-gray-500">
                The repository is downloaded as a zip (max 50 MB) and imported like an upload: build folders,
                dependencies and <code>.env</code> files are skipped.
              </p>
            )}
            <div className="flex gap-3">
              <button type="submit" disabled={uploading} className="btn-primary flex items-center gap-2">
                {uploading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {source === 'zip' ? 'Uploading...' : 'Importing...'}
                  </>
                ) : source === 'zip' ? (
                  'Upload & Extract'
                ) : (
                  'Import Repository'
                )}
              </button>
              <button type="button" onClick={() => setShowUpload(false)} className="btn-secondary">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Project Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : projects.length === 0 ? (
        <div className="text-center py-20">
          <div className="text-6xl mb-4 opacity-40">📂</div>
          <h2 className="text-xl font-semibold text-gray-300 mb-2">No projects yet</h2>
          <p className="text-gray-500 mb-6">Upload a zip or import a GitHub repo to get started</p>
          <button onClick={() => setShowUpload(true)} className="btn-primary">
            + Add Your First Codebase
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((project) => (
            <Link
              key={project._id}
              to={`/project/${project._id}`}
              className="card group hover:border-brand-500/30 transition-all duration-300 hover:shadow-lg hover:shadow-brand-500/5"
            >
              <div className="flex items-start justify-between mb-3">
                <h3 className="text-lg font-semibold text-white group-hover:text-brand-400 transition-colors truncate">
                  {project.name}
                </h3>
                <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${
                  langColors[project.language] || langColors.default
                }`}>
                  {project.language}
                </span>
              </div>

              {project.description && (
                <p className="text-sm text-gray-400 mb-4 line-clamp-2">{project.description}</p>
              )}

              <div className="flex items-center gap-4 text-xs text-gray-500 mt-auto pt-3 border-t border-gray-800">
                <span>📄 {project.metadata.totalFiles} files</span>
                <span>📝 {project.metadata.totalLines.toLocaleString()} lines</span>
                {project.role && project.role !== 'owner' && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400" title="Shared with you">
                    shared · {project.role}
                  </span>
                )}
                <span className={`ml-auto px-2 py-0.5 rounded-full ${
                  project.status === 'active' ? 'bg-green-500/20 text-green-400' :
                  project.status === 'processing' ? 'bg-yellow-500/20 text-yellow-400' :
                  'bg-gray-500/20 text-gray-400'
                }`}>
                  {project.status}
                </span>
              </div>

              {/* Delete button, owner only (stop propagation) */}
              {(!project.role || project.role === 'owner') && (
                <button
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleDelete(project._id); }}
                  className="mt-3 text-xs text-gray-600 hover:text-red-400 transition-colors"
                >
                  Delete project
                </button>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
