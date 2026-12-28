import type { Scope } from '../shared/scope';
import type { AppSettingsResult } from '../shared/settings';
import type { AzureResource, Hints, RoleAssignment } from './graph';

const MAX_PAGES = 20;
const MAX_RETRIES = 4;
const APPS_PER_REQUEST = 10;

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

async function post<T>(path: string, token: string, body: unknown, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) return response.json();
    if (response.status === 429 && attempt < MAX_RETRIES) {
      const seconds = Math.min(Number(response.headers.get('Retry-After')) || 5, 60);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      signal.throwIfAborted();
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
  path: string,
  token: string,
  scope: Scope,
  signal: AbortSignal,
  onProgress?: (loaded: number) => void,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  let skipToken: string | undefined;
  let pages = 0;
  do {
    const page: QueryPage<T> = await post(path, token, { scope, skipToken }, signal);
    rows.push(...page.data);
    skipToken = page.$skipToken;
    onProgress?.(rows.length);
  } while (skipToken && ++pages < MAX_PAGES);
  return { rows, truncated: Boolean(skipToken) };
}

const lastSegment = (id: string) => id.slice(id.lastIndexOf('/') + 1).toLowerCase();

async function loadRoles(scope: Scope, token: string, signal: AbortSignal, warnings: string[]): Promise<RoleAssignment[]> {
  const { rows, truncated } = await queryAll<{ principalId: string; roleId: string; scope: string }>(
    '/api/role-assignments', token, scope, signal,
  );
  if (truncated) warnings.push('There are too many role assignments to load them all, so some role links are missing.');
  if (rows.length === 0) return [];
  const definitions = await queryAll<{ id: string; name: string }>('/api/role-definitions', token, scope, signal);
  const names = new Map(definitions.rows.map(({ id, name }) => [lastSegment(id), name]));
  return rows.map(({ principalId, roleId, scope }) => ({
    principalId,
    scope,
    role: names.get(lastSegment(roleId)) ?? `(unnamed role ${lastSegment(roleId)})`,
  }));
}

async function loadSettings(
  resources: AzureResource[],
  token: string,
  signal: AbortSignal,
  warnings: string[],
): Promise<AppSettingsResult[]> {
  const apps = resources.filter(({ type }) => type.toLowerCase() === 'microsoft.web/sites').map(({ id }) => id);
  const results = new Map<string, AppSettingsResult>();
  let waiting = apps;
  for (let attempt = 0; waiting.length > 0 && attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      signal.throwIfAborted();
    }
    for (let i = 0; i < waiting.length; i += APPS_PER_REQUEST) {
      const page = await post<{ results: AppSettingsResult[] }>(
        '/api/app-settings', token, { ids: waiting.slice(i, i + APPS_PER_REQUEST) }, signal,
      );
      for (const result of page.results) results.set(result.id, result);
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
  readSettings: boolean,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<LoadResult> {
  const { rows: resources, truncated } = await queryAll<AzureResource>('/api/resources', token, scope, signal, onProgress);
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
      queryAll<{ type: string; total: number }>('/api/summary', token, scope, signal).then(({ rows }) => rows),
      null,
    ),
    optional(loadRoles(scope, token, signal, warnings), [], 'Role assignments could not be loaded.'),
    readSettings ? optional(loadSettings(resources, token, signal, warnings), [], 'App settings could not be loaded.') : [],
  ]);

  return { resources, typeCounts, truncated, hints: { roles, settings }, warnings };
}
