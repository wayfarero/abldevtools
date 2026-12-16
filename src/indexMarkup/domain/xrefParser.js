'use strict';

const FLAG_TOKENS = new Set([
  'WHOLE-INDEX',
  'TEMPTABLE',
  'SORT-ACCESS',
  'TABLE-SCAN',
  'SHARED',
  'DATA-MEMBER',
]);

/**
 * Normalizes a file path to POSIX `/` separators, removing leading `./` and collapsing
 * duplicate slashes. Lowercases on Windows for case-insensitive comparison.
 *
 * @param {string} value
 * @param {boolean} [caseInsensitive]
 * @returns {string}
 */
function normalizeComparePath(value, caseInsensitive = process.platform === 'win32') {
  if (typeof value !== 'string') {
    return '';
  }

  const posix = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/{2,}/g, '/');

  return caseInsensitive ? posix.toLowerCase() : posix;
}

/**
 * Tokenizes a classic text OpenEdge `.xref` line while preserving quoted path segments.
 *
 * @param {string} line
 * @returns {Array<string>}
 */
function tokenizeXrefLine(line) {
  if (typeof line !== 'string' || line.trim().length === 0) {
    return [];
  }

  const tokens = [];
  let current = '';
  let quote = '';
  let inToken = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];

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
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (inToken) {
    tokens.push(current);
  }

  return tokens;
}

/**
 * Checks whether the `.xref` source-file column (column 2) matches the target document's
 * candidate paths, preventing include-file (`.i`) line numbers from bleeding into main files.
 *
 * @param {string} xrefSourceToken
 * @param {Array<string>} targetCandidatePaths
 * @param {{ caseInsensitive?: boolean }} [options]
 * @returns {boolean}
 */
