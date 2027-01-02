import React, { useEffect, useState } from 'react';

const PALETTE = ['#7c5cff', '#4f8cff', '#3ddc97', '#ffb020', '#ff5470', '#22d3ee'];

function hashString(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 33) ^ text.charCodeAt(i);
  }
  return Math.abs(hash);
}

/** Deterministic gradient avatar with the account/project initial. */
export default function Avatar({ name, size = 34 }) {
  const initial = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  const color = PALETTE[hashString(String(name || '?')) % PALETTE.length];
  return (
    <div
      className="avatar"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(135deg, ${color}, ${color}66)`,
        fontSize: Math.round(size * 0.42)
      }}
    >
      {initial}
    </div>
  );
}

/** Modrinth project icon with a graceful gradient fallback. */
export function ProjectIcon({ url, name, size = 42 }) {
  if (url) {
    return <img className="project-icon" src={url} alt="" loading="lazy" width={size} height={size} />;
  }
  return <Avatar name={name || '?'} size={size} />;
}

/**
 * Preloads a texture and reports whether it is usable — CSS backgrounds
 * fire no error events, so the components below probe the URL with the
 * Image constructor first and fall back to the gradient avatar when
 * ely.by has no skin for the name.
 */
function useTextureState(url) {
  const [state, setState] = useState(url ? 'loading' : 'fallback'); // loading | ok | fallback
  useEffect(() => {
    if (!url) {
      setState('fallback');
      return;
    }
    setState('loading');
    const img = new Image();
    img.onload = () => setState('ok');
    img.onerror = () => setState('fallback');
    img.src = url;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [url]);
  return state;
}

/**
 * 1.0.15: the 8x8 face (plus hat overlay) cropped straight out of a
 * 64x64 ely.by skin texture and scaled with hard pixels — no canvas, no
 * CORS problems. Falls back to the gradient avatar while loading and
 * whenever the player has no skin.
 */
export function SkinHead({ skinUrl, name, size = 44, className = '' }) {
  const state = useTextureState(skinUrl);
  if (state !== 'ok') return <Avatar name={name} size={size} />;

  const s = size / 8; // one texture pixel
  const layer = (x) => ({
    position: 'absolute',
    inset: 0,
    backgroundImage: `url(${skinUrl})`,
    backgroundSize: `${64 * s}px ${64 * s}px`,
    backgroundPosition: `${-x * s}px ${-8 * s}px`,
    backgroundRepeat: 'no-repeat',
    imageRendering: 'pixelated'
  });

  return (
    <div className={`skin-head ${className}`.trim()} style={{ width: size, height: size }} title={name}>
      <div style={layer(8)} />
      <div style={layer(40)} />
    </div>
  );
}

/**
 * 1.0.15: full front-view render of a Minecraft skin assembled from the
 * texture atlas with plain divs — head + hat, body, arms and legs. Both
 * arm models are supported (classic 4px, slim 3px — the model comes from
 * ely.by's texture metadata), and legacy 64x32 textures are detected on
 * load: their left limbs mirror the right ones.
 */
export function SkinBody({ skinUrl, model = 'classic', height = 192, className = '' }) {
  const state = useTextureState(skinUrl);
  const [legacy, setLegacy] = useState(null); // null until measured

  useEffect(() => {
    if (state !== 'ok') {
      setLegacy(null);
      return;
    }
    const img = new Image();
    img.onload = () => setLegacy(img.naturalHeight <= 32);
    img.onerror = () => setLegacy(null);
    img.src = skinUrl;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [state, skinUrl]);

  const waiting = state !== 'ok' || legacy === null;
  const slim = model === 'slim';
  const armW = slim ? 3 : 4;

  if (waiting) {
    return (
      <div
        className={`skin-body skin-body-empty ${className}`.trim()}
        style={{ width: (16 * height) / 32, height }}
      />
    );
  }

  const S = height / 32; // one texture pixel
  const totalW = armW * 2 + 8;
  const part = (tx, ty, w, h, x, y, mirror) => ({
    position: 'absolute',
    width: w * S,
    height: h * S,
    left: x * S,
    top: y * S,
    backgroundImage: `url(${skinUrl})`,
    backgroundSize: `${64 * S}px ${64 * S}px`,
    backgroundPosition: `${-tx * S}px ${-ty * S}px`,
    backgroundRepeat: 'no-repeat',
    imageRendering: 'pixelated',
    ...(mirror ? { transform: 'scaleX(-1)' } : {})
  });

  return (
    <div className={`skin-body ${className}`.trim()} style={{ width: totalW * S, height: 32 * S }}>
      {/* head + hat overlay */}
      <div style={part(8, 8, 8, 8, armW, 0)} />
      <div style={part(40, 8, 8, 8, armW, 0)} />
      {/* torso */}
      <div style={part(20, 20, 8, 12, armW, 8)} />
      {/* arms (front view: the player's right arm comes first) */}
      <div style={part(44, 20, armW, 12, 0, 8)} />
      <div style={part(legacy ? 44 : 36, legacy ? 20 : 52, armW, 12, armW + 8, 8, legacy)} />
      {/* legs */}
      <div style={part(4, 20, 4, 12, armW, 20)} />
      <div style={part(legacy ? 4 : 20, legacy ? 20 : 52, 4, 12, armW + 4, 20, legacy)} />
    </div>
  );
}

/** 1.0.15: raw cape texture preview (contained, hard pixels). */
export function SkinCape({ capeUrl, width = 96 }) {
  const state = useTextureState(capeUrl);
  if (!capeUrl || state !== 'ok') return null;
  return (
    <img
      className="skin-cape"
      src={capeUrl}
      alt="Cape"
      style={{ width: `min(100%, ${width}px)` }}
    />
  );
}
