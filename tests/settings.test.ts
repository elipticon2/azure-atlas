import { expect, it } from 'vitest';
import { findSettingLinks } from '../shared/settings';

const targets = (key: string, value: string) =>
  findSettingLinks('app setting', key, value).map(({ type, name, database }) => [type.split('/')[1], name, ...(database ? [database] : [])].join(':'));

it.each([
  ['URL', 'https://stmedia.blob.core.windows.net/images?sig=x', ['storageaccounts:stmedia']],
  ['URL', 'https://stsite.z6.web.core.windows.net/', ['storageaccounts:stsite']],
  ['X', 'AccountName=stone;AccountKey=abc==', ['storageaccounts:stone']],
  ['AzureWebJobsStorage__accountName', 'stfunc', ['storageaccounts:stfunc']],
  ['DB', 'Server=tcp:SQL1.database.windows.net,1433;Database=Shop;', ['servers:sql1:shop']],
  ['DB', 'jdbc:sqlserver://sql1.privatelink.database.windows.net:1433', ['servers:sql1']],
  ['S', '@Microsoft.KeyVault(SecretUri=https://kv-one.vault.azure.net/secrets/a/)', ['vaults:kv-one']],
  ['S', '@Microsoft.KeyVault(VaultName=kv-one;SecretName=a)', ['vaults:kv-one']],
  ['API', 'https://api.azurewebsites.net/v1', ['sites:api.azurewebsites.net']],
  ['API', 'https://api-h4sh.westeurope-01.azurewebsites.net', ['sites:api-h4sh.westeurope-01.azurewebsites.net']],
])('%s=%s', (key, value, expected) => expect(targets(key, value)).toEqual(expected));

it.each([
  ['X', 'https://blob.core.windows.net.evil.example/'],
  ['X', 'just some text'],
  ['X', 'AccountEndpoint=https://c.documents.azure.com;AccountName=notstorage;'],
  ['PG', 'Server=pg1.postgres.database.azure.com;Database=shop'],
])('ignores %s=%s', (key, value) => expect(targets(key, value)).toEqual([]));
