import { XIcon } from '@phosphor-icons/react';
import { typeLabel } from '../shared/resourceTypes';
import { Actions, type ResourceActions } from './Actions';
import type { Access, Graph, GraphNode, Related } from './graph';
import { nodeIcon } from './icons';
import { Tally } from './Tally';

interface Props {
  graph: Graph;
  node: GraphNode;
  related: Related;
  onSelect: (key: string | null) => void;
}

export function Details({ graph, node, related, actions, inView, onSelect }: Props & { actions: ResourceActions; inView: boolean }) {
  return (
    <aside className="details" aria-label="Resource details">
      <header>
        <img src={nodeIcon(node)} alt="" width={30} height={30} />
        <div>
          <h2>{node.name}</h2>
          <p className="type">{typeLabel(node.type)}</p>
        </div>
        <button type="button" className="icon" aria-label="Close details" onClick={() => onSelect(null)}>
          <XIcon size={16} />
        </button>
      </header>
      <div className="details-body">
        {!node.inScope && (
          <p className="note">
            {node.id
              ? 'Outside the loaded scope, or not readable with this token. Its own links are unknown.'
              : 'Found by name in an app setting. It is not in the loaded scope.'}
          </p>
        )}
        {!inView && <p className="note">Not in the isolated view.</p>}
        <Tally related={related} />
        <div className="resource-actions">
          <Actions {...actions} />
        </div>

        <Links title="Depends on" direction="dependencies" {...{ graph, node, related, onSelect }} />
        <Links title="Needed by" direction="dependents" {...{ graph, node, related, onSelect }} />
        <AccessList title="Has access to" list={related.hasAccessTo} graph={graph} onSelect={onSelect} />
        <AccessList title="Accessible by" list={related.accessibleBy} graph={graph} onSelect={onSelect} />

        {related.widerAccess.length > 0 && (
          <section>
            <h3 className="access">Has access to wider scopes</h3>
            <ul>
              {related.widerAccess.map(({ role, scope, via }) => (
                <li key={`${via?.key} ${role} ${scope}`} className="role">
                  {role}
                  {via && ` through ${via.name}`} <code>{scope}</code>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(node.resourceGroup || node.location || node.id) && (
          <details>
            <summary>Location and ID</summary>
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
              {node.id && (
                <>
                  <dt>Resource ID</dt>
                  <dd>{node.id}</dd>
                </>
              )}
            </dl>
          </details>
        )}
        {node.resource && (
          <details>
            <summary>Raw data</summary>
            <pre>{JSON.stringify(node.resource, null, 2)}</pre>
          </details>
        )}
      </div>
    </aside>
  );
}

function Links({ title, direction, graph, node, related, onSelect }: Props & { title: string; direction: 'dependencies' | 'dependents' }) {
  const forward = direction === 'dependencies';
  const direct = graph.edges.filter((edge) => edge.kind === 'dependency' && (forward ? edge.source : edge.target) === node.key);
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
                <img src={nodeIcon(other)} alt="" width={18} height={18} />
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

function AccessList({ title, list, graph, onSelect }: Pick<Props, 'graph' | 'onSelect'> & { title: string; list: Access[] }) {
  if (list.length === 0) return null;
  return (
    <section>
      <h3 className="access">{title}</h3>
      <ul className="links">
        {list.map(({ other, role, via, evidence, route }) => {
          const node = graph.nodes.get(other)!;
          return (
            <li key={route.join(' ')}>
              <button type="button" className="link" onClick={() => onSelect(other)}>
                <img src={nodeIcon(node)} alt="" width={18} height={18} />
                {node.name}
                <small>
                  {role}
                  {via && ` through ${via.name}`}
                </small>
              </button>
              <details>
                <summary>Why</summary>
                {evidence.map((item) => (
                  <code key={item}>{item}</code>
                ))}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
