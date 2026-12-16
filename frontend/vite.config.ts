import { defineConfig, loadEnv } from 'vite';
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const portalKey = (env.VITE_PORTAL_MODE || mode || 'customer').trim().toLowerCase();
  const port = MODE_PORTS[portalKey] ?? MODE_PORTS[mode] ?? 5173;

  return {
    plugins: [react()],
    server: {
      port,
      strictPort: true,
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
  };
});
