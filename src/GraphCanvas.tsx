import { ArrowsInSimpleIcon, ArrowsOutSimpleIcon, CornersOutIcon } from '@phosphor-icons/react';
import cytoscape, { type Core, type ElementDefinition, type EventObject, type StylesheetJson } from 'cytoscape';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Actions, type ResourceActions } from './Actions';
import { allFolders, fileResources, pathsTo } from './folders';
import type { Graph, Related } from './graph';
import { nodeIcon, typeIcon } from './icons';
import type { Isolated } from './isolate';
import { useTheme } from './theme';
import { buildView, cardTitle, FONT, headingHeight, ICON, PAD, titleStart, type Card, type View, type ViewLink } from './view';

interface Props {
  graph: Graph;
  /** Draws only this part of the graph. */
  isolated?: Isolated | null;
  /** Paths of the folders left out of the graph. */
  hidden: ReadonlySet<string>;
  selected: string | null;
  related: Related | null;
  /** Offered next to the selected resource when it is clicked. */
  actions?: ResourceActions | null;
  onSelect: (key: string | null) => void;
  /** Shows the graph as an illustration: no panning, zooming, folding, buttons or legend. */
  preview?: boolean;
  /** Drawn over the canvas, on the right or, on phones, at the bottom. */
  children?: ReactNode;
}

/** Above this many resources, subnets and type folders start closed. */
const MAX_OPEN_RESOURCES = 60;
const TINTS = 5;
/** Phones start with more folders closed, because open ones would be too small to read. */
export const narrow = window.matchMedia('(max-width: 860px)');
export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const MONO = '"Geist Mono Variable", ui-monospace, monospace';

/** Reads colours from the page's CSS variables so there is one place to change them. */
function stylesheet(): StylesheetJson {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
  return [
    { selector: '*', style: { 'z-index-compare': 'manual' } },
    {
      selector: '.card',
      style: {
        shape: 'round-rectangle',
        'corner-radius': 9,
        width: 'data(w)',
        height: 'data(h)',
        'border-width': 1,
        'border-color': color('card-line'),
        'background-color': color('card-inner'),
        'z-index': 0,
      },
    },
    { selector: '.region', style: { 'corner-radius': 14, 'background-color': color('card-plain') } },
    ...Array.from({ length: TINTS }, (_, i) => ({ selector: `.region[tint = ${i}]`, style: { 'background-color': color(`card-${i + 1}`) } })),
    { selector: '.group', style: { 'corner-radius': 10, 'background-opacity': 0.5 } },
    // Subnets are tinted to stand out from the white network around them and the white machines inside.
    { selector: '.card.subnet', style: { 'background-color': color('card-plain') } },
    { selector: '.closed', style: { 'border-color': color('card-muted'), 'z-index': 4 } },
    {
      // A small node at the card's top left, so that the title can start there and run to the right.
      selector: '.title',
      style: {
        shape: 'rectangle',
        width: 1,
        height: 20,
        'background-opacity': 0,
        label: 'data(label)',
        color: color('card-text'),
        'font-family': MONO,
        'font-size': 'data(font)',
        'font-weight': 600,
        'text-halign': 'right',
        'text-valign': 'center',
        'text-events': 'yes',
        'min-zoomed-font-size': 5,
        'z-index': 5,
      },
    },
    {
      selector: '.arrow',
      style: { width: 'data(font)', 'text-halign': 'center', color: color('card-muted') },
    },
    { selector: '.title.type, .title.resource-title', style: { 'text-background-color': color('card-inner'), 'text-background-opacity': 0.85 } },
    { selector: '.title.subnet', style: { 'text-background-color': color('card-plain') } },
    {
      selector: '.title[icon]',
      style: { width: 20, 'text-margin-x': 6, 'background-image': 'data(icon)', 'background-width': '20px', 'background-height': '20px' },
    },
    {
      selector: '.resource',
      style: {
        shape: 'round-rectangle',
        'corner-radius': 11,
        width: ICON + 8,
        height: ICON + 8,
        'background-opacity': 0,
        'background-width': `${ICON}px`,
        'background-height': `${ICON}px`,
        label: 'data(name)',
        color: color('card-text'),
        'font-family': MONO,
        'font-size': FONT.name,
        'font-weight': 500,
        'text-valign': 'bottom',
        'text-margin-y': 2,
        'text-wrap': 'ellipsis',
        'text-max-width': 'data(labelWidth)',
        'text-background-color': color('card-inner'),
        'text-background-opacity': 0.85,
        'text-background-padding': '1px',
        'min-zoomed-font-size': 5,
        'z-index': 4,
      },
    },
    { selector: '.resource[icon]', style: { 'background-image': 'data(icon)' } },
    { selector: '.resource[!inScope]', style: { 'border-width': 1.5, 'border-style': 'dashed', 'border-color': color('card-muted') } },
    {
      selector: 'edge',
      style: {
        width: 1.25,
        'line-opacity': 0.75,
        'line-color': color('graph-edge'),
        'target-arrow-color': color('graph-edge'),
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.85,
        'curve-style': 'bezier',
        // Stops arrowheads from hiding behind the names.
        'source-endpoint': 'outside-to-node-or-label',
        'target-endpoint': 'outside-to-node-or-label',
        'z-index': 3,
      },
    },
    { selector: 'edge[?inferred]', style: { 'line-style': 'dashed', 'line-dash-pattern': [5, 4] } },
    {
      selector: 'edge[?access]',
      style: { 'line-style': 'dotted', width: 2, 'line-color': color('graph-access'), 'target-arrow-color': color('graph-access') },
    },
    { selector: '.faded', style: { opacity: 0.28 } },
    // Not `opacity`: Cytoscape would cut the arrowheads out of the cards behind them.
    { selector: 'edge.faded', style: { opacity: 1, 'line-opacity': 0.12, 'target-arrow-shape': 'none' } },
    {
      selector: '.card.selected',
      style: { 'border-width': 3, 'border-color': color('graph-dependent') },
    },
    {
      selector: '.resource.selected',
      style: {
        'background-color': color('card-selected'),
        'background-opacity': 1,
        'border-width': 3,
        'border-style': 'solid',
        'border-color': color('graph-dependent'),
        'font-weight': 700,
      },
    },
    ...(['dependency', 'dependent', 'access'] as const).map((name) => ({
      selector: `edge.${name}`,
      style: { width: 2.25, 'line-opacity': 1, 'line-color': color(`graph-${name}`), 'target-arrow-color': color(`graph-${name}`) },
    })),
  ] as StylesheetJson;
}

