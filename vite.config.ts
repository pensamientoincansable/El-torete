import { defineConfig } from 'vite';

export default defineConfig({
  // El nombre del repositorio determina la ruta base de GitHub Pages.
  base: '/El-torete/',
  publicDir: 'public',
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    target: 'es2020',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
