import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'azure-atlas',
    entrypoint,
    compatibilityDate: '2026-11-01',
    // Public on purpose, with no login: visitors bring their own Azure token.
    workersDev: true,
    previewUrls: false,
    // Every request goes through the Worker first so that it can redirect http to https.
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: true },
    env: { ASSETS: bindings.assets() },
    // Request logging stays off: requests carry Azure bearer tokens.
    observability: { enabled: false },
  },
});
