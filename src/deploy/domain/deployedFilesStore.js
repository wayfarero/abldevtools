'use strict';

const path = require('path');

/**
 * Computes a normalized comparison key for a file path
 * (case-insensitive on Windows, preserving UNC prefixes).
 *
 * @param {string} filePath
 * @param {boolean} [caseInsensitive]
 * @returns {string}
 */
function normalizeDeployedPathKey(filePath, caseInsensitive = process.platform === 'win32') {
  if (typeof filePath !== 'string') {
    return '';
  }
  const trimmed = filePath.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const normalized = path.normalize(trimmed);
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

/**
 * Validates and deduplicates an array of file paths, preserving first-seen order.
 *
 * @param {unknown} rawList
 * @param {boolean} [caseInsensitive]
 * @returns {Array<string>}
 */
function normalizeDeployedFilesList(rawList, caseInsensitive = process.platform === 'win32') {
  if (!Array.isArray(rawList)) {
    return [];
  }

  const seen = new Set();
  const result = [];

  for (const entry of rawList) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const normalized = path.normalize(trimmed);
    const key = caseInsensitive ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }

  return result;
}

/**
 * Normalizes and deduplicates tracked deployed-file records (`{ destinationPath, sourcePaths }`),
 * maintaining backward compatibility with plain string path entries.
 *
 * @param {unknown} rawRecords
 * @param {boolean} [caseInsensitive]
 * @returns {Array<{ destinationPath: string, sourcePaths: Array<string> }>}
 */
function normalizeDeployedRecords(rawRecords, caseInsensitive = process.platform === 'win32') {
  if (!Array.isArray(rawRecords)) {
    return [];
  }

  const byDestKey = new Map();
  const ordered = [];

  for (const item of rawRecords) {
    let rawDest = '';
    let rawSources = [];

    if (typeof item === 'string') {
      rawDest = item;
    } else if (item && typeof item === 'object') {
      if (typeof item.destinationPath === 'string') {
        rawDest = item.destinationPath;
      }
      if (Array.isArray(item.sourcePaths)) {
        rawSources = item.sourcePaths;
      } else if (typeof item.sourceFilePath === 'string') {
        rawSources = [item.sourceFilePath];
      }
    }

    const trimmedDest = rawDest.trim();
    if (trimmedDest.length === 0) {
      continue;
    }

    const normalizedDest = path.normalize(trimmedDest);
    const destKey = caseInsensitive ? normalizedDest.toLowerCase() : normalizedDest;
    const normalizedSources = normalizeDeployedFilesList(rawSources, caseInsensitive);

    const existing = byDestKey.get(destKey);
    if (existing) {
      existing.sourcePaths = addDeployedPaths(
        existing.sourcePaths,
        normalizedSources,
        caseInsensitive
      );
    } else {
      const record = {
        destinationPath: normalizedDest,
        sourcePaths: normalizedSources,
      };
      byDestKey.set(destKey, record);
      ordered.push(record);
    }
  }

  return ordered;
}

/**
 * Adds newly deployed `.r` full paths to `existingList` without duplicates.
 *
 * @param {Array<string>} existingList
 * @param {Array<string>} addedPaths
 * @param {boolean} [caseInsensitive]
 * @returns {Array<string>}
 */
function addDeployedPaths(
  existingList,
  addedPaths,
  caseInsensitive = process.platform === 'win32'
) {
  const base = normalizeDeployedFilesList(existingList, caseInsensitive);
  const additions = normalizeDeployedFilesList(addedPaths, caseInsensitive);
  if (additions.length === 0) {
    return base;
  }

  const seen = new Set(base.map((entry) => normalizeDeployedPathKey(entry, caseInsensitive)));
  const updated = [...base];

  for (const candidate of additions) {
    const key = normalizeDeployedPathKey(candidate, caseInsensitive);
    if (!seen.has(key)) {
      seen.add(key);
      updated.push(candidate);
    }
  }

  return updated;
}

/**
 * Merges newly deployed `{ destinationPath, sourceFilePath }` (or `{ destinationPath, sourcePaths }`)
 * entries into `existingRecords`, deduplicating destinations and merging source file associations.
 *
 * @param {Array<{ destinationPath: string, sourcePaths: Array<string> }>} existingRecords
 * @param {Array<string | { destinationPath: string, sourceFilePath?: string, sourcePaths?: Array<string> }>} addedEntries
 * @param {boolean} [caseInsensitive]
 * @returns {Array<{ destinationPath: string, sourcePaths: Array<string> }>}
 */