const titleId = (path: string) => `title:${path}`;
const arrowId = (path: string) => `arrow:${path}`;

function toElements(view: View, regionFont: number): ElementDefinition[] {
  return [
    ...view.cards.flatMap((card): ElementDefinition[] => {
      const { path, kind, type, node, open, count, tint, x, y, w, h } = card;
      const icon = node ? nodeIcon(node) : type && typeIcon(type);
      const font = kind === 'region' ? regionFont : FONT[kind];
      const middle = y + (open ? headingHeight(kind, regionFont) : h) / 2;
      const state = open ? 'open' : 'closed';
      const subnet = node?.type.endsWith('/subnets') ? 'subnet' : '';
      const elements: ElementDefinition[] = [
        {
          data: { id: path, card, w, h, ...(tint !== null && { tint: tint % TINTS }) },
          position: { x: x + w / 2, y: y + h / 2 },
          classes: `card ${kind === 'resource' ? '' : kind} ${state} ${subnet}`,
        },
        {
          data: { id: titleId(path), card, label: cardTitle(card), font, ...(icon && { icon }) },
          position: { x: x + titleStart(kind, font) - (icon ? 16 : 0), y: middle },
          classes: `title ${kind === 'resource' ? 'resource-title' : kind} ${state} ${subnet}`,
        },
      ];
      if (count > 0) {
        elements.push({
          data: { id: arrowId(path), card, label: open ? '▾' : '▸', font },
          position: { x: x + PAD + font / 2, y: middle },
          classes: 'title arrow',
        });
      }
      return elements;
    }),
    ...view.placed.map(({ node, x, y, labelWidth }) => ({
      data: { id: node.key, name: node.name, icon: nodeIcon(node), inScope: node.inScope, labelWidth },
      position: { x, y },
      classes: 'resource',
    })),
    ...view.links.map((link) => ({ data: { ...link } })),
  ];
}

/** What a tap does: select a resource, or open or close a folder. On an open card only the heading counts. */
function tapTarget(event: EventObject, regionFont: number): { select: string } | { fold: string } | null {
  const target = event.target;
  if (target === event.cy) return null;
  if (target.hasClass('resource')) return { select: target.id() };
  const card = target.data('card') as Card | undefined;
  if (!card) return null;
  const onHeading = target.hasClass('title') || event.position.y < card.y + headingHeight(card.kind, regionFont);
  if (card.open && !onHeading) return null;
  // The arrow opens and closes a network, subnet or machine. The rest of its heading selects it.
  const onArrow = card.count > 0 && event.position.x < card.x + PAD + FONT.resource * 1.4;
  return card.node && !onArrow ? { select: card.node.key } : { fold: card.path };
}

