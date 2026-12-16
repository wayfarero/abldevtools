'use strict';

/**
 * Common ABL keywords used to determine whether a code line is predominantly
 * written in uppercase or lowercase keyword style.
 */
const ABL_KEYWORDS = new Set([
  'abstract',
  'alert-box',
  'and',
  'anywhere',
  'as',
  'assign',
  'available',
  'be',
  'block-level',
  'buffer',
  'by',
  'case',
  'catch',
  'character',
  'class',
  'com-handle',
  'constructor',
  'create',
  'dataset',
  'date',
  'datetime',
  'datetime-tz',
  'decimal',
  'def',
  'define',
  'delete',
  'destructor',
  'display',
  'do',
  'each',
  'else',
  'end',
  'enum',
  'error',
  'exclusive-lock',
  'field',
  'final',
  'finally',
  'find',
  'first',
  'for',
  'function',
  'get',
  'handle',
  'if',
  'implements',
  'index',
  'inherits',
  'initial',
  'input',
  'input-output',
  'int64',
  'integer',
  'interface',
  'last',
  'leave',
  'like',
  'logical',
  'longchar',
  'memptr',
  'message',
  'method',
  'new',
  'next',
  'no-error',
  'no-lock',
  'no-undo',
  'not',
  'on',
  'or',
  'otherwise',
  'output',
  'override',
  'package-private',
  'package-protected',
  'parameter',
  'private',
  'procedure',
  'property',
  'protected',
  'public',
  'publish',
  'raw',
  'recid',
  'release',
  'repeat',
  'return',
  'returns',
  'routine-level',
  'rowid',
  'run',
  'set',
  'share-lock',
  'static',
  'subscribe',
  'table',
  'temp-table',
  'then',
  'this-object',
  'throw',
  'to',
  'transaction',
  'undo',
  'using',
  'var',
  'variable',
  'view-as',
  'void',
  'when',
  'where',
  'while',
  'widget-handle',
]);

/**
 * Strips ABL block comments (`/* ... *\/`, including nested comments), single-line `//`
 * comments, and single/double-quoted string literals (respecting ABL `~` escapes),
 * preserving `\n` newlines so line numbering and per-line analysis stay intact.
 *
 * @param {string} sourceText
 * @returns {string}
 */
function stripCommentsAndStrings(sourceText) {
  if (typeof sourceText !== 'string' || sourceText.length === 0) {
    return '';
  }

  let output = '';
  let i = 0;
  let blockCommentDepth = 0;
  let inLineComment = false;
  let stringQuote = '';

  while (i < sourceText.length) {
    const ch = sourceText[i];
    const next = sourceText[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        output += '\n';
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
        output += ' ';
        i += 2;
        continue;
      }
      if (ch === '\n') {
        output += '\n';
      }
      i += 1;
      continue;
    }

    if (stringQuote) {
      if (ch === '~' && i + 1 < sourceText.length) {
        if (next === '\n') {
          output += '\n';
        }
        i += 2;
        continue;
      }
      if (ch === stringQuote) {
        if (next === stringQuote) {
          i += 2;
          continue;
        }
        stringQuote = '';
        output += ' ';
        i += 1;
        continue;
      }
      if (ch === '\n') {
        output += '\n';
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      blockCommentDepth = 1;
      output += ' ';
      i += 2;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      output += ' ';
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      stringQuote = ch;
      output += ' ';
      i += 1;
      continue;
    }

    output += ch;
    i += 1;
  }

  return output;
}

/**
 * Detects the predominant ABL keyword casing in `sourceText` by counting code lines
 * that predominantly use uppercase vs. lowercase ABL keywords.
 *
 * Returns `'upper'` if uppercase lines strictly outnumber lowercase lines, `'lower'` if
 * lowercase lines strictly outnumber uppercase lines, and `defaultCase` on empty files
 * or exact ties.
 *
 * @param {string} sourceText
 * @param {'lower' | 'upper'} [defaultCase]
 * @returns {'lower' | 'upper'}
 */
function detectPredominantCasing(sourceText, defaultCase = 'lower') {
  const fallback = defaultCase === 'upper' ? 'upper' : 'lower';
  if (typeof sourceText !== 'string' || sourceText.trim().length === 0) {
    return fallback;
  }

  const stripped = stripCommentsAndStrings(sourceText);
  const lines = stripped.split(/\r?\n/);

  let upperLineCount = 0;
  let lowerLineCount = 0;
  const tokenRegex = /[a-zA-Z][a-zA-Z0-9-]*/g;

  for (const line of lines) {
    let lineUpper = 0;
    let lineLower = 0;
    let match;
    tokenRegex.lastIndex = 0;

    while ((match = tokenRegex.exec(line)) !== null) {
      const token = match[0];
      const lowerToken = token.toLowerCase();
      if (!ABL_KEYWORDS.has(lowerToken)) {
        continue;
      }

      if (token === token.toUpperCase() && token !== lowerToken) {
        lineUpper += 1;
      } else if (token === lowerToken && token !== token.toUpperCase()) {
        lineLower += 1;
      }
    }

    if (lineUpper > lineLower) {
      upperLineCount += 1;
    } else if (lineLower > lineUpper) {
      lowerLineCount += 1;
    }
  }

  if (upperLineCount > lowerLineCount) {
    return 'upper';
  }
  if (lowerLineCount > upperLineCount) {
    return 'lower';
  }
  return fallback;
}

/**
 * Applies `'upper'` or `'lower'` casing to ABL keywords and directives inside a PDSOE
 * template body while preserving `${...}` Eclipse placeholders, quoted string literals,
 * and dotted OOABL type names (such as `Progress.Lang.Error`).
 *
 * @param {string} templateBody
 * @param {'lower' | 'upper'} targetCase
 * @returns {string}
 */
function applyCasingToTemplate(templateBody, targetCase) {
  if (typeof templateBody !== 'string' || templateBody.length === 0) {
    return '';
  }

  const transform =
    targetCase === 'upper' ? (text) => text.toUpperCase() : (text) => text.toLowerCase();

  // Preserve ${...} placeholders, quoted literals, and dotted OOABL type names.
  const segmentRegex =
    /(\$\{[^}]+\}|"(?:~.|""|[^"])*"|'(?:~.|''|[^'])*'|[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+)/g;
  let result = '';
  let lastIndex = 0;
  let match;

  while ((match = segmentRegex.exec(templateBody)) !== null) {
    const plainChunk = templateBody.slice(lastIndex, match.index);
    result += transform(plainChunk);
    result += match[0];
    lastIndex = segmentRegex.lastIndex;
  }

  result += transform(templateBody.slice(lastIndex));
  return result;
}

module.exports = Object.freeze({
  ABL_KEYWORDS,
  stripCommentsAndStrings,
  detectPredominantCasing,
  applyCasingToTemplate,
});
