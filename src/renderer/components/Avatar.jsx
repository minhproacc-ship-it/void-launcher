import React from 'react';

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
