import { useRef, useState } from 'react';
import { aiAPI, projectsAPI, uploadAPI } from '../../services/api';
import { errorMessage, type Project, type SyncSummary } from '../../types';
import { forgetProjectFiles } from '../../hooks/useProjectFile';

interface Props {
  project: Project;
  /** Called with the reloaded project after its files (or index) changed */
  onUpdated: (project: Project) => void;
}

const isGitHub = (p: Project) => Boolean(p.repoUrl?.startsWith('https://github.com/'));

/**
 * Header controls for editors: "Sync from GitHub" for imported projects,
 * "Upload new version" (zip) for the rest. Only changed files are written,
 * and if the project was indexed, the index is updated right after.
 */
export default function UpdateCodebase({ project, onUpdated }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'' | 'files' | 'index'>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const github = isGitHub(project);

  const reload = async () => {
    forgetProjectFiles(project._id); // files may have changed
    onUpdated((await projectsAPI.get(project._id)).data.data.project);
  };

  const run = async (update: () => Promise<{ data: { message: string; data: SyncSummary } }>) => {
    setBusy('files');
    setNote('');
    setError('');
    try {
      const res = await update();
      const summary = res.data.data;
      const changed = summary.added + summary.changed + summary.removed > 0;
      setNote(res.data.message);
      await reload();

      if (changed && project.metadata.embeddedAt) {
        setBusy('index');
        try {
          const embed = await aiAPI.embed(project._id);
          setNote(`${res.data.message} ${embed.data.message}`);
          await reload();
        } catch (err) {
          setError(errorMessage(err, 'Files updated, but the index could not be updated. Try again on the Search tab.'));
        }
      }
    } catch (err) {
      setError(errorMessage(err, github ? 'Sync failed.' : 'Upload failed.'));
    } finally {
      setBusy('');
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('codebase', file);
    run(() => uploadAPI.newVersion(project._id, form));
  };

  return (
    <div className="flex flex-col items-stretch md:items-end gap-1.5">
      {github ? (
        <button
          onClick={() => run(() => uploadAPI.syncGitHub(project._id))}
          disabled={Boolean(busy)}
          className="btn-secondary text-sm whitespace-nowrap disabled:opacity-50"
          title={`Download ${project.repoRef ? `@${project.repoRef}` : 'the default branch'} again and update changed files`}
        >
          {busy ? <Spinner label={busy === 'index' ? 'Updating index…' : 'Syncing…'} /> : '⟳ Sync from GitHub'}
        </button>
      ) : (
        <>
          <input ref={fileInput} type="file" accept=".zip" className="hidden" onChange={onFile} />
          <button
            onClick={() => fileInput.current?.click()}
            disabled={Boolean(busy)}
            className="btn-secondary text-sm whitespace-nowrap disabled:opacity-50"
            title="Upload a .zip of the latest code; only changed files are updated"
          >
            {busy ? <Spinner label={busy === 'index' ? 'Updating index…' : 'Uploading…'} /> : '⬆ Upload new version'}
          </button>
        </>
      )}
      {note && <p className="text-xs text-emerald-400 max-w-xs md:text-right">{note}</p>}
      {error && <p className="text-xs text-red-400 max-w-xs md:text-right">{error}</p>}
    </div>
  );
}

function Spinner({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
      {label}
    </span>
  );
}
