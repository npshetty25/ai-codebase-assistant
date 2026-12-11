import { useMemo, useState } from 'react';
import type { FileEntry } from '../types';

interface DirNode {
  name: string;
  path: string;
  dirs: DirNode[];
  files: FileEntry[];
}

function buildTree(files: FileEntry[]): DirNode {
  const root: DirNode = { name: '', path: '', dirs: [], files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dirPath = parts.slice(0, i + 1).join('/');
      let child = node.dirs.find((d) => d.path === dirPath);
      if (!child) {
        child = { name: parts[i], path: dirPath, dirs: [], files: [] };
        node.dirs.push(child);
      }
      node = child;
    }
    node.files.push(file);
  }
  const sort = (n: DirNode) => {
    n.dirs.sort((a, b) => a.name.localeCompare(b.name));
    n.files.sort((a, b) => a.filename.localeCompare(b.filename));
    n.dirs.forEach(sort);
  };
  sort(root);
  return root;
}

const LANG_DOT: Record<string, string> = {
  typescript: 'bg-blue-400',
  javascript: 'bg-yellow-400',
  python: 'bg-green-400',
  java: 'bg-orange-400',
  cpp: 'bg-pink-400',
  c: 'bg-pink-300',
  go: 'bg-cyan-400',
  rust: 'bg-red-400',
  json: 'bg-gray-400',
  markdown: 'bg-gray-300',
};

interface Props {
  files: FileEntry[];
  selectedPath?: string;
  onSelect: (path: string) => void;
}

export default function FileTree({ files, selectedPath, onSelect }: Props) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [filter, setFilter] = useState('');
  // Folders are open by default; this holds the ones the user closed
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const toggle = (path: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const matches = filter.trim()
    ? files.filter((f) => f.path.toLowerCase().includes(filter.trim().toLowerCase()))
    : null;

  const fileButton = (file: FileEntry, depth: number, label = file.filename) => (
    <button
      key={file.path}
      onClick={() => onSelect(file.path)}
      title={file.path}
      className={`w-full flex items-center gap-2 text-left py-1 pr-2 rounded-md text-[13px] font-mono truncate transition-colors ${
        selectedPath === file.path
          ? 'bg-brand-600/20 text-brand-300'
          : 'text-gray-400 hover:bg-surface-700/60 hover:text-gray-200'
      }`}
      style={{ paddingLeft: 8 + depth * 14 }}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${LANG_DOT[file.language] ?? 'bg-gray-600'}`} />
      <span className="truncate">{label}</span>
    </button>
  );

  const renderDir = (node: DirNode, depth: number): React.ReactNode => (
    <>
      {node.dirs.map((dir) => {
        const isOpen = !closed.has(dir.path);
        return (
          <div key={dir.path}>
            <button
              onClick={() => toggle(dir.path)}
              className="w-full flex items-center gap-1.5 text-left py-1 pr-2 rounded-md text-[13px] text-gray-300 hover:bg-surface-700/60"
              style={{ paddingLeft: 4 + depth * 14 }}
            >
              <span className={`text-gray-500 text-[10px] transition-transform ${isOpen ? 'rotate-90' : ''}`}>▶</span>
              <span className="truncate">{dir.name}</span>
            </button>
            {isOpen && renderDir(dir, depth + 1)}
          </div>
        );
      })}
      {node.files.map((f) => fileButton(f, depth))}
    </>
  );

  return (
    <div className="flex flex-col h-full">
      <input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter files…"
        className="input-field !py-1.5 !text-sm mb-3"
      />
      <div className="overflow-y-auto flex-1 -mx-2 px-2">
        {matches
          ? matches.length
            ? matches.map((f) => fileButton(f, 0, f.path))
            : <p className="text-sm text-gray-500 px-2">No files match.</p>
          : renderDir(tree, 0)}
      </div>
    </div>
  );
}
