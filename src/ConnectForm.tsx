import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { tokenExpiry, tokenProblem } from './azure';
import { Brand } from './Brand';
import { SamplePreview } from './SamplePreview';
import type { Session } from './session';
import { ThemeSwitch } from './ThemeSwitch';

const TOKEN_COMMAND = 'az account get-access-token --resource https://management.azure.com';

// The preview is skipped entirely on small screens, where the form needs the room.
const wideScreen = window.matchMedia('(min-width: 960px)');
const subscribe = (onChange: () => void) => {
  wideScreen.addEventListener('change', onChange);
  return () => wideScreen.removeEventListener('change', onChange);
};

interface Props {
  session: Session;
  privateMode: boolean;
  onPrivateMode: (on: boolean) => void;
  error: string | null;
  /** Resources loaded so far, or null when idle. */
  progress: number | null;
  onSubmit: (token: string, scope: string, readSettings: boolean) => void;
  onCancel: () => void;
  onResetToken: () => void;
  onSample: () => void;
}

export function ConnectForm({ session, privateMode, onPrivateMode, error, progress, onSubmit, onCancel, onResetToken, onSample }: Props) {
  const [token, setToken] = useState('');
  const [scope, setScope] = useState(session.scope);
  const [readSettings, setReadSettings] = useState(session.appSettings);
  const showPreview = useSyncExternalStore(subscribe, () => wideScreen.matches);
  const loading = progress !== null;
  const savedProblem = session.token ? tokenProblem(session.token) : null;
  const saved = session.token !== '' && !savedProblem;
  const expiry = saved ? tokenExpiry(session.token) : null;

  return (
    <main className="connect">
      <div className="connect-panel">
        <header>
          <Brand />
          <ThemeSwitch />
        </header>
        <h1>See what your Azure resources depend on.</h1>
        <p className="lede">Choose a subscription or resource group. Atlas draws the links between the resources it finds.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(saved ? session.token : token, scope, readSettings);
          }}
        >
          {saved ? (
            <div className="field well saved">
              <p>
                <small>Bearer token</small>
                Saved{expiry && `, valid until ${expiry.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
              </p>
              <button type="button" onClick={onResetToken} disabled={loading}>
                Reset token
              </button>
            </div>
          ) : (
            <div className="field">
              <div className="well">
                <label htmlFor="token">Bearer token</label>
                <input
                  id="token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  aria-describedby="token-help"
                />
              </div>
              <div id="token-help" className="help">
                <CopyCommand />
                {savedProblem ? 'The saved token no longer works. ' : ''}
                The token stays in this browser until you reset it. Atlas reads from Azure and never changes anything.
              </div>
            </div>
          )}

          <div className="field">
            <div className="well">
              <label htmlFor="scope">Scope</label>
              <input
                id="scope"
                type="text"
                autoComplete="off"
                spellCheck={false}
                required
                placeholder="/subscriptions/…/resourceGroups/…"
                value={scope}
                onChange={(event) => setScope(event.target.value)}
                aria-describedby="scope-help"
              />
            </div>
            <div id="scope-help" className="help">
              A subscription ID, a resource group path, or its Azure portal link.
            </div>
          </div>

          <div className="field">
            <label className="check" htmlFor="settings">
              <input
                id="settings"
                type="checkbox"
                checked={readSettings}
                onChange={(event) => setReadSettings(event.target.checked)}
                aria-describedby="settings-help"
              />
              Find links in app settings
            </label>
            <div id="settings-help" className="help">
              App settings can hold secrets.{' '}
              {privateMode
                ? 'This browser reads them to find links, and never shows or saves their values.'
                : "The Atlas server reads them and passes on only each setting's name and the resource it points to."}{' '}
              This needs more than the Reader role.
            </div>
          </div>

          <div className="field">
            <label className="check" htmlFor="private">
              <input
                id="private"
                type="checkbox"
                role="switch"
                checked={privateMode}
                disabled={loading}
                onChange={(event) => onPrivateMode(event.target.checked)}
                aria-describedby="private-help"
              />
              Private mode
            </label>
            <div id="private-help" className="help">
              {privateMode
                ? 'On: this browser calls Azure directly, and your token does not go through the Atlas server.'
                : 'Off: requests go through the Atlas server, which does not store your token. Turn on to call Azure directly.'}
            </div>
          </div>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="primary" disabled={loading}>
              {loading ? 'Loading' : 'Build graph'}
            </button>
            {loading ? (
              <button type="button" onClick={onCancel}>
                Cancel
              </button>
            ) : (
              <button type="button" onClick={onSample}>
                Use sample data
              </button>
            )}
            <span role="status">{loading && progress > 0 && `${progress} resources so far`}</span>
          </div>
        </form>
      </div>
      {showPreview && <SamplePreview />}
    </main>
  );
}

function CopyCommand() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <span className="command">
      <code>{TOKEN_COMMAND}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : 'Copy the Azure CLI command'}
        onClick={() => {
          // If the browser refuses, the command can still be selected by hand.
          navigator.clipboard.writeText(TOKEN_COMMAND).then(
            () => setCopied(true),
            () => undefined,
          );
        }}
      >
        {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
      </button>
    </span>
  );
}
