'use strict';

/**
 * Normalizes a file path or glob pattern to POSIX `/` separators and strips leading `./`.
 *
 * @param {string} value
 * @returns {string}
 */
function toPosixPath(value) {
  if (typeof value !== 'string') {
    return '';
  }

  return value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/{2,}/g, '/');
}

/**
 * Escapes characters with special meaning in JavaScript regular expressions.
 *
 * @param {string} text
 * @returns {string}
 */
function escapeRegexChar(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a glob pattern supporting `**`, `*`, `?`, and `{a,b}` alternation into a RegExp.
 *
 * @param {string} globPattern
 * @param {{ caseInsensitive?: boolean }} [options]
 * @returns {RegExp}
 */
function globToRegExp(globPattern, options = {}) {
  const { caseInsensitive = process.platform === 'win32' } = options;
  const normalized = toPosixPath(globPattern);
  let regexSource = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          // `**/` matches zero or more path segments.
          regexSource += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexSource += '.*';
        i += 2;
        continue;
      }

      regexSource += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      regexSource += '[^/]';
      i += 1;
      continue;
    }

    if (ch === '{') {
      const closeIndex = normalized.indexOf('}', i + 1);
      if (closeIndex !== -1) {
        const alternatives = normalized
          .slice(i + 1, closeIndex)
          .split(',')
          .map((alt) =>
            alt
              .split('')
              .map((c) => {
                if (c === '*') {
                  return '[^/]*';
                }
                if (c === '?') {
                  return '[^/]';
                }
                return escapeRegexChar(c);
              })
              .join('')
          );
        regexSource += `(?:${alternatives.join('|')})`;
        i = closeIndex + 1;
        continue;
      }
    }

    regexSource += escapeRegexChar(ch);
    i += 1;
  }

  regexSource += '$';
  return new RegExp(regexSource, caseInsensitive ? 'i' : '');
}

/**
 * Tests whether a normalized path matches a glob pattern.
 * Patterns without `/` match against both the full relative path and the file basename.
 *
 * @param {string} filePath
 * @param {string} globPattern
 * @param {{ caseInsensitive?: boolean }} [options]
 * @returns {boolean}
 */
function matchesGlob(filePath, globPattern, options = {}) {
  const normalizedPath = toPosixPath(filePath);
  const normalizedPattern = toPosixPath(globPattern);

  if (normalizedPath.length === 0 || normalizedPattern.length === 0) {
    return false;
  }

  const regex = globToRegExp(normalizedPattern, options);
  if (regex.test(normalizedPath)) {
    return true;
  }

  if (!normalizedPattern.includes('/')) {
    const lastSlash = normalizedPath.lastIndexOf('/');
    const basename = lastSlash === -1 ? normalizedPath : normalizedPath.slice(lastSlash + 1);
    return regex.test(basename);
  }

  return false;
}

module.exports = Object.freeze({
  toPosixPath,
  globToRegExp,
  matchesGlob,
});
