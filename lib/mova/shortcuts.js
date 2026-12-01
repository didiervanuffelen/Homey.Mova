'use strict';

/** User shortcuts from MOVAhome. Id 25 is the built-in customized-cleaning slot. */
const SHORTCUT_ID_MIN = 26;
const SHORTCUT_ID_MAX = 128;

function isUserShortcutId(id) {
  return Number.isInteger(id) && id >= SHORTCUT_ID_MIN && id <= SHORTCUT_ID_MAX;
}

function decodeShortcutName(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }
  const compact = text.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    return text;
  }
  const decoded = Buffer.from(compact, 'base64').toString('utf8');
  if (!decoded || decoded.includes('\uFFFD')) {
    return text;
  }
  const roundTrip = Buffer.from(decoded, 'utf8').toString('base64').replace(/=+$/, '');
  if (roundTrip !== compact.replace(/=+$/, '')) {
    return text;
  }
  return decoded.trim();
}

function shortcutEntries(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    const text = parsed.trim();
    if (!text) {
      return [];
    }
    try {
      parsed = JSON.parse(text);
    } catch (_err) {
      return [];
    }
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch (_err) {
        return [];
      }
    }
  }
  if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.value)) {
    parsed = parsed.value;
  }
  return Array.isArray(parsed) ? parsed : [];
}

/**
 * Property siid 4 piid 48. Names are base64. Only ids 26–128 are user shortcuts.
 * @returns {{ id: number, name: string }[]}
 */
function parseShortcutList(value) {
  const shortcuts = [];
  const seen = new Set();
  for (const entry of shortcutEntries(value)) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const id = Number(entry.id);
    if (!isUserShortcutId(id) || seen.has(id)) {
      continue;
    }
    const name = decodeShortcutName(entry.name);
    if (!name) {
      continue;
    }
    seen.add(id);
    shortcuts.push({ id, name });
  }
  return shortcuts;
}

function shortcutIdFrom(selection) {
  if (selection && typeof selection === 'object') {
    const id = Number(selection.id);
    return isUserShortcutId(id) ? id : null;
  }
  const id = Number(selection);
  return isUserShortcutId(id) ? id : null;
}

/**
 * Prefer the saved id when it is still on the robot. Fall back to the name.
 * A valid id is kept when the robot returned no list, so a saved flow can still run.
 */
function resolveShortcutId(selection, shortcuts) {
  const list = Array.isArray(shortcuts) ? shortcuts : [];
  const id = shortcutIdFrom(selection);
  if (id && list.some((item) => item.id === id)) {
    return id;
  }
  const name = selection && typeof selection === 'object'
    ? String(selection.name || '').trim()
    : '';
  if (name) {
    const match = list.find((item) => item.name === name);
    if (match) {
      return match.id;
    }
  }
  if (id && list.length === 0) {
    return id;
  }
  return null;
}

module.exports = {
  SHORTCUT_ID_MIN,
  SHORTCUT_ID_MAX,
  isUserShortcutId,
  decodeShortcutName,
  parseShortcutList,
  resolveShortcutId,
};
