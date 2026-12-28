import type { AzureResource, Hints } from './graph';

const SUB = '00000000-0000-0000-0000-000000000000';
const rid = (path: string, group = 'rg-shop') => `/subscriptions/${SUB}/resourceGroups/${group}/providers/${path}`;
const ref = (path: string, group?: string) => ({ id: rid(path, group) });

function res(path: string, properties: Record<string, unknown>, extra: Partial<AzureResource> = {}): AzureResource {
  const [namespace, ...parts] = path.split('/');
  return {
    id: rid(path),
    name: parts.at(-1)!,
    type: `${namespace}/${parts.filter((_, i) => i % 2 === 0).join('/')}`,
    location: 'westeurope',
    resourceGroup: 'rg-shop',
    subscriptionId: SUB,
    properties,
    ...extra,
  };
}

const VNET = 'Microsoft.Network/virtualNetworks/vnet-shop';
const LB = 'Microsoft.Network/loadBalancers/lb-orders';
const IDENTITY = 'Microsoft.ManagedIdentity/userAssignedIdentities/id-shop';

const GLOBAL = { location: 'global' };
const PRIVATE_ZONE = 'Microsoft.Network/privateDnsZones/privatelink.vaultcore.azure.net';
const NORTH = { location: 'northeurope' };
const VNET_NORTH = 'Microsoft.Network/virtualNetworks/vnet-shop-north';
const GATEWAY = 'Microsoft.Network/applicationGateways/agw-shop';
const NODE_GROUP = 'MC_rg-shop_aks-search_northeurope';

const IMAGE = 'Microsoft.Compute/galleries/gal_shop/images/catalog';

const scaleSet = (subnet: string, backends = {}, imageReference = {}) => ({
  virtualMachineProfile: {
    storageProfile: { imageReference },
    networkProfile: {
      networkInterfaceConfigurations: [
        { properties: { ipConfigurations: [{ properties: { subnet: ref(`${VNET_NORTH}/subnets/${subnet}`), ...backends } }] } },
      ],
    },
  },
});

const vm = (n: number) => [
  res(
    `Microsoft.Compute/virtualMachines/vm-orders-${n}`,
    {
      hardwareProfile: { vmSize: 'Standard_D2s_v5' },
      storageProfile: { osDisk: { managedDisk: ref(`Microsoft.Compute/disks/disk-orders-${n}`) } },
      networkProfile: { networkInterfaces: [ref(`Microsoft.Network/networkInterfaces/nic-orders-${n}`)] },
    },
    { identity: { type: 'UserAssigned', userAssignedIdentities: { [rid(IDENTITY)]: {} } } },
  ),
  res(
    `Microsoft.Compute/disks/disk-orders-${n}`,
    { diskSizeGB: 128 },
    { managedBy: rid(`Microsoft.Compute/virtualMachines/vm-orders-${n}`) },
  ),
  res(`Microsoft.Network/networkInterfaces/nic-orders-${n}`, {
    virtualMachine: ref(`Microsoft.Compute/virtualMachines/vm-orders-${n}`),
    ipConfigurations: [
      {
        name: 'primary',
        properties: {
          subnet: ref(`${VNET}/subnets/snet-app`),
          loadBalancerBackendAddressPools: [ref(`${LB}/backendAddressPools/orders`)],
        },
      },
    ],
  }),
];

const endpoint = (name: string, target: string) => [
  res(`Microsoft.Network/privateEndpoints/pe-${name}`, {
    subnet: ref(`${VNET}/subnets/snet-data`),
    networkInterfaces: [ref(`Microsoft.Network/networkInterfaces/nic-pe-${name}`)],
    privateLinkServiceConnections: [{ properties: { privateLinkServiceId: rid(target) } }],
  }),
  res(`Microsoft.Network/networkInterfaces/nic-pe-${name}`, {
    privateEndpoint: ref(`Microsoft.Network/privateEndpoints/pe-${name}`),
    ipConfigurations: [{ properties: { subnet: ref(`${VNET}/subnets/snet-data`) } }],
  }),
];

