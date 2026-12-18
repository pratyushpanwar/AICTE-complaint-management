/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: 'var(--color-paper)',
        ink: 'var(--color-ink)',
        forest: 'var(--color-forest)',
        'forest-deep': 'var(--color-forest-deep)',
        muted: 'var(--color-muted)',
        line: 'var(--color-line)',
        surface: 'var(--color-surface)',
        alert: 'var(--color-alert)',
      },
      fontFamily: {
        sans: ['Inter', 'Aptos', 'Segoe UI', 'sans-serif'],
        editorial: ['Georgia', 'Times New Roman', 'serif'],
      },
    },
  },
  plugins: [],
};
