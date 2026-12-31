// ============================================================
// v1.0.13: Theme + accent-color customization.
// Pure helpers (normalize / hex math / derived variables) plus the
// single applyTheme() side effect that drives the whole UI:
//   document.documentElement.dataset.theme  -> 'dark' | 'light'
//   --accent / --accent-rgb / --accent-soft / --accent-2 /
//   --accent-2-rgb / --accent-grad          -> from the chosen color
// Every accent-tinted rule in global.css reads those variables, so
// one call re-paints buttons, badges, glows and gradients.
// ============================================================

export const THEME_MODES = ['dark', 'light'];

// Hand-picked accents: the launcher violet first (the default), then a
// spread of hues that all keep enough contrast for white button text.
export const ACCENT_PRESETS = [
  '#7c5cff', // violet (default)
  '#4f8cff', // blue
  '#22d3ee', // cyan
  '#2fd487', // green
  '#ffb020', // amber
  '#ff5470', // coral
  '#f472b6', // pink
  '#14b8a6' // teal
];

export const DEFAULT_THEME = { mode: 'dark', accent: '#7c5cff' };

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function isValidHex(value) {
  return HEX_COLOR.test(String(value || ''));
}

// Anything sketchy falls back to the default instead of throwing —
// settings arrive from disk, IPC and the browser preview mock.
export function normalizeTheme(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const mode = THEME_MODES.includes(source.mode) ? source.mode : DEFAULT_THEME.mode;
  const accent = isValidHex(source.accent) ? String(source.accent).toLowerCase() : DEFAULT_THEME.accent;
  return { mode, accent };
}

export function hexToRgb(hex) {
  const value = normalizeTheme({ accent: hex }).accent;
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16)
  ];
}

// Linear blend between two hex colors; ratio 0 = a, 1 = b.
export function mixHex(a, b, ratio) {
  const first = hexToRgb(a);
  const second = hexToRgb(b);
  const mixed = first.map((channel, index) =>
    Math.round(channel + (second[index] - channel) * ratio)
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

// Lighter tint of a color — used to derive the gradient's second stop so
// any accent (preset or custom) produces a coherent two-tone gradient.
export function lighten(hex, ratio) {
  return mixHex(hex, '#ffffff', ratio);
}

// The full set of CSS custom properties a single accent color drives.
export function deriveAccentVars(accent) {
  const [r, g, b] = hexToRgb(accent);
  const accent2 = lighten(accent, 0.22);
  const [r2, g2, b2] = hexToRgb(accent2);
  return {
    '--accent': `#${normalizeTheme({ accent }).accent.slice(1)}`,
    '--accent-rgb': `${r}, ${g}, ${b}`,
    '--accent-soft': `rgba(${r}, ${g}, ${b}, 0.16)`,
    '--accent-2': accent2,
    '--accent-2-rgb': `${r2}, ${g2}, ${b2}`,
    '--accent-grad': `linear-gradient(135deg, #${normalizeTheme({ accent }).accent.slice(1)} 0%, ${accent2} 100%)`
  };
}

// Apply a theme to the document root. Called once at startup with the
// defaults (before React renders, from main.jsx), again when settings
// load (App.jsx) and on every change from the Settings view.
export function applyTheme(theme) {
  const { mode, accent } = normalizeTheme(theme);
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode; // native scrollbars, inputs, color pickers
  const vars = deriveAccentVars(accent);
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  return { mode, accent };
}
