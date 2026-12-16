'use strict';

const NAMED_ENTITIES = Object.freeze({
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
});

/**
 * Unescapes standard XML named and numeric character references.
 *
 * @param {string} text
 * @returns {string}
 */
function unescapeXml(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return '';
  }

  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      return Number.isNaN(codePoint) ? match : String.fromCodePoint(codePoint);
    }
    if (entity.startsWith('#')) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      return Number.isNaN(codePoint) ? match : String.fromCodePoint(codePoint);
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity)
      ? NAMED_ENTITIES[entity]
      : match;
  });
}

/**
 * Extracts XML attributes from a tag attribute string into a plain map.
 *
 * @param {string} attrString
 * @returns {Record<string, string>}
 */
function parseXmlAttributes(attrString) {
  const attrs = {};
  if (typeof attrString !== 'string' || attrString.trim().length === 0) {
    return attrs;
  }

  const attrRegex = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] !== undefined ? match[2] : match[3] || '';
    attrs[key] = unescapeXml(rawValue);
  }

  return attrs;
}

/**
 * Parses a standard Progress Developer Studio for OpenEdge (PDSOE) `abbreviations.xml`
 * document (`<templates><template ...>body</template></templates>`).
 *
 * Entries with `deleted="true"` or `enabled="false"` are skipped.
 * Returned map keys are normalized to lowercase for case-insensitive lookup.
 *
 * @param {string} xmlContent
 * @returns {Map<string, { name: string, description: string, body: string }>}
 */
function parsePdsoeTemplatesXml(xmlContent) {
  const macros = new Map();
  if (typeof xmlContent !== 'string' || xmlContent.trim().length === 0) {
    return macros;
  }

  // Strip XML comments before scanning template elements.
  const withoutComments = xmlContent.replace(/<!--[\s\S]*?-->/g, '');
  const templateRegex = /<template\b([^>]*)>([\s\S]*?)<\/template>/gi;
  let match;

  while ((match = templateRegex.exec(withoutComments)) !== null) {
    const attrs = parseXmlAttributes(match[1]);
    const name = typeof attrs.name === 'string' ? attrs.name.trim() : '';
    if (name.length === 0) {
      continue;
    }

    if (attrs.deleted === 'true' || attrs.enabled === 'false') {
      continue;
    }

    const body = unescapeXml(match[2]).replace(/\r\n/g, '\n');
    if (body.length === 0) {
      continue;
    }

    const key = name.toLowerCase();
    macros.set(key, {
      name,
      description: typeof attrs.description === 'string' ? attrs.description : '',
      body,
    });
  }

  return macros;
}

/**
 * Escapes literal text so VS Code's `SnippetString` parser treats `\`, `$`, and `}`
 * as literal characters (preserving ABL `{include.i}` / `{&DEFINE}` syntax).
 *
 * @param {string} text
 * @returns {string}
 */
function escapeSnippetLiteral(text) {
  return text.replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/\}/g, '\\}');
}

/**
 * Converts a PDSOE/Eclipse template body (containing `${cursor}`, `${word_selection}`, etc.)
 * into a VS Code `SnippetString` template string.
 *
 * @param {string} templateBody
 * @param {{ userName?: string }} [options]
 * @returns {string}
 */
function toVsCodeSnippet(templateBody, options = {}) {
  if (typeof templateBody !== 'string') {
    return '';
  }

  const normalized = templateBody.replace(/\r\n/g, '\n');
  const userName = typeof options.userName === 'string' ? options.userName : '';
  const cursorMatches = normalized.match(/\$\{\s*cursor\s*\}/gi) || [];
  const totalCursorCount = cursorMatches.length;
  let seenCursorCount = 0;
  const varRegex = /\$\{([^}]+)\}/g;

  let result = '';
  let lastIndex = 0;
  let nextTabstop = 1;
  const namedTabstops = new Map();
  let match;

  while ((match = varRegex.exec(normalized)) !== null) {
    result += escapeSnippetLiteral(normalized.slice(lastIndex, match.index));
    const rawVar = match[1].trim();
    const lowerVar = rawVar.toLowerCase();

    if (lowerVar === 'cursor') {
      seenCursorCount += 1;
      if (seenCursorCount < totalCursorCount) {
        result += `$${nextTabstop}`;
        nextTabstop += 1;
      } else {
        result += '$0';
      }
    } else if (lowerVar === 'word_selection' || lowerVar === 'line_selection') {
      result += '$TM_SELECTED_TEXT';
    } else if (lowerVar === 'file_name') {
      result += '$TM_FILENAME';
    } else if (lowerVar === 'year') {
      result += '$CURRENT_YEAR';
    } else if (lowerVar === 'date') {
      result += '$CURRENT_YEAR-$CURRENT_MONTH-$CURRENT_DATE';
    } else if (lowerVar === 'time') {
      result += '$CURRENT_HOUR:$CURRENT_MINUTE:$CURRENT_SECOND';
    } else if (lowerVar === 'user') {
      result += escapeSnippetLiteral(userName);
    } else if (rawVar === '$') {
      result += '\\$';
    } else {
      if (!namedTabstops.has(rawVar)) {
        namedTabstops.set(rawVar, nextTabstop);
        nextTabstop += 1;
      }
      const tabIndex = namedTabstops.get(rawVar);
      result += `\${${tabIndex}:${escapeSnippetLiteral(rawVar)}}`;
    }

    lastIndex = varRegex.lastIndex;
  }

  result += escapeSnippetLiteral(normalized.slice(lastIndex));
  return result;
}

module.exports = Object.freeze({
  unescapeXml,
  parsePdsoeTemplatesXml,
  escapeSnippetLiteral,
  toVsCodeSnippet,
});
