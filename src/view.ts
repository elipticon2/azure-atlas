import type { Folder } from './folders';
import type { Graph, GraphNode } from './graph';

/** What the canvas draws: nested cards for folders, icons for resources, and links between what is visible. */
export interface Card {
  path: string;
  /** A resource card is a virtual network, subnet or virtual machine, drawn around what it holds. */
  kind: 'region' | 'group' | 'type' | 'resource';
  label: string;
  type?: string;
  node?: GraphNode;
  /** How many folders deep, counting from 1 for the subscription. */
  depth: number;
  count: number;
  open: boolean;
  /** Position among the regions, for its tint. Null for Global and unknown regions. */
  tint: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed {
  node: GraphNode;
  /** Centre of the icon. */
  x: number;
  y: number;
  /** Room for the name. */
  labelWidth: number;
}

export interface ViewLink {
  id: string;
  source: string;
  target: string;
  inferred: boolean;
  access: boolean;
  /** The resource links this line stands for. More than one when a closed folder is at either end. */
  links: { id: string; source: string; target: string }[];
}

export interface View {
  cards: Card[];
  placed: Placed[];
  links: ViewLink[];
  width: number;
  height: number;
  /** What stands for a resource on screen: itself, the closed folder it is in, or nothing when hidden. */
  shownAs: Map<string, string>;
}

export const FONT = { region: 18, group: 13, type: 11.5, resource: 11.5, name: 10.5 };
export const ICON = 34;
const CHAR = 0.61;
const GAP = 14;
export const PAD = 12;
const CELL_HEIGHT = 64;

interface Block {
  w: number;
  h: number;
  place: (x: number, y: number) => void;
}

interface Options {
  /** The folders of the whole graph when drawing part of it, so that regions keep their colours and names. */
  all?: Folder[];
  hidden: ReadonlySet<string>;
  isOpen: (path: string) => boolean;
  /** Width divided by height of the space to fill. */
  aspect: number;
  /** Bigger region names keep a large graph readable when zoomed out. */
  regionFont?: number;
}

/** Space a folder's heading takes, including the arrow and count. */
export const headingHeight = (kind: Card['kind'], regionFont = FONT.region) =>
  kind === 'region' ? regionFont * 2 : kind === 'group' ? 30 : 32;

/** Where a heading's text starts, after the arrow and any icon. */
export const titleStart = (kind: Card['kind'], font: number) => PAD + font * 1.4 + (kind === 'type' || kind === 'resource' ? 26 : 0);

export const cardTitle = ({ open, label, count }: Pick<Card, 'open' | 'label' | 'count'>) =>
  open || count === 0 ? label : `${label} (${count})`;

export function buildView(graph: Graph, folders: Folder[], options: Options): View {
  const { all = folders, hidden, isOpen, aspect, regionFont = FONT.region } = options;
  const cards: Card[] = [];
  const placed: Placed[] = [];
  const shownAs = new Map<string, string>();
  /** Path of the folder each separately drawn resource is in. */
  const placedIn = new Map<string, string>();

  const visible = (folder: Folder) => folder.units.some((path) => !hidden.has(path));
  /** Every visible resource in a folder, starting with the folder's own. */
  const resources = (folder: Folder): GraphNode[] => [
    ...(hidden.has(folder.path) ? [] : [...(folder.node ? [folder.node] : []), ...folder.nodes]),
    ...folder.folders.flatMap(resources),
  ];

  function card(folder: Folder, kind: Card['kind'], label: string, tint: number | null, minWidth: number): Block {
    const inside = resources(folder);
    const own = folder.node?.key;
    const count = inside.length - (own && inside[0]?.key === own ? 1 : 0);
    const open = count > 0 && isOpen(folder.path);
    const heading = headingHeight(kind, regionFont);
    const font = kind === 'region' ? regionFont : FONT[kind];
    const depth = folder.path.split('|').length;
    const base = { path: folder.path, kind, label, type: folder.type, node: folder.node, depth, count, open, tint };
    const titleWidth = titleStart(kind, font) + cardTitle(base).length * font * CHAR + PAD;
    if (own) shownAs.set(own, folder.path);

    if (!open) {
      for (const { key } of inside) shownAs.set(key, folder.path);
      return { w: titleWidth, h: heading + 6, place: (x, y) => cards.push({ ...base, x, y, w: titleWidth, h: heading + 6 }) };
    }

    const room = Math.max(minWidth - PAD * 2, 0);
    const content = kind === 'region' ? groupCards(folder, tint) : contents(folder, tint, room);
    const w = Math.max(titleWidth, content.w + PAD * 2, minWidth);
    const h = heading + content.h + PAD;
    return {
      w,
      h,
      place(x, y) {
        // Parents before children, so that children are drawn on top.
        cards.push({ ...base, x, y, w, h });
        content.place(x + (folder.folders.length === 0 ? (w - content.w) / 2 : PAD), y + heading);
      },
    };
  }

  /** The folders in a folder, then the resources directly in it. */
  function contents(folder: Folder, tint: number | null, room: number): Block {
    const blocks = folder.folders.filter(visible).map((inner) => card(inner, inner.node ? 'resource' : 'type', inner.label, tint, 0));
    if (folder.nodes.length > 0 && !hidden.has(folder.path)) blocks.push(iconGrid(folder.nodes, folder.path));
    return pack(blocks, 1.7, room);
  }

  function iconGrid(nodes: GraphNode[], path: string): Block {
    const longest = Math.max(...nodes.map(({ name }) => name.length));
    const labelWidth = Math.min(Math.max(longest * FONT.name * CHAR + 4, 56), 150);
    const cell = labelWidth + 12;
    const columns = Math.ceil(Math.sqrt(nodes.length * 1.2));
    return {
      w: columns * cell,
      h: Math.ceil(nodes.length / columns) * CELL_HEIGHT,
      place(x, y) {
        nodes.forEach((node, i) => {
          shownAs.set(node.key, node.key);
          placedIn.set(node.key, path);
          placed.push({
            node,
            x: x + (i % columns) * cell + cell / 2,
            y: y + Math.floor(i / columns) * CELL_HEIGHT + ICON / 2 + 2,
            labelWidth,
          });
        });
      },
    };
  }

  /** Network above non-network, both as wide as the wider one. */
  function groupCards(folder: Folder, tint: number | null): Block {
    const groups = folder.folders.filter(visible);
    const widest = Math.max(...groups.map((group) => card(group, 'group', group.label, tint, 0).w));
    const blocks = groups.map((group) => card(group, 'group', group.label, tint, isOpen(group.path) ? widest : 0));
    return {
      w: Math.max(...blocks.map(({ w }) => w)),
      h: blocks.reduce((sum, { h }) => sum + h + GAP, -GAP),
      place(x, y) {
        for (const block of blocks) {
          block.place(x, y);
          y += block.h + GAP;
        }
      },
    };
  }

  const main = all.reduce((a, b) => (b.count > a.count ? b : a), all[0]!);
  const known = all.flatMap(({ folders: regions }) => regions.map(({ path }) => path)).filter((path) => !/\|(global|unknown)$/.test(path));
  const tints = new Map(known.map((path, i) => [path, i]));
  const regions = folders.flatMap((subscription) =>
    subscription.folders.filter(visible).map((region) => {
      const title = regionTitle(subscription, region, subscription.path === main.path);
      return { count: region.count, block: card(region, 'region', title, tints.get(region.path) ?? null, 0) };
    }),
  );
  // By size of region, not of card, so that the order stays when folders open and close.
  regions.sort((a, b) => b.count - a.count);
  const packed = pack(regions.map(({ block }) => block), aspect, 0, GAP * 2);
  packed.place(0, 0);

  return { cards, placed, links: mergeLinks(graph, shownAs, placedIn), width: packed.w, height: packed.h, shownAs };
}

/** Regions of another subscription say so, because the canvas has no box for the subscription itself. */
function regionTitle(subscription: Folder, region: Folder, isMain: boolean): string {
  if (isMain) return region.label;
  return subscription.path === 'unknown' ? subscription.label : `Subscription ${subscription.label.slice(0, 8)}, ${region.label}`;
}

/** Tries several widths and keeps the arrangement that can be drawn largest in a space of this shape. */
function pack(blocks: Block[], aspect: number, room: number, gap = GAP): Block {
  const area = blocks.reduce((sum, { w, h }) => sum + (w + gap) * (h + gap), 0);
  const least = Math.max(room, ...blocks.map(({ w }) => w));
  const size = ({ w, h }: Block) => Math.max(w / aspect, h);
  return [0.8, 0.95, 1.1, 1.25, 1.4, 1.6, 1.9]
    .map((factor) => packWithin(blocks, Math.max(least, Math.sqrt(area * aspect) * factor), gap))
    .reduce((best, next) => (size(next) < size(best) ? next : best));
}

/** Fills rows left to right, tucking a short block under the previous one when it fits. */
function packWithin(blocks: Block[], maxWidth: number, gap: number): Block {
  const at: { x: number; y: number }[] = [];
  let row = { top: 0, height: 0 };
  let column = { left: 0, width: 0, bottom: 0 };
  let width = 0;
  for (const { w, h } of blocks) {
    const below = column.bottom + gap;
    const right = column.left + column.width + gap;
    if (at.length > 0 && below + h <= row.top + row.height && column.left + w <= maxWidth) {
      at.push({ x: column.left, y: below });
      column = { left: column.left, width: Math.max(column.width, w), bottom: below + h };
    } else if (at.length > 0 && right + w <= maxWidth) {
      at.push({ x: right, y: row.top });
      row.height = Math.max(row.height, h);
      column = { left: right, width: w, bottom: row.top + h };
    } else {
      row = { top: at.length > 0 ? row.top + row.height + gap : 0, height: h };
      at.push({ x: 0, y: row.top });
      column = { left: 0, width: w, bottom: row.top + h };
    }
    width = Math.max(width, column.left + column.width);
  }
  return {
    w: width,
    h: row.top + row.height,
    place: (x, y) => blocks.forEach((block, i) => block.place(x + at[i]!.x, y + at[i]!.y)),
  };
}

function mergeLinks(graph: Graph, shownAs: Map<string, string>, placedIn: Map<string, string>): ViewLink[] {
  const holds = (outer: string, inner: string) => (placedIn.get(inner) ?? inner).concat('|').startsWith(`${outer}|`);
  const merged = new Map<string, ViewLink>();
  for (const { id: link, kind, source, target, inferred } of graph.edges) {
    const [from, to] = [shownAs.get(source), shownAs.get(target)];
    // A resource drawn inside another needs no line to it.
    if (!from || !to || holds(from, to) || holds(to, from)) continue;
    const access = kind === 'access';
    const id = `${from}>${to}${access ? '>access' : ''}`;
    const existing = merged.get(id);
    if (existing) {
      existing.links.push({ id: link, source, target });
      existing.inferred &&= inferred;
    } else merged.set(id, { id, source: from, target: to, inferred, access, links: [{ id: link, source, target }] });
  }
  return [...merged.values()];
}
