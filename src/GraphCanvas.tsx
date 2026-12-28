import { CornersOutIcon, GraphIcon } from '@phosphor-icons/react';
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape';
import fcose from 'cytoscape-fcose';
import { useEffect, useRef } from 'react';
import { RESOURCE_TYPES, type Category } from '../shared/resourceTypes';
import type { Related } from './Details';
import type { Graph } from './graph';

cytoscape.use(fcose);

interface Props {
  graph: Graph;
  hiddenTypes: ReadonlySet<string>;
  selected: string | null;
  related: Related | null;
  onSelect: (key: string | null) => void;
  /** Shows the graph as an illustration: no panning, zooming, buttons or legend. */
  preview?: boolean;
}

const CATEGORIES: Category[] = ['network', 'compute', 'web', 'data', 'security'];
const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const MONO = '"Geist Mono Variable", ui-monospace, monospace';

/** Reads colours from the page's CSS variables so the canvas follows the theme. */
function stylesheet(): StylesheetJson {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
  return [
    {
      selector: 'node',
      style: {
        shape: 'rectangle',
        width: 48,
        height: 28,
        'background-color': color('panel'),
        'border-width': 1.5,
        label: 'data(name)',
        color: color('text'),
        'font-family': MONO,
        'font-size': 10.5,
        'text-valign': 'bottom',
        'text-margin-y': 6,
        'text-background-color': color('canvas'),
        'text-background-opacity': 0.9,
        'text-background-padding': '2px',
        'min-zoomed-font-size': 6,
        'background-width': '100%',
        'background-height': '100%',
        ...transition('opacity, background-color, border-color'),
      },
    },
    // The type code is drawn as an image so that the name can use the label.
    ...CATEGORIES.map((category) => ({
      selector: `node[category = "${category}"]`,
      style: {
        'border-color': color(category),
        'background-image': (node: cytoscape.NodeSingular) => badge(node.data('code'), color(category)),
      },
    })),
    { selector: 'node[!inScope]', style: { 'border-style': 'dashed', 'background-opacity': 0.4 } },
    {
      selector: 'edge',
      style: {
        width: 1.25,
        'line-color': color('edge'),
        'target-arrow-color': color('edge'),
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.85,
        'curve-style': 'bezier',
        // Stops arrowheads from hiding behind the names.
        'source-endpoint': 'outside-to-node-or-label',
        'target-endpoint': 'outside-to-node-or-label',
        ...transition('opacity, line-color, target-arrow-color'),
      },
    },
    { selector: 'edge[?inferred]', style: { 'line-style': 'dashed', 'line-dash-pattern': [5, 4] } },
    { selector: '.faded', style: { opacity: 0.22 } },
    {
      selector: 'node.selected',
      style: {
        'background-color': color('accent'),
        'background-opacity': 1,
        'border-color': color('accent'),
        'border-style': 'solid',
        'background-image': (node: cytoscape.NodeSingular) => badge(node.data('code'), color('on-accent')),
      },
    },
    {
      selector: 'edge.dependency',
      style: { width: 2, 'line-color': color('dependency'), 'target-arrow-color': color('dependency') },
    },
    {
      selector: 'edge.dependent',
      style: { width: 2, 'line-color': color('dependent'), 'target-arrow-color': color('dependent') },
    },
  ] as StylesheetJson;
}

function transition(properties: string) {
  return { 'transition-property': properties, 'transition-duration': reducedMotion.matches ? 0 : 220 };
}

const badges = new Map<string, string>();

