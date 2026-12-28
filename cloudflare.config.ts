import { defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'azure-atlas',
    entrypoint,
    compatibilityDate: '2026-11-01',
    // No public address until you decide how to protect it.
    workersDev: false,
    previewUrls: false,
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
    // Request logging stays off: requests carry Azure bearer tokens.
    observability: { enabled: false },
  },
});
