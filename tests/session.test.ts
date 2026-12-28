import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatScope, parseScope } from '../shared/scope';
import { tokenExpiry, tokenProblem } from '../src/azure';
import { clearSession, EMPTY_SESSION, readPrivateMode, readSession, SESSION_KEY, writePrivateMode, writeSession } from '../src/session';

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
  const session = { token: 'a.b.c', scope: `/subscriptions/${SUB}`, appSettings: true };
  writeSession(session);
  expect(readSession()).toEqual(session);
  clearSession();
  expect(readSession()).toEqual(EMPTY_SESSION);
  expect(store.size).toBe(0);
});

it('leaves app settings off unless the user turned them on', () => {
  expect(EMPTY_SESSION.appSettings).toBe(false);
  // Saved while it was still on by default.
  store.set(SESSION_KEY, JSON.stringify({ token: 'a.b.c', scope: '', readSettings: true }));
  expect(readSession()).toEqual({ token: 'a.b.c', scope: '', appSettings: false });
});

it('keeps private mode when the token is reset, and leaves it off by default', () => {
  expect(readPrivateMode()).toBe(false);
  writePrivateMode(true);
  clearSession();
  expect(readPrivateMode()).toBe(true);
  writePrivateMode(false);
  expect(readPrivateMode()).toBe(false);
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
