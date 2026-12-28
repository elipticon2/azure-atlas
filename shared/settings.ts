/** What one app setting points to. Deliberately has no field for the setting's value. */
export interface SettingLink {
  /** For example "app setting DB_CONNECTION". */
  setting: string;
  /** Lower-case ARM type of the target. */
  type: string;
  /** Lower-case globally unique name. For web apps this is the full host name. */
  name: string;
  /** SQL database name, when the setting says which one. */
  database?: string;
}

export interface AppSettingsResult {
  id: string;
  /** HTTP status from Azure: 200, or the first failure. */
  status: number;
  links: SettingLink[];
}

const STORAGE = 'microsoft.storage/storageaccounts';
const SQL = 'microsoft.sql/servers';
const VAULT = 'microsoft.keyvault/vaults';
const SITE = 'microsoft.web/sites';

const HOSTS: [type: string, pattern: RegExp][] = [
  [STORAGE, /(?<![\w.-])([a-z0-9]{3,24})(?:-secondary)?\.(?:privatelink\.)?(?:blob|queue|table|file|dfs|(?:z\d+\.)?web)\.core\.windows\.net(?![\w-])/gi],
  [SQL, /(?<![\w.-])([a-z0-9-]{1,63})\.(?:privatelink\.)?database\.windows\.net(?![\w-])/gi],
  [VAULT, /(?<![\w.-])([a-z0-9-]{3,24})\.(?:privatelink\.)?vault(?:core)?\.azure\.net(?![\w-])/gi],
  [SITE, /(?<![\w.-])((?:[a-z0-9-]+\.){1,2}azurewebsites\.net)(?![\w-])/gi],
];

/** Finds the resources a setting refers to. The value itself never leaves this function. */
export function findSettingLinks(label: string, key: string, value: string): SettingLink[] {
  const setting = `${label} ${key}`;
  const found = new Map<string, SettingLink>();
  const add = (type: string, name: string, database?: string) => {
    const lower = name.toLowerCase();
    found.set(`${type}/${lower}`, { setting, type, name: lower, ...(database && { database: database.toLowerCase() }) });
  };

  for (const [type, pattern] of HOSTS) {
    for (const match of value.matchAll(pattern)) {
      const database = type === SQL ? /(?:Initial Catalog|Database)\s*=\s*([^;"']+)/i.exec(value)?.[1]?.trim() : undefined;
      add(type, match[1]!, database);
    }
  }
  // Storage connection strings name the account without its host.
  const account = /(?:^|;)\s*AccountName=([a-z0-9]{3,24})(?=;|\s*$)/i.exec(value);
  if (account && !/AccountEndpoint=/i.test(value)) add(STORAGE, account[1]!);
  // Identity-based connections, such as AzureWebJobsStorage__accountName.
  if (/__accountName$/i.test(key) && /^[a-z0-9]{3,24}$/i.test(value)) add(STORAGE, value);
  const vault = /@Microsoft\.KeyVault\([^)]*VaultName=([a-z0-9-]{3,24})/i.exec(value);
  if (vault) add(VAULT, vault[1]!);

  return [...found.values()];
}