function doesXrefSourceMatch(xrefSourceToken, targetCandidatePaths, options = {}) {
  const { caseInsensitive = process.platform === 'win32' } = options;
  const normalizedXref = normalizeComparePath(xrefSourceToken, caseInsensitive);
  if (normalizedXref.length === 0) {
    return false;
  }

  if (!Array.isArray(targetCandidatePaths) || targetCandidatePaths.length === 0) {
    return true;
  }

  const normalizedCandidates = targetCandidatePaths
    .map((candidate) => normalizeComparePath(candidate, caseInsensitive))
    .filter((candidate) => candidate.length > 0);

  if (normalizedCandidates.length === 0) {
    return true;
  }

  for (const candidate of normalizedCandidates) {
    if (normalizedXref === candidate) {
      return true;
    }
    if (candidate.endsWith(`/${normalizedXref}`) || normalizedXref.endsWith(`/${candidate}`)) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts the bare buffer/table name (and optional database name) from an OpenEdge `.xref`
 * target identifier, stripping any leading class name, procedure name, or scope prefix
 * (e.g. `MyClass:ttOrder`, `pkg.MyClass:ttOrder`, `myproc.p:bCust`, `pkg.MyClass.ttOrder`,
 * `MyClass:sports.Customer`, or `sports.Customer`).
 *
 * @param {string} identifier
 * @param {boolean} [isTempTable]
 * @returns {{ database: string, table: string }}
 */
function splitQualifiedTable(identifier, isTempTable = false) {
  if (typeof identifier !== 'string' || identifier.trim().length === 0) {
    return { database: '', table: '' };
  }

  let cleaned = identifier.trim();

  // Strip any leading class/procedure/method scope before the last `:`.
  const colonIndex = cleaned.lastIndexOf(':');
  if (colonIndex !== -1 && colonIndex < cleaned.length - 1) {
    cleaned = cleaned.slice(colonIndex + 1);
  }

  // Strip any dotted qualifier (database or package/class prefix) using the last `.`.
  const dotIndex = cleaned.lastIndexOf('.');
  if (dotIndex > 0 && dotIndex < cleaned.length - 1) {
    const prefix = cleaned.slice(0, dotIndex);
    const table = cleaned.slice(dotIndex + 1);
    // Only treat a single-segment non-temp-table prefix (e.g. `sports`) as a database name;
    // multi-segment prefixes (e.g. `pkg.MyClass`) or temp-table prefixes are class/proc scopes.
    const database = !isTempTable && !prefix.includes('.') ? prefix : '';
    return { database, table };
  }

  return {
    database: '',
    table: cleaned,
  };
}

/**
 * Parses detail tokens of a classic `.xref` `SEARCH` record.
 *
 * Supports:
 * - `sports.Customer CustNum [WHOLE-INDEX] [TEMPTABLE] [SORT-ACCESS]`
 * - `sports Customer CustNum [WHOLE-INDEX]`
 * - `pkg.MyClass:ttOrder idxMain [WHOLE-INDEX] TEMPTABLE`
 * - `myproc.p:bCust CustNum`
 * - `pkg.MyClass.ttOrder idxMain TEMPTABLE`
 * - `pkg.MyClass ttOrder idxMain TEMPTABLE`
 * - `sports.Customer TABLE-SCAN`
 *
 * @param {Array<string>} detailTokens
 * @returns {{
 *   database: string,
 *   table: string,
 *   indexName: string,
 *   wholeIndex: boolean,
 *   tempTable: boolean,
 *   sortAccess: boolean,
 *   tableScan: boolean,
 * } | null}
 */
function parseSearchDetails(detailTokens) {
  if (!Array.isArray(detailTokens) || detailTokens.length === 0) {
    return null;
  }

  let wholeIndex = false;
  let tempTable = false;
  let sortAccess = false;
  let tableScan = false;
  const positional = [];

  for (const token of detailTokens) {
    const upper = token.toUpperCase();
    if (upper === 'WHOLE-INDEX') {
      wholeIndex = true;
    } else if (upper === 'TEMPTABLE') {
      tempTable = true;
    } else if (upper === 'SORT-ACCESS') {
      sortAccess = true;
    } else if (upper === 'TABLE-SCAN') {
      tableScan = true;
    } else if (!FLAG_TOKENS.has(upper)) {
      positional.push(token);
    }
  }

  if (positional.length === 0) {
    return null;
  }

  let database = '';
  let table = '';
  let indexName = '';

  if (tableScan) {
    const tableToken = positional[positional.length - 1];
    const split = splitQualifiedTable(tableToken, tempTable);
    database =
      split.database ||
      (!tempTable && positional.length >= 2 && !positional[0].includes('.') ? positional[0] : '');
    table = split.table;
    indexName = '';
  } else if (positional.length >= 3) {
    // 3+ positional tokens: `<dbOrScope> <buffer> <indexName>`
    const split = splitQualifiedTable(positional[positional.length - 2], tempTable);
    const leadingPrefix = positional[0];
    database =
      split.database ||
      (!tempTable && !leadingPrefix.includes('.') && !leadingPrefix.includes(':')
        ? leadingPrefix
        : '');
    table = split.table;
    indexName = positional[positional.length - 1];
  } else if (positional.length === 2) {
    const split = splitQualifiedTable(positional[0], tempTable);
    database = split.database;
    table = split.table;
    indexName = positional[1];
  } else {
    return null;
  }

  if (!table) {
    return null;
  }

  if (!indexName && !tableScan) {
    return null;
  }

  return {
    database,
    table,
    indexName,
    wholeIndex,
    tempTable,
    sortAccess,
    tableScan,
  };
}

/**
 * Parses detail tokens of a classic `.xref` `SORT-ACCESS` record.
 *
 * Supports:
 * - `sports.Customer CustName [TEMPTABLE]`
 * - `sports.Customer.CustName`
 * - `sports Customer CustName`
 * - `pkg.MyClass:ttOrder OrderDate TEMPTABLE`
 * - `pkg.MyClass:ttOrder.OrderDate TEMPTABLE`
 *
 * @param {Array<string>} detailTokens
 * @returns {{ database: string, table: string, field: string, tempTable: boolean } | null}
 */
function parseSortAccessDetails(detailTokens) {
  if (!Array.isArray(detailTokens) || detailTokens.length === 0) {
    return null;
  }

  let tempTable = false;
  const positional = [];

  for (const token of detailTokens) {
    const upper = token.toUpperCase();
    if (upper === 'TEMPTABLE') {
      tempTable = true;
    } else if (!FLAG_TOKENS.has(upper)) {
      positional.push(token);
    }
  }

  if (positional.length === 0) {
    return null;
  }

  let database = '';
  let table = '';
  let field = '';

  if (positional.length >= 3) {
    const split = splitQualifiedTable(positional[positional.length - 2], tempTable);
    const leadingPrefix = positional[0];
    database =
      split.database ||
      (!tempTable && !leadingPrefix.includes('.') && !leadingPrefix.includes(':')
        ? leadingPrefix
        : '');
    table = split.table;
    field = positional[positional.length - 1];
  } else if (positional.length === 2) {
    const split = splitQualifiedTable(positional[0], tempTable);
    database = split.database;
    table = split.table;
    field = positional[1];
  } else {
    // Single-token form such as `sports.Customer.CustName` or `MyClass:ttOrder.OrderDate`.
    let single = positional[0].trim();
    const colonIndex = single.lastIndexOf(':');
    if (colonIndex !== -1 && colonIndex < single.length - 1) {
      single = single.slice(colonIndex + 1);
    }
    const parts = single.split('.').filter((part) => part.length > 0);
    if (parts.length >= 2) {
      field = parts[parts.length - 1];
      table = parts[parts.length - 2];
      database = !tempTable && parts.length === 3 ? parts[0] : '';
    } else {
      table = parts[0] || '';
      field = '';
    }
  }

  if (!table) {
    return null;
  }

  return {
    database,
    table,
    field,
    tempTable,
  };
}

/**
 * Parses classic text OpenEdge `.xref` content and returns all `SEARCH` and `SORT-ACCESS`
 * records belonging to the target source file.
 *
 * @param {string} content
 * @param {Array<string>} [targetCandidatePaths]
 * @param {{ caseInsensitive?: boolean }} [options]
 * @returns {Array<{
 *   line: number,
 *   type: 'SEARCH' | 'SORT-ACCESS',
 *   database: string,
 *   table: string,
 *   indexName: string,
 *   field: string,
 *   wholeIndex: boolean,
 *   tempTable: boolean,
 *   sortAccess: boolean,
 *   tableScan: boolean,
 *   rawLine: string,
 * }>}
 */
function parseClassicXref(content, targetCandidatePaths = [], options = {}) {
  if (typeof content !== 'string' || content.trim().length === 0) {
    return [];
  }

  const entries = [];
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const tokens = tokenizeXrefLine(trimmed);
    if (tokens.length < 5) {
      continue;
    }

    const sourceToken = tokens[1];
    const lineNum = Number.parseInt(tokens[2], 10);
    if (!Number.isInteger(lineNum) || lineNum <= 0) {
      continue;
    }

    const refType = tokens[3].toUpperCase();
    if (refType !== 'SEARCH' && refType !== 'SORT-ACCESS') {
      continue;
    }

    if (!doesXrefSourceMatch(sourceToken, targetCandidatePaths, options)) {
      continue;
    }

    const detailTokens = tokens.slice(4);

    if (refType === 'SEARCH') {
      const parsed = parseSearchDetails(detailTokens);
      if (!parsed) {
        continue;
      }

      entries.push({
        line: lineNum,
        type: 'SEARCH',
        database: parsed.database,
        table: parsed.table,
        indexName: parsed.indexName,
        field: '',
        wholeIndex: parsed.wholeIndex,
        tempTable: parsed.tempTable,
        sortAccess: parsed.sortAccess,
        tableScan: parsed.tableScan,
        rawLine: trimmed,
      });
    } else if (refType === 'SORT-ACCESS') {
      const parsed = parseSortAccessDetails(detailTokens);
      if (!parsed) {
        continue;
      }

      entries.push({
        line: lineNum,
        type: 'SORT-ACCESS',
        database: parsed.database,
        table: parsed.table,
        indexName: '',
        field: parsed.field,
        wholeIndex: false,
        tempTable: parsed.tempTable,
        sortAccess: true,
        tableScan: false,
        rawLine: trimmed,
      });
    }
  }

  return entries;
}

module.exports = Object.freeze({
  normalizeComparePath,
  tokenizeXrefLine,
  doesXrefSourceMatch,
  parseClassicXref,
});
