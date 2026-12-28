import { useMemo, useState } from 'react';
import { typeLabel } from '../shared/resourceTypes';
import { fileResources, regionLabel, regionOf } from './folders';
import { FolderTree } from './FolderTree';
import type { Graph } from './graph';
import { nodeIcon } from './icons';

const MAX_RESULTS = 50;

interface Props {
  /** Kept mounted when closed, so that the search and open folders are still there on return. */
  open: boolean;
  graph: Graph;
  /** Paths of the folders left out of the graph. */
  hidden: ReadonlySet<string>;
  onHidden: (hidden: ReadonlySet<string>) => void;
  inferredCount: number;
  showInferred: boolean;
  onShowInferred: (show: boolean) => void;
  accessCount: number;
  showAccess: boolean;
  onShowAccess: (show: boolean) => void;
  selected: string | null;
  onSelect: (key: string) => void;
  skipped: { type: string; total: number }[];
  countsFailed: boolean;
}

export function Sidebar({
  open,
  graph,
  hidden,
  onHidden,
  inferredCount,
  showInferred,
  onShowInferred,
  accessCount,
  showAccess,
  onShowAccess,
  selected,
  onSelect,
  skipped,
  countsFailed,
}: Props) {
  const [query, setQuery] = useState('');

  const { folders, unitOf } = fileResources(graph);

  const matches = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return null;
    return [...graph.nodes.values()]
      .filter((node) => node.name.toLowerCase().includes(text))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [graph, query]);

  const skippedTotal = skipped.reduce((sum, { total }) => sum + total, 0);

  return (
    <aside id="sidebar" className="sidebar" hidden={!open} aria-label="Find and filter">
      <div className="well">
        <label htmlFor="search">Find a resource</label>
        <input id="search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {matches && (
        <ul className="results">
          {matches.slice(0, MAX_RESULTS).map((node) => (
            <li key={node.key}>
              <button type="button" className="link" aria-current={node.key === selected} onClick={() => onSelect(node.key)}>
                <img src={nodeIcon(node)} alt="" width={18} height={18} />
                {node.name}
                <small>
                  {typeLabel(node.type)}, {regionLabel(regionOf(node))}
                </small>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="note">No resource name contains that.</li>}
          {matches.length > MAX_RESULTS && <li className="note">{matches.length - MAX_RESULTS} more. Keep typing.</li>}
        </ul>
      )}

      <fieldset>
        <legend>Links</legend>
        <label className="check">
          <input type="checkbox" checked={showInferred} onChange={(event) => onShowInferred(event.target.checked)} />
          Show inferred links
          <span className="total">{inferredCount}</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={showAccess} onChange={(event) => onShowAccess(event.target.checked)} />
          Show access links
          <span className="total">{accessCount}</span>
        </label>
      </fieldset>

      <section>
        <h2>Resources</h2>
        <FolderTree
          folders={folders}
          hidden={hidden}
          onHidden={onHidden}
          selected={selected}
          selectedPath={(selected && unitOf.get(selected)) || null}
          onSelect={onSelect}
        />
      </section>

      {skipped.length > 0 && (
        <details>
          <summary>{skippedTotal} resources not shown</summary>
          <p className="note">Left out to keep the graph readable.</p>
          <ul className="skipped">
            {skipped.map(({ type, total }) => (
              <li key={type}>
                {type} <span className="total">{total}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {countsFailed && <p className="note">Could not check whether other resource types exist in this scope.</p>}
    </aside>
  );
}
