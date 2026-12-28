import { XIcon } from '@phosphor-icons/react';
import { RESOURCE_TYPES } from '../shared/resourceTypes';
import type { Graph, GraphNode } from './graph';
import { Tally } from './Tally';

export interface Related {
  dependencies: Set<string>;
  dependents: Set<string>;
}

interface Props {
  graph: Graph;
  node: GraphNode;
  related: Related;
  onSelect: (key: string | null) => void;
}

export function Details({ graph, node, related, onSelect }: Props) {
  return (
    <aside className="details" aria-label="Resource details">
      <button type="button" className="close" aria-label="Close details" onClick={() => onSelect(null)}>
        <XIcon size={16} />
      </button>
      <h2>{node.name}</h2>
      <p className="type">{RESOURCE_TYPES[node.type]?.label ?? node.type}</p>
      {!node.inScope && (
        <p className="note">
          {node.id
            ? 'Outside the loaded scope, or not readable with this token. Its own links are unknown.'
            : 'Found by name in an app setting. It is not in the loaded scope.'}
        </p>
      )}
      <Tally related={related} />
      <dl className="facts">
        {node.resourceGroup && (
          <>
            <dt>Resource group</dt>
            <dd>{node.resourceGroup}</dd>
          </>
        )}
        {node.location && (
          <>
            <dt>Region</dt>
            <dd>{node.location}</dd>
          </>
        )}
      </dl>

      <Links title="Depends on" direction="dependencies" {...{ graph, node, related, onSelect }} />
      <Links title="Needed by" direction="dependents" {...{ graph, node, related, onSelect }} />

      {node.otherRoles.length > 0 && (
        <section>
          <h3>
            Roles on wider or undrawn scopes <span className="total">{node.otherRoles.length}</span>
          </h3>
          <ul>
            {node.otherRoles.map(({ role, scope }) => (
              <li key={`${role} ${scope}`} className="role">
                {role} <code>{scope}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {node.id && (
        <details>
          <summary>Resource ID</summary>
          <code className="id">{node.id}</code>
        </details>
      )}
      {node.resource && (
        <details>
          <summary>Raw data</summary>
          <pre>{JSON.stringify(node.resource, null, 2)}</pre>
        </details>
      )}
    </aside>
  );
}

function Links({ title, direction, graph, node, related, onSelect }: Props & { title: string; direction: keyof Related }) {
  const forward = direction === 'dependencies';
  const direct = graph.edges.filter((edge) => (forward ? edge.source : edge.target) === node.key);
  const indirect = related[direction].size - new Set(direct.map((edge) => (forward ? edge.target : edge.source))).size;

  return (
    <section>
      <h3 className={direction}>{title}</h3>
      {direct.length === 0 && <p className="note">Nothing found.</p>}
      <ul className="links">
        {direct.map((edge) => {
          const other = graph.nodes.get(forward ? edge.target : edge.source)!;
          return (
            <li key={edge.id}>
              <button type="button" className="link" onClick={() => onSelect(other.key)}>
                {other.name}
                <small>
                  {forward ? edge.relation : `${edge.relation} this`}
                  {edge.inferred && ' (inferred)'}
                </small>
              </button>
              <details>
                <summary>Why</summary>
                {edge.evidence.map((item) => (
                  <code key={item}>{item}</code>
                ))}
              </details>
            </li>
          );
        })}
      </ul>
      {indirect > 0 && <p className="note">Plus {indirect} indirectly, highlighted in the graph.</p>}
    </section>
  );
}
