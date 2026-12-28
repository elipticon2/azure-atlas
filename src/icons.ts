import { RESOURCE_TYPES } from '../shared/resourceTypes';
import type { GraphNode } from './graph';

// Microsoft's Azure architecture icons, unmodified. See "Icons" in the README for the terms.
const files = import.meta.glob<string>('./icons/*.svg', { eager: true, query: '?url', import: 'default' });
const icon = (name: string) => files[`./icons/${name}.svg`]!;

export const SUBSCRIPTION_ICON = icon('subscription');
export const typeIcon = (type: string): string => icon(RESOURCE_TYPES[type]?.icon ?? 'resource');

/** Some services share a type but have icons of their own. */
const BY_KIND: [type: string, kind: RegExp, icon: string][] = [
  ['microsoft.web/sites', /workflowapp/i, 'logic-app'],
  ['microsoft.web/sites', /functionapp/i, 'function-app'],
  ['microsoft.cognitiveservices/accounts', /^openai$/i, 'openai'],
  ['microsoft.cognitiveservices/accounts', /^aiservices$/i, 'ai-foundry'],
];

export function nodeIcon({ type, resource }: GraphNode): string {
  const special = BY_KIND.find((entry) => entry[0] === type && entry[1].test(resource?.kind ?? ''));
  return special ? icon(special[2]) : typeIcon(type);
}
