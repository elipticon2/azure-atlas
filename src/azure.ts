import { queryBody, readAppSettings, RESOURCE_GRAPH_URL, retryDelay, type QueryName } from '../shared/azureApi';
import type { Scope } from '../shared/scope';
import type { AppSettingsResult } from '../shared/settings';
import type { AzureResource, Hints, RoleAssignment } from './graph';

const MAX_PAGES = 20;
const MAX_RETRIES = 4;
/** Apps whose settings are read at the same time. The Worker accepts no more than this. */
const APPS_AT_ONCE = 10;

export class AzureError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface QueryPage<T> {
  data: T[];
  $skipToken?: string;
}

export interface LoadResult {
  resources: AzureResource[];
  /** Counts for every type in scope, or null if that query failed. */
  typeCounts: { type: string; total: number }[] | null;
  /** True when loading stopped at the page limit, so the graph is incomplete. */
  truncated: boolean;
  hints: Hints;
  /** Parts of the inferred links that could not be loaded, in words for the user. */
  warnings: string[];
}

/** Accepts a raw token, "Bearer <token>", or the JSON that `az account get-access-token` prints. */
export function cleanToken(input: string): string {
  const text = input.trim();
  const fromJson = /"accessToken"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  return (fromJson ?? text).replace(/^Bearer\s+/i, '').replace(/^"|"$/g, '').trim();
}

function tokenClaims(token: string): { exp?: number; aud?: string } | null {
  try {
    const payload = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload));
  } catch {
    return null;
  }
}

export function tokenExpiry(token: string): Date | null {
  const exp = tokenClaims(token)?.exp;
  return exp ? new Date(exp * 1000) : null;
}

/** Spots tokens that cannot work, before sending them. Azure still does the real validation. */
export function tokenProblem(token: string, now = Date.now()): string | null {
  const claims = tokenClaims(token);
  if (!claims) {
    return 'This does not look like an Azure access token. Copy the whole token and try again.';
  }
  if (claims.exp && claims.exp * 1000 <= now) return 'This token has expired. Get a new one and paste it here.';
  if (claims.aud && !/^https:\/\/management\.(core\.windows\.net|azure\.com)\/?$/i.test(claims.aud)) {
    return `This token is for ${claims.aud}. Atlas needs one for https://management.azure.com.`;
  }
  return null;
}

/** How requests get to Azure. The two routes must never be mixed: private mode promises that the token skips the Worker. */
interface Route {
  query: (name: QueryName, scope: Scope, skipToken?: string) => Promise<Response>;
  settings: (ids: string[]) => Promise<AppSettingsResult[]>;
}

async function send(url: string, init: RequestInit, signal: AbortSignal, unreachable: string): Promise<Response> {
  try {
    return await fetch(url, { method: 'POST', cache: 'no-store', signal, ...init });
  } catch {
    signal.throwIfAborted();
    throw new AzureError(0, unreachable);
  }
}

/** Through the Worker, which forwards to Azure. */
function viaWorker(token: string, signal: AbortSignal): Route {
  const post = (path: string, body: unknown) =>
    send(
      `/api/${path}`,
      { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      signal,
      'Could not reach the Atlas server. Check your connection.',
    );
  return {
    query: (name, scope, skipToken) => post(name, { scope, skipToken }),
    settings: async (ids) => {
      const response = await retried(() => post('app-settings', { ids }), signal);
      return ((await response.json()) as { results: AppSettingsResult[] }).results;
    },
  };
}

/** Private mode: straight from this browser to Azure. */
function direct(token: string, signal: AbortSignal): Route {
  const post = (url: string, body?: string) =>
    send(
      url,
      {
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        body,
        credentials: 'omit',
        redirect: 'error',
      },
      signal,
      'Could not reach Azure from this browser. Check your connection, or whether something blocks management.azure.com.',
    );
  return {
    query: (name, scope, skipToken) => post(RESOURCE_GRAPH_URL, queryBody(name, scope, skipToken)),
    settings: async (ids) => {
      const results = await Promise.all(ids.map((id) => readAppSettings(id, post)));
      signal.throwIfAborted();
      return results;
    },
  };
}

async function pause(seconds: number, signal: AbortSignal) {
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  signal.throwIfAborted();
}

/** Waits and tries again while Azure is busy, and turns any other failure into words. */
async function retried(request: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await request();
    if (response.ok) return response;
    if (response.status === 429 && attempt < MAX_RETRIES) {
      // Azure does not always let a page read the delay, so there is one to fall back on.
      await pause(Math.min(retryDelay(response.headers) ?? 5 * (attempt + 1), 60), signal);
      continue;
    }
    const payload = await response.json().catch(() => null);
    const detail: string = payload?.error?.message ?? 'Azure did not explain why.';
    if (response.status === 401) throw new AzureError(401, `Azure rejected the token. ${detail}`);
    if (response.status === 403) throw new AzureError(403, `This token cannot read that scope. ${detail}`);
    throw new AzureError(response.status, `Loading failed (${response.status}). ${detail}`);
  }
}

