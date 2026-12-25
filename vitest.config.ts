import { defineConfig } from 'vitest/config';
import path from 'node:path';

// A separate config from vite.config.ts (not vite.config.ts itself) because the tests here target
// electron/'s Node-side code, not the Vite-built renderer — reusing the renderer's React plugin and
// multi-entry build config would be dead weight for them. The @shared alias is the one thing worth
// sharing, since both electron/ and src/ import from it.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['electron/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
