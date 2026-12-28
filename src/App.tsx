import { ArrowsClockwiseIcon, SignOutIcon, XIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RESOURCE_TYPES } from '../shared/resourceTypes';
import { parseScope, type Scope } from '../shared/scope';
import { cleanToken, loadScope, tokenProblem, type LoadResult } from './azure';
import { ConnectForm } from './ConnectForm';
import { Details } from './Details';
import { buildGraph, reach } from './graph';
import { GraphCanvas } from './GraphCanvas';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from './sample';
import { Sidebar } from './Sidebar';

interface Loaded extends LoadResult {
  /** Null for the sample data. */
  source: { scope: Scope; token: string; readSettings: boolean } | null;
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
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<ReadonlySet<string>>(new Set());
  const [showInferred, setShowInferred] = useState(true);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const fullGraph = useMemo(() => loaded && buildGraph(loaded.resources, loaded.hints), [loaded]);
  const graph = useMemo(
    () => (showInferred ? fullGraph : loaded && buildGraph(loaded.resources)),
    [fullGraph, loaded, showInferred],
  );
  const inferredCount = useMemo(() => fullGraph?.edges.filter((edge) => edge.inferred).length ?? 0, [fullGraph]);
  const related = useMemo(
    () =>
      graph && selected && graph.nodes.has(selected)
        ? { dependencies: reach(graph, selected, 'dependencies'), dependents: reach(graph, selected, 'dependents') }
        : null,
    [graph, selected],
  );

  async function load(scope: Scope, token: string, readSettings: boolean) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(null);
    setProgress(0);
    try {
      const result = await loadScope(scope, token, readSettings, controller.signal, setProgress);
      setLoaded({ ...result, source: { scope, token, readSettings } });
      setSelected(null);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'Loading failed.');
    } finally {
      if (request.current === controller) setProgress(null);
    }
  }

  function submit(tokenInput: string, scopeInput: string, readSettings: boolean) {
    const token = cleanToken(tokenInput);
    const scope = parseScope(scopeInput);
    const problem = tokenProblem(token);
    if (problem) setError(problem);
    else if (!scope) setError('Enter a subscription ID, or the path of a subscription or resource group.');
    else void load(scope, token, readSettings);
  }

  function reset() {
    request.current?.abort();
    setLoaded(null);
    setProgress(null);
    setError(null);
    setSelected(null);
    setHiddenTypes(new Set());
    setShowInferred(true);
  }

  function select(key: string | null) {
    // Following a link to a hidden resource should reveal it.
    const type = key && graph?.nodes.get(key)?.type;
    if (type && hiddenTypes.has(type)) {
      const next = new Set(hiddenTypes);
      next.delete(type);
      setHiddenTypes(next);
    }
    setSelected(key);
  }

  if (!loaded || !graph) {
    return (
      <ConnectForm
        error={error}
        progress={progress}
        onSubmit={submit}
        onCancel={reset}
        onSample={() => {
          reset();
          setLoaded(SAMPLE);
        }}
      />
    );
  }

  const { source } = loaded;
  const skipped = loaded.typeCounts?.filter(({ type }) => !(type.toLowerCase() in RESOURCE_TYPES)) ?? [];
  const selectedNode = selected ? graph.nodes.get(selected) : undefined;

  return (
    <div className="workspace">
      <header className="topbar">
        <strong className="brand">Azure Atlas</strong>
        <span className="scope" title={source?.scope.subscriptionId}>
          {source ? (source.scope.resourceGroup ?? `Subscription ${source.scope.subscriptionId}`) : 'Sample data'}
        </span>
        <span className="count">
          {graph.nodes.size} resources, {graph.edges.length} links
        </span>
        {source && (
          <button type="button" onClick={() => void load(source.scope, source.token, source.readSettings)} disabled={progress !== null}>
            <ArrowsClockwiseIcon size={16} />
            {progress === null ? 'Refresh' : 'Refreshing'}
          </button>
        )}
        <button type="button" onClick={reset}>
          {source ? <SignOutIcon size={16} /> : <XIcon size={16} />}
          {source ? 'Disconnect' : 'Close sample'}
        </button>
      </header>
      {error && (
        <p className="banner" role="alert">
          {error}
        </p>
      )}
      {loaded.truncated && (
        <p className="banner">This scope is too large to load fully, so links may be missing. Try a resource group.</p>
      )}
      {loaded.warnings.map((warning) => (
        <p key={warning} className="banner notice">
          {warning}
        </p>
      ))}
      <main className={selectedNode ? 'panes with-details' : 'panes'}>
        <Sidebar
          graph={graph}
          hiddenTypes={hiddenTypes}
          onHiddenTypes={setHiddenTypes}
          inferredCount={inferredCount}
          showInferred={showInferred}
          onShowInferred={setShowInferred}
          selected={selected}
          onSelect={select}
          skipped={skipped}
          countsFailed={source !== null && loaded.typeCounts === null}
        />
        {graph.nodes.size === 0 ? (
          <p className="empty">Azure returned no supported resources for this scope.</p>
        ) : (
          <GraphCanvas graph={graph} hiddenTypes={hiddenTypes} selected={selected} related={related} onSelect={select} />
        )}
        {selectedNode && related && (
          <Details graph={graph} node={selectedNode} related={related} onSelect={select} />
        )}
      </main>
    </div>
  );
}
