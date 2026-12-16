'use strict';

const path = require('path');

const MACRO_ELIGIBLE_EXTENSIONS = new Set(['.p', '.cls', '.w', '.i']);

/**
 * Checks whether a document is an ABL file eligible for PDSOE macro expansion
 * (`.p`, `.cls`, `.w`, `.i` or `languageId === 'abl'`).
 *
 * @param {string} filePath
 * @param {string} [languageId]
 * @returns {boolean}
 */
function isMacroEligibleFile(filePath, languageId) {
  if (typeof languageId === 'string' && languageId.toLowerCase() === 'abl') {
    return true;
  }
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    return false;
  }
  return MACRO_ELIGIBLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/**
 * Determines whether the end of `textBeforeCursor` falls inside an ABL block comment
 * (`/* ... *\/`, supporting nesting), a single-line comment (`// ...`), or a string literal
 * (`"..."` / `'...'`, honoring ABL `~` escapes).
 *
 * @param {string} textBeforeCursor
 * @returns {boolean}
 */
function isInsideCommentOrString(textBeforeCursor) {
  if (typeof textBeforeCursor !== 'string' || textBeforeCursor.length === 0) {
    return false;
  }

  let i = 0;
  let blockCommentDepth = 0;
  let inLineComment = false;
  let stringQuote = '';

  while (i < textBeforeCursor.length) {
    const ch = textBeforeCursor[i];
    const next = textBeforeCursor[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
      }
      i += 1;
      continue;
    }

    if (blockCommentDepth > 0) {
      if (ch === '/' && next === '*') {
        blockCommentDepth += 1;
        i += 2;
        continue;
      }
      if (ch === '*' && next === '/') {
        blockCommentDepth -= 1;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (stringQuote) {
      if (ch === '~' && i + 1 < textBeforeCursor.length) {
        i += 2;
        continue;
      }
      if (ch === stringQuote) {
        if (next === stringQuote) {
          i += 2;
          continue;
        }
        stringQuote = '';
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      blockCommentDepth = 1;
      i += 2;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      stringQuote = ch;
      i += 1;
      continue;
    }

    i += 1;
  }

  return blockCommentDepth > 0 || inLineComment || stringQuote !== '';
}

/**
 * Extracts a candidate macro trigger token immediately preceding a typed space
 * when bounded on the left by start-of-line or whitespace.
 * Supports alphanumeric tokens (`dvch`, `dvint64`) and `&`-prefixed tokens (`&sc`, `&gl`).
 *
 * @param {string} linePrefixBeforeSpace
 * @returns {{ token: string, startColumn: number } | null}
 */
function extractMacroTokenBeforeSpace(linePrefixBeforeSpace) {
  if (typeof linePrefixBeforeSpace !== 'string' || linePrefixBeforeSpace.length === 0) {
    return null;
  }

  const match = linePrefixBeforeSpace.match(/(?:^|\s)(&?[a-zA-Z][a-zA-Z0-9_-]*)$/);
  if (!match) {
    return null;
  }

  const token = match[1];
  const startColumn = linePrefixBeforeSpace.length - token.length;
  return {
    token,
    startColumn,
  };
}

module.exports = Object.freeze({
  MACRO_ELIGIBLE_EXTENSIONS,
  isMacroEligibleFile,
  isInsideCommentOrString,
  extractMacroTokenBeforeSpace,
});
