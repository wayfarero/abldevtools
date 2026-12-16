'use strict';

/**
 * Groups parsed `.xref` entries by 1-based line number and deduplicates identical
 * records on the same line while preserving first-seen order.
 *
 * @param {Array<object>} entries
 * @returns {Map<number, Array<object>>}
 */
function groupEntriesByLine(entries) {
  const byLine = new Map();
  if (!Array.isArray(entries)) {
    return byLine;
  }

  for (const entry of entries) {
    if (!entry || !Number.isInteger(entry.line) || entry.line <= 0) {
      continue;
    }

    let list = byLine.get(entry.line);
    if (!list) {
      list = [];
      byLine.set(entry.line, list);
    }

    const key = [
      entry.type,
      entry.database,
      entry.table,
      entry.indexName,
      entry.field,
      entry.wholeIndex ? 'W' : '',
      entry.tempTable ? 'T' : '',
      entry.sortAccess ? 'S' : '',
      entry.tableScan ? 'TS' : '',
    ].join('|');

    const alreadyPresent = list.some((existing) => existing._dedupeKey === key);
    if (!alreadyPresent) {
      list.push({ ...entry, _dedupeKey: key });
    }
  }

  // Strip internal dedupe key from returned objects.
  const cleaned = new Map();
  for (const [line, list] of byLine.entries()) {
    cleaned.set(
      line,
      list.map((item) => {
        const copy = { ...item };
        delete copy._dedupeKey;
        return copy;
      })
    );
  }

  return cleaned;
}

/**
 * Returns `true` when `indexName` represents a real named index (not empty and not
 * OpenEdge's implicit `default` index used when no index is defined on the buffer).
 *
 * @param {string | undefined} indexName
 * @returns {boolean}
 */
function hasExplicitIndexName(indexName) {
  return (
    typeof indexName === 'string' &&
    indexName.trim().length > 0 &&
    indexName.trim().toLowerCase() !== 'default'
  );
}

const BOLD_WHOLE_INDEX_BADGE =
  '[\u{1D5EA}\u{1D5DB}\u{1D5E2}\u{1D5DF}\u{1D5D8}-\u{1D5DC}\u{1D5E1}\u{1D5D7}\u{1D5D8}\u{1D5EB}]';

/**
 * Formats a single `SEARCH` entry label such as:
 * - `Customer.CustNum`
 * - `Customer.CustNum [𝗪𝗛𝗢𝗟𝗘-𝗜𝗡𝗗𝗘𝗫]`
 * - `ttOrder.idxMain (TEMP-TABLE)`
 * - `ttTemp [𝗪𝗛𝗢𝗟𝗘-𝗜𝗡𝗗𝗘𝗫] (TEMP-TABLE)` (omits `.default` when no explicit index exists)
 * - `Customer (TABLE-SCAN)`
 *
 * @param {object} entry
 * @returns {string}
 */
function formatSearchEntry(entry) {
  const secondaryFlags = [];
  if (entry.tableScan) {
    secondaryFlags.push('TABLE-SCAN');
  }
  if (entry.sortAccess) {
    secondaryFlags.push('SORT-ACCESS');
  }
  if (entry.tempTable) {
    secondaryFlags.push('TEMP-TABLE');
  }

  const parts = [
    hasExplicitIndexName(entry.indexName) ? `${entry.table}.${entry.indexName}` : entry.table,
  ];
  if (entry.wholeIndex) {
    parts.push(BOLD_WHOLE_INDEX_BADGE);
  }
  if (secondaryFlags.length > 0) {
    parts.push(`(${secondaryFlags.join(', ')})`);
  }

  return parts.join(' ');
}

/**
 * Formats a single `SORT-ACCESS` entry label such as `Customer.CustName`.
 *
 * @param {object} entry
 * @returns {string}
 */
function formatSortEntry(entry) {
  const base = entry.field ? `${entry.table}.${entry.field}` : entry.table;
  return entry.tempTable ? `${base} (TEMP-TABLE)` : base;
}

const STATEMENT_KIND_TO_OPTION_KEY = Object.freeze({
  for: 'for',
  find: 'find',
  'open-query': 'openQuery',
  preselect: 'preselect',
  'can-find': 'canFind',
});

