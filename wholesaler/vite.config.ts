import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, defineConfig, type LogErrorOptions, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

let lastBackendWarnAt = 0;
function logBackendOfflineOnce() {
  const now = Date.now();
  if (now - lastBackendWarnAt > 15_000) {
    lastBackendWarnAt = now;
    console.warn(
      '[RashanHub Proxy] Backend API (http://127.0.0.1:5000) is offline or restarting. Start it with: npm --prefix C:\\Users\\Sonuu\\Desktop\\b2c\\backend run dev'
    );
  }
}

function createSafeViteLogger() {
  const logger = createLogger();
  const baseError = logger.error.bind(logger);
  logger.error = (msg: string, options?: LogErrorOptions) => {
    const err = options?.error as NodeJS.ErrnoException | undefined;
    const code = err?.code || '';
    const isTransientProxyErr =
      (msg.includes('ws proxy error') || msg.includes('ws proxy socket error') || msg.includes('http proxy error')) &&
      (code === 'ECONNRESET' ||
        code === 'ECONNABORTED' ||
        code === 'EPIPE' ||
        msg.includes('ECONNRESET') ||
        msg.includes('ECONNABORTED') ||
        msg.includes('EPIPE'));
    if (isTransientProxyErr) {
      return;
    }
    if (
      (msg.includes('ws proxy error') || msg.includes('http proxy error')) &&
      (code === 'ECONNREFUSED' || msg.includes('ECONNREFUSED'))
    ) {
      logBackendOfflineOnce();
      return;
    }
    baseError(msg, options);
  };
  return logger;
}

function attachSafeProxyHandlers(proxy: {
  on: (event: string, listener: (...args: any[]) => void) => void;
}) {
  proxy.on('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'ECONNREFUSED') {
      logBackendOfflineOnce();
      return;
    }
    if (err?.code === 'ECONNRESET' || err?.code === 'ECONNABORTED' || err?.code === 'EPIPE') {
      return;
    }
  });
  proxy.on('proxyReqWs', (proxyReq: { on?: (e: string, fn: (err: NodeJS.ErrnoException) => void) => void }, _req: unknown, socket: { on: (e: string, fn: (err: NodeJS.ErrnoException) => void) => void }) => {
    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err?.code === 'ECONNABORTED' || err?.code === 'ECONNRESET' || err?.code === 'EPIPE') {
        return;
      }
    });
    proxyReq?.on?.('error', (err: NodeJS.ErrnoException) => {
      if (err?.code === 'ECONNABORTED' || err?.code === 'ECONNRESET' || err?.code === 'EPIPE') {
        return;
      }
    });
  });
}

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
  customLogger: createSafeViteLogger(),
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
        configure: attachSafeProxyHandlers,
      },
      '/ws': {
        target: 'ws://127.0.0.1:5000',
        ws: true,
        changeOrigin: true,
        configure: attachSafeProxyHandlers,
      },
    },
  },
});
