import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Builds the self-hosted version: the page, and one server file with everything it needs inside. */
export default defineConfig(({ isSsrBuild }) =>
  isSsrBuild
    ? {
        publicDir: false,
        ssr: { noExternal: true },
        build: {
          outDir: 'dist/azure-atlas',
          emptyOutDir: false,
          target: 'node22',
          rolldownOptions: { output: { entryFileNames: 'server.mjs' } },
        },
      }
    : {
        plugins: [react()],
        // The content policy only allows fonts served as files.
        build: { outDir: 'dist/azure-atlas/public', assetsInlineLimit: 0 },
      },
);
