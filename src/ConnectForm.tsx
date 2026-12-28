import { ArrowUpRightIcon, CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { SamplePreview } from './SamplePreview';

const TOKEN_COMMAND = 'az account get-access-token --resource https://management.azure.com';

// The preview is skipped entirely on small screens, where the form needs the room.
const wideScreen = window.matchMedia('(min-width: 960px)');
const subscribe = (onChange: () => void) => {
  wideScreen.addEventListener('change', onChange);
  return () => wideScreen.removeEventListener('change', onChange);
};

interface Props {
  error: string | null;
  /** Resources loaded so far, or null when idle. */
  progress: number | null;
  onSubmit: (token: string, scope: string, readSettings: boolean) => void;
  onCancel: () => void;
  onSample: () => void;
}

export function ConnectForm({ error, progress, onSubmit, onCancel, onSample }: Props) {
  const [token, setToken] = useState('');
  const [scope, setScope] = useState('');
  const [readSettings, setReadSettings] = useState(true);
  const showPreview = useSyncExternalStore(subscribe, () => wideScreen.matches);
  const loading = progress !== null;

  return (
    <main className="connect">
      <div className="connect-panel">
        <p className="brand">
          Azure <span>Atlas</span>
        </p>
        <h1>
          <span>See what your </span>
          <span>Azure resources </span>
          <span>depend on.</span>
        </h1>
        <p className="lede">Choose a subscription or resource group. Atlas draws the links between the resources it finds.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(token, scope, readSettings);
          }}
        >
          <div className="field">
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
            <div id="token-help" className="help">
              <CopyCommand />
              The token is kept in this tab's memory only. Atlas reads from Azure and never changes anything.
            </div>
          </div>

          <div className="field">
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
              App settings can hold secrets. The Atlas server reads them and passes on only each setting's name and the
              resource it points to. This needs more than the Reader role.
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
              <span className="orb">
                <ArrowUpRightIcon size={18} />
              </span>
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
