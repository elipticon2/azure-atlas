import { CaretRightIcon, FolderIcon, FolderOpenIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { pathsTo, type Folder } from './folders';
import { nodeIcon, SUBSCRIPTION_ICON, typeIcon } from './icons';

const MAX_LISTED = 200;
/** With more regions than this, they start closed so that the list stays readable. */
const MAX_OPEN_REGIONS = 5;

interface Props {
  folders: Folder[];
  hidden: ReadonlySet<string>;
  onHidden: (hidden: ReadonlySet<string>) => void;
  selected: string | null;
  /** Folder of the selected resource, which is opened to show it. */
  selectedPath: string | null;
  onSelect: (key: string) => void;
}

export function FolderTree({ folders, hidden, onHidden, selected, selectedPath, onSelect }: Props) {
  /** Folders the user opened or closed by hand. */
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());

  function show(folder: Folder, visible: boolean) {
    const next = new Set(hidden);
    for (const path of folder.units) {
      if (visible) next.delete(path);
      else next.add(path);
    }
    // What is shown needs the network or machine around it.
    if (visible) for (const path of pathsTo(folder.path)) next.delete(path);
    onHidden(next);
  }

  function list(level: Folder[], depth: number) {
    const openByDefault = depth === 1 ? level.length <= MAX_OPEN_REGIONS : depth < 3;
    return (
      <ul className="folders">
        {level.slice(0, MAX_LISTED).map((folder) => {
          const holdsSelected = selectedPath !== null && `${selectedPath}|`.startsWith(`${folder.path}|`);
          const open = toggled.get(folder.path) ?? (openByDefault || holdsSelected);
          const hiddenCount = folder.units.filter((path) => hidden.has(path)).length;
          const { node } = folder;
          const icon = depth === 0 ? SUBSCRIPTION_ICON : node ? nodeIcon(node) : folder.type && typeIcon(folder.type);
          const toggle = () => setToggled(new Map(toggled).set(folder.path, !open));
          const content = (
            <>
              {icon ? <img src={icon} alt="" width={18} height={18} /> : open ? <FolderOpenIcon size={16} /> : <FolderIcon size={16} />}
              <span className="name">{folder.label}</span>
              {folder.count > 0 && <span className="total">{folder.count}</span>}
            </>
          );
          return (
            <li key={folder.path}>
              <div className="folder">
                {node ? (
                  <>
                    <button type="button" className="toggle" aria-expanded={open} aria-label={`Contents of ${folder.label}`} disabled={folder.count === 0} onClick={toggle}>
                      <CaretRightIcon size={12} weight="bold" className="caret" />
                    </button>
                    <button type="button" title={folder.label} aria-current={node.key === selected} onClick={() => onSelect(node.key)}>
                      {content}
                    </button>
                  </>
                ) : (
                  <button type="button" aria-expanded={open} title={folder.label} onClick={toggle}>
                    <CaretRightIcon size={12} weight="bold" className="caret" />
                    {content}
                  </button>
                )}
                <input
                  type="checkbox"
                  aria-label={`Show ${folder.label} in the graph`}
                  checked={hiddenCount === 0}
                  ref={(box) => {
                    if (box) box.indeterminate = hiddenCount > 0 && hiddenCount < folder.units.length;
                  }}
                  onChange={() => show(folder, hiddenCount > 0)}
                />
              </div>
              {open && folder.folders.length > 0 && list(folder.folders, depth + 1)}
              {open && folder.nodes.length > 0 && (
                <ul className="folders">
                  {folder.nodes.slice(0, MAX_LISTED).map((node) => (
                    <li key={node.key}>
                      <button type="button" className="link" aria-current={node.key === selected} onClick={() => onSelect(node.key)}>
                        {folder.node && <img src={nodeIcon(node)} alt="" width={18} height={18} />}
                        {node.name}
                      </button>
                    </li>
                  ))}
                  {folder.nodes.length > MAX_LISTED && (
                    <li className="note">{folder.nodes.length - MAX_LISTED} more. Use Find a resource.</li>
                  )}
                </ul>
              )}
            </li>
          );
        })}
        {level.length > MAX_LISTED && <li className="note">{level.length - MAX_LISTED} more. Use Find a resource.</li>}
      </ul>
    );
  }

  return list(folders, 0);
}
