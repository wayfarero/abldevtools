'use strict';

const path = require('path');
const {
  extractActiveProfileName,
  resolveProfileProperty,
} = require('../../core/openedge/profileResolver');

/**
 * Tokenizes an OpenEdge connection string while preserving single- or double-quoted arguments.
 *
 * @param {string} input
 * @returns {Array<{ value: string, quote: string }>}
 */
function tokenizeArgs(input) {
  if (typeof input !== 'string' || input.trim().length === 0) {
    return [];
  }

  const tokens = [];
  let current = '';
  let quote = '';
  let inToken = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push({ value: current, quote: '' });
        current = '';
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (inToken) {
    tokens.push({ value: current, quote: '' });
  }

  return tokens;
}

/**
 * Formats a token for inclusion in an OpenEdge `.pf` connection line,
 * quoting values that contain whitespace.
 *
 * @param {string} value
 * @returns {string}
 */
function formatPfToken(value) {
  if (/\s/.test(value)) {
    const escaped = value.replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return value;
}

/**
 * Normalizes whitespace in a connection string outside quoted arguments.
 *
 * @param {string} connectString
 * @returns {string}
 */
function normalizeConnectionString(connectString) {
  const tokens = tokenizeArgs(connectString);
  return tokens.map((token) => formatPfToken(token.value)).join(' ');
}

/**
 * Resolves relative `-db <path>` arguments against `projectDir` for local/self-service
 * connections (when neither `-H` nor `-S` is present). Remote client/server `-db` names
 * are preserved unchanged.
 *
 * @param {string} connectString
 * @param {string} projectDir
 * @returns {string}
 */
function resolveRelativeDbPath(connectString, projectDir) {
  const tokens = tokenizeArgs(connectString);
  if (tokens.length === 0) {
    return '';
  }

  const isClientServer = tokens.some((token) => token.value === '-H' || token.value === '-S');
  if (isClientServer || typeof projectDir !== 'string' || projectDir.trim().length === 0) {
    return tokens.map((token) => formatPfToken(token.value)).join(' ');
  }

  const resolvedTokens = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    resolvedTokens.push(formatPfToken(token.value));

    if (token.value.toLowerCase() === '-db' && i + 1 < tokens.length) {
      const dbToken = tokens[i + 1];
      const resolvedValue = path.isAbsolute(dbToken.value)
        ? dbToken.value
        : path.resolve(projectDir, dbToken.value);
      resolvedTokens.push(formatPfToken(resolvedValue));
      i += 1;
    }
  }

  return resolvedTokens.join(' ');
}

/**
 * Resolves effective `dbConnections` entries from an `openedge-project.json` object,
 * honoring an active Riverside profile (and its `inherits` chain) when present and
 * falling back to top-level `dbConnections`.
 *
 * @param {unknown} projectJson
 * @param {string | null} [activeProfileName]
 * @returns {Array<string>}
 */
function resolveEffectiveDbConnections(projectJson, activeProfileName) {
  const resolved = resolveProfileProperty(
    projectJson,
    activeProfileName,
    'dbConnections',
    (value) => Array.isArray(value)
  );
  const selectedConnections = Array.isArray(resolved) ? resolved : [];

  const connectStrings = [];
  for (const conn of selectedConnections) {
    if (conn && typeof conn === 'object' && typeof conn.connect === 'string') {
      const trimmed = conn.connect.trim();
      if (trimmed.length > 0) {
        connectStrings.push(trimmed);
      }
    }
  }

  return connectStrings;
}

/**
 * Extracts and resolves connection strings for a single `openedge-project.json`.
 *
 * @param {unknown} projectJson
 * @param {{ projectDir?: string, activeProfileName?: string | null }} [options]
 * @returns {Array<string>}
 */
function extractProjectConnections(projectJson, options = {}) {
  const { projectDir = '', activeProfileName = null } = options;
  const rawConnections = resolveEffectiveDbConnections(projectJson, activeProfileName);
  return rawConnections
    .map((connectString) => resolveRelativeDbPath(connectString, projectDir))
    .filter((line) => line.length > 0);
}

/**
 * Normalizes and deduplicates connection strings while preserving first-seen order.
 *
 * @param {Array<string>} connectionStrings
 * @returns {Array<string>}
 */
function dedupeConnectionStrings(connectionStrings) {
  if (!Array.isArray(connectionStrings)) {
    return [];
  }

  const seen = new Set();
  const deduped = [];

  for (const raw of connectionStrings) {
    if (typeof raw !== 'string') {
      continue;
    }

    const normalized = normalizeConnectionString(raw);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    deduped.push(normalized);
  }

  return deduped;
}

module.exports = Object.freeze({
  tokenizeArgs,
  normalizeConnectionString,
  resolveRelativeDbPath,
  extractActiveProfileName,
  resolveEffectiveDbConnections,
  extractProjectConnections,
  dedupeConnectionStrings,
});
