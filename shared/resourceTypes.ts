/** Decides the folder. */
export type FolderGroup = 'network' | 'other';

export interface ResourceType {
  label: string;
  group: FolderGroup;
}

/** The resource types Atlas understands. Keys are lower-case ARM types. Folders list them in this order. */
export const RESOURCE_TYPES: Record<string, ResourceType> = {
  'microsoft.compute/virtualmachines': { label: 'Virtual machine', group: 'network' },
  'microsoft.compute/virtualmachinescalesets': { label: 'VM scale set', group: 'network' },
  'microsoft.containerservice/managedclusters': { label: 'AKS cluster', group: 'network' },
  'microsoft.network/networkinterfaces': { label: 'Network interface', group: 'network' },
  'microsoft.network/loadbalancers': { label: 'Load balancer', group: 'network' },
  'microsoft.network/applicationgateways': { label: 'Application gateway', group: 'network' },
  'microsoft.network/trafficmanagerprofiles': { label: 'Traffic Manager', group: 'network' },
  'microsoft.network/virtualnetworks': { label: 'Virtual network', group: 'network' },
  'microsoft.network/virtualnetworks/subnets': { label: 'Subnet', group: 'network' },
  'microsoft.network/networksecuritygroups': { label: 'Network security group', group: 'network' },
  'microsoft.network/publicipaddresses': { label: 'Public IP address', group: 'network' },
  'microsoft.network/privateendpoints': { label: 'Private endpoint', group: 'network' },

  'microsoft.keyvault/vaults': { label: 'Key vault', group: 'other' },
  'microsoft.web/sites': { label: 'App Service', group: 'other' },
  'microsoft.storage/storageaccounts': { label: 'Storage account', group: 'other' },
  'microsoft.web/serverfarms': { label: 'App Service plan', group: 'other' },
  'microsoft.sql/servers': { label: 'SQL server', group: 'other' },
  'microsoft.sql/servers/databases': { label: 'SQL database', group: 'other' },
  'microsoft.compute/disks': { label: 'Managed disk', group: 'other' },
  'microsoft.managedidentity/userassignedidentities': { label: 'Managed identity', group: 'other' },
};

export const GROUP_LABELS: Record<FolderGroup, string> = {
  network: 'Network resources',
  other: 'Non-network resources',
};
