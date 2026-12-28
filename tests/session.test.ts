import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatScope, parseScope } from '../shared/scope';
import { tokenExpiry, tokenProblem } from '../src/azure';
import { clearSession, EMPTY_SESSION, readSession, SESSION_KEY, writeSession } from '../src/session';

const SUB = '11111111-2222-3333-4444-555555555555';
let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the session until it is cleared', () => {
  const session = { token: 'a.b.c', scope: `/subscriptions/${SUB}`, readSettings: false };
  writeSession(session);
  expect(readSession()).toEqual(session);
  clearSession();
  expect(readSession()).toEqual(EMPTY_SESSION);
  expect(store.size).toBe(0);
});

it.each(['', 'not json', 'null', '{"token":5,"scope":""}'])('ignores a damaged session: %s', (text) => {
  store.set(SESSION_KEY, text);
  expect(readSession()).toEqual(EMPTY_SESSION);
});

it('works when the browser blocks storage', () => {
  const blocked = () => {
    throw new Error('blocked');
  };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  expect(readSession()).toEqual(EMPTY_SESSION);
  expect(() => writeSession(EMPTY_SESSION)).not.toThrow();
  expect(clearSession).not.toThrow();
});

it.each([{ subscriptionId: SUB }, { subscriptionId: SUB, resourceGroup: 'rg-(a).b' }])('writes a scope that reads back the same: %o', (scope) =>
  expect(parseScope(formatScope(scope))).toEqual(scope),
);

it('reads when a token expires', () => {
  const token = `x.${btoa(JSON.stringify({ exp: 2_000_000_000 }))}.x`;
  expect(tokenExpiry(token)).toEqual(new Date(2_000_000_000_000));
  expect(tokenExpiry('nonsense')).toBeNull();
  expect(tokenProblem(token, 2_000_000_000_000)).toMatch(/expired/);
});
