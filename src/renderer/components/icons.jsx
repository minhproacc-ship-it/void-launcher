import React from 'react';

const PATHS = {
  home: ['M3 10.5L12 3l9 7.5', 'M5 10v11h14V10', 'M10 21v-7h4v7'],
  cube: [
    'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
    'M3.27 6.96L12 12.01l8.73-5.05',
    'M12 22.08V12'
  ],
  package: [
    'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
    'M3.27 6.96L12 12.01l8.73-5.05',
    'M12 22.08V12',
    'M16.5 9.4l-9-5.19'
  ],
  gear: [
    'M16.24 12a4.24 4.24 0 1 1-8.48 0 4.24 4.24 0 0 1 8.48 0z',
    'M12 2v2.5',
    'M12 19.5V22',
    'M2 12h2.5',
    'M19.5 12H22',
    'M4.93 4.93l1.77 1.77',
    'M17.3 17.3l1.77 1.77',
    'M19.07 4.93l-1.77 1.77',
    'M6.7 17.3l-1.77 1.77'
  ],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z'],
  play: ['M6 4l14 8-14 8V4z'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M16.5 11a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z', 'M15.5 15.5L21 21'],
  trash: [
    'M3 6h18',
    'M8 6V4h8v2',
    'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
    'M10 11v6',
    'M14 11v6'
  ],
  copy: [
    'M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z',
    'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'
  ],
  folder: ['M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  external: [
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
    'M15 3h6v6',
    'M10 14L21 3'
  ],
  close: ['M18 6L6 18', 'M6 6l12 12'],
  minimize: ['M5 12h14'],
  maximize: [
    'M8 3H5a2 2 0 0 0-2 2v3',
    'M16 3h3a2 2 0 0 1 2 2v3',
    'M16 21h3a2 2 0 0 0 2-2v-3',
    'M8 21H5a2 2 0 0 1-2-2v-3'
  ],
  check: ['M20 6L9 17l-5-5'],
  alert: [
    'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
    'M12 9v4',
    'M12 17h.01'
  ],
  cpu: [
    'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-4z'.replace('2-4z', '2-2z'),
    'M9 9h6v6H9z',
    'M9 1v3',
    'M15 1v3',
    'M9 20v3',
    'M15 20v3',
    'M1 9h3',
    'M1 15h3',
    'M20 9h3',
    'M20 15h3'
  ],
  refresh: [
    'M23 4v6h-6',
    'M1 20v-6h6',
    'M3.51 9a9 9 0 0 1 14.85-3.36L23 10',
    'M1 14l4.64 4.36A9 9 0 0 0 20.49 15'
  ],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
  coffee: [
    'M18 8h1a4 4 0 0 1 0 8h-1',
    'M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z',
    'M6 2v3',
    'M10 2v3',
    'M14 2v3'
  ],
  chevron: ['M6 9l6 6 6-6'],
  image: [
    'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    'M8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    'M21 15.5l-5-5L5.5 21'
  ],
  star: [
    'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14L2 9.27l6.91-1.01L12 2z'
  ],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 16v-4', 'M12 8h.01'],
  // v1.0.13: theme picker (Settings > Appearance).
  moon: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
  sun: [
    'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
    'M12 1v2',
    'M12 21v2',
    'M4.22 4.22l1.42 1.42',
    'M18.36 18.36l1.42 1.42',
    'M1 12h2',
    'M21 12h2',
    'M4.22 19.78l1.42-1.42',
    'M18.36 5.64l1.42-1.42'
  ],
  droplet: ['M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z']
};

const FILLED = new Set(['play']);

export function Icon({ name, size = 18, className = '' }) {
  const paths = PATHS[name];
  if (!paths) return null;
  const filled = FILLED.has(name);
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={filled ? 0 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths.map((d, index) => (
        <path key={index} d={d} />
      ))}
    </svg>
  );
}

export function Logo({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 1.8L22.2 12L12 22.2L1.8 12z"
        stroke="url(#void-grad)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M12 6.6L17.4 12L12 17.4L6.6 12z" fill="url(#void-grad)" />
      <defs>
        <linearGradient id="void-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          {/* v1.0.13: the mark follows the user's accent color. CSS custom
              properties only resolve through style, not presentation
              attributes, hence the style props instead of stopColor. */}
          <stop style={{ stopColor: 'var(--accent)' }} />
          <stop offset="1" style={{ stopColor: 'var(--accent-2)' }} />
        </linearGradient>
      </defs>
    </svg>
  );
}
