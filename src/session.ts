/** What is remembered between visits, in this browser only, until the user resets it. */
export interface Session {
  /** Empty when none is saved. */
  token: string;
  /** The last scope that loaded, as text for the scope field. */
  scope: string;
  readSettings: boolean;
}

export const EMPTY_SESSION: Session = { token: '', scope: '', readSettings: true };
export const SESSION_KEY = 'azure-atlas.session';

export function readSession(): Session {
  try {
    const { token, scope, readSettings } = JSON.parse(localStorage.getItem(SESSION_KEY) ?? '') as Record<string, unknown>;
    if (typeof token !== 'string' || typeof scope !== 'string') return EMPTY_SESSION;
    return { token, scope, readSettings: readSettings !== false };
  } catch {
    return EMPTY_SESSION;
  }
}

/** Without browser storage, the token just lasts as long as the tab. */
export function writeSession(session: Session) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage is blocked or full.
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage is blocked, so nothing was saved.
  }
}
