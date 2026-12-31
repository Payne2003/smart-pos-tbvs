/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        primary: {
          DEFAULT: '#0866E8',
          dark: '#0849B5',
          50: '#EEF5FF',
          100: '#D9E8FF',
          200: '#BCD6FF',
          500: '#0866E8',
          600: '#0856C8',
          700: '#0849B5',
          foreground: '#FFFFFF',
        },
        background: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        'surface-muted': 'var(--bg-surface-muted)',
        ink: 'var(--text-primary)',
        'ink-secondary': 'var(--text-secondary)',
        border: 'var(--border-color)',
        success: {
          DEFAULT: '#16A34A',
          soft: 'var(--success-soft)',
        },
        warning: {
          DEFAULT: '#F59E0B',
          soft: 'var(--warning-soft)',
        },
        danger: {
          DEFAULT: '#DC2626',
          soft: 'var(--danger-soft)',
        },
      },
      borderRadius: {
        sm: '8px',
        md: '10px',
        lg: '12px',
        xl: '14px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.04)',
        elevated: '0 8px 24px rgba(15, 23, 42, 0.10)',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
