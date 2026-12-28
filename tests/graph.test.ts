import { describe, expect, it } from 'vitest';
import { buildGraph, parseArmId, reach, relate } from '../src/graph';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from '../src/sample';

const graph = buildGraph(SAMPLE_RESOURCES);
const key = (name: string) => {
  const found = [...graph.nodes.values()].filter((node) => node.name === name);
  expect(found, name).toHaveLength(1);
  return found[0]!.key;
};
const edge = (from: string, to: string) => graph.edges.find((e) => e.source === key(from) && e.target === key(to));
const names = (keys: Set<string>) => [...keys].map((k) => graph.nodes.get(k)!.name);

describe('buildGraph', () => {
  it.each([
    ['vm-orders-1', 'nic-orders-1', 'uses'],
    ['vm-orders-1', 'disk-orders-1', 'uses'],
    ['vm-orders-1', 'id-shop', 'uses'],
    ['nic-orders-1', 'snet-app', 'sits in'],
    ['snet-app', 'vnet-shop', 'is part of'],
    ['snet-app', 'nsg-app', 'is filtered by'],
    ['lb-orders', 'nic-orders-1', 'sends traffic to'],
    ['lb-orders', 'pip-orders', 'uses'],
    ['app-storefront', 'plan-shop', 'runs on'],
    ['app-storefront', 'snet-web', 'sends outbound traffic through'],
    ['orders', 'sql-shop', 'is part of'],
    ['pe-sql', 'sql-shop', 'connects privately to'],
    ['pe-sql', 'nic-pe-sql', 'uses'],
    ['tm-shop', 'app-storefront', 'sends traffic to'],
    ['tm-shop', 'pip-gateway', 'sends traffic to'],
    ['agw-shop', 'vmss-catalog', 'sends traffic to'],
    ['agw-shop', 'snet-gateway', 'sits in'],
    ['agw-shop', 'pip-gateway', 'uses'],
    ['vmss-catalog', 'snet-catalog', 'sits in'],
    ['aks-search', 'snet-aks', 'sits in'],
    ['aks-search', 'aks-nodes-vmss', 'runs its nodes on'],
  ])('%s -> %s (%s)', (from, to, relation) => {
    expect(edge(from, to)?.relation).toBe(relation);
    expect(edge(to, from), 'no backwards duplicate').toBeUndefined();
  });

  it('merges both ends of a link into one edge with both pieces of evidence', () => {
    expect(edge('vm-orders-1', 'nic-orders-1')?.evidence).toHaveLength(2);
  });

  it('ignores firewall allow-lists, and does not draw what only they mention', () => {
    const subnet = (name: string) => `/subscriptions/s/resourceGroups/g/providers/Microsoft.Network/virtualNetworks/v/subnets/${name}`;
    const make = (type: string, properties: Record<string, unknown>) => ({
      id: `/subscriptions/s/resourceGroups/g/providers/${type}/x`, name: 'x', type, properties,
    });
    const rules = [{ id: subnet('allowed') }];
    const result = buildGraph([
      make('Microsoft.Storage/storageAccounts', { networkAcls: { virtualNetworkRules: rules, resourceAccessRules: [{ resourceId: subnet('allowed') }] } }),
      make('Microsoft.KeyVault/vaults', { networkAcls: { virtualNetworkRules: rules } }),
      make('Microsoft.Sql/servers', { virtualNetworkRules: rules, networkRuleSet: { virtualNetworkRules: rules } }),
      make('Microsoft.Web/sites', {
        virtualNetworkSubnetId: subnet('used'),
        siteConfig: { ipSecurityRestrictions: [{ vnetSubnetResourceId: subnet('allowed') }], scmIpSecurityRestrictions: [{ vnetSubnetResourceId: subnet('allowed') }] },
      }),
    ]);
    expect(result.edges.map((e) => e.relation)).toEqual(['sends outbound traffic through', 'is part of']);
    expect([...result.nodes.values()].map((n) => n.name)).not.toContain('allowed');
  });

  it('marks referenced resources outside the scope', () => {
    expect(graph.nodes.get(key('vnet-hub'))?.inScope).toBe(false);
  });

  it('matches IDs regardless of case', () => {
    const upper = SAMPLE_RESOURCES.map((r, i) => (i % 2 ? { ...r, id: r.id.toUpperCase() } : r));
    expect(buildGraph(upper).nodes.size).toBe(graph.nodes.size);
  });

  it('copes with resources that have no properties', () => {
    const [first] = SAMPLE_RESOURCES;
    expect(buildGraph([{ ...first!, properties: undefined, identity: null }]).edges).toEqual([]);
  });
});

it('parses nested and extension IDs', () => {
  const id = '/subscriptions/s/resourceGroups/g/providers/Microsoft.Sql/servers/a/databases/b/providers/Microsoft.Insights/diagnosticSettings/c';
  expect(parseArmId(id).map((level) => level.type)).toEqual(['microsoft.sql/servers/databases', 'microsoft.sql/servers']);
});

