import type { GraphNode } from './graph';

// Microsoft's Azure architecture icons, unmodified. See "Icons" in the README for the terms.
const files = import.meta.glob<string>('./icons/*.svg', { eager: true, query: '?url', import: 'default' });
const icon = (name: string) => files[`./icons/${name}.svg`]!;

const BY_TYPE: Record<string, string> = {
  'microsoft.compute/virtualmachines': icon('virtual-machine'),
  'microsoft.compute/virtualmachinescalesets': icon('vm-scale-set'),
  'microsoft.containerservice/managedclusters': icon('kubernetes-service'),
  'microsoft.network/networkinterfaces': icon('network-interface'),
  'microsoft.network/loadbalancers': icon('load-balancer'),
  'microsoft.network/applicationgateways': icon('application-gateway'),
  'microsoft.network/trafficmanagerprofiles': icon('traffic-manager'),
  'microsoft.network/virtualnetworks': icon('virtual-network'),
  'microsoft.network/virtualnetworks/subnets': icon('subnet'),
  'microsoft.network/networksecuritygroups': icon('network-security-group'),
  'microsoft.network/publicipaddresses': icon('public-ip-address'),
  'microsoft.network/privateendpoints': icon('private-endpoint'),
  'microsoft.keyvault/vaults': icon('key-vault'),
  'microsoft.web/sites': icon('app-service'),
  'microsoft.storage/storageaccounts': icon('storage-account'),
  'microsoft.web/serverfarms': icon('app-service-plan'),
  'microsoft.sql/servers': icon('sql-server'),
  'microsoft.sql/servers/databases': icon('sql-database'),
  'microsoft.compute/disks': icon('disk'),
  'microsoft.managedidentity/userassignedidentities': icon('managed-identity'),
};

export const SUBSCRIPTION_ICON = icon('subscription');
export const typeIcon = (type: string): string | undefined => BY_TYPE[type];

/** Function apps share a type with web apps but have an icon of their own. */
export const nodeIcon = (node: GraphNode) =>
  node.type === 'microsoft.web/sites' && node.resource?.kind?.toLowerCase().includes('functionapp')
    ? icon('function-app')
    : typeIcon(node.type);
