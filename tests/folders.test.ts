import { expect, it } from 'vitest';
import { allFolders, fileResources, type Folder } from '../src/folders';
import { buildGraph } from '../src/graph';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from '../src/sample';

const graph = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
const { folders, unitOf } = fileResources(graph);
const [subscription, unknown] = folders as [Folder, Folder];
const labels = (list: Folder[]) => list.map(({ label }) => label);
const find = (list: Folder[], label: string) => allFolders(list).find((folder) => folder.label === label)!;
const names = (folder: Folder) => folder.nodes.map(({ name }) => name);

it('files by subscription, then region, then network and non-network', () => {
  expect(labels(subscription.folders)).toEqual(['northeurope', 'westeurope', 'Global', 'Region unknown']);
  expect(labels(subscription.folders[1]!.folders)).toEqual(['Network resources', 'Non-network resources']);
  expect(unknown.label).toBe('Subscription unknown');
});

it('nests network > subnet > machine > disks and interfaces', () => {
  const network = subscription.folders[1]!.folders[0]!;
  expect(labels(network.folders)).toEqual(['vnet-shop', 'Load balancer', 'Network security group', 'Public IP address', 'Route table']);
  expect(labels(find([network], 'vnet-shop').folders)).toEqual(['snet-app', 'snet-data', 'snet-web']);
  expect(labels(find([network], 'snet-app').folders)).toEqual(['vm-orders-1', 'vm-orders-2']);
  expect(names(find([network], 'vm-orders-1'))).toEqual(['disk-orders-1', 'nic-orders-1']);
});

it('puts other resources with a private address in their subnet', () => {
  expect(names(find(folders, 'snet-gateway'))).toEqual(['agw-shop']);
  expect(names(find(folders, 'snet-aks'))).toEqual(['aks-nodes-vmss', 'aks-search']);
  expect(labels(find(folders, 'snet-data').folders)).toEqual(['pe-media', 'pe-sql', 'pe-vault']);
  expect(names(find(folders, 'pe-sql'))).toEqual(['nic-pe-sql']);
});

it('files every resource exactly once', () => {
  const all = allFolders(folders);
  const filed = all.flatMap(({ node, nodes }) => (node ? [node, ...nodes] : nodes)).map(({ key }) => key);
  expect(filed.sort()).toEqual([...graph.nodes.keys()].sort());
  expect([...unitOf.keys()].sort()).toEqual(filed);
  expect(subscription.count + unknown.count).toBe(graph.nodes.size);
});

it('treats both spellings of a region as one', () => {
  const [first, second] = SAMPLE_RESOURCES;
  const mixed = buildGraph([{ ...first!, location: 'West Europe' }, { ...second!, location: 'westeurope' }]);
  expect(labels(fileResources(mixed).folders[0]!.folders)).toEqual(['westeurope', 'Region unknown']);
});

it('rebuilds a network that is outside the loaded scope', () => {
  const partial = buildGraph(SAMPLE_RESOURCES.filter(({ name }) => /-orders-1$/.test(name)));
  const region = fileResources(partial).folders[0]!.folders[0]!;
  expect(region.label).toBe('westeurope');
  const vnet = find([region], 'vnet-shop');
  expect(vnet.node!.inScope).toBe(false);
  expect(names(find([vnet], 'vm-orders-1'))).toEqual(['disk-orders-1', 'nic-orders-1']);
});

it('keeps machines without a known subnet, and loose disks, in type folders', () => {
  const pick = (name: string) => SAMPLE_RESOURCES.find((resource) => resource.name === name)!;
  const { folders: found } = fileResources(buildGraph([pick('vm-orders-1'), { ...pick('disk-orders-2'), managedBy: undefined }]));
  expect(labels(find(found, 'Virtual machine').folders)).toEqual(['vm-orders-1']);
  expect(names(find(found, 'Managed disk'))).toEqual(['disk-orders-2']);
});

it('uses the primary interface when a machine is in several subnets', () => {
  const id = (path: string) => `/subscriptions/s/resourceGroups/g/providers/${path}`;
  const nic = (name: string, subnet: string) => ({
    id: id(`Microsoft.Network/networkInterfaces/${name}`), name, type: 'Microsoft.Network/networkInterfaces', location: 'uksouth',
    properties: { ipConfigurations: [{ properties: { subnet: { id: id(`Microsoft.Network/virtualNetworks/v/subnets/${subnet}`) } } }] },
  });
  const vm = {
    id: id('Microsoft.Compute/virtualMachines/vm'), name: 'vm', type: 'Microsoft.Compute/virtualMachines', location: 'uksouth',
    properties: { networkProfile: { networkInterfaces: ['a', 'b'].map((n) => ({ id: id(`Microsoft.Network/networkInterfaces/${n}`), properties: { primary: n === 'b' } })) } },
  };
  const { folders: found } = fileResources(buildGraph([vm, nic('a', 'one'), nic('b', 'two')]));
  expect(labels(find(found, 'two').folders)).toEqual(['vm']);
  expect(find(found, 'one').count).toBe(0);
});

it('puts parts of a resource inside it', () => {
  expect(names(find(folders, 'aa-shop'))).toEqual(['stop-idle-vms']);
  expect(names(find(folders, 'sql-shop'))).toEqual(['catalog', 'orders']);
  expect(names(find(folders, 'privatelink.vaultcore.azure.net'))).toEqual(['link-shop']);
});

it('files types without a name of their own under their ARM type', () => {
  const make = (type: string) => ({ id: `/subscriptions/s/resourceGroups/g/providers/${type}/x`, name: 'x', type, location: 'uksouth' });
  const region = fileResources(buildGraph([make('Microsoft.Foo/bars'), make('Microsoft.Network/novelties'), make('Microsoft.KeyVault/vaults')])).folders[0]!.folders[0]!;
  expect(region.folders.map((group) => labels(group.folders))).toEqual([['microsoft.network/novelties'], ['Key vault', 'microsoft.foo/bars']]);
});
