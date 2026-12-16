import FileTree from '../FileTree';
import FilePane from '../FilePane';
import type { CodeLocation, FileEntry } from '../../types';

interface Props {
  projectId: string;
  files: FileEntry[];
  location: CodeLocation | null;
  onOpen: (loc: CodeLocation) => void;
}

export default function FilesTab({ projectId, files, location, onOpen }: Props) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 h-[72vh]">
      <div className="card !p-4 h-full overflow-hidden">
        <FileTree files={files} selectedPath={location?.path} onSelect={(p) => onOpen({ path: p })} />
      </div>

      <div className="card !p-0 h-full overflow-hidden flex flex-col">
        {location ? (
          <FilePane projectId={projectId} location={location} />
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-500 text-sm">
            Select a file to view its content
          </div>
        )}
      </div>
    </div>
  );
}