/** Fits everything into the part of the canvas that the buttons, legend and details card leave free. */
function fit(cy: Core, preview: boolean, overlay: HTMLElement | null) {
  const box = cy.elements().boundingBox();
  if (!box.w || !box.h) return;
  const free = freeArea(overlay, cy.width(), cy.height());
  const legend = free.height < cy.height() ? 16 : narrow.matches ? 76 : 60;
  const [left, right, top, bottom] = preview ? [28, 28, 28, 28] : narrow.matches ? [16, 16, 64, legend] : [72, 16, 16, legend];
  const [width, height] = [Math.max(free.width - left - right, 80), Math.max(free.height - top - bottom, 80)];
  const zoom = Math.min(width / box.w, height / box.h, 1.5);
  cy.viewport({
    zoom,
    pan: { x: left + (width - box.w * zoom) / 2 - box.x1 * zoom, y: top + (height - box.h * zoom) / 2 - box.y1 * zoom },
  });
}

/** What the details card leaves uncovered: the canvas on its left or, on phones, above it. */
function freeArea(overlay: HTMLElement | null, width: number, height: number) {
  const card = overlay?.firstElementChild as HTMLElement | null | undefined;
  if (!card) return { width, height };
  return card.offsetLeft > width / 3 ? { width: card.offsetLeft, height } : { width, height: card.offsetTop };
}

/** Virtual networks start open even in a big graph, to show their subnets. */
const openAtFirst = (parts: string[], levels: number) =>
  parts.length <= levels || (levels === 3 && parts.length === 4 && parts[3]!.startsWith('/'));

function allInView(cy: Core): boolean {
  const { x1, y1, x2, y2 } = cy.extent();
  const box = cy.elements().boundingBox();
  return box.x1 >= x1 && box.y1 >= y1 && box.x2 <= x2 && box.y2 <= y2;
}

