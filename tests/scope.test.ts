import { expect, it } from 'vitest';
import { isScope, parseScope } from '../shared/scope';

const SUB = '11111111-2222-3333-4444-555555555555';

it.each([
  [SUB, { subscriptionId: SUB }],
  [`/subscriptions/${SUB}/`, { subscriptionId: SUB }],
  [`/subscriptions/${SUB}/resourceGroups/rg-one`, { subscriptionId: SUB, resourceGroup: 'rg-one' }],
  [`https://portal.azure.com/#@contoso.com/resource/subscriptions/${SUB}/resourceGroups/rg%28a%29/overview`, { subscriptionId: SUB, resourceGroup: 'rg(a)' }],
])('parses %s', (input, expected) => expect(parseScope(input)).toEqual(expected));

it.each(['', 'rg-one', `/subscriptions/${SUB}/resourceGroups/a'b`, `/subscriptions/${SUB}/resourceGroups/%E0%A4%A`, `/subscriptions/${SUB}/resourceGroup/typo`])(
  'rejects %s',
  (input) => expect(parseScope(input)).toBeNull(),
);

it('rejects names that could break out of a query', () => {
  expect(isScope({ subscriptionId: SUB, resourceGroup: "x' or 1==1 | project id //" })).toBe(false);
});
