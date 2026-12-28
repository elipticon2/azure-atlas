import { useMemo, useState } from 'react';
import { CATEGORY_LABELS, RESOURCE_TYPES, type Category } from '../shared/resourceTypes';
import type { Graph } from './graph';

const MAX_RESULTS = 50;

interface Props {
  graph: Graph;
  hiddenTypes: ReadonlySet<string>;
  onHiddenTypes: (types: ReadonlySet<string>) => void;
  inferredCount: number;
  showInferred: boolean;
  onShowInferred: (show: boolean) => void;
  selected: string | null;
  onSelect: (key: string) => void;
  skipped: { type: string; total: number }[];
  countsFailed: boolean;
}

export function Sidebar({
  graph,
  hiddenTypes,
  onHiddenTypes,
  inferredCount,
  showInferred,
  onShowInferred,
  selected,
  onSelect,
  skipped,
  countsFailed,
}: Props) {
  const [query, setQuery] = useState('');

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const { type } of graph.nodes.values()) result.set(type, (result.get(type) ?? 0) + 1);
    return result;
  }, [graph]);

  const matches = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return null;
    return [...graph.nodes.values()]
      .filter((node) => node.name.toLowerCase().includes(text))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [graph, query]);

  function toggle(type: string) {
    const next = new Set(hiddenTypes);
    if (!next.delete(type)) next.add(type);
    onHiddenTypes(next);
  }

  const skippedTotal = skipped.reduce((sum, { total }) => sum + total, 0);

  return (
    <aside className="sidebar" aria-label="Find and filter">
      <label htmlFor="search">Find a resource</label>
      <input id="search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      {matches && (
        <ul className="results">
          {matches.slice(0, MAX_RESULTS).map((node) => (
            <li key={node.key}>
              <button type="button" className="link" aria-current={node.key === selected} onClick={() => onSelect(node.key)}>
                {node.name}
                <small>{RESOURCE_TYPES[node.type]?.label ?? node.type}</small>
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
      </fieldset>

      {(Object.keys(CATEGORY_LABELS) as Category[]).map((category) => {
        const types = Object.entries(RESOURCE_TYPES).filter(([type, info]) => info.category === category && counts.has(type));
        if (types.length === 0) return null;
        return (
          <fieldset key={category}>
            <legend>{CATEGORY_LABELS[category]}</legend>
            {types.map(([type, info]) => (
              <label key={type} className="check">
                <input type="checkbox" checked={!hiddenTypes.has(type)} onChange={() => toggle(type)} />
                <span className={`code ${category}`}>{info.code}</span>
                {info.label}
                <span className="total">{counts.get(type)}</span>
              </label>
            ))}
          </fieldset>
        );
      })}

      {skipped.length > 0 && (
        <details>
          <summary>{skippedTotal} resources not shown</summary>
          <p className="note">Atlas does not support these types yet.</p>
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
