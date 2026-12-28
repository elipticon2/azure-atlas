import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { RESOURCE_TYPES } from '../shared/resourceTypes';

it('has an icon file for every named type', () => {
  const missing = Object.values(RESOURCE_TYPES).filter(({ icon }) => !existsSync(`src/icons/${icon}.svg`));
  expect(missing).toEqual([]);
});
