export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // The older screens use Tailwind's blue for actions; it now writes in ledger ink (ui/theme.css).
        blue: {
          50: '#f1f3fb',
          100: '#e7eaf7',
          200: '#cdd3ef',
          300: '#a9b3e2',
          400: '#7884cc',
          500: '#4352b4',
          600: '#2b3a9e',
          700: '#222f85',
          800: '#1c276c',
          900: '#18215a',
        },
        primary: {
          50: '#f0f9ff',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1',
        },
        success: {
          500: '#10b981',
          600: '#059669',
        },
        danger: {
          500: '#ef4444',
          600: '#dc2626',
        },
        warning: {
          500: '#f59e0b',
          600: '#d97706',
        }
      }
    },
  },
  plugins: [],
}