function badge(code: string, fill: string): string {
  const id = `${code} ${fill}`;
  let url = badges.get(id);
  if (!url) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="56"><text x="48" y="36" text-anchor="middle" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="22" font-weight="600" fill="${fill}">${code}</text></svg>`;
    url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    badges.set(id, url);
  }
  return url;
}

function toElements(graph: Graph): ElementDefinition[] {
  return [
    ...[...graph.nodes.values()].map((node) => ({
      data: {
        id: node.key,
        name: node.name,
        type: node.type,
        category: RESOURCE_TYPES[node.type]?.category,
        code: RESOURCE_TYPES[node.type]?.code ?? '?',
        inScope: node.inScope,
      },
    })),
    ...graph.edges.map(({ id, source, target, inferred }) => ({ data: { id, source, target, inferred } })),
  ];
}

function arrange(cy: Core, animate = true) {
  cy.elements(':visible')
    .layout({
      name: 'fcose',
      animate: animate && !reducedMotion.matches && cy.nodes().length < 300,
      animationDuration: 400,
      nodeDimensionsIncludeLabels: true,
      nodeSeparation: 90,
      idealEdgeLength: 90,
      nodeRepulsion: 9000,
      padding: 40,
    } as cytoscape.LayoutOptions)
    .run();
}

export function GraphCanvas({ graph, hiddenTypes, selected, related, onSelect, preview = false }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<Core | null>(null);
  const select = useRef(onSelect);
  useEffect(() => {
    select.current = onSelect;
  });

  useEffect(() => {
    const cy = cytoscape({
      container: container.current,
      elements: toElements(graph),
      style: stylesheet(),
      layout: { name: 'preset' },
      minZoom: 0.05,
      maxZoom: 3,
      autounselectify: true,
      boxSelectionEnabled: false,
      userZoomingEnabled: !preview,
      userPanningEnabled: !preview,
      autoungrabify: preview,
    });
    instance.current = cy;
    cy.on('tap', (event) => select.current(event.target === cy ? null : event.target.isNode() ? event.target.id() : null));
    const restyle = () => cy.style(stylesheet());
    darkMode.addEventListener('change', restyle);
    // Canvas text does not update by itself when a web font arrives.
    void document.fonts.load(`11px ${MONO}`).then(() => {
      if (!cy.destroyed()) restyle();
    });
    const resize = new ResizeObserver(() => {
      cy.resize();
      if (preview) cy.fit(undefined, 40);
    });
    resize.observe(container.current!);
    return () => {
      darkMode.removeEventListener('change', restyle);
      resize.disconnect();
      cy.destroy();
      instance.current = null;
    };
  }, [graph, preview]);

  useEffect(() => {
    const cy = instance.current!;
    cy.batch(() => {
      cy.nodes().forEach((node) => {
        node.style('display', hiddenTypes.has(node.data('type')) ? 'none' : 'element');
      });
    });
    arrange(cy, !preview);
  }, [graph, hiddenTypes, preview]);

  useEffect(() => {
    const cy = instance.current!;
    cy.batch(() => {
      cy.elements().removeClass('faded selected dependency dependent');
      if (!selected || !related) return;
      const within = (keys: Set<string>, key: string) => key === selected || keys.has(key);
      cy.nodes().forEach((node) => {
        const key = node.id();
        if (!within(related.dependencies, key) && !within(related.dependents, key)) node.addClass('faded');
      });
      cy.edges().forEach((edge) => {
        const [source, target] = [edge.data('source') as string, edge.data('target') as string];
        if (within(related.dependencies, source) && within(related.dependencies, target)) edge.addClass('dependency');
        else if (within(related.dependents, source) && within(related.dependents, target)) edge.addClass('dependent');
        else edge.addClass('faded');
      });
      cy.getElementById(selected).addClass('selected');
    });
    if (!selected || preview) return;
    // Only move the view when the resource is off screen.
    const node = cy.getElementById(selected);
    const { x1, y1, x2, y2 } = cy.extent();
    const { x, y } = node.position();
    if (x < x1 || x > x2 || y < y1 || y > y2) cy.animate({ center: { eles: node }, duration: reducedMotion.matches ? 0 : 250 });
  }, [graph, selected, related, preview]);

  const canvas = (
      <div ref={container} className="graph" role="img" aria-label={preview ? 'Sample dependency graph' : 'Resource dependency graph. Use Find a resource to explore it by keyboard.'} />
  );
  if (preview) return <div className="canvas">{canvas}</div>;

  return (
    <div className="canvas">
      {canvas}
      <div className="controls">
        <button type="button" onClick={() => instance.current?.fit(instance.current.elements(':visible'), 40)}>
          <CornersOutIcon size={16} /> Fit to screen
        </button>
        <button type="button" onClick={() => instance.current && arrange(instance.current)}>
          <GraphIcon size={16} /> Rearrange
        </button>
      </div>
      <p className="legend">
        {selected ? (
          <>
            <span className="line dependency" /> depends on <span className="line dependent" /> needed by{' '}
            <span className="line inferred" /> inferred
          </>
        ) : (
          <>
            An arrow points from a resource to what it depends on. <span className="line inferred" /> inferred
          </>
        )}
      </p>
    </div>
  );
}
