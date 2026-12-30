/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        brown: {
          DEFAULT: '#3B2418',
          dark: '#26160E',
          light: '#5C3A27',
          muted: '#7A543E',
          surface: '#452B1E',
        },
        cream: {
          DEFAULT: '#F2E8DA',
          light: '#FAF5ED',
          dark: '#E5D3BD',
          muted: '#D8C3A8',
        },
        sky: {
          kivora: '#8EC5FF',
          dark: '#5AA7FF',
          light: '#BFE0FF',
          tint: '#E8F3FF',
        },
        sand: {
          DEFAULT: '#E5D3BD',
          light: '#F0E5D4',
          dark: '#CBB296',
          border: '#DECABE',
        },
      },
      fontFamily: {
        sans: ['"Baloo Bhai 2"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 12px rgba(59, 36, 24, 0.06)',
        elevated: '0 8px 24px rgba(59, 36, 24, 0.1)',
      },
    },
  },
  plugins: [],
};
