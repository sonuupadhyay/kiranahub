import { createLogger, defineConfig, loadEnv, type LogErrorOptions } from 'vite';
import react from '@vitejs/plugin-react';

const MODE_PORTS: Record<string, number> = {
  customer: 5173,
  development: 5173,
  admin: 5175,
  wholesaler: 5176,
  shopkeeper: 5177,
  'business-buyer': 5178,
  business: 5178,
  delivery: 5179,
};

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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const portalKey = (env.VITE_PORTAL_MODE || mode || 'customer').trim().toLowerCase();
  const port = MODE_PORTS[portalKey] ?? MODE_PORTS[mode] ?? 5173;

  return {
    customLogger: createSafeViteLogger(),
    plugins: [react()],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2020',
      cssCodeSplit: true,
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('node_modules/three')) return 'vendor-three';
            if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
              return 'vendor-charts';
            }
            if (
              id.includes('node_modules/react-dom') ||
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-router') ||
              id.includes('node_modules/scheduler')
            ) {
              return 'vendor-react';
            }
            if (
              id.includes('node_modules/@tanstack/react-query') ||
              id.includes('node_modules/axios') ||
              id.includes('node_modules/zustand')
            ) {
              return 'vendor-data';
            }
            if (id.includes('node_modules/i18next') || id.includes('node_modules/react-i18next')) {
              return 'vendor-i18n';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port,
      strictPort: true,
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
  };
});
