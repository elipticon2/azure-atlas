export type Category = 'network' | 'compute' | 'web' | 'data' | 'security';

export interface ResourceType {
  label: string;
  code: string;
  category: Category;
}

/** The resource types version one understands. Keys are lower-case ARM types. */
export const RESOURCE_TYPES: Record<string, ResourceType> = {
  'microsoft.network/virtualnetworks': { label: 'Virtual network', code: 'VNET', category: 'network' },
  'microsoft.network/virtualnetworks/subnets': { label: 'Subnet', code: 'SNET', category: 'network' },
  'microsoft.network/networksecuritygroups': { label: 'Network security group', code: 'NSG', category: 'network' },
  'microsoft.network/networkinterfaces': { label: 'Network interface', code: 'NIC', category: 'network' },
  'microsoft.network/publicipaddresses': { label: 'Public IP address', code: 'IP', category: 'network' },
  'microsoft.network/loadbalancers': { label: 'Load balancer', code: 'LB', category: 'network' },
  'microsoft.network/privateendpoints': { label: 'Private endpoint', code: 'PE', category: 'network' },
  'microsoft.compute/virtualmachines': { label: 'Virtual machine', code: 'VM', category: 'compute' },
  'microsoft.compute/disks': { label: 'Managed disk', code: 'DISK', category: 'compute' },
  'microsoft.web/serverfarms': { label: 'App Service plan', code: 'PLAN', category: 'web' },
  'microsoft.web/sites': { label: 'Web or function app', code: 'APP', category: 'web' },
  'microsoft.storage/storageaccounts': { label: 'Storage account', code: 'ST', category: 'data' },
  'microsoft.sql/servers': { label: 'SQL server', code: 'SQL', category: 'data' },
  'microsoft.sql/servers/databases': { label: 'SQL database', code: 'DB', category: 'data' },
  'microsoft.keyvault/vaults': { label: 'Key vault', code: 'KV', category: 'security' },
  'microsoft.managedidentity/userassignedidentities': { label: 'Managed identity', code: 'ID', category: 'security' },
};

export const CATEGORY_LABELS: Record<Category, string> = {
  network: 'Network',
  compute: 'Compute',
  web: 'Web',
  data: 'Data',
  security: 'Security and identity',
};