/**
 * Filters anchored `.xref` entries for a line according to the configured flag and
 * statement-type enablement options. Unmatched/fallback statements (`statementKind == null`)
 * remain visible whenever the feature itself is enabled (subject to flag filters).
 *
 * @param {Array<object>} entries
 * @param {{
 *   flags?: { wholeIndex?: boolean, tableScan?: boolean, sortAccess?: boolean, tempTable?: boolean },
 *   statements?: { for?: boolean, find?: boolean, openQuery?: boolean, preselect?: boolean, canFind?: boolean },
 * }} [options]
 * @returns {Array<object>}
 */
function filterIndexEntries(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  const flags = options.flags || {};
  const statements = options.statements || {};

  return entries.filter((entry) => {
    if (!entry) {
      return false;
    }

    if (entry.statementKind) {
      const optionKey = STATEMENT_KIND_TO_OPTION_KEY[entry.statementKind];
      if (optionKey && statements[optionKey] === false) {
        return false;
      }
    }

    if (flags.wholeIndex === false && entry.wholeIndex) {
      return false;
    }
    if (flags.tableScan === false && entry.tableScan) {
      return false;
    }
    if (flags.sortAccess === false && (entry.type === 'SORT-ACCESS' || entry.sortAccess)) {
      return false;
    }
    if (flags.tempTable === false && entry.tempTable) {
      return false;
    }

    return true;
  });
}

/**
 * Formats the CodeLens `title` and hover `tooltip` for all `.xref` entries on a single line.
 *
 * @param {Array<object>} lineEntries
 * @returns {{ title: string, tooltip: string, hasWarning: boolean } | null}
 */
function formatLineIndexMarkup(lineEntries) {
  if (!Array.isArray(lineEntries) || lineEntries.length === 0) {
    return null;
  }

  const searchEntries = lineEntries.filter((entry) => entry.type === 'SEARCH');
  const sortEntries = lineEntries.filter((entry) => entry.type === 'SORT-ACCESS');

  // Show markup for lines with SEARCH entries (and any SORT-ACCESS paired on that line)
  // or standalone SORT-ACCESS entries.
  const hasWarning = lineEntries.some(
    (entry) =>
      entry.wholeIndex || entry.tableScan || entry.sortAccess || entry.type === 'SORT-ACCESS'
  );

  const segments = [];
  if (searchEntries.length > 0) {
    const formattedSearches = searchEntries.map((entry) => formatSearchEntry(entry));
    segments.push(`Index: ${formattedSearches.join(', ')}`);
  }

  if (sortEntries.length > 0) {
    const formattedSorts = sortEntries.map((entry) => formatSortEntry(entry));
    segments.push(`Sort: ${formattedSorts.join(', ')} (SORT-ACCESS)`);
  }

  if (segments.length === 0) {
    return null;
  }

  const prefix = hasWarning ? '⚠️ ' : '';
  const title = `${prefix}${segments.join(' | ')}`;

  const tooltipLines = lineEntries.map((entry) => {
    const tableRef = entry.database ? `${entry.database}.${entry.table}` : entry.table;
    if (entry.type === 'SEARCH') {
      const flagParts = [];
      if (entry.wholeIndex) {
        flagParts.push('WHOLE-INDEX');
      }
      if (entry.tableScan) {
        flagParts.push('TABLE-SCAN');
      }
      if (entry.sortAccess) {
        flagParts.push('SORT-ACCESS');
      }
      if (entry.tempTable) {
        flagParts.push('TEMP-TABLE');
      }
      const indexText = hasExplicitIndexName(entry.indexName) ? ` index "${entry.indexName}"` : '';
      const flagText = flagParts.length > 0 ? ` [${flagParts.join(', ')}]` : '';
      return `SEARCH ${tableRef}${indexText}${flagText}`;
    }

    const fieldText = entry.field ? `.${entry.field}` : '';
    const tempText = entry.tempTable ? ' [TEMP-TABLE]' : '';
    return `SORT-ACCESS ${tableRef}${fieldText}${tempText}`;
  });

  return {
    title,
    tooltip: tooltipLines.join('\n'),
    hasWarning,
  };
}

module.exports = Object.freeze({
  groupEntriesByLine,
  filterIndexEntries,
  formatSearchEntry,
  formatSortEntry,
  formatLineIndexMarkup,
});
