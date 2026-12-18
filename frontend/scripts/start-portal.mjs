import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');

const PORTALS = {
  customer: {
    port: 5173,
    mode: 'customer',
    portalEnv: 'customer',
    label: 'Customer B2C + B2B Storefront',
  },
  admin: {
    port: 5175,
    mode: 'admin',
    portalEnv: 'admin',
    label: 'Enterprise Admin Control Plane',
  },
  wholesaler: {
    port: 5176,
    mode: 'wholesaler',
    portalEnv: 'wholesaler',
    label: 'Wholesaler & Distributor Portal',
  },
  shopkeeper: {
    port: 5177,
    mode: 'shopkeeper',
    portalEnv: 'shopkeeper',
    label: 'Retail Shopkeeper + POS + Khata',
  },
  'business-buyer': {
    port: 5178,
    mode: 'business-buyer',
    portalEnv: 'business-buyer',
    label: 'Business Buyer B2B Portal',
  },
  delivery: {
    port: 5179,
    mode: 'delivery',
    portalEnv: 'delivery',
    label: 'Delivery Partner Portal',
  },
};

function printAvailableCommands() {
  console.error('\nRun portal commands from the frontend root directory:');
  console.error(`  cd "${FRONTEND_ROOT}"`);
  console.error('  npm run dev:customer        -> http://localhost:5173 (mode: customer)');
  console.error('  npm run dev:admin           -> http://localhost:5175 (mode: admin)');
  console.error('  npm run dev:wholesaler      -> http://localhost:5176 (mode: wholesaler)');
  console.error('  npm run dev:shopkeeper      -> http://localhost:5177 (mode: shopkeeper)');
  console.error('  npm run dev:business-buyer  -> http://localhost:5178 (mode: business-buyer)');
  console.error('  npm run dev:delivery        -> http://localhost:5179 (mode: delivery)\n');
}

function isHostPortBusy(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(350);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function checkPortFree(port) {
  const [v4Busy, v6Busy] = await Promise.all([
    isHostPortBusy(port, '127.0.0.1'),
    isHostPortBusy(port, '::1'),
  ]);
  if (v4Busy || v6Busy) return false;

  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function main() {
  const arg = (process.argv[2] || '').trim().toLowerCase();
  const initCwd = process.env.INIT_CWD ? path.resolve(process.env.INIT_CWD) : FRONTEND_ROOT;

  if (arg === 'default') {
    if (initCwd.toLowerCase().includes(`${path.sep}src${path.sep}pages`)) {
      console.error(`\n[RashanHub Portal Guard] Refusing to start "npm run dev" (Customer mode) from "${initCwd}".`);
      console.error('Do not run npm inside src/pages/... subdirectories — each portal has an isolated command from the frontend root.');
      printAvailableCommands();
      process.exit(1);
    }
  }

  const targetKey = arg === 'default' ? 'customer' : arg === 'business' ? 'business-buyer' : arg;
  const spec = PORTALS[targetKey];
  if (!spec) {
    console.error(`\n[RashanHub Portal Error] Unknown portal "${arg}".`);
    printAvailableCommands();
    process.exit(1);
  }

  // Always run Vite from the actual frontend root so .env.<mode> loads cleanly
  if (initCwd.toLowerCase().includes(`${path.sep}src${path.sep}`)) {
    console.warn(`[RashanHub Notice] Launched from "${initCwd}". Automatically switching working directory to "${FRONTEND_ROOT}".`);
  }
  process.chdir(FRONTEND_ROOT);

  const backendUp = await isHostPortBusy(5000, '127.0.0.1') || await isHostPortBusy(5000, '::1');
  if (!backendUp) {
    console.warn('[RashanHub Notice] Backend API on http://127.0.0.1:5000 is not running yet.');
    console.warn('Start it in another terminal with: npm --prefix C:\\Users\\Sonuu\\Desktop\\b2c\\backend run dev\n');
  }

  const isFree = await checkPortFree(spec.port);
  if (!isFree) {
    console.error(`\n[RashanHub Port Conflict] Cannot start "${spec.label}" on port ${spec.port}.`);
    console.error(`Port ${spec.port} is already occupied (likely this portal or another service is already running on :${spec.port}).`);
    console.error('Strict isolation is enabled: another portal will NOT be launched silently on a fallback port, and existing processes will NOT be killed.');
    printAvailableCommands();
    process.exit(1);
  }

  const viteBin = path.join(FRONTEND_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  console.log(`\n[RashanHub] Starting ${spec.label} (VITE_PORTAL_MODE=${spec.portalEnv}) on http://localhost:${spec.port} ...\n`);

  const child = spawn(
    process.execPath,
    [viteBin, '--port', String(spec.port), '--strictPort', '--mode', spec.mode],
    {
      cwd: FRONTEND_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        VITE_PORTAL_MODE: spec.portalEnv,
      },
    }
  );

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main();
