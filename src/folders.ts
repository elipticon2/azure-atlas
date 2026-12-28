import { GROUP_LABELS, groupOf, RESOURCE_TYPES, typeLabel, type FolderGroup } from '../shared/resourceTypes';
import { parseArmId, type Graph, type GraphNode } from './graph';

const UNKNOWN = 'unknown';
const VNET = 'microsoft.network/virtualnetworks';
const SUBNET = 'microsoft.network/virtualnetworks/subnets';
const VM = 'microsoft.compute/virtualmachines';
const NIC = 'microsoft.network/networkinterfaces';
const ENDPOINT = 'microsoft.network/privateendpoints';
const DISK = 'microsoft.compute/disks';

/**
 * Subscription, region, group, then either a type or a resource that holds others:
 * Network resources > virtual network > subnet > virtual machine > its disks and network interfaces.
 * A private endpoint holds its network interface in the same way.
 * Resources that are part of another, like a runbook or a SQL database, are inside it.
 */
export interface Folder {
  path: string;
  label: string;
  /** Set on a folder that lists resources of one type. */
  type?: string;
  /** Set on a folder that is itself a resource. */
  node?: GraphNode;
  /** Resources in here, not counting the folder's own resource. */
  count: number;
  folders: Folder[];
  /** Resources directly in here that hold nothing themselves. */
  nodes: GraphNode[];
  /** Paths at or below this one that can be hidden: those of type and resource folders. */
  units: string[];
}

export interface Filing {
  folders: Folder[];
  /** Path of the folder each resource is hidden with: its own if it is a folder, otherwise the one it is in. */
  unitOf: Map<string, string>;
}

/** Azure writes the same region as "westeurope" or "West Europe" depending on the API. */
export const regionOf = (node: GraphNode) => node.location?.toLowerCase().replace(/\s+/g, '') || UNKNOWN;

export function regionLabel(region: string): string {
  if (region === UNKNOWN) return 'Region unknown';
  return region === 'global' ? 'Global' : region;
}

/** A path and those of the folders around it, outermost first. */
export const pathsTo = (path: string) => path.split('|').map((_, i, parts) => parts.slice(0, i + 1).join('|'));

export const allFolders = (folders: Folder[]): Folder[] => folders.flatMap((folder) => [folder, ...allFolders(folder.folders)]);

const subscriptionOf = (node: GraphNode) => /^\/subscriptions\/([^/]+)/.exec(node.key)?.[1] ?? UNKNOWN;

/** Real regions first in name order, then Global, then unknown. */
function byName(a: string, b: string): number {
  const rank = (name: string) => (name === UNKNOWN ? 2 : name === 'global' ? 1 : 0);
  return rank(a) - rank(b) || a.localeCompare(b);
}

const byPosition = (order: string[]) => (a: string, b: string) => order.indexOf(a) - order.indexOf(b);
const typeOrder = Object.keys(RESOURCE_TYPES);
const position = (type: string) => (type in RESOURCE_TYPES ? typeOrder.indexOf(type) : typeOrder.length);
/** Types without a name of their own come last. */
const byType = (a: string, b: string) => position(a) - position(b) || a.localeCompare(b);

/** Disks come before network interfaces inside a virtual machine. */
const sorted = (nodes: GraphNode[]) =>
  nodes.toSorted(
    (a, b) => Number(b.type === DISK) - Number(a.type === DISK) || byType(a.type, b.type) || a.name.localeCompare(b.name),
  );

const LEVELS: { of: (node: GraphNode) => string; compare: (a: string, b: string) => number; label: (name: string) => string }[] = [
  { of: subscriptionOf, compare: byName, label: (name) => (name === UNKNOWN ? 'Subscription unknown' : name) },
  { of: regionOf, compare: byName, label: regionLabel },
  { of: ({ type }) => groupOf(type), compare: byPosition(Object.keys(GROUP_LABELS)), label: (name) => GROUP_LABELS[name as FolderGroup] },
];