function addDeployedRecords(
  existingRecords,
  addedEntries,
  caseInsensitive = process.platform === 'win32'
) {
  const base = normalizeDeployedRecords(existingRecords, caseInsensitive);
  const additions = normalizeDeployedRecords(addedEntries, caseInsensitive);
  if (additions.length === 0) {
    return base;
  }

  return normalizeDeployedRecords([...base, ...additions], caseInsensitive);
}

/**
 * Removes matching `.r` paths from `existingList` (case-insensitive on Windows).
 *
 * @param {Array<string>} existingList
 * @param {Array<string>} removedPaths
 * @param {boolean} [caseInsensitive]
 * @returns {Array<string>}
 */
function removeDeployedPaths(
  existingList,
  removedPaths,
  caseInsensitive = process.platform === 'win32'
) {
  const base = normalizeDeployedFilesList(existingList, caseInsensitive);
  const removalKeys = new Set(
    normalizeDeployedFilesList(removedPaths, caseInsensitive).map((entry) =>
      normalizeDeployedPathKey(entry, caseInsensitive)
    )
  );
  if (removalKeys.size === 0) {
    return base;
  }

  return base.filter((entry) => !removalKeys.has(normalizeDeployedPathKey(entry, caseInsensitive)));
}

/**
 * Removes deployed records whose `destinationPath` matches any path in `removedDestinationPaths`.
 *
 * @param {Array<{ destinationPath: string, sourcePaths: Array<string> }>} existingRecords
 * @param {Array<string>} removedDestinationPaths
 * @param {boolean} [caseInsensitive]
 * @returns {Array<{ destinationPath: string, sourcePaths: Array<string> }>}
 */
function removeDeployedRecords(
  existingRecords,
  removedDestinationPaths,
  caseInsensitive = process.platform === 'win32'
) {
  const base = normalizeDeployedRecords(existingRecords, caseInsensitive);
  const removalKeys = new Set(
    normalizeDeployedFilesList(removedDestinationPaths, caseInsensitive).map((entry) =>
      normalizeDeployedPathKey(entry, caseInsensitive)
    )
  );
  if (removalKeys.size === 0) {
    return base;
  }

  return base.filter(
    (record) => !removalKeys.has(normalizeDeployedPathKey(record.destinationPath, caseInsensitive))
  );
}

/**
 * Extracts all unique source file paths that currently have at least one tracked deployed `.r` file.
 *
 * @param {Array<{ destinationPath: string, sourcePaths: Array<string> }>} records
 * @param {boolean} [caseInsensitive]
 * @returns {Array<string>}
 */
function collectTrackedSourcePaths(records, caseInsensitive = process.platform === 'win32') {
  const normalized = normalizeDeployedRecords(records, caseInsensitive);
  const allSources = [];
  for (const record of normalized) {
    allSources.push(...record.sourcePaths);
  }
  return normalizeDeployedFilesList(allSources, caseInsensitive);
}

/**
 * Expands a list of source file system paths into all VS Code `resourcePath` string variants
 * (URI `.path` and `.fsPath`, plus upper/lower Windows drive letters) for reliable
 * `resourcePath in <contextKey>` matching across platforms and VS Code versions.
 *
 * @param {Array<string>} sourcePaths
 * @returns {Array<string>}
 */
function buildResourcePathContextValues(sourcePaths) {
  const seen = new Set();
  const values = [];

  function pushUnique(value) {
    if (typeof value === 'string' && value.length > 0 && !seen.has(value)) {
      seen.add(value);
      values.push(value);
    }
  }

  for (const rawPath of sourcePaths || []) {
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
      continue;
    }

    const trimmed = rawPath.trim();
    const posix = trimmed.replace(/\\/g, '/');

    if (/^[a-zA-Z]:\//.test(posix)) {
      const driveLower = posix[0].toLowerCase();
      const driveUpper = posix[0].toUpperCase();
      const restPosix = posix.slice(1);
      const restWin = restPosix.replace(/\//g, '\\');

      pushUnique(`/${driveLower}${restPosix}`);
      pushUnique(`/${driveUpper}${restPosix}`);
      pushUnique(`${driveLower}${restPosix}`);
      pushUnique(`${driveUpper}${restPosix}`);
      pushUnique(`${driveLower}${restWin}`);
      pushUnique(`${driveUpper}${restWin}`);
    } else {
      pushUnique(trimmed);
      pushUnique(posix);
    }
  }

  return values;
}

module.exports = Object.freeze({
  normalizeDeployedPathKey,
  normalizeDeployedFilesList,
  normalizeDeployedRecords,
  addDeployedPaths,
  addDeployedRecords,
  removeDeployedPaths,
  removeDeployedRecords,
  collectTrackedSourcePaths,
  buildResourcePathContextValues,
});
