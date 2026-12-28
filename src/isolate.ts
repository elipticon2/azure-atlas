import type { Folder } from './folders';
import type { Graph } from './graph';

/** How many links away from a resource Isolate and Expand reach. */
export const LEVELS = 2;

/** The part of the graph around one or more resources. */
export interface Isolated {
  /** The isolated resource, then those expanded since, in order. */
  centers: string[];
  /** The folders that hold them, with everything else taken out. */
  folders: Folder[];
  /** Every resource drawn, including the networks and other resources that the connected ones sit inside. */
  keys: Set<string>;
}

/** The resources themselves and all within a few links of any of them, in either direction, access included. */
export function connected(graph: Graph, centers: string[], levels = LEVELS): Set<string> {
  const near = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    const list = near.get(from);
    if (list) list.push(to);
    else near.set(from, [to]);
  };
  for (const { source, target } of graph.edges) {
    add(source, target);
    add(target, source);
  }
  const seen = new Set(centers);
  let edge = [...seen];
  for (let level = 0; level < levels; level++) {
    edge = edge.flatMap((key) => near.get(key) ?? []).filter((key) => !seen.has(key) && seen.add(key));
  }
  return seen;
}

/** Keeps each folder's path, so that opening, closing and hiding work as in the full graph. */
function prune(folders: Folder[], keep: Set<string>): Folder[] {
  return folders.flatMap((folder) => {
    const inner = prune(folder.folders, keep);
    const nodes = folder.nodes.filter(({ key }) => keep.has(key));
    if (inner.length === 0 && nodes.length === 0 && !(folder.node && keep.has(folder.node.key))) return [];
    const own = folder.units.includes(folder.path) ? [folder.path] : [];
    return {
      ...folder,
      folders: inner,
      nodes,
      count: inner.reduce((sum, { count, node }) => sum + count + (node ? 1 : 0), nodes.length),
      units: [...own, ...inner.flatMap(({ units }) => units)],
    };
  });
}

const keysIn = (folders: Folder[]): string[] =>
  folders.flatMap(({ node, nodes, folders: inner }) => [...(node ? [node.key] : []), ...nodes.map(({ key }) => key), ...keysIn(inner)]);

export function isolate(graph: Graph, folders: Folder[], centers: string[]): Isolated {
  const kept = prune(folders, connected(graph, centers));
  return { centers, folders: kept, keys: new Set(keysIn(kept)) };
}
