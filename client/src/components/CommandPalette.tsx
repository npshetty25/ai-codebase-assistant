import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { projectsAPI } from '../services/api';
import { fuzzyMatch } from '../lib/fuzzy';
import { PROJECT_TABS } from '../lib/projectTabs';
import { SHORTCUTS, isTypingTarget, onOpenRequest, openShortcuts } from '../lib/shortcuts';
import type { Project } from '../types';

type Group = 'Go to' | 'Projects' | 'Files' | 'Actions';
const GROUP_ORDER: Group[] = ['Go to', 'Projects', 'Files', 'Actions'];

interface Command {
  id: string;
  group: Group;
  title: string;
  /** Shown dimmed after the title */
  hint?: string;
  icon: string;
  shortcut?: string[];
  run: () => void;
}

const MAX_RESULTS = 60;

/**
 * Ctrl/⌘+K opens a palette to jump to any project, project tab or file of
 * the open project, or run an action; "?" shows every keyboard shortcut.
 * Mounted once for the whole app; does nothing while signed out.
 */
export default function CommandPalette() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setHelp(false);
        setOpen((o) => !o);
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        setOpen(false);
        setHelp(true);
      }
    };
    window.addEventListener('keydown', onKey);
    const stop = onOpenRequest({
      palette: () => {
        setHelp(false);
        setOpen(true);
      },
      shortcuts: () => {
        setOpen(false);
        setHelp(true);
      },
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      stop();
    };
  }, [user]);

  if (!user) return null;
  return (
    <>
      {open && <Palette onClose={() => setOpen(false)} />}
      {help && <ShortcutsSheet onClose={() => setHelp(false)} />}
    </>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { logout } = useAuth();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [current, setCurrent] = useState<Project | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Element focused before the palette opened, to give focus back
  const returnFocus = useRef<Element | null>(document.activeElement);

  const projectId =
    matchPath('/project/:id', pathname)?.params.id ?? matchPath('/project/:id/chat', pathname)?.params.id;

  useEffect(() => {
    inputRef.current?.focus();
    const back = returnFocus.current;
    return () => {
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    projectsAPI
      .list()
      .then(async (res) => {
        const list: Project[] = res.data.data.projects;
        if (cancelled) return;
        setProjects(list);
        if (!projectId) return;
        // The open project may be past the first page of the list
        const here = list.find((p) => p._id === projectId) ?? (await projectsAPI.get(projectId)).data.data.project;
        if (!cancelled) setCurrent(here);
      })
      .catch(() => !cancelled && setProjects([]));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const run = useCallback(
    (cmd: Command) => {
      onClose();
      cmd.run();
    },
    [onClose]
  );

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [{ id: 'dashboard', group: 'Go to', icon: '🏠', title: 'Dashboard', run: () => navigate('/dashboard') }];
    if (current) {
      const base = `/project/${current._id}`;
      PROJECT_TABS.forEach((t, i) =>
        list.push({
          id: `tab:${t.id}`,
          group: 'Go to',
          icon: t.label.split(' ')[0],
          title: t.title,
          hint: current.name,
          shortcut: ['Alt', String(i + 1)],
          run: () => navigate(`${base}?tab=${t.id}`),
        })
      );
      list.push({ id: 'chat', group: 'Go to', icon: '💬', title: 'Team Chat', hint: current.name, run: () => navigate(`${base}/chat`) });
      for (const f of current.files ?? []) {
        list.push({
          id: `file:${f.path}`,
          group: 'Files',
          icon: '📄',
          title: f.path,
          run: () => navigate(`${base}?tab=files&file=${encodeURIComponent(f.path)}`),
        });
      }
    }
    for (const p of projects ?? []) {
      if (p._id === current?._id) continue;
      list.push({
        id: `project:${p._id}`,
        group: 'Projects',
        icon: '📦',
        title: p.name,
        hint: `${p.language} • ${p.metadata.totalFiles} files`,
        run: () => navigate(`/project/${p._id}`),
      });
    }
    list.push(
      { id: 'shortcuts', group: 'Actions', icon: '⌨️', title: 'Keyboard shortcuts', shortcut: ['?'], run: openShortcuts },
      {
        id: 'logout',
        group: 'Actions',
        icon: '🚪',
        title: 'Log out',
        run: async () => {
          await logout().catch(() => undefined);
          navigate('/login');
        },
      }
    );
    return list;
  }, [current, projects, navigate, logout]);

  const results = useMemo(() => {
    if (!query.trim()) {
      // Without a query, files would flood the list: show the rest
      return commands
        .filter((c) => c.group !== 'Files')
        .map((cmd) => ({ cmd, positions: [] as number[] }));
    }
    return commands
      .map((cmd) => ({ cmd, match: fuzzyMatch(query, cmd.title) }))
      .filter((r): r is { cmd: Command; match: NonNullable<typeof r.match> } => r.match !== null)
      .sort((a, b) => b.match.score - a.match.score)
      .slice(0, MAX_RESULTS)
      .map(({ cmd, match }) => ({ cmd, positions: match.positions }));
  }, [commands, query]);

  // Group headers in a fixed order; best match first inside each group
  const ordered = useMemo(
    () => GROUP_ORDER.flatMap((g) => results.filter((r) => r.cmd.group === g)),
    [results]
  );
  const selected = Math.min(active, Math.max(0, ordered.length - 1));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, ordered]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!ordered.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((selected + step + ordered.length) % ordered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (ordered[selected]) run(ordered[selected].cmd);
    } else if (e.key === 'Escape') {
      e.preventDefault(); // don't also close a code panel underneath
      onClose();
    }
  };

  return (
    <Overlay onClose={onClose} label="Command palette">
      <div className="flex items-center gap-3 px-4 border-b border-gray-800">
        <span className="text-gray-500" aria-hidden>
          🔍
        </span>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={current ? `Search files in ${current.name}, projects, actions…` : 'Search projects and actions…'}
          className="flex-1 bg-transparent py-4 text-sm text-white placeholder-gray-500 outline-none"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={ordered[selected] ? `palette-${selected}` : undefined}
          aria-label="Search commands"
          spellCheck={false}
        />
        <Kbd>Esc</Kbd>
      </div>

      <div ref={listRef} id="palette-results" role="listbox" className="max-h-[55vh] overflow-y-auto py-2">
        {projects === null && !ordered.length ? (
          <p className="px-4 py-6 text-sm text-gray-500 text-center">Loading…</p>
        ) : !ordered.length ? (
          <p className="px-4 py-6 text-sm text-gray-500 text-center">Nothing matches “{query}”.</p>
        ) : (
          ordered.map(({ cmd, positions }, i) => (
            <div key={cmd.id}>
              {(i === 0 || ordered[i - 1].cmd.group !== cmd.group) && (
                <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500">{cmd.group}</div>
              )}
              <div
                id={`palette-${i}`}
                role="option"
                aria-selected={i === selected}
                onMouseMove={() => i !== selected && setActive(i)}
                onClick={() => run(cmd)}
                className={`mx-2 px-3 py-2 rounded-lg flex items-center gap-3 cursor-pointer text-sm ${
                  i === selected ? 'bg-brand-600/25 text-white' : 'text-gray-300'
                }`}
              >
                <span className="w-5 text-center shrink-0" aria-hidden>
                  {cmd.icon}
                </span>
                <span className={`truncate ${cmd.group === 'Files' ? 'font-mono text-[13px]' : ''}`}>
                  <Highlighted text={cmd.title} positions={positions} />
                </span>
                {cmd.hint && <span className="text-xs text-gray-500 truncate">{cmd.hint}</span>}
                {cmd.shortcut && (
                  <span className="ml-auto flex gap-1 shrink-0">
                    {cmd.shortcut.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center gap-4 px-4 py-2 border-t border-gray-800 text-[11px] text-gray-500">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> move
        </span>
        <span className="flex items-center gap-1">
          <Kbd>Enter</Kbd> open
        </span>
        <span className="flex items-center gap-1 ml-auto">
          <Kbd>?</Kbd> all shortcuts
        </span>
      </div>
    </Overlay>
  );
}

function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <Overlay onClose={onClose} label="Keyboard shortcuts">
      <div className="flex items-center justify-between px-5 py-4 border-b border-gray-800">
        <h2 className="text-sm font-semibold text-white">Keyboard shortcuts</h2>
        <button onClick={onClose} className="text-gray-400 hover:text-white w-7 h-7 rounded hover:bg-gray-800" aria-label="Close" autoFocus>
          ✕
        </button>
      </div>
      <dl className="px-5 py-3 divide-y divide-gray-800/70">
        {SHORTCUTS.map((s) => (
          <div key={`${s.action}${s.where}`} className="flex items-center justify-between gap-4 py-2 text-sm">
            <dt className="text-gray-300">
              {s.action}
              {s.where && <span className="ml-2 text-xs text-gray-500">{s.where}</span>}
            </dt>
            <dd className="flex gap-1 shrink-0">
              {s.keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Overlay>
  );
}

function Overlay({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-start justify-center px-4 pt-[12vh]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label={label} className="w-full max-w-xl bg-surface-800 border border-gray-700 rounded-xl shadow-2xl shadow-black/50 overflow-hidden">
        {children}
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="min-w-[1.5rem] text-center px-1.5 py-0.5 rounded border border-gray-700 bg-surface-900 text-[11px] font-sans text-gray-400">
      {children}
    </kbd>
  );
}

function Highlighted({ text, positions }: { text: string; positions: number[] }) {
  if (!positions.length) return <>{text}</>;
  const hit = new Set(positions);
  return (
    <>
      {text.split('').map((ch, i) =>
        hit.has(i) ? (
          <mark key={i} className="bg-transparent text-brand-300 font-semibold">
            {ch}
          </mark>
        ) : (
          ch
        )
      )}
    </>
  );
}