/** An invented online shop, shaped like real Resource Graph output. */
export const SAMPLE_RESOURCES: AzureResource[] = [
  res(VNET, {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] },
    subnets: [
      { ...ref(`${VNET}/subnets/snet-app`), name: 'snet-app', properties: { addressPrefix: '10.20.1.0/24', networkSecurityGroup: ref('Microsoft.Network/networkSecurityGroups/nsg-app'), routeTable: ref('Microsoft.Network/routeTables/rt-app') } },
      { ...ref(`${VNET}/subnets/snet-web`), name: 'snet-web', properties: { addressPrefix: '10.20.2.0/24' } },
      { ...ref(`${VNET}/subnets/snet-data`), name: 'snet-data', properties: { addressPrefix: '10.20.3.0/24' } },
    ],
    virtualNetworkPeerings: [{ properties: { remoteVirtualNetwork: ref('Microsoft.Network/virtualNetworks/vnet-hub', 'rg-hub') } }],
  }),
  res('Microsoft.Network/networkSecurityGroups/nsg-app', { subnets: [ref(`${VNET}/subnets/snet-app`)] }),
  res('Microsoft.Network/routeTables/rt-app', { routes: [], subnets: [ref(`${VNET}/subnets/snet-app`)] }),
  res('Microsoft.Network/publicIPAddresses/pip-orders', { ipConfiguration: ref(`${LB}/frontendIPConfigurations/public`) }),
  res(LB, {
    frontendIPConfigurations: [{ properties: { publicIPAddress: ref('Microsoft.Network/publicIPAddresses/pip-orders') } }],
    backendAddressPools: [
      { properties: { backendIPConfigurations: [1, 2].map((n) => ref(`Microsoft.Network/networkInterfaces/nic-orders-${n}/ipConfigurations/primary`)) } },
    ],
  }),
  ...vm(1),
  ...vm(2),
  res(IDENTITY, { principalId: 'principal-shop' }),
  res('Microsoft.Web/serverfarms/plan-shop', { numberOfWorkers: 2 }, { sku: { name: 'P1v3' } }),
  ...['app-storefront', 'func-checkout'].map((name) =>
    res(
      `Microsoft.Web/sites/${name}`,
      { serverFarmId: rid('Microsoft.Web/serverfarms/plan-shop'), virtualNetworkSubnetId: rid(`${VNET}/subnets/snet-web`) },
      {
        identity: {
          type: 'SystemAssigned, UserAssigned',
          principalId: `principal-${name}`,
          userAssignedIdentities: { [rid(IDENTITY)]: {} },
        },
      },
    ),
  ),
  res('Microsoft.Sql/servers/sql-shop', { version: '12.0' }),
  res('Microsoft.Sql/servers/sql-shop/databases/catalog', { status: 'Online' }),
  res('Microsoft.Sql/servers/sql-shop/databases/orders', { status: 'Online' }),
  // Allows a subnet through its firewall. That is not a dependency, so no link to snet-web appears.
  res('Microsoft.Storage/storageAccounts/stshopmedia', {
    accessTier: 'Hot',
    networkAcls: { defaultAction: 'Deny', virtualNetworkRules: [{ id: rid(`${VNET}/subnets/snet-web`), action: 'Allow' }] },
  }),
  res('Microsoft.Storage/storageAccounts/stshoparchive', { accessTier: 'Cool' }),
  res('Microsoft.KeyVault/vaults/kv-shop', { enableRbacAuthorization: true }),
  ...endpoint('sql', 'Microsoft.Sql/servers/sql-shop'),
  ...endpoint('vault', 'Microsoft.KeyVault/vaults/kv-shop'),
  ...endpoint('media', 'Microsoft.Storage/storageAccounts/stshopmedia'),

  res('Microsoft.CognitiveServices/accounts/ai-shop', { provisioningState: 'Succeeded' }, { kind: 'OpenAI' }),
  res('Microsoft.Automation/automationAccounts/aa-shop', { state: 'Ok' }),
  res('Microsoft.Automation/automationAccounts/aa-shop/runbooks/stop-idle-vms', { runbookType: 'PowerShell' }),
  res('Microsoft.Compute/galleries/gal_shop', {}, NORTH),
  res(IMAGE, { osType: 'Linux' }, NORTH),
  res(PRIVATE_ZONE, { numberOfRecordSets: 2 }, GLOBAL),
  res(`${PRIVATE_ZONE}/virtualNetworkLinks/link-shop`, { virtualNetwork: ref(VNET) }, GLOBAL),
  res('Microsoft.Network/dnsZones/shop.example', { numberOfRecordSets: 4 }, GLOBAL),
  res(
    'Microsoft.Network/trafficManagerProfiles/tm-shop',
    {
      trafficRoutingMethod: 'Performance',
      endpoints: ['Microsoft.Web/sites/app-storefront', 'Microsoft.Network/publicIPAddresses/pip-gateway'].map((target) => ({
        properties: { targetResourceId: rid(target) },
      })),
    },
    GLOBAL,
  ),
  res(
    VNET_NORTH,
    {
      addressSpace: { addressPrefixes: ['10.30.0.0/16'] },
      subnets: ['snet-gateway', 'snet-catalog', 'snet-aks'].map((name) => ({ ...ref(`${VNET_NORTH}/subnets/${name}`), name, properties: {} })),
    },
    NORTH,
  ),
  res('Microsoft.Network/publicIPAddresses/pip-gateway', { ipConfiguration: ref(`${GATEWAY}/frontendIPConfigurations/public`) }, NORTH),
  res(
    GATEWAY,
    {
      gatewayIPConfigurations: [{ properties: { subnet: ref(`${VNET_NORTH}/subnets/snet-gateway`) } }],
      frontendIPConfigurations: [{ properties: { publicIPAddress: ref('Microsoft.Network/publicIPAddresses/pip-gateway') } }],
    },
    NORTH,
  ),
  res(
    'Microsoft.Compute/virtualMachineScaleSets/vmss-catalog',
    scaleSet('snet-catalog', { applicationGatewayBackendAddressPools: [ref(`${GATEWAY}/backendAddressPools/catalog`)] }, ref(IMAGE)),
    NORTH,
  ),
  res(
    'Microsoft.ContainerService/managedClusters/aks-search',
    { nodeResourceGroup: NODE_GROUP, agentPoolProfiles: [{ name: 'nodes', vnetSubnetID: rid(`${VNET_NORTH}/subnets/snet-aks`) }] },
    NORTH,
  ),
  res('Microsoft.Compute/virtualMachineScaleSets/aks-nodes-vmss', scaleSet('snet-aks'), {
    ...NORTH,
    id: rid('Microsoft.Compute/virtualMachineScaleSets/aks-nodes-vmss', NODE_GROUP),
    resourceGroup: NODE_GROUP,
  }),
];