async function queryAll<T>(
  route: Route,
  name: QueryName,
  scope: Scope,
  signal: AbortSignal,
  onProgress?: (loaded: number) => void,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  let skipToken: string | undefined;
  let pages = 0;
  do {
    const response = await retried(() => route.query(name, scope, skipToken), signal);
    const page: QueryPage<T> = await response.json();
    rows.push(...page.data);
    skipToken = page.$skipToken;
    onProgress?.(rows.length);
  } while (skipToken && ++pages < MAX_PAGES);
  return { rows, truncated: Boolean(skipToken) };
}

const lastSegment = (id: string) => id.slice(id.lastIndexOf('/') + 1).toLowerCase();

async function loadRoles(route: Route, scope: Scope, signal: AbortSignal, warnings: string[]): Promise<RoleAssignment[]> {
  const { rows, truncated } = await queryAll<{ principalId: string; roleId: string; scope: string }>(
    route, 'role-assignments', scope, signal,
  );
  if (truncated) warnings.push('There are too many role assignments to load them all, so some role links are missing.');
  if (rows.length === 0) return [];
  const definitions = await queryAll<{ id: string; name: string }>(route, 'role-definitions', scope, signal);
  const names = new Map(definitions.rows.map(({ id, name }) => [lastSegment(id), name]));
  return rows.map(({ principalId, roleId, scope }) => ({
    principalId,
    scope,
    role: names.get(lastSegment(roleId)) ?? `(unnamed role ${lastSegment(roleId)})`,
  }));
}

async function loadSettings(
  route: Route,
  resources: AzureResource[],
  signal: AbortSignal,
  warnings: string[],
): Promise<AppSettingsResult[]> {
  const apps = resources.filter(({ type }) => type.toLowerCase() === 'microsoft.web/sites').map(({ id }) => id);
  const results = new Map<string, AppSettingsResult>();
  let waiting = apps;
  for (let attempt = 0; waiting.length > 0 && attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await pause(5, signal);
    for (let i = 0; i < waiting.length; i += APPS_AT_ONCE) {
      const batch = waiting.slice(i, i + APPS_AT_ONCE);
      for (const result of await route.settings(batch)) results.set(result.id, result);
    }
    waiting = apps.filter((id) => results.get(id)?.status === 429);
  }

  const all = [...results.values()];
  const denied = all.filter(({ status }) => status === 401 || status === 403).length;
  const failed = all.filter(({ status }) => status !== 200).length - denied;
  if (denied) {
    warnings.push(
      `The settings of ${denied} of ${apps.length} apps could not be read. The Reader role does not allow it; Website Contributor does.`,
    );
  }
  if (failed) warnings.push(`Azure did not return the settings of ${failed} of ${apps.length} apps. Try Refresh.`);
  return all;
}

export async function loadScope(
  scope: Scope,
  token: string,
  { readSettings, privateMode }: { readSettings: boolean; privateMode: boolean },
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<LoadResult> {
  const route = (privateMode ? direct : viaWorker)(token, signal);
  const { rows: resources, truncated } = await queryAll<AzureResource>(route, 'resources', scope, signal, onProgress);
  const warnings: string[] = [];

  /** The graph is still useful without the extras, so their failures don't stop the load. */
  async function optional<T>(work: Promise<T>, fallback: T, warning?: string): Promise<T> {
    try {
      return await work;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof AzureError)) throw error;
      if (warning) warnings.push(`${warning} ${error.message}`);
      return fallback;
    }
  }

  const [typeCounts, roles, settings] = await Promise.all([
    optional(
      queryAll<{ type: string; total: number }>(route, 'summary', scope, signal).then(({ rows }) => rows),
      null,
    ),
    optional(loadRoles(route, scope, signal, warnings), [], 'Role assignments could not be loaded.'),
    readSettings ? optional(loadSettings(route, resources, signal, warnings), [], 'App settings could not be loaded.') : [],
  ]);

  return { resources, typeCounts, truncated, hints: { roles, settings }, warnings };
}
