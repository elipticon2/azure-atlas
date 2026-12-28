import { PauseIcon, PlayIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { buildGraph, reach } from './graph';
import { GraphCanvas, reducedMotion } from './GraphCanvas';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from './sample';
import { Tally } from './Tally';

const GRAPH = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
const NOTHING_HIDDEN: ReadonlySet<string> = new Set();
const STEP_MS = 3500;

/** Resources worth tracing, chosen to show both directions. */
const TOUR = ['snet-app', 'func-checkout', 'kv-shop', 'vm-orders-1', 'sql-shop'].map(
  (name) => [...GRAPH.nodes.values()].find((node) => node.name === name)!.key,
);

/** The real graph running on the sample data, tracing one resource at a time to show what Atlas does. */
export function SamplePreview() {
  const [selected, setSelected] = useState(TOUR[0]!);
  const [playing, setPlaying] = useState(!reducedMotion.matches);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setSelected((current) => TOUR[(TOUR.indexOf(current) + 1) % TOUR.length]!);
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [playing]);

  const related = useMemo(
    () => ({ dependencies: reach(GRAPH, selected, 'dependencies'), dependents: reach(GRAPH, selected, 'dependents') }),
    [selected],
  );

  return (
    <section className="preview" aria-label="Example graph from sample data">
      <GraphCanvas
        preview
        graph={GRAPH}
        hiddenTypes={NOTHING_HIDDEN}
        selected={selected}
        related={related}
        onSelect={(key) => {
          if (!key) return;
          setPlaying(false);
          setSelected(key);
        }}
      />
      <div className="trace">
        <div>
          <strong>{GRAPH.nodes.get(selected)!.name}</strong>
          <span>in the sample data</span>
        </div>
        <Tally related={related} />
        <button type="button" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause the example' : 'Play the example'}>
          {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
        </button>
      </div>
    </section>
  );
}
