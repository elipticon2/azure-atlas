import { RESOURCE_TYPES } from '../shared/resourceTypes';
import type { AppSettingsResult } from '../shared/settings';

const SITE = 'microsoft.web/sites';
const SUBNET = 'microsoft.network/virtualnetworks/subnets';
const IDENTITY = 'microsoft.managedidentity/userassignedidentities';

export interface AzureResource {
  id: string;
  name: string;
  type: string;
  kind?: string;
  location?: string;
  resourceGroup?: string;
  subscriptionId?: string;
  managedBy?: string;
  identity?: unknown;
  sku?: unknown;
  tags?: Record<string, string> | null;
  properties?: Record<string, unknown>;
}

export interface GraphNode {
  /** Lower-cased ARM ID. Azure IDs are case-insensitive and arrive in mixed case. */
  key: string;
  id: string;
  name: string;
  type: string;
  resourceGroup: string;
  location?: string;
  /** False when something in scope refers to it but Azure did not return it for this scope. */
  inScope: boolean;
  resource?: AzureResource;
  /** Roles this resource's identity holds on something the graph does not draw, like a resource group. */
  otherRoles: { role: string; scope: string }[];
}

export interface RoleAssignment {
  principalId: string;
  role: string;
  scope: string;
}

/** Links that are not in the resources' own properties. */
export interface Hints {
  roles: RoleAssignment[];
  settings: Pick<AppSettingsResult, 'id' | 'links'>[];
}

/** `source` depends on `target`, or has access to it. */
export interface GraphEdge {
  id: string;
  kind: 'dependency' | 'access';
  source: string;
  target: string;
  /** For access, the name of the role. */
  relation: string;
  /** True when Azure does not state the link and it was worked out from app settings. */
  inferred: boolean;
  /** The properties that prove the link, for example "NIC nic-1: properties.ipConfigurations.subnet.id". */
  evidence: string[];
}

export interface Graph {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
}

interface ArmId {
  id: string;
  type: string;
  name: string;
  resourceGroup: string;
}

