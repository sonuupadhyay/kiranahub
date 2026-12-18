import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.resolve(__dirname, '../src/i18n/locales');
const enDir = path.join(localesRoot, 'en');
const hiDir = path.join(localesRoot, 'hi');

function flattenKeys(obj, prefix = '') {
  const out = new Map();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [nestedKey, nestedVal] of flattenKeys(v, key)) {
        out.set(nestedKey, nestedVal);
      }
    } else {
      out.set(key, v);
    }
  }
  return out;
}

const enFiles = fs.readdirSync(enDir).filter((f) => f.endsWith('.json')).sort();
const hiFiles = fs.readdirSync(hiDir).filter((f) => f.endsWith('.json')).sort();

let hasError = false;
let totalEnKeys = 0;
let totalHiKeys = 0;

if (JSON.stringify(enFiles) !== JSON.stringify(hiFiles)) {
  console.error('Locale file mismatch:', { enFiles, hiFiles });
  process.exit(1);
}

for (const file of enFiles) {
  const enJson = JSON.parse(fs.readFileSync(path.join(enDir, file), 'utf8'));
  const hiJson = JSON.parse(fs.readFileSync(path.join(hiDir, file), 'utf8'));

  const enMap = flattenKeys(enJson);
  const hiMap = flattenKeys(hiJson);
  totalEnKeys += enMap.size;
  totalHiKeys += hiMap.size;

  const missingInHi = [...enMap.keys()].filter((k) => !hiMap.has(k));
  const extraInHi = [...hiMap.keys()].filter((k) => !enMap.has(k));
  const emptyEn = [...enMap.entries()].filter(([, v]) => typeof v !== 'string' || v.trim() === '').map(([k]) => k);
  const emptyHi = [...hiMap.entries()].filter(([, v]) => typeof v !== 'string' || v.trim() === '').map(([k]) => k);

  if (missingInHi.length || extraInHi.length || emptyEn.length || emptyHi.length) {
    hasError = true;
    console.error(`[${file}] Validation issue detected:`);
    if (missingInHi.length) console.error('  Missing in hi:', missingInHi);
    if (extraInHi.length) console.error('  Extra in hi:', extraInHi);
    if (emptyEn.length) console.error('  Empty values in en:', emptyEn);
    if (emptyHi.length) console.error('  Empty values in hi:', emptyHi);
  } else {
    console.log(`[${file}] OK (${enMap.size} EN / ${hiMap.size} HI keys verified, 0 empty)`);
  }
}

if (hasError) {
  process.exit(1);
}

console.log(`All i18n locale files have exact EN/HI key parity (${totalEnKeys} EN keys / ${totalHiKeys} HI keys audited).`);
