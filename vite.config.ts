/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Relative base so the static build works from any path (e.g. GitHub Pages).
  base: './',
  // zod, yaml and react-markdown make one ~700 kB chunk; fine for a static teaching game.
  build: { chunkSizeWarningLimit: 1000 },
  plugins: [react(), tailwindcss()],
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
  },
});