/** Returns the resource and each of its parents, deepest first. */
export function parseArmId(id: string): ArmId[] {
  const match = /^\/subscriptions\/[^/]+\/resourceGroups\/([^/]+)\/providers\/([^/]+)\/(.+)$/i.exec(id);
  if (!match) return [];
  const [, resourceGroup, namespace, path] = match as unknown as [string, string, string, string];
  // Ignore extension resources such as ".../providers/Microsoft.Insights/diagnosticSettings/x".
  const segments = path.split(/\/providers\//i)[0]!.replace(/\/+$/, '').split('/');
  const prefix = id.slice(0, id.length - path.length);
  const levels: ArmId[] = [];
  for (let end = segments.length - (segments.length % 2); end >= 2; end -= 2) {
    const used = segments.slice(0, end);
    levels.push({
      id: prefix + used.join('/'),
      type: `${namespace}/${used.filter((_, i) => i % 2 === 0).join('/')}`.toLowerCase(),
      name: used[end - 1]!,
      resourceGroup,
    });
  }
  return levels;
}

interface Rule {
  /** ARM type (without "microsoft.") holding the property. */
  on: string;
  path: RegExp;
  relation: string;
  /**
   * Azure records many links on both ends. A reversed rule marks the "back" end, where the
   * resource named in the property is the one that depends on the property's owner.
   */
  reverse?: true;
}

// First match wins. Anything unmatched is a plain "references" link from owner to target.
const RULES: Rule[] = [
  { on: '*', path: /^identity\.userAssignedIdentities/, relation: 'uses' },
  { on: '*', path: /privateEndpointConnections\./, relation: 'connects privately to', reverse: true },

  { on: 'containerservice/managedclusters', path: /subnetId$/i, relation: 'sits in' },
  { on: 'containerservice/managedclusters', path: /^properties\./, relation: 'uses' },

  { on: 'compute/virtualmachines', path: /networkInterfaces\./, relation: 'uses' },
  { on: 'compute/virtualmachines', path: /managedDisk\./, relation: 'uses' },
  { on: 'compute/virtualmachines', path: /virtualMachineScaleSet\./, relation: 'is part of' },
  // A scale set is a load balancer's or gateway's backend, though Azure states it on the scale set.
  {
    on: 'compute/virtualmachinescalesets',
    path: /(loadBalancer\w+|applicationGatewayBackendAddressPools|healthProbe)\./,
    relation: 'sends traffic to',
    reverse: true,
  },
  { on: 'compute/virtualmachines', path: /availabilitySet\./, relation: 'is part of' },
  { on: 'compute/availabilitysets', path: /virtualMachines\./, relation: 'is part of', reverse: true },
  { on: 'compute/proximityplacementgroups', path: /(virtualMachines|virtualMachineScaleSets|availabilitySets)\./, relation: 'is part of', reverse: true },
  { on: '*', path: /proximityPlacementGroup\./, relation: 'is part of' },
  { on: '*', path: /diskEncryptionSet\./, relation: 'is encrypted with' },
  { on: '*', path: /imageReference\./, relation: 'was created from' },
  { on: 'compute/snapshots', path: /creationData\./, relation: 'was created from' },
  { on: 'compute/images', path: /(sourceVirtualMachine|managedDisk|snapshot)\./, relation: 'was created from' },
  { on: 'compute/galleries/images/versions', path: /source/i, relation: 'was created from' },
  { on: 'compute/virtualmachinescalesets', path: /subnet\./, relation: 'sits in' },
  { on: 'compute/virtualmachinescalesets', path: /networkSecurityGroup\./, relation: 'is filtered by' },
  { on: 'compute/disks', path: /^managedBy/, relation: 'uses', reverse: true },
  { on: 'compute/disks', path: /creationData\./, relation: 'was created from' },

  { on: 'network/networkinterfaces', path: /virtualMachine\./, relation: 'uses', reverse: true },
  { on: 'network/networkinterfaces', path: /privateEndpoint\./, relation: 'uses', reverse: true },
  { on: 'network/networkinterfaces', path: /(loadBalancer\w+|applicationGatewayBackendAddressPools)\./, relation: 'sends traffic to', reverse: true },
  { on: 'network/networkinterfaces', path: /subnet\./, relation: 'sits in' },
  { on: 'network/networkinterfaces', path: /networkSecurityGroup\./, relation: 'is filtered by' },
  { on: 'network/networkinterfaces', path: /publicIPAddress\./i, relation: 'uses' },

  { on: 'network/publicipaddresses', path: /ipConfiguration\./, relation: 'uses', reverse: true },

  { on: 'network/networksecuritygroups', path: /(networkInterfaces|subnets)\./, relation: 'is filtered by', reverse: true },

  { on: 'network/virtualnetworks/subnets', path: /routeTable\./, relation: 'is routed by' },
  { on: 'network/virtualnetworks/subnets', path: /natGateway\./, relation: 'sends outbound traffic through' },
  { on: 'network/routetables', path: /^properties\.subnets\./, relation: 'is routed by', reverse: true },
  { on: 'network/natgateways', path: /^properties\.subnets\./, relation: 'sends outbound traffic through', reverse: true },
  { on: 'network/natgateways', path: /publicIp/i, relation: 'uses' },
  { on: 'network/publicipaddresses', path: /natGateway\./, relation: 'uses', reverse: true },
  { on: 'network/publicipaddresses', path: /publicIPPrefix\./i, relation: 'is part of' },
  { on: 'network/publicipprefixes', path: /publicIPAddresses\./i, relation: 'is part of', reverse: true },

  { on: 'network/privatednszones/virtualnetworklinks', path: /virtualNetwork\./, relation: 'resolves names for' },
  { on: 'network/dnsresolvers', path: /virtualNetwork\./, relation: 'resolves names for' },
  { on: 'network/connections', path: /^properties\./, relation: 'connects' },
  { on: 'network/virtualhubs', path: /virtualWan\./i, relation: 'is part of' },
  { on: 'network/virtualwans', path: /virtualHubs\./, relation: 'is part of', reverse: true },
  { on: 'network/azurefirewalls', path: /firewallPolicy\./, relation: 'is governed by' },
  { on: 'network/firewallpolicies', path: /^properties\.firewalls\./, relation: 'is governed by', reverse: true },
  { on: 'network/applicationgateways', path: /firewallPolicy\./, relation: 'is protected by' },
  {
    on: 'network/applicationgatewaywebapplicationfirewallpolicies',
    path: /(applicationGateways|httpListeners|pathBasedRules)\./,
    relation: 'is protected by',
    reverse: true,
  },
  { on: '*', path: /publicIPAddress\./i, relation: 'uses' },

  { on: 'network/virtualnetworks', path: /remoteVirtualNetwork\./, relation: 'is peered with' },
  { on: 'network/virtualnetworks/subnets', path: /networkSecurityGroup\./, relation: 'is filtered by' },
  {
    on: 'network/virtualnetworks/subnets',
    path: /(ipConfigurations|ipConfigurationProfiles|privateEndpoints|serviceAssociationLinks|resourceNavigationLinks)\./i,
    relation: 'sits in',
    reverse: true,
  },

  { on: 'network/loadbalancers', path: /backend\w*\./i, relation: 'sends traffic to' },
  { on: 'network/loadbalancers', path: /publicIPAddress\./i, relation: 'uses' },
  { on: 'network/loadbalancers', path: /subnet\./, relation: 'sits in' },

  { on: 'network/applicationgateways', path: /backend\w*\./i, relation: 'sends traffic to' },
  { on: 'network/applicationgateways', path: /publicIPAddress\./i, relation: 'uses' },
  { on: 'network/applicationgateways', path: /subnet\./, relation: 'sits in' },

  { on: 'network/trafficmanagerprofiles', path: /targetResourceId$/, relation: 'sends traffic to' },

  { on: 'network/privateendpoints', path: /LinkServiceConnections\./, relation: 'connects privately to' },
  { on: 'network/privateendpoints', path: /networkInterfaces\./, relation: 'uses' },
  { on: 'network/privateendpoints', path: /subnet\./, relation: 'sits in' },

  { on: 'web/sites', path: /serverFarmId/i, relation: 'runs on' },
  { on: 'web/sites', path: /subnetId/i, relation: 'sends outbound traffic through' },
  { on: 'web/sites/slots', path: /serverFarmId/i, relation: 'runs on' },
  { on: 'web/sites/slots', path: /subnetId/i, relation: 'sends outbound traffic through' },
  { on: '*', path: /(hostingEnvironmentProfile\.|managedEnvironmentId$|environmentId$)/i, relation: 'runs on' },
  { on: 'sql/servers/databases', path: /elasticPoolId$/i, relation: 'runs on' },
  { on: 'logic/workflows', path: /connections\./i, relation: 'uses' },
  { on: 'machinelearningservices/workspaces', path: /^properties\.(storageAccount|keyVault|applicationInsights|containerRegistry)$/i, relation: 'uses' },
  { on: 'eventgrid/systemtopics', path: /source$/i, relation: 'listens to' },

  { on: '*', path: /(workspaceResourceId|workspaceId|dataCollectionEndpointId)$/i, relation: 'sends logs to' },
  { on: '*', path: /(actionGroups?(Id|s)?|actions\.actionGroupId|groupIds)$/i, relation: 'notifies' },
  { on: 'insights/actiongroups', path: /^properties\./, relation: 'triggers' },
  { on: 'insights/autoscalesettings', path: /(targetResourceUri|metricResourceUri)$/i, relation: 'scales' },
  { on: 'insights/metricalerts', path: /scopes$/, relation: 'watches' },
  { on: 'insights/activitylogalerts', path: /scopes$/, relation: 'watches' },
  { on: 'insights/scheduledqueryrules', path: /scopes$/, relation: 'watches' },
  { on: 'alertsmanagement/smartdetectoralertrules', path: /scope$/, relation: 'watches' },

  // Gateways, firewalls, Bastion, databases and others all name their subnet in one of these ways.
  { on: '*', path: /(^|\.)([a-z]*subnet\.id|[a-z]*subnet(Arm)?(Resource)?Id)$/i, relation: 'sits in' },
];

/**
 * Firewall allow-lists: network ACLs on storage, key vaults and others, SQL and Cosmos DB network rules,
 * and App Service access restrictions. They say who may connect, not who does, so they are never links.
 */
const ALLOW_LIST =
  /(^|\.)(networkAcls|networkRuleSets?|virtualNetworkRules|ipRules|resourceAccessRules|(scm)?ipSecurityRestrictions)(\.|$)/i;

const DEFAULT_RULE: Omit<Rule, 'on' | 'path'> = { relation: 'references' };

function ruleFor(type: string, path: string) {
  const shortType = type.replace(/^microsoft\./, '');
  return RULES.find((rule) => (rule.on === '*' || rule.on === shortType) && rule.path.test(path)) ?? DEFAULT_RULE;
}

/** Finds every ARM ID in a value, including object keys (user-assigned identities are keyed by ID). */
function* findIds(value: unknown, path = ''): Generator<{ id: string; path: string }> {
  if (typeof value === 'string') {
    if (/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\//i.test(value)) yield { id: value, path };
  } else if (Array.isArray(value)) {
    for (const item of value) yield* findIds(item, path);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith('/')) yield* findIds(key, path);
      else yield* findIds(child, path ? `${path}.${key}` : key);
    }
  }
}

