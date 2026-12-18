import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const toGlob = (value) => value.replace(/\\/g, '/');

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    toGlob(path.resolve(__dirname, 'index.html')),
    toGlob(path.resolve(__dirname, 'src/**/*.{js,ts,jsx,tsx}')),
    toGlob(path.resolve(__dirname, '../frontend/src/**/*.{js,ts,jsx,tsx}')),
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          500: '#2563EB',
          600: '#1D4ED8',
          700: '#1E40AF',
          800: '#1E3A8A',
          900: '#172554',
        },
        accent: {
          50: '#FEFCE8',
          100: '#FEF9C3',
          200: '#FEF08A',
          300: '#FDE047',
          400: '#F8CB46',
          500: '#EAB308',
          600: '#CA8A04',
        },
        surface: '#F7F8FA',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 10px rgba(15, 23, 42, 0.05)',
        hover: '0 8px 24px rgba(29, 78, 216, 0.14)',
      },
    },
  },
  plugins: [],
};
