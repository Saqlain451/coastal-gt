import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['jolt-physics'],
  },
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'esnext',
  },
});
