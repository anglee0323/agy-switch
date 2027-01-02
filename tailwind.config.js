const token = name => `rgb(var(--${name}) / <alpha-value>)`;
const colors = Object.fromEntries([
    'bg', 'surface', 'sunk', 'track', 'line', 'fg', 'muted', 'accent', 'accent-soft', 'on-accent',
    'ok', 'ok-text', 'ok-soft', 'warn', 'warn-text', 'warn-soft', 'bad', 'bad-text', 'bad-soft',
].map(name => [name, token(name)]));

/** Colours come only from the tokens in src/App.css, which hold the light and dark values. */
/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
    darkMode: 'class',
    theme: {
        colors: { transparent: 'transparent', current: 'currentColor', white: '#fff', black: '#000', ...colors },
        fontSize: {
            xs: ['12px', '1.45'], sm: ['13px', '1.45'], base: ['15px', '1.4'], lg: ['17px', '1.35'], xl: ['20px', '1.3'],
        },
        extend: {
            borderColor: { DEFAULT: token('line') },
            borderRadius: { lg: '8px', xl: '12px', '2xl': '12px' },
            ringColor: { DEFAULT: token('accent') },
        },
    },
    plugins: [],
};
