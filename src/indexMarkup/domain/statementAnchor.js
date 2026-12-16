'use strict';

const { stripCommentsAndStrings } = require('../../macros/domain/casingDetector');

const FIND_MODIFIERS = new Set(['first', 'last', 'next', 'prev', 'current']);
const FOR_MODIFIERS = new Set(['each', 'first', 'last']);
const SKIP_NON_BUFFER_WORDS = new Set([
  'no-lock',
  'exclusive-lock',
  'share-lock',
  'no-error',
  'no-wait',
  'no-prefetch',
  'where',
  'of',
  'use-index',
  'by',
  'table-scan',
  'break',
  'on',
  'transaction',
  'fields',
  'except',
  'outer-join',
  'query-tuning',
]);

/**
 * Strips any `db.` qualifier from a buffer/table identifier and lowercases it for matching.
 *
 * @param {string} rawIdentifier
 * @returns {string}
 */
function normalizeBufferToken(rawIdentifier) {
  if (typeof rawIdentifier !== 'string') {
    return '';
  }
  const trimmed = rawIdentifier.trim();
  const dotIndex = trimmed.lastIndexOf('.');
  const bare = dotIndex >= 0 ? trimmed.slice(dotIndex + 1) : trimmed;
  return bare.toLowerCase();
}

/**
 * Extracts explicit ABL buffer-to-table alias mappings from comment/string-stripped source code
 * (e.g. `DEFINE BUFFER b-ef-500 FOR ef-500.`, `DEF PRIVATE BUFFER bCust FOR sports.Customer.`,
 * `DEFINE PARAMETER BUFFER bTT FOR TEMP-TABLE ttOrder.`), resolving chained aliases safely.
 *
 * @param {string} strippedSource
 * @returns {Map<string, string>}
 */
function extractBufferAliases(strippedSource) {
  const rawAliases = new Map();
  if (typeof strippedSource !== 'string' || strippedSource.length === 0) {
    return rawAliases;
  }

  const bufferRegex =
    /\bbuffer\s+([a-zA-Z_#][a-zA-Z0-9_$#-]*)\s+for\s+(?:temp-table\s+)?([a-zA-Z_#][a-zA-Z0-9_$#-]*(?:\.[a-zA-Z_#][a-zA-Z0-9_$#-]*)?)/gi;
  let match;

  while ((match = bufferRegex.exec(strippedSource)) !== null) {
    const alias = normalizeBufferToken(match[1]);
    const target = normalizeBufferToken(match[2]);
    if (alias && target && alias !== target && !SKIP_NON_BUFFER_WORDS.has(target)) {
      rawAliases.set(alias, target);
    }
  }

  // Resolve chained aliases (e.g. b2 -> b1 -> ef-500) with cycle protection.
  const resolved = new Map();
  for (const alias of rawAliases.keys()) {
    const visited = new Set([alias]);
    let current = rawAliases.get(alias);
    while (current && rawAliases.has(current) && !visited.has(current)) {
      visited.add(current);
      current = rawAliases.get(current);
    }
    if (current) {
      resolved.set(alias, current);
    }
  }

  return resolved;
}

/**
 * Finds the index of the first ABL statement terminator (`:` or `.` followed by whitespace or
 * end-of-line) in `line`, ignoring `table.field` dots, `:u`/`:t` string attributes, and
 * `obj:method()` colons.
 *
 * @param {string} line
 * @returns {number}
 */
function findStatementTerminatorIndex(line) {
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch !== ':' && ch !== '.') {
      continue;
    }
    const nextCh = i + 1 < line.length ? line[i + 1] : '';
    if (nextCh === '' || /\s/.test(nextCh)) {
      return i;
    }
  }
  return -1;
}

/**
 * Strips an optional leading ABL block label (e.g. `#ef-500_check:` or `blk:`) from a line.
 *
 * @param {string} line
 * @returns {string}
 */