/** Subnets only exist inside their network's properties, so lift them out as resources of their own. */
function liftSubnets(resource: AzureResource): { owner: AzureResource; subnets: AzureResource[] } {
  const embedded = resource.properties?.subnets;
  if (resource.type.toLowerCase() !== 'microsoft.network/virtualnetworks' || !Array.isArray(embedded)) {
    return { owner: resource, subnets: [] };
  }
  const { subnets: _lifted, ...properties } = resource.properties!;
  return {
    owner: { ...resource, properties },
    subnets: (embedded as AzureResource[])
      .filter((subnet) => typeof subnet?.id === 'string')
      .map((subnet) => ({
        id: subnet.id,
        name: subnet.name ?? parseArmId(subnet.id)[0]?.name ?? subnet.id,
        type: 'microsoft.network/virtualnetworks/subnets',
        resourceGroup: resource.resourceGroup,
        subscriptionId: resource.subscriptionId,
        location: resource.location,
        properties: subnet.properties,
      })),
  };
}

export function buildGraph(input: AzureResource[], hints?: Hints): Graph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();

  for (const original of input) {
    const { owner, subnets } = liftSubnets(original);
    for (const resource of [owner, ...subnets]) {
      const key = resource.id.toLowerCase();
      nodes.set(key, {
        key,
        id: resource.id,
        name: resource.name,
        type: resource.type.toLowerCase(),
        resourceGroup: resource.resourceGroup ?? parseArmId(resource.id)[0]?.resourceGroup ?? '',
        location: resource.location,
        inScope: true,
        resource,
        otherRoles: [],
      });
    }
  }

  /** Maps an ID to a node. Sub-parts we don't draw, like an IP configuration, resolve to their parent. */
  function resolve(id: string): string | null {
    const levels = parseArmId(id);
    const known = levels.find((level) => nodes.has(level.id.toLowerCase()));
    if (known) return known.id.toLowerCase();
    const outside = levels.find((level) => level.type in RESOURCE_TYPES);
    if (!outside) return null;
    const key = outside.id.toLowerCase();
    nodes.set(key, { ...outside, key, inScope: false, otherRoles: [] });
    return key;
  }

  function link(source: string, target: string, relation: string, evidence: string, inferred = false) {
    if (source === target) return;
    const id = `${source}>${target}`;
    const existing = edges.get(id);
    if (!existing) edges.set(id, { id, kind: 'dependency', source, target, relation, inferred, evidence: [evidence] });
    else {
      if (existing.relation === DEFAULT_RULE.relation) existing.relation = relation;
      if (!existing.evidence.includes(evidence)) existing.evidence.push(evidence);
    }
  }

  for (const node of [...nodes.values()]) {
    const { identity, managedBy, properties } = node.resource!;
    for (const { id, path } of findIds({ identity, managedBy, properties })) {
      if (ALLOW_LIST.test(path)) continue;
      const other = resolve(id);
      if (!other) continue;
      // A parent listing its own children adds nothing: the child already depends on the parent.
      if (other.startsWith(`${node.key}/`) || node.key.startsWith(`${other}/`)) continue;
      const rule = ruleFor(node.type, path);
      const evidence = `${node.name}: ${path}`;
      if (rule.reverse) link(other, node.key, rule.relation, evidence);
      else link(node.key, other, rule.relation, evidence);
    }
  }

  for (const node of [...nodes.values()]) {
    const parent = parseArmId(node.id)[1];
    const parentKey = parent?.id.toLowerCase();
    // A subnet is often all that is known of a network in another resource group.
    if (parent && node.type === SUBNET) resolve(parent.id);
    if (parentKey && nodes.has(parentKey)) link(node.key, parentKey, 'is part of', `${node.name}: resource ID`);
  }

  /** Access is not dependency, so it never merges with a dependency between the same two resources. */
  function grant(source: string, target: string, role: string, evidence: string) {
    if (source === target) return;
    const id = `${source}>${target}>${role}`;
    const existing = edges.get(id);
    if (existing) existing.evidence.push(evidence);
    else edges.set(id, { id, kind: 'access', source, target, relation: role, inferred: false, evidence: [evidence] });
  }

  linkClusterNodes(nodes, link);
  locateNetworks(nodes, edges.values());

  // Explicit links are all in place by now, so an inferred one can only add evidence to them.
  if (hints) {
    addSettingLinks(nodes, hints.settings, link);
    addRoleLinks(nodes, hints.roles, resolve, grant);
  }

  return { nodes, edges: [...edges.values()] };
}

