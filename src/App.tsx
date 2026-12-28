import { ArrowsClockwiseIcon, SignOutIcon, StackIcon, XIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SKIPPED_TYPES } from '../shared/resourceTypes';
import { parseScope, type Scope } from '../shared/scope';
import type { ResourceActions } from './Actions';
import { cleanToken, loadScope, tokenProblem, type LoadResult } from './azure';
import { ConnectForm } from './ConnectForm';
import { Details } from './Details';
import { fileResources, pathsTo } from './folders';
import { buildGraph, relate } from './graph';
import { GraphCanvas } from './GraphCanvas';
import { connected, isolate, LEVELS } from './isolate';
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
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  /** The isolated resource and those expanded since. Empty when the whole graph is shown. */
  const [centers, setCenters] = useState<string[]>([]);
  const [showInferred, setShowInferred] = useState(true);
  const [showAccess, setShowAccess] = useState(true);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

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
    setHidden(new Set());
    setCenters([]);
    setShowInferred(true);
    setShowAccess(true);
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
        <strong className="brand">
          Azure <span>Atlas</span>
        </strong>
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
      <main className={selectedNode ? 'panes with-details' : 'panes'}>
        <Sidebar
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
          />
        )}
        {selectedNode && related && actions && (
          <Details graph={graph} node={selectedNode} related={related} actions={actions} inView={inView} onSelect={select} />
        )}
      </main>
    </div>
  );
}
