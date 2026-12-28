import { expect, it } from 'vitest';
import { allFolders, fileResources } from '../src/folders';
import { buildGraph } from '../src/graph';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from '../src/sample';
import { buildView, type Card } from '../src/view';

const graph = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
const { folders, unitOf } = fileResources(graph);
const view = (isOpen: (path: string) => boolean, hidden = new Set<string>()) => buildView(graph, folders, { hidden, isOpen, aspect: 1.5 });
const byName = (name: string) => [...graph.nodes.values()].find((node) => node.name === name)!;
const overlap = (a: Card, b: Card) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

it.each([
  ['everything open', () => true],
  ['networks closed', (path: string) => path.split('|').length < 4],
  ['machines closed', (path: string) => path.split('|').length < 6],
  ['regions closed', () => false],
])('nests cards without overlaps, %s', (_name, isOpen) => {
  const { cards } = view(isOpen);
  for (const card of cards) {
    const parent = cards.find(({ path }) => path === card.path.slice(0, card.path.lastIndexOf('|')));
    if (parent) {
      expect(card.x).toBeGreaterThanOrEqual(parent.x);
      expect(card.y).toBeGreaterThan(parent.y);
      expect(card.x + card.w).toBeLessThanOrEqual(parent.x + parent.w);
      expect(card.y + card.h).toBeLessThanOrEqual(parent.y + parent.h);
    }
    for (const other of cards) {
      const related = `${other.path}|`.startsWith(`${card.path}|`) || `${card.path}|`.startsWith(`${other.path}|`);
      if (!related) expect(overlap(card, other), `${card.path} and ${other.path}`).toBe(false);
    }
  }
});

it('draws every resource once, and every link except those a box already shows', () => {
  const { placed, cards, links } = view(() => true);
  expect(placed.length + cards.filter(({ node }) => node).length).toBe(graph.nodes.size);
  const drawn = new Set(links.flatMap((link) => link.links.map(({ id }) => id)));
  const left = graph.edges.filter(({ id }) => !drawn.has(id));
  expect(new Set(left.map(({ relation }) => relation))).toEqual(new Set(['is part of', 'sits in', 'uses']));
  const names = left.map(({ source, target }) => `${graph.nodes.get(source)!.name} ${graph.nodes.get(target)!.name}`);
  expect(names).toContain('vm-orders-1 disk-orders-1');
  expect(names).not.toContain('vm-orders-1 id-shop');
});

it('moves links to the closed folder and merges them', () => {
  const app = unitOf.get(byName('snet-app').key)!;
  const { links, shownAs, placed } = view((path) => path !== app);
  expect(shownAs.get(byName('nic-orders-1').key)).toBe(app);
  expect(placed.map(({ node }) => node.name)).not.toContain('nic-orders-1');
  const fromLb = links.filter(({ source }) => source === byName('lb-orders').key).map(({ target, links }) => [target, links.length]);
  expect(fromLb).toContainEqual([app, 2]);
});

it('never merges access with dependency', () => {
  for (const { access, links } of view(() => false).links) {
    for (const { id } of links) expect(graph.edges.find((edge) => edge.id === id)!.kind).toBe(access ? 'access' : 'dependency');
  }
});

it('keeps a network when one of its machines is hidden', () => {
  const vm = allFolders(folders).find(({ label }) => label === 'vm-orders-1')!;
  const { shownAs } = view(() => true, new Set(vm.units));
  expect(shownAs.has(byName('disk-orders-1').key)).toBe(false);
  expect(shownAs.has(byName('vm-orders-2').key)).toBe(true);
});

it('leaves out hidden types, and folders with nothing left in them', () => {
  const north = folders[0]!.folders.find(({ label }) => label === 'northeurope')!;
  const { cards, shownAs } = view(() => true, new Set(north.units));
  expect(cards.some(({ path }) => path.startsWith(north.path))).toBe(false);
  expect(shownAs.has(byName('aks-search').key)).toBe(false);
});

it('keeps the regions in the same order when one is closed', () => {
  const order = (isOpen: (path: string) => boolean) =>
    view(isOpen).cards.filter(({ kind }) => kind === 'region').map(({ path }) => path);
  const west = folders[0]!.folders.find(({ label }) => label === 'westeurope')!.path;
  expect(order((path) => path !== west)).toEqual(order(() => true));
});