type Link = (source: string, target: string, relation: string, evidence: string, inferred?: boolean) => void;

/** Azure keeps a network in the same region as what sits in it, which locates a network outside the scope. */
function locateNetworks(nodes: Map<string, GraphNode>, edges: Iterable<GraphEdge>) {
  for (const { source, target, relation } of edges) {
    const subnet = nodes.get(target)!;
    if (relation !== 'sits in' || subnet.type !== SUBNET) continue;
    const network = nodes.get(parseArmId(subnet.id)[1]?.id.toLowerCase() ?? '');
    subnet.location ??= network?.location ?? nodes.get(source)!.location;
    if (network) network.location ??= subnet.location;
  }
}

/** AKS keeps its node pools in a resource group of its own and names only the group. */
function linkClusterNodes(nodes: Map<string, GraphNode>, link: Link) {
  const groupKey = (id: string, group: string) => `${id.split('/')[2]}/${group}`.toLowerCase();
  const clusters = new Map<string, GraphNode>();
  for (const node of nodes.values()) {
    const group = node.resource?.properties?.nodeResourceGroup;
    if (node.type === 'microsoft.containerservice/managedclusters' && typeof group === 'string') {
      clusters.set(groupKey(node.id, group), node);
    }
  }
  for (const node of nodes.values()) {
    if (node.type !== 'microsoft.compute/virtualmachinescalesets') continue;
    const cluster = clusters.get(groupKey(node.id, node.resourceGroup));
    if (cluster) link(cluster.key, node.key, 'runs its nodes on', `${cluster.name}: properties.nodeResourceGroup`);
  }
}


