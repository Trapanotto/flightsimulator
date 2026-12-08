import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true, hmr: process.env.FSIM_HMR === '1' },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
});