function stripLeadingBlockLabel(line) {
  return line.replace(/^\s*[a-zA-Z_#][\w#-]*\s*:\s*/, '');
}

/**
 * Extracts all buffer names referenced by a `FOR` / `PRESELECT` / `OPEN QUERY` header
 * (supporting multi-table joins like `FOR EACH Customer NO-LOCK, FIRST Order OF Customer:`).
 *
 * @param {string} headerText
 * @returns {Array<string>}
 */
function extractJoinBuffers(headerText) {
  const buffers = [];
  const regex =
    /(?:^|\bfor\s+|\bpreselect\s+|,\s*)(?:each|first|last)\s+([a-zA-Z_#][a-zA-Z0-9_$#-]*(?:\.[a-zA-Z_#][a-zA-Z0-9_$#-]*)?)/gi;
  let match;

  while ((match = regex.exec(headerText)) !== null) {
    const normalized = normalizeBufferToken(match[1]);
    if (normalized && !SKIP_NON_BUFFER_WORDS.has(normalized) && !buffers.includes(normalized)) {
      buffers.push(normalized);
    }
  }

  return buffers;
}

/**
 * Collects the statement header text starting at `startLine` up to the real ABL statement
 * terminator (`:` or `.` followed by whitespace/EOL, ignoring `table.field` and `:u`/`:t`).
 *
 * @param {Array<string>} lines
 * @param {number} startLine
 * @param {number} [maxLines]
 * @returns {string}
 */
function collectStatementHeader(lines, startLine, maxLines = 40) {
  let chunk = '';
  const limit = Math.min(lines.length, startLine + maxLines);

  for (let i = startLine; i < limit; i += 1) {
    const rawLine = i === startLine ? stripLeadingBlockLabel(lines[i]) : lines[i];
    const termIdx = findStatementTerminatorIndex(rawLine);
    const segment = termIdx >= 0 ? rawLine.slice(0, termIdx + 1) : rawLine;
    chunk += (i > startLine ? ' ' : '') + segment;
    if (termIdx >= 0) {
      break;
    }
  }

  return chunk;
}

/**
 * Resolves a list of raw buffer tokens through `bufferAliases` into deduplicated canonical
 * table names.
 *
 * @param {Array<string>} buffers
 * @param {Map<string, string>} bufferAliases
 * @returns {Array<string>}
 */
function resolveBufferList(buffers, bufferAliases) {
  const resolved = [];
  for (const buf of buffers) {
    const target = bufferAliases.get(buf) || buf;
    if (!resolved.includes(target)) {
      resolved.push(target);
    }
  }
  return resolved;
}

/**
 * Scans comment/string-stripped ABL source code and returns all query statements
 * (`FOR`, `FIND`, `OPEN QUERY`, `PRESELECT`, `CAN-FIND`) with their 0-based start line,
 * raw buffer names, and buffer-alias-resolved table names.
 *
 * @param {string} sourceText
 * @returns {Array<{ lineIndex: number, kind: string, buffers: Array<string>, resolvedBuffers: Array<string> }>}
 */
function findQueryStatements(sourceText) {
  if (typeof sourceText !== 'string' || sourceText.length === 0) {
    return [];
  }

  const stripped = stripCommentsAndStrings(sourceText);
  const bufferAliases = extractBufferAliases(stripped);
  const lines = stripped.split(/\r?\n/);
  const statements = [];

  function pushStatement(lineIndex, kind, buffers) {
    if (buffers.length === 0) {
      return;
    }
    statements.push({
      lineIndex,
      kind,
      buffers,
      resolvedBuffers: resolveBufferList(buffers, bufferAliases),
    });
  }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }

    // 1. CAN-FIND( [FIRST|LAST] <buffer> ... ) — can appear inside IF/ASSIGN expressions.
    const canFindRegex =
      /\bcan-find\s*\(\s*(?:(?:first|last)\s+)?([a-zA-Z_#][a-zA-Z0-9_$#-]*(?:\.[a-zA-Z_#][a-zA-Z0-9_$#-]*)?)/gi;
    let canFindMatch;
    while ((canFindMatch = canFindRegex.exec(line)) !== null) {
      const buf = normalizeBufferToken(canFindMatch[1]);
      if (buf && !SKIP_NON_BUFFER_WORDS.has(buf)) {
        pushStatement(lineIndex, 'can-find', [buf]);
      }
    }

    // 2. OPEN QUERY <q> FOR|PRESELECT EACH|FIRST|LAST <buffer> ...
    if (/^(?:[a-zA-Z_#][\w#-]*\s*:\s*)?open\s+query\b/i.test(trimmed)) {
      const header = collectStatementHeader(lines, lineIndex);
      pushStatement(lineIndex, 'open-query', extractJoinBuffers(header));
      continue;
    }

    // 3. FOR EACH|FIRST|LAST <buffer> ... (optionally preceded by a block label `blk:` / `#blk:`)
    const forMatch = trimmed.match(/^(?:[a-zA-Z_#][\w#-]*\s*:\s*)?for\s+([a-zA-Z_][\w-]*)\b/i);
    if (forMatch && FOR_MODIFIERS.has(forMatch[1].toLowerCase())) {
      const header = collectStatementHeader(lines, lineIndex);
      pushStatement(lineIndex, 'for', extractJoinBuffers(header));
      continue;
    }

    // 4. PRESELECT EACH|FIRST|LAST <buffer> ...
    const preselectMatch = trimmed.match(
      /^(?:[a-zA-Z_#][\w#-]*\s*:\s*)?preselect\s+([a-zA-Z_][\w-]*)\b/i
    );
    if (preselectMatch && FOR_MODIFIERS.has(preselectMatch[1].toLowerCase())) {
      const header = collectStatementHeader(lines, lineIndex);
      pushStatement(lineIndex, 'preselect', extractJoinBuffers(header));
      continue;
    }

    // 5. FIND [FIRST|LAST|NEXT|PREV|CURRENT] <buffer> ...
    const findMatch = trimmed.match(
      /^(?:if\b.*\bthen\s+)?find\s+([a-zA-Z_#][a-zA-Z0-9_$#-]*(?:\.[a-zA-Z_#][a-zA-Z0-9_$#-]*)?)(?:\s+([a-zA-Z_#][a-zA-Z0-9_$#-]*(?:\.[a-zA-Z_#][a-zA-Z0-9_$#-]*)?))?/i
    );
    if (findMatch) {
      const firstWord = findMatch[1].toLowerCase();
      const rawBuffer = FIND_MODIFIERS.has(firstWord) ? findMatch[2] : findMatch[1];
      const buf = normalizeBufferToken(rawBuffer);
      if (buf && !SKIP_NON_BUFFER_WORDS.has(buf)) {
        pushStatement(lineIndex, 'find', [buf]);
      }
    }
  }

  return statements;
}

/**
 * Checks whether a source query statement matches all buffers referenced by an `.xref` line group
 * using either raw or alias-resolved table names.
 *
 * @param {{ buffers: Array<string>, resolvedBuffers?: Array<string> }} statement
 * @param {Array<string>} entryBuffers
 * @param {boolean} [requireExactSize]
 * @returns {boolean}
 */
function statementMatchesBuffers(statement, entryBuffers, requireExactSize = false) {
  if (entryBuffers.length === 0) {
    return false;
  }
  const resolved = statement.resolvedBuffers || statement.buffers;
  if (requireExactSize && resolved.length !== entryBuffers.length) {
    return false;
  }
  return entryBuffers.every((buf) => resolved.includes(buf) || statement.buffers.includes(buf));
}

/**
 * Heuristic check for buffer aliases declared outside the current file (e.g. in an `.i` include),
 * such as `b-ef-500`, `b_ef-500`, `bf-ef-500`, `buf_ef-500`, or `ef-500_2` referencing `ef-500`.
 *
 * @param {string} statementBuffer
 * @param {string} xrefTable
 * @returns {boolean}
 */
function isLikelyBufferAlias(statementBuffer, xrefTable) {
  if (!statementBuffer || !xrefTable || statementBuffer === xrefTable) {
    return false;
  }
  if (statementBuffer.length <= xrefTable.length) {
    return false;
  }
  const escaped = xrefTable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRegex = new RegExp(`(?:^|[-_]|^(?:b|bf|buf))${escaped}(?:$|[-_0-9])`, 'i');
  return boundaryRegex.test(statementBuffer);
}

/**
 * Checks whether a source statement matches an `.xref` group via buffer-alias naming heuristic
 * (used only for `.xref` entries not matched by exact or `DEFINE BUFFER`-resolved names).
 *
 * @param {{ buffers: Array<string>, resolvedBuffers?: Array<string> }} statement
 * @param {Array<string>} entryBuffers
 * @returns {boolean}
 */
function statementMatchesByAliasHeuristic(statement, entryBuffers) {
  if (entryBuffers.length === 0) {
    return false;
  }
  const candidateTokens = [
    ...new Set([...statement.buffers, ...(statement.resolvedBuffers || [])]),
  ];
  return entryBuffers.every((table) =>
    candidateTokens.some((token) => token === table || isLikelyBufferAlias(token, table))
  );
}

/**
 * Computes the median integer from a non-empty array of numeric offsets (or `0` if empty).
 *
 * @param {Array<number>} values
 * @returns {number}
 */
function computeMedianOffset(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Aligns a group of `.xref` items to candidate statement indices in top-to-bottom monotonic order.
 *
 * @param {Array<object>} sigItems
 * @param {Array<number>} candidateIndices
 * @param {Array<object>} statements
 * @param {Set<number>} usedStatementIndices
 * @param {Array<number>} matchedOffsets
 * @param {number} maxXrefLine
 * @param {number} totalDocLines
 * @param {Function} onMatch
 * @returns {Array<object>} Items that could not be matched to any candidate statement.
 */
function alignItemsToCandidates(
  sigItems,
  candidateIndices,
  statements,
  usedStatementIndices,
  matchedOffsets,
  maxXrefLine,
  totalDocLines,
  onMatch
) {
  if (candidateIndices.length === 0) {
    return sigItems;
  }

  if (candidateIndices.length === sigItems.length) {
    for (let k = 0; k < sigItems.length; k += 1) {
      const stmtIdx = candidateIndices[k];
      usedStatementIndices.add(stmtIdx);
      matchedOffsets.push(statements[stmtIdx].lineIndex - (sigItems[k].xrefLine - 1));
      onMatch(sigItems[k], statements[stmtIdx]);
    }
    return [];
  }

  const unmatched = [];
  let minCandidatePos = 0;

  for (let k = 0; k < sigItems.length; k += 1) {
    const item = sigItems[k];
    const remainingItems = sigItems.length - k - 1;
    const maxCandidatePos = candidateIndices.length - 1 - remainingItems;

    if (minCandidatePos <= maxCandidatePos) {
      const estimatedDocLine =
        matchedOffsets.length > 0
          ? item.xrefLine - 1 + computeMedianOffset(matchedOffsets)
          : maxXrefLine > 0
            ? ((item.xrefLine - 1) / maxXrefLine) * (totalDocLines - 1)
            : 0;

      let bestPos = minCandidatePos;
      let bestDist = Infinity;

      for (let pos = minCandidatePos; pos <= maxCandidatePos; pos += 1) {
        const stmtLine = statements[candidateIndices[pos]].lineIndex;
        const dist = Math.abs(stmtLine - estimatedDocLine);
        if (dist < bestDist) {
          bestDist = dist;
          bestPos = pos;
        }
      }

      const chosenStmtIdx = candidateIndices[bestPos];
      usedStatementIndices.add(chosenStmtIdx);
      matchedOffsets.push(statements[chosenStmtIdx].lineIndex - (item.xrefLine - 1));
      onMatch(item, statements[chosenStmtIdx]);
      minCandidatePos = bestPos + 1;
    } else {
      unmatched.push(item);
    }
  }

  return unmatched;
}

/**
 * Anchors grouped `.xref` line entries (`Map<xrefLine1Based, Array<entry>>`) to actual
 * 0-based editor line indices in `sourceText`, compensating for OpenEdge `.xref` line-number
 * drift, multi-table joins, nested queries, and named `DEFINE BUFFER` aliases.
 *
 * @param {string} sourceText
 * @param {Map<number, Array<object>>} groupedByXrefLine
 * @returns {Map<number, Array<object>>} Map keyed by 0-based editor line index.
 */
function anchorEntriesToDocument(sourceText, groupedByXrefLine) {
  const result = new Map();
  if (!groupedByXrefLine || groupedByXrefLine.size === 0) {
    return result;
  }

  const statements = findQueryStatements(sourceText);
  const statementsByLine = new Map();
  for (const stmt of statements) {
    if (!statementsByLine.has(stmt.lineIndex)) {
      statementsByLine.set(stmt.lineIndex, []);
    }
    statementsByLine.get(stmt.lineIndex).push(stmt);
  }

  function appendToLine(lineIndex, entries, statementKind) {
    const taggedEntries = entries.map((entry) => ({
      ...entry,
      statementKind: statementKind || null,
    }));
    const existing = result.get(lineIndex);
    if (existing) {
      existing.push(...taggedEntries);
    } else {
      result.set(lineIndex, taggedEntries);
    }
  }

  const sortedXrefLines = [...groupedByXrefLine.keys()].sort((a, b) => a - b);
  const totalDocLines = sourceText.split(/\r?\n/).length;
  const maxXrefLine = sortedXrefLines[sortedXrefLines.length - 1] || 1;

  const xrefItems = sortedXrefLines.map((xrefLine) => {
    const entries = groupedByXrefLine.get(xrefLine) || [];
    const buffers = [
      ...new Set(
        entries.map((entry) => normalizeBufferToken(entry.table)).filter((name) => name.length > 0)
      ),
    ];
    const signature = buffers.join(',');
    return { xrefLine, entries, buffers, signature };
  });

  // Fast path: every .xref line already lands directly on a matching query statement.
  const allExact = xrefItems.every((item) => {
    const exactStmts = statementsByLine.get(item.xrefLine - 1);
    return (
      Array.isArray(exactStmts) &&
      exactStmts.some((stmt) => statementMatchesBuffers(stmt, item.buffers, true))
    );
  });

  if (allExact) {
    for (const item of xrefItems) {
      const exactStmts = statementsByLine.get(item.xrefLine - 1) || [];
      const matchedStmt = exactStmts.find((stmt) =>
        statementMatchesBuffers(stmt, item.buffers, true)
      );
      appendToLine(item.xrefLine - 1, item.entries, matchedStmt ? matchedStmt.kind : null);
    }
    return result;
  }

  const usedStatementIndices = new Set();
  const matchedOffsets = [];
  const stillUnmatched = [];

  function recordMatch(item, stmt) {
    appendToLine(stmt.lineIndex, item.entries, stmt.kind);
  }

  // Group xref items by signature and process larger joins first so multi-table joins claim
  // their exact join statements before single-table queries run.
  const itemsBySignature = new Map();
  for (const item of xrefItems) {
    if (!itemsBySignature.has(item.signature)) {
      itemsBySignature.set(item.signature, []);
    }
    itemsBySignature.get(item.signature).push(item);
  }

  const signatureGroups = [...itemsBySignature.values()].sort(
    (a, b) => b[0].buffers.length - a[0].buffers.length
  );

  // Pass 1: Match by exact/resolved table names (preferring exact buffer-count matches).
  for (const sigItems of signatureGroups) {
    const sampleBuffers = sigItems[0].buffers;
    const exactSizeCandidates = [];
    for (let i = 0; i < statements.length; i += 1) {
      if (
        !usedStatementIndices.has(i) &&
        statementMatchesBuffers(statements[i], sampleBuffers, true)
      ) {
        exactSizeCandidates.push(i);
      }
    }

    let remaining = alignItemsToCandidates(
      sigItems,
      exactSizeCandidates,
      statements,
      usedStatementIndices,
      matchedOffsets,
      maxXrefLine,
      totalDocLines,
      recordMatch
    );

    if (remaining.length > 0) {
      const supersetCandidates = [];
      for (let i = 0; i < statements.length; i += 1) {
        if (
          !usedStatementIndices.has(i) &&
          statementMatchesBuffers(statements[i], sampleBuffers, false)
        ) {
          supersetCandidates.push(i);
        }
      }
      remaining = alignItemsToCandidates(
        remaining,
        supersetCandidates,
        statements,
        usedStatementIndices,
        matchedOffsets,
        maxXrefLine,
        totalDocLines,
        recordMatch
      );
    }

    stillUnmatched.push(...remaining);
  }

  // Pass 2: Match remaining items using buffer-alias naming heuristic (handles buffers declared
  // in .i include files, e.g. `b-ef-500` for `ef-500`).
  const afterPass2 = [];
  if (stillUnmatched.length > 0) {
    const unmatchedBySig = new Map();
    for (const item of stillUnmatched) {
      if (!unmatchedBySig.has(item.signature)) {
        unmatchedBySig.set(item.signature, []);
      }
      unmatchedBySig.get(item.signature).push(item);
    }

    for (const sigItems of unmatchedBySig.values()) {
      const sampleBuffers = sigItems[0].buffers;
      const aliasCandidates = [];
      for (let i = 0; i < statements.length; i += 1) {
        if (
          !usedStatementIndices.has(i) &&
          statementMatchesByAliasHeuristic(statements[i], sampleBuffers)
        ) {
          aliasCandidates.push(i);
        }
      }

      const remaining = alignItemsToCandidates(
        sigItems,
        aliasCandidates,
        statements,
        usedStatementIndices,
        matchedOffsets,
        maxXrefLine,
        totalDocLines,
        recordMatch
      );
      afterPass2.push(...remaining);
    }
  }

  // Pass 3: Offset-calibrated alignment to nearest unused statement for arbitrary external
  // buffer aliases, with raw .xref line fallback if none is close.
  const medianOffset = computeMedianOffset(matchedOffsets);
  for (const item of afterPass2) {
    const expectedLine = item.xrefLine - 1 + medianOffset;
    let bestStmtIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < statements.length; i += 1) {
      if (usedStatementIndices.has(i)) {
        continue;
      }
      const dist = Math.abs(statements[i].lineIndex - expectedLine);
      if (dist <= 3 && dist < bestDist) {
        bestDist = dist;
        bestStmtIdx = i;
      }
    }

    if (bestStmtIdx >= 0) {
      usedStatementIndices.add(bestStmtIdx);
      recordMatch(item, statements[bestStmtIdx]);
    } else {
      const fallbackLine = Math.max(0, Math.min(totalDocLines - 1, expectedLine));
      appendToLine(fallbackLine, item.entries, null);
    }
  }

  return result;
}

module.exports = Object.freeze({
  normalizeBufferToken,
  extractBufferAliases,
  findQueryStatements,
  anchorEntriesToDocument,
});