const storage = 'microsoft.storage/storageaccounts';

export const SAMPLE_HINTS: Hints = {
  roles: [
    { principalId: 'principal-shop', role: 'Key Vault Secrets User', scope: rid('Microsoft.KeyVault/vaults/kv-shop') },
    { principalId: 'principal-app-storefront', role: 'Storage Blob Data Reader', scope: rid('Microsoft.Storage/storageAccounts/stshopmedia/blobServices/default/containers/images') },
    { principalId: 'principal-shop', role: 'Reader', scope: `/subscriptions/${SUB}/resourceGroups/rg-shop` },
  ],
  settings: [
    {
      id: rid('Microsoft.Web/sites/app-storefront'),
      links: [
        { setting: 'connection string Catalog', type: 'microsoft.sql/servers', name: 'sql-shop', database: 'catalog' },
        { setting: 'app setting CHECKOUT_URL', type: 'microsoft.web/sites', name: 'func-checkout.azurewebsites.net' },
      ],
    },
    {
      id: rid('Microsoft.Web/sites/func-checkout'),
      links: [
        { setting: 'app setting ORDERS_DB', type: 'microsoft.sql/servers', name: 'sql-shop', database: 'orders' },
        { setting: 'app setting ARCHIVE_ACCOUNT', type: storage, name: 'stshoparchive' },
        { setting: 'app setting AUDIT_LOG', type: storage, name: 'stcompanyaudit' },
      ],
    },
  ],
};
