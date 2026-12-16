'use strict';

/**
 * Validates and normalizes a single `(pattern, targetDirectory)` mapping entry.
 *
 * @param {unknown} rawEntry
 * @returns {{ pattern: string, targetDirectory: string } | null}
 */
function normalizeDeployMapping(rawEntry) {
  if (!rawEntry || typeof rawEntry !== 'object') {
    return null;
  }

  const pattern = typeof rawEntry.pattern === 'string' ? rawEntry.pattern.trim() : '';
  const targetDirectory =
    typeof rawEntry.targetDirectory === 'string' ? rawEntry.targetDirectory.trim() : '';

  if (pattern.length === 0 || targetDirectory.length === 0) {
    return null;
  }

  return { pattern, targetDirectory };
}

/**
 * Parses and validates the raw `ablDevTools.deploy.mappings` configuration value.
 *
 * @param {unknown} rawMappings
 * @returns {{ mappings: Array<{ pattern: string, targetDirectory: string }>, invalidCount: number }}
 */
function parseDeployMappings(rawMappings) {
  if (!Array.isArray(rawMappings)) {
    return {
      mappings: [],
      invalidCount: rawMappings === undefined || rawMappings === null ? 0 : 1,
    };
  }

  const mappings = [];
  let invalidCount = 0;

  for (const entry of rawMappings) {
    const normalized = normalizeDeployMapping(entry);
    if (normalized) {
      mappings.push(normalized);
    } else {
      invalidCount += 1;
    }
  }

  return { mappings, invalidCount };
}

module.exports = Object.freeze({
  normalizeDeployMapping,
  parseDeployMappings,
});