/** The resource each one sits in or belongs to, by key. Resources that stand alone are left out. */
function findParents(graph: Graph): Map<string, string> {
  const owner = new Map<string, string>();
  const subnetOf = new Map<string, string>();
  const nicsOf = new Map<string, string[]>();
  for (const { source, target, relation } of graph.edges) {
    const [from, to] = [graph.nodes.get(source)!, graph.nodes.get(target)!];
    if (from.type === ENDPOINT && to.type === NIC) owner.set(target, source);
    if (from.type === VM && (to.type === NIC || to.type === DISK)) {
      // A shared disk belongs to several machines, but can only be drawn in one.
      if (!owner.has(target)) owner.set(target, source);
      if (to.type === NIC) nicsOf.set(source, [...(nicsOf.get(source) ?? []), target]);
    }
    if (to.type === SUBNET && relation === 'sits in' && groupOf(from.type) === 'network' && !subnetOf.has(source)) {
      subnetOf.set(source, target);
    }
  }

  const parents = new Map<string, string>();
  for (const node of graph.nodes.values()) {
    let parent = owner.get(node.key) ?? subnetOf.get(node.key);
    if (node.type === VM) {
      const nics = nicsOf.get(node.key) ?? [];
      const primary = primaryNic(node);
      parent = [...nics.filter((nic) => nic === primary), ...nics].map((nic) => subnetOf.get(nic)).find(Boolean);
    }
    parent ??= parseArmId(node.id)[1]?.id.toLowerCase();
    if (parent && graph.nodes.has(parent)) parents.set(node.key, parent);
  }
  return parents;
}

/** A machine can have interfaces in several subnets. The primary one decides where it is drawn. */
function primaryNic(vm: GraphNode): string | undefined {
  const profile = vm.resource?.properties?.networkProfile as
    | { networkInterfaces?: { id?: string; primary?: boolean; properties?: { primary?: boolean } }[] }
    | undefined;
  const nics = Array.isArray(profile?.networkInterfaces) ? profile.networkInterfaces : [];
  return nics.find((nic) => nic.properties?.primary ?? nic.primary)?.id?.toLowerCase();
}

const filed = new WeakMap<Graph, Filing>();

/** Files every resource once. The result is kept, as the sidebar and the graph both need it. */
export function fileResources(graph: Graph): Filing {
  const known = filed.get(graph);
  if (known) return known;

  const parents = findParents(graph);
  const children = Map.groupBy(graph.nodes.values(), ({ key }) => parents.get(key));
  const unitOf = new Map<string, string>();
  const isFolder = ({ key, type }: GraphNode) => type === VNET || type === SUBNET || type === VM || children.has(key);

  function folder(path: string, label: string, inside: GraphNode[], own: Pick<Folder, 'type' | 'node'>): Folder {
    const folders = sorted(inside.filter(isFolder)).map((node) =>
      folder(`${path}|${node.key}`, node.name, children.get(node.key) ?? [], { node }),
    );
    const nodes = sorted(inside.filter((node) => !isFolder(node)));
    for (const { key } of nodes) unitOf.set(key, path);
    if (own.node) unitOf.set(own.node.key, path);
    return { path, label, ...own, folders, nodes, ...totals(folders, nodes.length), units: [path, ...folders.flatMap(({ units }) => units)] };
  }

  function divide(nodes: GraphNode[], depth: number, parent: string): Folder[] {
    const level = LEVELS[depth];
    if (!level) {
      // Virtual networks first, each as a folder of its own, then everything outside them by type.
      const networks = folder(parent, '', nodes.filter(({ type }) => type === VNET), {}).folders;
      const types = Map.groupBy(nodes.filter(({ type }) => type !== VNET), ({ type }) => type);
      return [
        ...networks,
        ...[...types.keys()]
          .sort(byType)
          .map((type) => folder(`${parent}|${type}`, typeLabel(type), types.get(type)!, { type })),
      ];
    }
    const groups = Map.groupBy(nodes, level.of);
    return [...groups.keys()].sort(level.compare).map((name) => {
      const path = parent ? `${parent}|${name}` : name;
      const folders = divide(groups.get(name)!, depth + 1, path);
      return { path, label: level.label(name), folders, nodes: [], ...totals(folders, 0), units: folders.flatMap(({ units }) => units) };
    });
  }

  const filing = { folders: divide(children.get(undefined) ?? [], 0, ''), unitOf };
  filed.set(graph, filing);
  return filing;
}

const totals = (folders: Folder[], direct: number) => ({
  count: folders.reduce((sum, { count, node }) => sum + count + (node ? 1 : 0), direct),
});
