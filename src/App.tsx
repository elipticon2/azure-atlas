import { ArrowsClockwiseIcon, KeyIcon, SidebarSimpleIcon, StackIcon, XIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SKIPPED_TYPES } from '../shared/resourceTypes';
import { formatScope, parseScope, type Scope } from '../shared/scope';
import type { ResourceActions } from './Actions';
import { AzureError, cleanToken, loadScope, tokenProblem, type LoadResult } from './azure';
import { Brand } from './Brand';
import { ConnectForm } from './ConnectForm';
import { Details } from './Details';
import { fileResources, pathsTo } from './folders';
import { buildGraph, relate } from './graph';
import { GraphCanvas, narrow } from './GraphCanvas';
import { connected, isolate, LEVELS } from './isolate';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from './sample';
import { ScopeEditor } from './ScopeEditor';
import {
  clearSession,
  EMPTY_SESSION,
  PRIVATE_KEY,
  readPrivateMode,
  readSession,
  type Session,
  SESSION_KEY,
  writePrivateMode,
  writeSession,
} from './session';
import { Sidebar } from './Sidebar';
import { ThemeSwitch } from './ThemeSwitch';

interface Loaded extends LoadResult {
  /** Null for the sample data. */
  source: { scope: Scope; readSettings: boolean } | null;
}

const SAMPLE: Loaded = {
  source: null,
  resources: SAMPLE_RESOURCES,
  hints: SAMPLE_HINTS,
  typeCounts: null,
  truncated: false,
  warnings: [],
};

