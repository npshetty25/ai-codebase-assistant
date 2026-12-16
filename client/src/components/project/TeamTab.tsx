import { useEffect, useState } from 'react';
import { teamAPI } from '../../services/api';
import { useAuth } from '../../context/useAuth';
import { daysUntil, errorMessage, type MemberRole, type ProjectRole, type TeamInfo } from '../../types';

interface Props {
  projectId: string;
  role: ProjectRole;
  /** Called after the signed-in user leaves the project. */
  onLeft: () => void;
  /** Called after the owner hands the project to someone else. */
  onTransferred: () => void;
}

const ROLE_HELP: Record<MemberRole, string> = {
  viewer: 'Read code, search, ask AI and chat',
  editor: 'Also edit details, add files, analyze and index',
};

const Avatar = ({ name }: { name: string }) => (
  <div className="w-8 h-8 shrink-0 rounded-full bg-gradient-to-br from-brand-400 to-purple-500 flex items-center justify-center text-xs text-white font-bold">
    {name.charAt(0).toUpperCase()}
  </div>
);

export default function TeamTab({ projectId, role, onLeft, onTransferred }: Props) {
  const { user } = useAuth();
  const isOwner = role === 'owner';
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('viewer');

  useEffect(() => {
    let cancelled = false;
    teamAPI
      .members(projectId)
      .then((res) => !cancelled && setTeam(res.data.data))
      .catch((err) => !cancelled && setError(errorMessage(err, 'Could not load the team.')));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const refresh = async () => {
    const res = await teamAPI.members(projectId);
    setTeam(res.data.data);
  };

  /** Run an action, then reload the team; shows errors and an optional notice. */
  const act = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await refresh();
      if (done) setNotice(done);
    } catch (err) {
      setError(errorMessage(err, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  };

  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    act(async () => {
      await teamAPI.invite(projectId, address, inviteRole);
      setEmail('');
    }, `Invited ${address}. They'll see the invite on their dashboard when they sign in with that address.`);
  };

  const leave = async () => {
    if (!user || !confirm('Leave this project? You will lose access until you are invited again.')) return;
    setBusy(true);
    try {
      await teamAPI.removeMember(projectId, user.id);
      onLeft();
    } catch (err) {
      setError(errorMessage(err, 'Could not leave the project.'));
      setBusy(false);
    }
  };

  const transfer = async (id: string, name: string) => {
    if (!confirm(`Make ${name} the owner of this project?\n\nYou'll become an editor: you can no longer invite people, change roles or delete the project.`)) return;
    setBusy(true);
    setError('');
    try {
      await teamAPI.transfer(projectId, id);
      onTransferred();
    } catch (err) {
      setError(errorMessage(err, 'Could not transfer ownership.'));
      setBusy(false);
    }
  };

  if (!team) {
    return (
      <div className="card text-center py-10 text-gray-400">
        {error || <div className="w-6 h-6 mx-auto border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {(error || notice) && (
        <div
          className={`text-sm rounded-lg px-4 py-2 border ${
            error ? 'bg-red-500/10 border-red-500/30 text-red-400' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          }`}
        >
          {error || notice}
        </div>
      )}

      {isOwner && (
        <form onSubmit={invite} className="card">
          <h2 className="text-lg font-semibold text-white mb-1">Invite someone</h2>
          <p className="text-sm text-gray-500 mb-4">
            They'll see the invite on their dashboard after signing in (or registering) with this email.
          </p>
          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@example.com"
              className="input-field flex-1"
              disabled={busy}
              required
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as MemberRole)}
              className="input-field md:w-40"
              disabled={busy}
              title={ROLE_HELP[inviteRole]}
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button type="submit" disabled={busy || !email.trim()} className="btn-primary disabled:opacity-40">
              Send invite
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-2">{inviteRole === 'editor' ? 'Editor' : 'Viewer'}: {ROLE_HELP[inviteRole]}.</p>
        </form>
      )}

      <div className="card">
        <h2 className="text-lg font-semibold text-white mb-4">
          Team <span className="text-sm font-normal text-gray-500">({team.members.length + 1})</span>
        </h2>
        <ul className="divide-y divide-gray-800">
          {team.owner && (
            <li className="flex items-center gap-3 py-3">
              <Avatar name={team.owner.name} />
              <div className="min-w-0 flex-1">
                <div className="text-gray-200 truncate">
                  {team.owner.name} {team.owner.id === user?.id && <span className="text-gray-500">(you)</span>}
                </div>
                <div className="text-xs text-gray-500 truncate">{team.owner.email}</div>
              </div>
              <span className="text-xs px-2 py-0.5 rounded-full bg-brand-500/20 text-brand-300">owner</span>
            </li>
          )}

          {team.members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-3">
              <Avatar name={m.name} />
              <div className="min-w-0 flex-1">
                <div className="text-gray-200 truncate">
                  {m.name} {m.id === user?.id && <span className="text-gray-500">(you)</span>}
                </div>
                <div className="text-xs text-gray-500 truncate">{m.email}</div>
              </div>
              {isOwner ? (
                <>
                  <select
                    value={m.role}
                    onChange={(e) =>
                      act(() => teamAPI.updateMember(projectId, m.id, e.target.value as MemberRole), `${m.name} is now ${e.target.value}.`)
                    }
                    className="input-field !w-28 !py-1 text-sm"
                    disabled={busy}
                    aria-label={`Role for ${m.name}`}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </select>
                  <button
                    onClick={() => transfer(m.id, m.name)}
                    className="text-xs text-gray-500 hover:text-brand-300 disabled:opacity-40 whitespace-nowrap"
                    disabled={busy}
                    title="Hand this project over; you stay on as an editor"
                  >
                    Make owner
                  </button>
                  <button
                    onClick={() =>
                      confirm(`Remove ${m.name} from this project?`) &&
                      act(() => teamAPI.removeMember(projectId, m.id), `${m.name} was removed.`)
                    }
                    className="text-xs text-gray-500 hover:text-red-400 disabled:opacity-40"
                    disabled={busy}
                  >
                    Remove
                  </button>
                </>
              ) : (
                <span className="text-xs px-2 py-0.5 rounded-full bg-surface-700 text-gray-300">{m.role}</span>
              )}
            </li>
          ))}
        </ul>
        {team.members.length === 0 && (
          <p className="text-sm text-gray-500 mt-2">{isOwner ? 'No one else yet. Invite a teammate above.' : 'No other members.'}</p>
        )}

        {!isOwner && (
          <button onClick={leave} disabled={busy} className="btn-danger text-sm mt-4 disabled:opacity-40">
            Leave project
          </button>
        )}
      </div>

      {isOwner && team.invites.length > 0 && (
        <div className="card">
          <h2 className="text-lg font-semibold text-white mb-4">Pending invites</h2>
          <ul className="divide-y divide-gray-800">
            {team.invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-gray-300 truncate">{i.email}</div>
                  <div className="text-xs text-gray-500">
                    {i.role} · invited {new Date(i.createdAt).toLocaleDateString()} · expires {daysUntil(i.expiresAt)}
                  </div>
                </div>
                <button
                  onClick={() => act(() => teamAPI.revokeInvite(projectId, i.id), `Invite to ${i.email} revoked.`)}
                  className="text-xs text-gray-500 hover:text-red-400 disabled:opacity-40"
                  disabled={busy}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
