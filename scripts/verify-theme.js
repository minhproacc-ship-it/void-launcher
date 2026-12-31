'use strict';

/**
 * Tests for the theme + accent customization feature (v1.0.14).
 *
 * Feature (Settings > Appearance):
 *  - dark / light mode repainting the whole design system
 *  - accent presets + custom color picker driving buttons, badges,
 *    gradients and the logo through CSS custom properties
 *  - theme saved in settings.json, normalized on both ends
 *
 * [1] theme.js units (evaluated against a stub document)
 * [2] settings service: defaults, partial patches, disk round-trips
 * [3] global.css: variable machinery + light palette + no residual tints
 * [4] renderer wiring: startup apply, settings UI, icons, mock, docs
 * [5] version strings aligned with the 1.0.14 bump
 */

// Stub the electron module before any main-process service is required.
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-test/userData', setName: () => {} },
      shell: { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve() }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;

function check(label, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label} ${extra}`);
  }
}

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

// The renderer module is ESM (Vite), the suite is CommonJS — strip the
// export keywords and evaluate the real source against a stub document.
function loadThemeModule() {
  const stripped = read('src/renderer/lib/theme.js').replace(/^export /gm, '');
  const factory = new Function(
    'document',
    `${stripped}\nreturn { THEME_MODES, ACCENT_PRESETS, DEFAULT_THEME, isValidHex, normalizeTheme, hexToRgb, mixHex, lighten, deriveAccentVars, applyTheme };`
  );
  const setCalls = [];
  const stubDocument = {
    documentElement: {
      dataset: {},
      style: {
        colorScheme: null,
        setProperty: (key, value) => setCalls.push([key, value])
      }
    }
  };
  const module = factory(stubDocument);
  return { module, setCalls, stubDocument };
}

// WCAG relative luminance + contrast ratio, for palette sanity checks.
function channelLuminance(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

async function main() {
  fs.rmSync('/tmp/void-test', { recursive: true, force: true });
  await fs.promises.mkdir('/tmp/void-test/userData', { recursive: true });

  // -------------------------------------------------- [1] theme.js units
  console.log('\n[1] theme.js — normalization, hex math, derived variables');
  const { module: theme, setCalls, stubDocument } = loadThemeModule();

  check('modes are dark + light', JSON.stringify(theme.THEME_MODES) === JSON.stringify(['dark', 'light']));
  check('8 accent presets, all valid hex', theme.ACCENT_PRESETS.length === 8 && theme.ACCENT_PRESETS.every((c) => theme.isValidHex(c)));
  check('presets are distinct', new Set(theme.ACCENT_PRESETS).size === 8);
  check('default violet is the first preset', theme.ACCENT_PRESETS[0] === '#7c5cff');
  check('DEFAULT_THEME is dark + violet', theme.DEFAULT_THEME.mode === 'dark' && theme.DEFAULT_THEME.accent === '#7c5cff');

  check('isValidHex accepts #rrggbb (any case)', theme.isValidHex('#7C5CFF') && theme.isValidHex('#4f8cff'));
  check('isValidHex rejects missing #, short, garbage, null', !theme.isValidHex('7c5cff') && !theme.isValidHex('#7c5c') && !theme.isValidHex('#zzzzzz') && !theme.isValidHex(null));

  check('normalizeTheme(null) -> defaults', JSON.stringify(theme.normalizeTheme(null)) === JSON.stringify(theme.DEFAULT_THEME));
  check('normalizeTheme keeps valid mode, fills accent', theme.normalizeTheme({ mode: 'light' }).mode === 'light' && theme.normalizeTheme({ mode: 'light' }).accent === '#7c5cff');
  check('normalizeTheme lowercases the accent', theme.normalizeTheme({ mode: 'dark', accent: '#FF5470' }).accent === '#ff5470');
  check('normalizeTheme falls back on junk input', JSON.stringify(theme.normalizeTheme({ mode: 'bogus', accent: 'nope' })) === JSON.stringify(theme.DEFAULT_THEME));

  check('hexToRgb decodes the default violet', JSON.stringify(theme.hexToRgb('#7c5cff')) === JSON.stringify([124, 92, 255]));
  check('mixHex blends halfway', theme.mixHex('#000000', '#ffffff', 0.5) === '#808080');
  check('lighten(hex, 1) is white', theme.lighten('#3ddc97', 1) === '#ffffff');
  check('lighten brightens', theme.lighten('#000000', 0.5) === '#808080');

  const vars = theme.deriveAccentVars('#7c5cff');
  const varKeys = Object.keys(vars);
  check('deriveAccentVars drives all 6 custom properties', JSON.stringify(varKeys) === JSON.stringify(['--accent', '--accent-rgb', '--accent-soft', '--accent-2', '--accent-2-rgb', '--accent-grad']));
  check('--accent is the chosen color', vars['--accent'] === '#7c5cff');
  check('--accent-rgb is the triplet', vars['--accent-rgb'] === '124, 92, 255');
  check('--accent-soft is a 0.16 tint', vars['--accent-soft'] === 'rgba(124, 92, 255, 0.16)');
  check('--accent-2 is a lighter tint of the same hue', vars['--accent-2'].startsWith('#') && vars['--accent-2'] !== '#7c5cff');
  check('--accent-grad spans accent -> accent-2', vars['--accent-grad'].includes('#7c5cff') && vars['--accent-grad'].includes(vars['--accent-2']) && vars['--accent-grad'].startsWith('linear-gradient(135deg'));

  const applied = theme.applyTheme({ mode: 'light', accent: '#FF5470' });
  check('applyTheme reports the normalized theme', applied.mode === 'light' && applied.accent === '#ff5470');
  check('applyTheme sets data-theme on <html>', stubDocument.documentElement.dataset.theme === 'light');
  check('applyTheme sets color-scheme for native widgets', stubDocument.documentElement.style.colorScheme === 'light');
  check('applyTheme pushes all 6 variables', setCalls.length === 6 && setCalls.every(([key]) => key.startsWith('--accent')));
  check('applyTheme lowercases the applied accent', setCalls.some(([key, value]) => key === '--accent' && value === '#ff5470'));

  const second = loadThemeModule();
  second.module.applyTheme();
  check('applyTheme() with no args applies the defaults', second.stubDocument.documentElement.dataset.theme === 'dark' && second.setCalls.some(([key, value]) => key === '--accent' && value === '#7c5cff'));

  // ------------------------------------------- [2] settings service
  console.log('\n[2] settings service — defaults, patches, disk round-trips');
  const settings = require('../src/main/services/settings');

  const initial = await settings.get();
  check('defaults carry a complete theme', JSON.stringify(initial.theme) === JSON.stringify({ mode: 'dark', accent: '#7c5cff' }));
  check('DEFAULTS export matches get()', JSON.stringify(settings.DEFAULTS.theme) === JSON.stringify(initial.theme));

  const lightPatch = await settings.set({ theme: { mode: 'light' } });
  check('partial patch { mode } flips mode, keeps accent', lightPatch.theme.mode === 'light' && lightPatch.theme.accent === '#7c5cff');

  const accentPatch = await settings.set({ theme: { accent: '#2FD487' } });
  check('partial patch { accent } keeps mode, lowercases accent', accentPatch.theme.mode === 'light' && accentPatch.theme.accent === '#2fd487');

  const junk = await settings.set({ theme: { mode: 'nope', accent: 'not-a-color' } });
  check('invalid values fall back to the defaults', junk.theme.mode === 'dark' && junk.theme.accent === '#7c5cff');

  const kept = await settings.set({ theme: 'garbage' });
  check('non-object theme patch keeps the current theme', kept.theme.mode === 'dark' && kept.theme.accent === '#7c5cff');

  const full = await settings.set({ ramMB: 4096, theme: { mode: 'light', accent: '#4f8cff' } });
  check('theme survives alongside regular settings', full.ramMB === 4096 && full.theme.mode === 'light' && full.theme.accent === '#4f8cff');

  const settingsFile = '/tmp/void-test/userData/settings.json';
  const onDisk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('theme persisted to settings.json', onDisk.theme.mode === 'light' && onDisk.theme.accent === '#4f8cff');

  // Fresh service instance (cache reset) reads the stored theme back.
  delete require.cache[require.resolve('../src/main/services/settings')];
  const settingsFresh = require('../src/main/services/settings');
  const reread = await settingsFresh.get();
  check('theme survives a service restart (disk round-trip)', reread.theme.mode === 'light' && reread.theme.accent === '#4f8cff');

  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ ramMB: 2048, theme: { mode: 'light' } })
  );
  delete require.cache[require.resolve('../src/main/services/settings')];
  const settingsPartial = require('../src/main/services/settings');
  const healed = await settingsPartial.get();
  check('partial theme on disk is healed with defaults', healed.theme.mode === 'light' && healed.theme.accent === '#7c5cff');

  // ------------------------------------------------- [3] css machinery
  console.log('\n[3] global.css — variables, light palette, residuals');
  const css = read('src/renderer/styles/global.css');
  const rootBlock = css.slice(0, css.indexOf('[data-theme'));
  const lightBlock = css.slice(css.indexOf("[data-theme='light']"), css.indexOf('* {'));

  check(':root defines the RGB triplets', ['--tint-rgb:', '--panel-rgb:', '--accent-rgb:', '--accent-2-rgb:'].every((v) => rootBlock.includes(v)));
  check(':root defines the semantic text shades', ['--accent-text:', '--accent-2-text:', '--warn-text:', '--danger-text:', '--switch-knob:'].every((v) => rootBlock.includes(v)));
  check('light palette overrides the core surfaces', ['--bg:', '--bg-elev:', '--panel:', '--panel-2:', '--text:', '--text-dim:', '--text-faint:'].every((v) => lightBlock.includes(v)));
  check('light palette re-points tints + text shades', ['--tint-rgb:', '--panel-rgb:', '--accent-text:', '--accent-2-text:', '--warn-text:', '--danger-text:', '--switch-knob:'].every((v) => lightBlock.includes(v)));
  check('light palette follows the runtime accent', lightBlock.includes('rgba(var(--accent-rgb), 0.12)'));

  check('no raw violet tints remain', !css.includes('rgba(124, 92, 255,'));
  check('no raw blue tints remain', !css.includes('rgba(79, 140, 255,'));
  check('no raw white tints remain', !css.includes('rgba(255, 255, 255,'));
  check('no raw indigo button glows remain', !css.includes('rgba(99, 102, 241,'));
  check('no raw panel hex tints remain', !css.includes('rgba(17, 21, 31,'));
  // The tinted text shades live ONLY as variable definitions (root + light
  // palette); the rule body must reference them through var().
  const cssBody = css.replace(rootBlock, '').replace(lightBlock, '');
  check('no raw tinted text colors remain', !['#b8a6ff', '#c3b5ff', '#c0aeff', '#9cc0ff', '#a9c6ff', '#ffd88f', '#ff9fb1'].some((c) => cssBody.includes(c)));

  const accentRgbUses = (css.match(/rgba\(var\(--accent-rgb\)/g) || []).length;
  const tintRgbUses = (css.match(/rgba\(var\(--tint-rgb\)/g) || []).length;
  check('accent triplet consumed widely (>= 24 rules)', accentRgbUses >= 24, `got ${accentRgbUses}`);
  check('tint triplet consumed widely (>= 18 rules)', tintRgbUses >= 18, `got ${tintRgbUses}`);

  check('console keeps its intentional dark terminal look', css.includes('background: #05070b;') && css.includes('dark terminal look in both themes'));

  const lightText = (lightBlock.match(/--text: (#[0-9a-f]{6});/) || [])[1];
  const lightBg = (lightBlock.match(/--bg: (#[0-9a-f]{6});/) || [])[1];
  check('light text/bg contrast >= 7:1', Boolean(lightText && lightBg) && contrast(lightText, lightBg) >= 7, `got ${lightText} on ${lightBg}`);
  check('accent stays readable under white button text', contrast('#ffffff', '#7c5cff') >= 3.5);

  check('theme picker styles present', ['.theme-modes', '.theme-mode.active', '.accent-swatch.active', '.accent-custom'].every((c) => css.includes(c)));
  check('picker styles follow the accent triplet', css.includes('.theme-mode.active') && css.includes('rgba(var(--accent-rgb), 0.12)'));

  // ------------------------------------------------- [4] renderer wiring
  console.log('\n[4] renderer wiring — startup, settings UI, icons, mock');
  const mainJsx = read('src/renderer/main.jsx');
  check('main.jsx imports applyTheme', mainJsx.includes("from './lib/theme.js'"));
  check('main.jsx paints the default theme before the first render', mainJsx.indexOf('applyTheme();') !== -1 && mainJsx.indexOf('applyTheme();') < mainJsx.indexOf('createRoot('));

  const appJsx = read('src/renderer/App.jsx');
  check('App.jsx applies the saved theme when settings load', appJsx.includes('applyTheme(stored.theme)'));

  const settingsView = read('src/renderer/components/SettingsView.jsx');
  check('SettingsView imports the theme helpers', ['ACCENT_PRESETS', 'DEFAULT_THEME', 'applyTheme', 'normalizeTheme'].every((n) => settingsView.includes(n)));
  check('SettingsView normalizes the incoming settings theme', settingsView.includes('useState({ ...settings, theme: normalizeTheme(settings.theme) })'));
  check('Appearance card renders the mode buttons', settingsView.includes('theme-mode') && settingsView.includes("mode: 'light'") && settingsView.includes("mode: 'dark'"));
  check('preset swatches map over ACCENT_PRESETS', settingsView.includes('ACCENT_PRESETS.map'));
  check('custom color input wired to the theme', settingsView.includes("type=\"color\"") && settingsView.includes('changeTheme({ accent: event.target.value })'));
  check('reset restores the default theme', settingsView.includes('changeTheme(DEFAULT_THEME)'));
  check('changes preview instantly via applyTheme', settingsView.includes('applyTheme(theme)'));
  check('theme persists immediately (no Save needed)', settingsView.includes('api.settings') && settingsView.includes('.set({ theme })'));

  const icons = read('src/renderer/components/icons.jsx');
  check('sun + moon + droplet icons added', ['moon:', 'sun:', 'droplet:'].every((i) => icons.includes(i)));
  check('logo gradient follows the accent variables', icons.includes("stopColor: 'var(--accent)'" && 'var(--accent-2)'));

  const apiMock = read('src/renderer/lib/api.js');
  check('mock settings carry the default theme', apiMock.includes("theme: { mode: 'dark', accent: '#7c5cff' }"));
  check('mock normalizes the theme contract', apiMock.includes('function normalizeMockTheme'));
  check('mock get/set apply the normalization', apiMock.includes('normalizeMockTheme(state.settings.theme)') && apiMock.includes('{ ...state.settings.theme, ...patch.theme }'));

  const indexHtml = read('index.html');
  check('index.html allows both color schemes', indexHtml.includes('<meta name="color-scheme" content="dark light" />'));

  const preload = read('src/main/preload.js');
  check('preload settings bridge carries the theme object', preload.includes("settings: {") && preload.includes("get: () => invoke('settings:get')"));

  // ---------------------------------------------------- [5] versions
  console.log('\n[5] version strings + docs aligned with the 1.0.14 bump');
  const pkg = JSON.parse(read('package.json'));
  check('package.json version is 1.0.14', pkg.version === '1.0.14', `got ${pkg.version}`);
  check(
    'all runtime version strings say 1.0.14',
    read('src/main/services/launcher.js').includes("LAUNCHER_VERSION = '1.0.14'") &&
      preload.includes("LAUNCHER_VERSION = '1.0.14'") &&
      read('src/main/services/download.js').includes('VoidLauncher/1.0.14') &&
      apiMock.includes("'1.0.14 (browser preview)'")
  );

  const readme = read('README.md');
  check('README documents the theme feature', readme.includes('**Theme & accent colors'));
  check('README lists verify-theme.js', readme.includes('verify-theme.js'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
