'use strict';

/**
 * Pure helpers for the update notification (v1.0.7).
 *
 * Kept free of any Electron / electron-updater import so the changelog
 * parser and the "Remind me later" logic can be unit-tested in plain Node
 * (see scripts/verify-update-notify.js).
 */

// "Remind me later" silences the notification for this version for 24 hours
// (the 4 h re-check then shows it again once the day is over).
const SNOOZE_MS = 24 * 60 * 60 * 1000;

// Release-note headings we understand, mapped to the sections the update
// card displays. Anything else lands in "other".
const SECTION_ALIASES = {
  added: ['added', 'additions', 'new', 'new features', 'features'],
  changed: ['changed', 'changes', 'updated', 'updates', 'improved', 'improvements'],
  fixed: ['fixed', 'fixes', 'bugfixes', 'bug fixes', 'bug fixes and improvements'],
  removed: ['removed', 'deleted', 'removals']
};

const MAX_ITEMS_PER_SECTION = 12;
const MAX_ITEM_LENGTH = 140;

/** electron-updater hands release notes over as a markdown string, an array
 *  of { note } objects (generic providers) or not at all — normalize to text. */
function normalizeNotes(notes) {
  if (!notes) return '';
  if (typeof notes === 'string') return notes;
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => (typeof entry === 'string' ? entry : entry && entry.note) || '')
      .filter(Boolean)
      .join('\n');
  }
  if (typeof notes.note === 'string') return notes.note;
  return '';
}

/** Turn one changelog bullet into plain display text (drop markdown). */
function stripMarkdown(line) {
  return line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [label](url) -> label
    .replace(/`([^`]*)`/g, '$1') // `code` -> code
    .replace(/\*\*([^*]+)\*\*/g, '$1') // **bold** -> bold
    .replace(/\*([^*]+)\*/g, '$1') // *italic* -> italic
    .replace(/_{1,3}([^_]+)_{1,3}/g, '$1') // __underline__ -> text
    .replace(/~~/g, '') // ~~strike~~ -> text
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyHeading(rawHeading) {
  const label = String(rawHeading)
    .toLowerCase()
    .replace(/[:\-\u2013\u2014]\s*$/, '')
    .replace(/[:.]+$/, '')
    .trim();
  for (const [canonical, aliases] of Object.entries(SECTION_ALIASES)) {
    if (aliases.includes(label)) return canonical;
  }
  return 'other';
}

/**
 * Parse GitHub release notes into the sections shown on the update card:
 *   { added: [], changed: [], fixed: [], removed: [], other: [] }
 *
 * Only bullet / numbered items under a markdown heading count as changes —
 * intro paragraphs (e.g. "Windows installer ... - Download ...") are ignored,
 * so old releases without changelog sections simply parse to empty lists and
 * the UI falls back to a generic line.
 */
function parseReleaseNotes(notes) {
  const sections = { added: [], changed: [], fixed: [], removed: [], other: [] };
  const text = normalizeNotes(notes);
  if (!text) return sections;

  let current = null; // items before the first heading are instructions, not changes

  for (const line of String(text).split(/\r?\n/)) {
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/) || line.match(/^\*\*([^*]+)\*\*\s*:?\s*$/);
    if (heading) {
      current = classifyHeading(heading[1]);
      continue;
    }
    if (!current) continue;

    const item = line.match(/^\s*(?:[-*\u2022]|\d+[.)])\s+(.+)$/);
    if (!item) continue;

    const clean = stripMarkdown(item[1]);
    if (!clean) continue;

    const bucket = sections[current];
    if (bucket.length < MAX_ITEMS_PER_SECTION) {
      bucket.push(clean.length > MAX_ITEM_LENGTH ? `${clean.slice(0, MAX_ITEM_LENGTH - 1)}\u2026` : clean);
    }
  }

  return sections;
}

/** True while the user postponed this exact version less than 24 h ago. */
function isSnoozed(snooze, version, now = Date.now()) {
  if (!snooze || typeof snooze !== 'object') return false;
  if (String(snooze.version || '') !== String(version || '')) return false;
  const at = Number(snooze.at);
  if (!Number.isFinite(at)) return false;
  // Negative differences (clock rolled back) still count as "recent".
  return now - at < SNOOZE_MS;
}

module.exports = { parseReleaseNotes, isSnoozed, stripMarkdown, SNOOZE_MS };