function addSettingLinks(nodes: Map<string, GraphNode>, settings: Hints['settings'], link: Link) {
  // These names are unique across Azure, so type and name are enough to identify a resource.
  const byName = new Map<string, string>();
  for (const node of nodes.values()) {
    byName.set(`${node.type}/${node.name.toLowerCase()}`, node.key);
    if (node.type === SITE) {
      const { defaultHostName, enabledHostNames } = node.resource?.properties ?? {};
      const hosts = [`${node.name}.azurewebsites.net`, defaultHostName, ...(Array.isArray(enabledHostNames) ? enabledHostNames : [])];
      for (const host of hosts) if (typeof host === 'string') byName.set(`${SITE}/${host.toLowerCase()}`, node.key);
    }
  }

  for (const app of settings) {
    const source = nodes.get(app.id.toLowerCase());
    if (!source) continue;
    for (const { setting, type, name, database } of app.links) {
      const lookup = `${type}/${name}`;
      let target = byName.get(lookup);
      if (!target) {
        // Known to exist only by name. Its resource group and ID can't be told from a setting.
        target = lookup;
        nodes.set(target, { key: target, id: '', name, type, resourceGroup: '', inScope: false, otherRoles: [] });
        byName.set(lookup, target);
      }
      const databaseKey = `${target}/databases/${database}`;
      link(source.key, database && nodes.has(databaseKey) ? databaseKey : target, 'is configured to use', `${source.name}: ${setting}`, true);
    }
  }
}

