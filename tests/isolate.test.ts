import { expect, it } from 'vitest';
import { allFolders, fileResources } from '../src/folders';
import { buildGraph } from '../src/graph';
import { connected, isolate } from '../src/isolate';
import { SAMPLE_HINTS, SAMPLE_RESOURCES } from '../src/sample';
import { buildView } from '../src/view';

const id = (name: string) => `/subscriptions/s/resourceGroups/g/providers/Microsoft.Foo/things/${name}`;
/** a > b > c > d > e, each depending on the next. */
const chain = buildGraph(
  ['a', 'b', 'c', 'd', 'e'].map((name, i, all) => ({
    id: id(name),
    name,
    type: 'Microsoft.Foo/things',
    properties: all[i + 1] ? { next: { id: id(all[i + 1]!) } } : {},
  })),
);
const reached = (...centers: string[]) =>
  [...connected(chain, centers.map((name) => id(name).toLowerCase()))].map((key) => chain.nodes.get(key)!.name).sort().join('');

it('reaches two levels, following links both ways', () => {
  expect(reached('a')).toBe('abc');
  expect(reached('c')).toBe('abcde');
  expect(reached('e')).toBe('cde');
});

it('expanding adds two levels around the new resource and keeps the rest', () => {
  expect(reached('a', 'b')).toBe('abcd');
  expect(reached('a', 'c')).toBe('abcde');
});

const graph = buildGraph(SAMPLE_RESOURCES, SAMPLE_HINTS);
const { folders } = fileResources(graph);
const key = (name: string) => [...graph.nodes.values()].find((node) => node.name === name)!.key;

it('draws only the isolated part, inside its usual boxes', () => {
  const part = isolate(graph, folders, [key('vm-orders-1')]);
  expect(part.keys).toContain(key('nic-orders-1'));
  expect(part.keys).toContain(key('snet-app'));
  // Three links away, but the subnet sits in it.
  expect(part.keys).toContain(key('vnet-shop'));
  expect(part.keys).not.toContain(key('aks-search'));

  const { shownAs, cards } = buildView(graph, part.folders, { all: folders, hidden: new Set(), isOpen: () => true, aspect: 1.5 });
  expect(new Set(shownAs.keys())).toEqual(part.keys);
  // The second region by name, though the only one drawn.
  expect(cards.filter(({ kind }) => kind === 'region').map(({ label, tint }) => [label, tint])).toEqual([['westeurope', 1]]);
  const paths = new Set(allFolders(folders).map(({ path }) => path));
  expect(allFolders(part.folders).every(({ path }) => paths.has(path))).toBe(true);
  expect(part.folders.reduce((sum, { count }) => sum + count, 0)).toBe(part.keys.size);
});

it('follows access links', () => {
  expect(isolate(graph, folders, [key('id-shop')]).keys).toContain(key('kv-shop'));
});