export function GraphCanvas({ graph, isolated = null, hidden, selected, related, actions: offered = null, onSelect, preview = false, children }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<Core | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  /** True until the user moves the view, so that a resized canvas can be filled again. */
  const fitted = useRef(true);
  const fitAll = (cy: Core) => {
    fitted.current = true;
    fit(cy, preview, overlay.current);
  };
  const filing = fileResources(graph);
  const { unitOf } = filing;
  const folders = isolated?.folders ?? filing.folders;
  const paths = useMemo(() => allFolders(folders).map(({ path }) => path), [folders]);

  /** Folders opened or closed by hand, by path. */
  const [foldedInAll, setFoldedInAll] = useState<ReadonlyMap<string, boolean>>(new Map());
  // Kept apart, so that leaving the isolated view brings the full graph back as it was.
  const [foldedInPart, setFoldedInPart] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [folded, setFolded] = isolated ? [foldedInPart, setFoldedInPart] : [foldedInAll, setFoldedInAll];
  const start = isolated?.centers[0];
  const [lastStart, setLastStart] = useState(start);
  if (start !== lastStart) {
    setLastStart(start);
    setFoldedInPart(new Map());
  }
  // Levels are subscription, region, group, then type or virtual network, then subnet and machine.
  const [phone] = useState(!preview && narrow.matches);
  const small = (isolated?.keys ?? graph.nodes).size <= MAX_OPEN_RESOURCES;
  const openLevels = phone && !(isolated && small) ? 2 : small ? Infinity : 3;
  const isOpen = (path: string) => folded.get(path) ?? openAtFirst(path.split('|'), openLevels);

  /** The resource whose actions are open. */
  const [menuFor, setMenuFor] = useState<string | null>(null);

  // Selecting a resource, for example from the sidebar, opens the folders around it.
  const [lastSelected, setLastSelected] = useState(selected);
  if (selected !== lastSelected) {
    setLastSelected(selected);
    if (menuFor !== selected) setMenuFor(null);
    const unit = selected ? unitOf.get(selected) : undefined;
    if (unit) {
      const around = pathsTo(unit).filter((path) => !path.endsWith(`|${selected}`) && !isOpen(path));
      if (around.length > 0) setFolded(new Map([...folded, ...around.map((path) => [path, true] as const)]));
    }
  }

  const [shown, setShown] = useState<View | null>(null);
  const regionFont = useRef(FONT.region);
  /** The heading just clicked, which should stay under the pointer. */
  const anchor = useRef<string | null>(null);
  const actions = useRef({ tap: (_key: string | null) => {}, fold: (_path: string) => {} });
  useEffect(() => {
    actions.current = {
      tap(key) {
        setMenuFor(key);
        onSelect(key);
      },
      fold(path) {
        setMenuFor(null);
        anchor.current = path;
        setFolded(new Map(folded).set(path, !isOpen(path)));
      },
    };
  });

  useEffect(() => {
    const element = container.current!;
    const cy = cytoscape({
      container: element,
      style: stylesheet(),
      layout: { name: 'preset' },
      minZoom: 0.03,
      maxZoom: 3,
      autounselectify: true,
      autoungrabify: true,
      boxSelectionEnabled: false,
      userZoomingEnabled: !preview,
      userPanningEnabled: !preview,
    });
    instance.current = cy;
    cy.on('tap', (event) => {
      const tapped = tapTarget(event, regionFont.current);
      if (tapped && 'fold' in tapped && !preview) actions.current.fold(tapped.fold);
      else actions.current.tap(tapped && 'select' in tapped ? tapped.select : null);
    });
    cy.on('mousemove', (event) => {
      const target = tapTarget(event, regionFont.current);
      element.style.cursor = target && ('select' in target || !preview) ? 'pointer' : '';
    });
    cy.on('dragpan scrollzoom pinchzoom', () => {
      fitted.current = false;
    });
    const restyle = () => cy.style(stylesheet());
    // Canvas text does not update by itself when a web font arrives.
    void document.fonts.load(`11px ${MONO}`).then(() => {
      if (!cy.destroyed()) restyle();
    });
    const resize = new ResizeObserver(() => {
      cy.resize();
      if (fitted.current) fit(cy, preview, overlay.current);
    });
    resize.observe(element);
    return () => {
      resize.disconnect();
      cy.destroy();
      instance.current = null;
    };
  }, [preview]);

  useEffect(() => {
    const cy = instance.current!;
    // The bar above an isolated view changes the height.
    cy.resize();
    // Zoomed in, the clicked heading stays put. With everything in view, everything stays in view.
    const kept = allInView(cy) ? null : anchor.current;
    anchor.current = null;
    const before = kept ? cy.getElementById(titleId(kept)).renderedPosition() : undefined;

    const free = freeArea(overlay.current, cy.width(), cy.height());
    const aspect = free.width / Math.max(free.height, 1);
    const build = (font: number) => buildView(graph, folders, { all: filing.folders, hidden, isOpen, aspect, regionFont: font });
    let view = build(FONT.region);
    // A big graph is drawn small, so its region names have to be bigger to stay readable.
    const zoom = Math.min(cy.width() / view.width, cy.height() / view.height);
    regionFont.current = Math.max(FONT.region, 14 / zoom);
    if (regionFont.current > FONT.region) view = build(regionFont.current);

    cy.batch(() => {
      cy.elements().remove();
      cy.add(toElements(view, regionFont.current));
    });
    const after = kept ? cy.getElementById(titleId(kept)).renderedPosition() : undefined;
    if (before && after) cy.panBy({ x: before.x - after.x, y: before.y - after.y });
    else fitAll(cy);
    setShown(view);
    // isOpen depends only on what is listed.
  }, [graph, folders, hidden, folded, openLevels, preview]);

  useEffect(() => {
    const cy = instance.current!;
    if (!shown) return;
    cy.batch(() => {
      cy.elements().removeClass('faded selected dependency dependent access');
      if (!selected || !related || !shown.shownAs.has(selected)) return;
      const within = (keys: Set<string>, key: string) => key === selected || keys.has(key);
      const access = [...related.hasAccessTo, ...related.accessibleBy];
      const reached = access.flatMap(({ other, via }) => (via ? [other, via.key] : [other]));
      const routes = new Set(access.flatMap(({ route }) => route));
      const lit = new Set([selected, ...related.dependencies, ...related.dependents, ...reached].map((key) => shown.shownAs.get(key)));
      cy.nodes('.resource, .card').forEach((node) => {
        const card = node.data('card') as Card | undefined;
        if (lit.has(node.id()) || (card?.open && !card.node)) return;
        // An open card keeps its background, because lit resources may be inside.
        if (!card?.open) node.addClass('faded');
        cy.getElementById(titleId(node.id())).addClass('faded');
      });
      cy.edges().forEach((edge) => {
        const links = edge.data('links') as ViewLink['links'];
        const onRoute = links.some(({ id }) => routes.has(id));
        if (edge.data('access')) {
          edge.addClass(onRoute ? 'access' : 'faded');
          return;
        }
        const any = (keys: Set<string>) => links.some(({ source, target }) => within(keys, source) && within(keys, target));
        edge.addClass(any(related.dependencies) ? 'dependency' : any(related.dependents) ? 'dependent' : onRoute ? 'access' : 'faded');
      });
      const own = shown.cards.find(({ node }) => node?.key === selected);
      cy.getElementById(own?.path ?? selected).addClass('selected');
    });
    if (!selected || preview) return;
    // Only move the view when the resource is off screen or under the details card.
    const own = shown.cards.find(({ node }) => node?.key === selected);
    const node = cy.getElementById(own ? titleId(own.path) : selected);
    if (node.empty()) return;
    const { x, y } = node.renderedPosition();
    const [width, height] = [cy.width(), cy.height()];
    const free = freeArea(overlay.current, width, height);
    const covered = (free.width < width && x > free.width - 48) || (free.height < height && y > free.height - 48);
    if (!covered && x >= 0 && x <= width && y >= 0 && y <= height) return;
    fitted.current = false;
    const target = !covered || x > width || y > height
      ? { x: free.width / 2, y: free.height / 2 }
      : free.width < width ? { x: free.width - 48, y } : { x, y: free.height - 48 };
    cy.animate({ panBy: { x: target.x - x, y: target.y - y }, duration: reducedMotion.matches ? 0 : 250 });
  }, [shown, selected, related, preview]);

  // The colours come from the page's CSS variables, which have just changed.
  const theme = useTheme();
  useEffect(() => {
    instance.current?.style(stylesheet());
  }, [theme]);

  const menuOpen = !preview && offered !== null && menuFor !== null && menuFor === selected;
  useEffect(() => {
    const cy = instance.current!;
    const element = menu.current;
    if (!menuOpen || !shown || !element) return;
    const card = shown.cards.find(({ node }) => node?.key === menuFor);
    const node = cy.getElementById(card ? titleId(card.path) : menuFor!);
    // Below a heading, as its text runs to the right. Beside an icon, as its name is below.
    const place = () => {
      element.hidden = node.empty();
      if (element.hidden) return;
      const { x, y } = node.renderedPosition();
      const half = (node.height() / 2) * cy.zoom() + 8;
      const [w, h] = [element.offsetWidth, element.offsetHeight];
      const free = freeArea(overlay.current, cy.width(), cy.height());
      const beside = x + half + w + 8 > free.width ? x - half - w : x + half;
      const within = (at: number, size: number, room: number) => Math.max(8, Math.min(at, room - size - 8));
      element.style.left = `${within(card ? x - half : beside, w, free.width)}px`;
      element.style.top = `${within(card ? y + half : y - h / 2, h, free.height)}px`;
    };
    place();
    cy.on('viewport resize', place);
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setMenuFor(null);
    window.addEventListener('keydown', close);
    return () => {
      cy.off('viewport resize', place);
      window.removeEventListener('keydown', close);
    };
  }, [menuOpen, menuFor, shown, offered]);

  const label = preview ? 'Sample dependency graph' : 'Resource dependency graph. Use the Resources list to explore it by keyboard.';
  const canvas = <div ref={container} className="graph" role="img" aria-label={label} />;
  if (preview) return <div className="canvas">{canvas}</div>;

  const expandAll = () => setFolded(new Map(paths.map((path) => [path, true])));
  /** Leaves regions and groups open. */
  const collapseAll = () => setFolded(new Map(paths.filter((path) => path.split('|').length > 3).map((path) => [path, false])));

  return (
    <div className="canvas">
      {canvas}
      {menuOpen && (
        <div ref={menu} className="menu" role="group" aria-label={`Actions for ${graph.nodes.get(menuFor!)?.name}`} onClick={() => setMenuFor(null)}>
          <Actions {...offered} />
        </div>
      )}
      <div className="controls">
        <button type="button" title="Expand all" onClick={expandAll}>
          <ArrowsOutSimpleIcon size={18} /> <span>Expand all</span>
        </button>
        <button type="button" title="Collapse all" onClick={collapseAll}>
          <ArrowsInSimpleIcon size={18} /> <span>Collapse all</span>
        </button>
        <button type="button" title="Fit to screen" onClick={() => instance.current && fitAll(instance.current)}>
          <CornersOutIcon size={18} /> <span>Fit to screen</span>
        </button>
      </div>
      <div ref={overlay}>{children}</div>
      <p className="legend">
        {selected ? (
          <>
            <span className="line dependency" /> depends on <span className="line dependent" /> needed by{' '}
            <span className="line access" /> has access to <span className="line inferred" /> inferred
          </>
        ) : (
          <>
            Arrows point to what a resource depends on. <span className="line access" /> has access to{' '}
            <span className="line inferred" /> inferred
          </>
        )}
      </p>
    </div>
  );
}