it('follows dependencies and dependents transitively', () => {
  expect(names(reach(graph, key('vm-orders-1'), 'dependencies'))).toEqual(
    expect.arrayContaining(['nic-orders-1', 'snet-app', 'vnet-shop', 'nsg-app']),
  );
  expect(names(reach(graph, key('nsg-app'), 'dependents'))).toEqual(
    expect.arrayContaining(['snet-app', 'nic-orders-2', 'vm-orders-2', 'lb-orders']),
  );
});

describe('inferred links', () => {
  const full = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
  const node = (name: string) => [...full.nodes.values()].find((n) => n.name === name)!;
  const between = (from: string, to: string) => full.edges.find((e) => e.source === node(from).key && e.target === node(to).key);

  it.each([
    ['app-storefront', 'catalog', 'is configured to use'],
    ['app-storefront', 'func-checkout', 'is configured to use'],
    ['func-checkout', 'stshoparchive', 'is configured to use'],
  ])('%s -> %s (%s)', (from, to, relation) => {
    expect(between(from, to)).toMatchObject({ relation, inferred: true });
  });

  it('draws a resource known only by name as out of scope', () => {
    expect(node('stcompanyaudit')).toMatchObject({ inScope: false, id: '' });
  });

  it('records roles on a resource group without drawing a link', () => {
    expect(node('id-shop').otherRoles).toEqual([{ role: 'Reader', scope: expect.stringMatching(/rg-shop$/) }]);
  });

  it('leaves explicit links explicit', () => {
    const plan = node('plan-shop');
    const again = buildGraph(SAMPLE_RESOURCES, {
      settings: [],
      roles: [{ principalId: 'principal-app-storefront', role: 'Reader', scope: plan.id }],
    });
    const edge = again.edges.find((e) => e.source === node('app-storefront').key && e.target === plan.key)!;
    expect(edge).toMatchObject({ relation: 'runs on', inferred: false });
    expect(edge.evidence).toHaveLength(1);
    expect(again.edges).toContainEqual(expect.objectContaining({ kind: 'access', source: edge.source, target: plan.key, relation: 'Reader' }));
  });

  it('finds the principal of an identity that lives outside the scope', () => {
    const app = SAMPLE_RESOURCES.find((r) => r.name === 'app-storefront')!;
    const outside = app.id.replace(/providers.*/, 'providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-far');
    const vault = SAMPLE_RESOURCES.find((r) => r.name === 'kv-shop')!;
    const result = buildGraph([{ ...app, identity: { userAssignedIdentities: { [outside]: { principalId: 'P1' } } } }, vault], {
      settings: [],
      roles: [{ principalId: 'p1', role: 'Reader', scope: vault.id }],
    });
    expect(result.edges).toContainEqual(expect.objectContaining({ source: outside.toLowerCase(), target: vault.id.toLowerCase() }));
  });
});

describe('access', () => {
  const graph = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
  const key = (name: string) => [...graph.nodes.values()].find((n) => n.name === name)!.key;
  const list = (name: string, side: 'hasAccessTo' | 'accessibleBy') =>
    relate(graph, key(name))[side].map(({ other, role, via }) => [graph.nodes.get(other)!.name, role, via?.name ?? null]);

  it('follows the managed identities a resource uses', () => {
    expect(list('vm-orders-1', 'hasAccessTo')).toEqual([['kv-shop', 'Key Vault Secrets User', 'id-shop']]);
    expect(list('app-storefront', 'hasAccessTo')).toEqual([
      ['stshopmedia', 'Storage Blob Data Reader', null],
      ['kv-shop', 'Key Vault Secrets User', 'id-shop'],
    ]);
  });

  it('shows what an identity itself has access to', () => {
    expect(list('id-shop', 'hasAccessTo')).toEqual([['kv-shop', 'Key Vault Secrets User', null]]);
  });

  it('shows who has access to a resource', () => {
    const names = list('kv-shop', 'accessibleBy').map(([name, , via]) => `${name}, ${via}`);
    expect(names.sort()).toEqual(['app-storefront, id-shop', 'func-checkout, id-shop', 'id-shop, null', 'vm-orders-1, id-shop', 'vm-orders-2, id-shop']);
  });

  it('does not count access as dependency', () => {
    expect(relate(graph, key('id-shop')).dependencies.size).toBe(0);
    expect(relate(graph, key('kv-shop')).dependents).not.toContain(key('id-shop'));
  });

  it('passes on roles on wider scopes', () => {
    expect(relate(graph, key('vm-orders-1')).widerAccess).toMatchObject([{ role: 'Reader', via: { name: 'id-shop' } }]);
  });

  it('keeps every role between the same two resources', () => {
    const scope = graph.nodes.get(key('kv-shop'))!.id;
    const twice = buildGraph(SAMPLE_RESOURCES, {
      settings: [],
      roles: ['Reader', 'Key Vault Reader'].map((role) => ({ principalId: 'principal-shop', role, scope })),
    });
    expect(relate(twice, key('id-shop')).hasAccessTo.map(({ role }) => role)).toEqual(['Reader', 'Key Vault Reader']);
  });
});
