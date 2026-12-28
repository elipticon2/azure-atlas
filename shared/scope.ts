export interface Scope {
  subscriptionId: string;
  resourceGroup?: string;
}

const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SUBSCRIPTION_ID = new RegExp(`^${GUID}$`, 'i');
// Azure allows letters, digits, _ - . ( ) in resource group names. Quotes and backslashes
// are excluded, which is also what makes the name safe to place in a query string.
// A trailing dot is not allowed either, which rules out ".." as a path segment.
const RESOURCE_GROUP = /^[\p{L}\p{N}_\-.()]{0,89}[\p{L}\p{N}_\-()]$/u;

export function isScope(value: unknown): value is Scope {
  if (typeof value !== 'object' || value === null) return false;
  const { subscriptionId, resourceGroup } = value as Record<string, unknown>;
  return (
    typeof subscriptionId === 'string' &&
    SUBSCRIPTION_ID.test(subscriptionId) &&
    (resourceGroup === undefined || (typeof resourceGroup === 'string' && RESOURCE_GROUP.test(resourceGroup)))
  );
}

/** Splits a web app's ARM ID into checked parts, or returns null if it is anything else. */
export function parseSiteId(id: unknown): (Required<Scope> & { name: string }) | null {
  if (typeof id !== 'string') return null;
  const match = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/Microsoft\.Web\/sites\/([a-z0-9-]{1,60})$/i.exec(id);
  if (!match) return null;
  const site = { subscriptionId: match[1]!, resourceGroup: match[2]!, name: match[3]! };
  return isScope(site) ? site : null;
}

/** The path that `parseScope` reads back as the same scope. */
export function formatScope({ subscriptionId, resourceGroup }: Scope): string {
  return `/subscriptions/${subscriptionId}${resourceGroup ? `/resourceGroups/${resourceGroup}` : ''}`;
}

/** Accepts a subscription ID, a subscription or resource group path, or a portal URL containing one. */
export function parseScope(input: string): Scope | null {
  const text = input.trim();
  if (SUBSCRIPTION_ID.test(text)) return { subscriptionId: text.toLowerCase() };

  const match = new RegExp(`/subscriptions/(${GUID})(?:/resourceGroups/([^/?#]+))?(/[^?#]*)?`, 'i').exec(text);
  if (!match) return null;
  // Don't silently widen "/subscriptions/x/something-else" to the whole subscription.
  const rest = match[3]?.replace(/\/+$/, '') ?? '';
  if (!match[2] && rest && !/^\/overview$/i.test(rest)) return null;

  let resourceGroup: string | undefined;
  try {
    resourceGroup = match[2] && decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  const scope: Scope = { subscriptionId: match[1]!.toLowerCase(), ...(resourceGroup && { resourceGroup }) };
  return isScope(scope) ? scope : null;
}