export function App() {
  const [session, setSession] = useState(readSession);
  /** Azure is called from this browser instead of through the Worker. */
  const [privateMode, setPrivateMode] = useState(readPrivateMode);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The token has expired or Azure refused it. */
  const [tokenFailed, setTokenFailed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => !narrow.matches);
  const [selected, setSelected] = useState<string | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  /** The isolated resource and those expanded since. Empty when the whole graph is shown. */
  const [centers, setCenters] = useState<string[]>([]);
  const [showInferred, setShowInferred] = useState(true);
  const [showAccess, setShowAccess] = useState(true);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  // A token reset or replaced in one tab is reset or replaced in all of them, and private mode follows too.
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === PRIVATE_KEY) setPrivateMode(readPrivateMode());
      if (event.key !== null && event.key !== SESSION_KEY) return;
      const { token } = readSession();
      setSession((current) => ({ ...current, token }));
      if (!token) close();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const fullGraph = useMemo(() => loaded && buildGraph(loaded.resources, loaded.hints), [loaded]);
  const graph = useMemo(
    () =>
      loaded &&
      buildGraph(loaded.resources, {
        settings: showInferred ? loaded.hints.settings : [],
        roles: showAccess ? loaded.hints.roles : [],
      }),
    [loaded, showInferred, showAccess],
  );
  const inferredCount = useMemo(() => fullGraph?.edges.filter((edge) => edge.inferred).length ?? 0, [fullGraph]);
  const accessCount = useMemo(() => fullGraph?.edges.filter(({ kind }) => kind === 'access').length ?? 0, [fullGraph]);
  const related = useMemo(
    () => (graph && selected && graph.nodes.has(selected) ? relate(graph, selected) : null),
    [graph, selected],
  );
  const isolated = useMemo(() => {
    // A refresh, or switching off a kind of link, can remove a resource.
    const present = graph ? centers.filter((key) => graph.nodes.has(key)) : [];
    return graph && present.length > 0 ? isolate(graph, fileResources(graph).folders, present) : null;
  }, [graph, centers]);

  function remember(next: Session) {
    setSession(next);
    writeSession(next);
  }

  /** Resolves to true once the scope is loaded. */
  async function load(tokenInput: string, scopeInput: string, readSettings: boolean): Promise<boolean> {
    const token = cleanToken(tokenInput);
    const scope = parseScope(scopeInput);
    const problem = tokenProblem(token);
    setTokenFailed(problem !== null);
    if (problem || !scope) {
      setError(problem ?? 'Enter a subscription ID, or the path of a subscription or resource group.');
      return false;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(null);
    setProgress(0);
    remember({ ...session, token });
    try {
      const result = await loadScope(scope, token, { readSettings, privateMode }, controller.signal, setProgress);
      if (controller.signal.aborted) return false;
      const path = formatScope(scope);
      // A refresh keeps the view. Another scope starts afresh.
      if (!loaded?.source || formatScope(loaded.source.scope) !== path) resetView();
      setLoaded({ ...result, source: { scope, readSettings } });
      setSelected(null);
      remember({ token, scope: path, appSettings: readSettings });
      return true;
    } catch (cause) {
      if (controller.signal.aborted) return false;
      setTokenFailed(cause instanceof AzureError && cause.status === 401);
      setError(cause instanceof Error ? cause.message : 'Loading failed.');
      return false;
    } finally {
      if (request.current === controller) setProgress(null);
    }
  }

  function cancel() {
    request.current?.abort();
    setProgress(null);
  }

  function resetView() {
    setSelected(null);
    setHidden(new Set());
    setCenters([]);
    setShowInferred(true);
    setShowAccess(true);
  }

  /** Back to the connect screen. */
  function close() {
    cancel();
    setLoaded(null);
    setError(null);
    setTokenFailed(false);
    resetView();
  }

  /** Forgets the token. The scope stays filled in until the tab is closed. */
  function resetToken() {
    close();
    clearSession();
    setSession({ ...EMPTY_SESSION, scope: session.scope, appSettings: session.appSettings });
  }

  function select(key: string | null) {
    // Following a link to a hidden resource should reveal it.
    const unit = key && graph ? fileResources(graph).unitOf.get(key) : undefined;
    if (unit) {
      const covered = pathsTo(unit).filter((path) => hidden.has(path));
      if (covered.length > 0) setHidden(new Set([...hidden].filter((path) => !covered.includes(path))));
    }
    setSelected(key);
  }

  if (!loaded || !graph) {
    return (
      <ConnectForm
        session={session}
        privateMode={privateMode}
        onPrivateMode={(on) => {
          setPrivateMode(on);
          writePrivateMode(on);
        }}
        error={error}
        progress={progress}
        onSubmit={load}
        onCancel={cancel}
        onResetToken={resetToken}
        onSample={() => {
          close();
          setLoaded(SAMPLE);
        }}
      />
    );
  }

  const { source } = loaded;
  const skipped = loaded.typeCounts?.filter(({ type }) => SKIPPED_TYPES.includes(type.toLowerCase())) ?? [];
  const selectedNode = selected ? graph.nodes.get(selected) : undefined;

  const { unitOf } = fileResources(graph);
  const isShown = (key: string) => !hidden.has(unitOf.get(key)!);
  const nameOf = (key: string) => graph.nodes.get(key)!.name;
  const inView = !isolated || !selected || isolated.keys.has(selected);

  function actionsFor(key: string): ResourceActions {
    const only = isolated?.centers.length === 1 && isolated.centers[0] === key;
    const growing = isolated?.keys.has(key) && !isolated.centers.includes(key) ? isolated : null;
    return {
      onIsolate: only ? undefined : () => setCenters([key]),
      onExpand: growing ? () => setCenters([...growing.centers, key]) : undefined,
      more: growing ? [...connected(graph!, [key])].filter((other) => !growing.keys.has(other) && isShown(other)).length : 0,
      onShowAll: isolated ? () => setCenters([]) : undefined,
    };
  }
  const actions = selectedNode ? actionsFor(selectedNode.key) : null;

  return (
    <div className="workspace">
      <header className="topbar">
        <button
          type="button"
          className="icon"
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
          aria-label={sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar'}
          title={sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar'}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          <SidebarSimpleIcon size={18} />
        </button>
        <Brand />
        {source ? (
          <ScopeEditor
            name={source.scope.resourceGroup ?? `Subscription ${source.scope.subscriptionId}`}
            value={formatScope(source.scope)}
            loading={progress !== null}
            onChange={(scope) => load(session.token, scope, source.readSettings)}
            onCancel={cancel}
          />
        ) : (
          <span className="scope">
            <small>Scope</small>
            <span>Sample data</span>
          </span>
        )}
        <dl className="stats">
          <div>
            <dt>Resources</dt>
            <dd>{graph.nodes.size}</dd>
          </div>
          <div>
            <dt>Links</dt>
            <dd>{graph.edges.length}</dd>
          </div>
          {source && privateMode && (
            <div title="This browser calls Azure directly">
              <dt>Private mode</dt>
              <dd>On</dd>
            </div>
          )}
        </dl>
        <ThemeSwitch />
        {source && (
          <button type="button" onClick={() => void load(session.token, formatScope(source.scope), source.readSettings)} disabled={progress !== null}>
            <ArrowsClockwiseIcon size={16} />
            {progress === null ? 'Refresh' : 'Refreshing'}
          </button>
        )}
        <button type="button" onClick={source ? resetToken : close}>
          {source ? <KeyIcon size={16} /> : <XIcon size={16} />}
          {source ? 'Reset token' : 'Close sample'}
        </button>
      </header>
      {error && (
        <div className="banner" role="alert">
          <p>{error}</p>
          {tokenFailed && (
            <button type="button" onClick={resetToken}>
              Enter a new token
            </button>
          )}
        </div>
      )}
      {loaded.truncated && (
        <p className="banner">This scope is too large to load fully, so links may be missing. Try a resource group.</p>
      )}
      {loaded.warnings.map((warning) => (
        <p key={warning} className="banner notice">
          {warning}
        </p>
      ))}
      {isolated && (
        <div className="isolated" role="status">
          <p>
            <strong>{nameOf(isolated.centers[0]!)}</strong> and what is connected within {LEVELS} levels.
            {isolated.centers.length > 1 && ` Expanded: ${isolated.centers.slice(1).map(nameOf).join(', ')}.`}
          </p>
          <span className="total">
            {[...isolated.keys].filter(isShown).length} of {graph.nodes.size}
          </span>
          <button type="button" onClick={() => setCenters([])}>
            <StackIcon size={16} /> Show all
          </button>
        </div>
      )}
      <main className={sidebarOpen ? 'panes' : 'panes wide'}>
        <Sidebar
          open={sidebarOpen}
          graph={graph}
          hidden={hidden}
          onHidden={setHidden}
          inferredCount={inferredCount}
          showInferred={showInferred}
          onShowInferred={setShowInferred}
          accessCount={accessCount}
          showAccess={showAccess}
          onShowAccess={setShowAccess}
          selected={selected}
          onSelect={select}
          skipped={skipped}
          countsFailed={source !== null && loaded.typeCounts === null}
        />
        {graph.nodes.size === 0 ? (
          <p className="empty">Azure returned no resources for this scope.</p>
        ) : (
          <GraphCanvas
            graph={graph}
            isolated={isolated}
            hidden={hidden}
            selected={selected}
            related={related}
            actions={actions}
            onSelect={select}
          >
            {selectedNode && related && actions && (
              <Details key={selectedNode.key} graph={graph} node={selectedNode} related={related} actions={actions} inView={inView} onSelect={select} />
            )}
          </GraphCanvas>
        )}
      </main>
    </div>
  );
}
