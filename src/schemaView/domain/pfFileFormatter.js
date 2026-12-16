'use strict';

const os = require('os');

const OPENEDGE_PASSWORD_PATTERN = /((?:^|\s)-(?:P|pass)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/g;

/**
 * Formats deduplicated OpenEdge database connection strings into `.pf` file content.
 *
 * @param {Array<string>} connectionStrings
 * @returns {string}
 */
function formatPfContent(connectionStrings) {
  if (!Array.isArray(connectionStrings) || connectionStrings.length === 0) {
    return '';
  }

  const lines = connectionStrings
    .filter((entry) => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim());

  if (lines.length === 0) {
    return '';
  }

  return `${lines.join(os.EOL)}${os.EOL}`;
}

/**
 * Redacts OpenEdge password flags (`-P`, `-pass`) from connection strings for safe logging.
 *
 * @param {string} text
 * @returns {string}
 */
function redactConnectionString(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return '';
  }

  return text.replace(OPENEDGE_PASSWORD_PATTERN, '$1[REDACTED]');
}

module.exports = Object.freeze({
  formatPfContent,
  redactConnectionString,
});
