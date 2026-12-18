import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sharedFrontendRoot = path.resolve(__dirname, '../frontend');
const sharedFrontendPublic = path.resolve(sharedFrontendRoot, 'public');
const wholesalerEntryHtml = path.resolve(__dirname, 'index.html');

function resolveSharedFrontendDependencies(): Plugin {
  return {
    name: 'rashanhub-wholesaler-resolve-shared-deps',
    async resolveId(source, importer, options) {
      if (
        !importer ||
        source.startsWith('.') ||
        source.startsWith('/') ||
        source.startsWith('\0') ||
        source.startsWith('virtual:') ||
        source.includes(':') ||
        path.isAbsolute(source)
      ) {
        return null;
      }

      const normalizedImporter = importer.replace(/\\/g, '/');
      if (normalizedImporter.includes('/node_modules/')) {
        return null;
      }

      return this.resolve(source, wholesalerEntryHtml, {
        ...options,
        skipSelf: true,
      });
    },
  };
}

export default defineConfig({
  root: __dirname,
  envDir: __dirname,
  publicDir: sharedFrontendPublic,
  plugins: [resolveSharedFrontendDependencies(), react()],
  css: {
    postcss: {
      plugins: [
        tailwindcss({ config: path.resolve(__dirname, 'tailwind.config.js') }),
        autoprefixer(),
      ],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5176,
    strictPort: true,
    fs: {
      allow: [__dirname, sharedFrontendRoot],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:5000',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
