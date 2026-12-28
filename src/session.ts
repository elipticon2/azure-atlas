/** What is remembered between visits, in this browser only, until the user resets it. */
export interface Session {
  /** Empty when none is saved. */
  token: string;
  /** The last scope that loaded, as text for the scope field. */
  scope: string;
  /** Whether to look for links in app settings, which can hold secrets. Off until the user turns it on. */
  appSettings: boolean;
}

export const EMPTY_SESSION: Session = { token: '', scope: '', appSettings: false };
export const SESSION_KEY = 'azure-atlas.session';

export function readSession(): Session {
  try {
    const { token, scope, appSettings } = JSON.parse(localStorage.getItem(SESSION_KEY) ?? '') as Record<string, unknown>;
    if (typeof token !== 'string' || typeof scope !== 'string') return EMPTY_SESSION;
    return { token, scope, appSettings: appSettings === true };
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

/** Kept apart from the session, so that resetting the token does not quietly switch private mode off. */
export const PRIVATE_KEY = 'azure-atlas.private';

export function readPrivateMode(): boolean {
  try {
    return localStorage.getItem(PRIVATE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writePrivateMode(on: boolean) {
  try {
    if (on) localStorage.setItem(PRIVATE_KEY, 'on');
    else localStorage.removeItem(PRIVATE_KEY);
  } catch {
    // Storage is blocked, so the choice lasts as long as the tab.
  }
}
