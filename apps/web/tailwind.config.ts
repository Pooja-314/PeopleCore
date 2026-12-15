import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          50: '#eef7f3',
          100: '#d5ece2',
          200: '#addac7',
          300: '#7bc1a6',
          400: '#49a383',
          500: '#278667',
          600: '#1a6b51',
          700: '#155541',
          800: '#134435',
          900: '#0d2b20',
          950: '#071a13',
        },
        stone: {
          50: '#faf9f6',
          100: '#f3f1ec',
          200: '#e7e5df',
          300: '#d5d1c8',
          700: '#454a46',
          900: '#1c2420',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
