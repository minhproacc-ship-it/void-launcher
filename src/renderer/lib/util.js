export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatCount(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function timeAgo(iso) {
  if (!iso) return 'never';
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.floor(minutes)}m ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  const days = hours / 24;
  if (days < 30) return `${Math.floor(days)}d ago`;
  const months = days / 30;
  if (months < 12) return `${Math.floor(months)}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export function loaderLabel(loader) {
  if (loader === 'fabric') return 'Fabric';
  if (loader === 'quilt') return 'Quilt';
  if (loader === 'forge') return 'Forge';
  if (loader === 'neoforge') return 'NeoForge';
  return 'Vanilla';
}

export function classifyLogLine(line) {
  if (/\/ERROR\b|SEVERE|FATAL|Exception|Error:/.test(line)) return 'error';
  if (/\/WARN\b/.test(line)) return 'warn';
  return 'info';
}

export function isValidMcUsername(name) {
  return /^[A-Za-z0-9_]{3,16}$/.test(String(name || ''));
}

export function shortVersionList(versions, max = 3) {
  if (!Array.isArray(versions) || !versions.length) return '';
  const shown = versions.slice(0, max).join(', ');
  return versions.length > max ? `${shown} +${versions.length - max}` : shown;
}