function addRoleLinks(nodes: Map<string, GraphNode>, roles: RoleAssignment[], resolve: (id: string) => string | null, grant: Link) {
  // A role names a principal ID. Work out which resource signs in as that principal.
  const holders = new Map<string, string>();
  for (const { key, type, resource } of [...nodes.values()]) {
    const identity = resource?.identity as
      | { principalId?: unknown; userAssignedIdentities?: Record<string, { principalId?: unknown } | null> }
      | null
      | undefined;
    if (typeof identity?.principalId === 'string') holders.set(identity.principalId.toLowerCase(), key);
    for (const [id, details] of Object.entries(identity?.userAssignedIdentities ?? {})) {
      const holder = typeof details?.principalId === 'string' && resolve(id);
      if (holder) holders.set((details!.principalId as string).toLowerCase(), holder);
    }
    const own = type === IDENTITY && resource?.properties?.principalId;
    if (typeof own === 'string') holders.set(own.toLowerCase(), key);
  }

  for (const { principalId, role, scope } of roles) {
    const holder = nodes.get(holders.get(principalId.toLowerCase()) ?? '');
    if (!holder) continue;
    const target = resolve(scope);
    if (target) grant(holder.key, target, role, `${holder.name}: role ${role} at ${scope}`);
    else holder.otherRoles.push({ role, scope });
  }
}

/** Everything reachable from a node through dependencies. Access does not count. `dependencies` follows edges forward, `dependents` follows them back. */
export function reach(graph: Graph, start: string, direction: 'dependencies' | 'dependents'): Set<string> {
  const next = new Map<string, string[]>();
  for (const { kind, source, target } of graph.edges) {
    if (kind === 'access') continue;
    const [from, to] = direction === 'dependencies' ? [source, target] : [target, source];
    const list = next.get(from);
    if (list) list.push(to);
    else next.set(from, [to]);
  }
  const seen = new Set([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const key of next.get(queue[i]!) ?? []) {
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(key);
      }
    }
  }
  seen.delete(start);
  return seen;
}

/** One role that lets a resource in, held by the resource itself or by a managed identity it uses. */
export interface Access {
  /** The resource at the other end. */
  other: string;
  role: string;
  via: GraphNode | null;
  evidence: string[];
  /** Links that make up the route, for highlighting. */
  route: string[];
}

export interface Related {
  dependencies: Set<string>;
  dependents: Set<string>;
  hasAccessTo: Access[];
  accessibleBy: Access[];
  /** Roles on something the graph does not draw, like a resource group. */
  widerAccess: { role: string; scope: string; via: GraphNode | null }[];
}

/** How a resource relates to all others. */
export function relate(graph: Graph, key: string): Related {
  const isIdentity = (id: string) => graph.nodes.get(id)?.type === IDENTITY;
  const grants = graph.edges.filter(({ kind }) => kind === 'access');
  const uses = graph.edges.filter(({ kind, target }) => kind === 'dependency' && isIdentity(target));
  const access = (other: string, edge: GraphEdge, use?: GraphEdge): Access => ({
    other,
    role: edge.relation,
    via: use ? graph.nodes.get(use.target)! : null,
    evidence: [...(use?.evidence ?? []), ...edge.evidence],
    route: use ? [use.id, edge.id] : [edge.id],
  });

  return {
    dependencies: reach(graph, key, 'dependencies'),
    dependents: reach(graph, key, 'dependents'),
    hasAccessTo: [
      ...grants.filter(({ source }) => source === key).map((edge) => access(edge.target, edge)),
      ...uses
        .filter(({ source }) => source === key)
        .flatMap((use) => grants.filter(({ source, target }) => source === use.target && target !== key).map((edge) => access(edge.target, edge, use))),
    ],
    accessibleBy: grants
      .filter(({ target }) => target === key)
      .flatMap((edge) => [
        access(edge.source, edge),
        ...uses.filter(({ source, target }) => target === edge.source && source !== key).map((use) => access(use.source, edge, use)),
      ]),
    widerAccess: [
      ...(graph.nodes.get(key)?.otherRoles ?? []).map((held) => ({ ...held, via: null })),
      ...uses
        .filter(({ source }) => source === key)
        .map(({ target }) => graph.nodes.get(target)!)
        .flatMap((via) => via.otherRoles.map((held) => ({ ...held, via }))),
    ],
  };
}
