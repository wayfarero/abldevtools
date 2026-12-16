'use strict';

/**
 * Extracts and parses a numeric OpenEdge version tuple from a raw string
 * (e.g., `"12.8"`, `"12.8.4"`, `"OpenEdge 12.2"`, `"C:\\Progress\\OpenEdge12.8"`).
 *
 * @param {unknown} raw
 * @returns {{ normalized: string, parts: Array<number> } | null}
 */
function parseOeVersion(raw) {
  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = trimmed.match(/(?:^|[^\d])(\d+(?:\.\d+)+)(?!\d)/);
  if (!match) {
    return null;
  }

  const normalized = match[1];
  const parts = normalized.split('.').map((segment) => Number.parseInt(segment, 10));
  if (parts.some((num) => Number.isNaN(num))) {
    return null;
  }

  return { normalized, parts };
}

/**
 * Compares two version strings numerically segment-by-segment.
 * Returns positive if `a > b`, negative if `a < b`, or `0` if equal.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersions(a, b) {
  const parsedA = parseOeVersion(a);
  const parsedB = parseOeVersion(b);

  if (!parsedA && !parsedB) {
    return 0;
  }
  if (!parsedA) {
    return -1;
  }
  if (!parsedB) {
    return 1;
  }

  const maxLen = Math.max(parsedA.parts.length, parsedB.parts.length);
  for (let i = 0; i < maxLen; i += 1) {
    const segA = i < parsedA.parts.length ? parsedA.parts[i] : 0;
    const segB = i < parsedB.parts.length ? parsedB.parts[i] : 0;
    if (segA !== segB) {
      return segA - segB;
    }
  }

  return 0;
}

/**
 * Picks the highest valid OpenEdge version string from an array of candidates.
 *
 * @param {Array<unknown>} versions
 * @returns {string | null}
 */
function pickHighestVersion(versions) {
  if (!Array.isArray(versions)) {
    return null;
  }

  let highest = null;

  for (const raw of versions) {
    const parsed = parseOeVersion(raw);
    if (!parsed) {
      continue;
    }

    if (highest === null || compareVersions(parsed.normalized, highest) > 0) {
      highest = parsed.normalized;
    }
  }

  return highest;
}

/**
 * Selects the best matching bundled macro catalog version for `targetVersion`:
 * 1. Exact match if available.
 * 2. Highest bundled version `<= targetVersion`.
 * 3. Lowest bundled version if `targetVersion` is older than all bundled catalogs.
 * 4. Highest bundled version when `targetVersion` is null/unparseable.
 *
 * @param {string | null | undefined} targetVersion
 * @param {Array<string>} availableVersions
 * @returns {string | null}
 */
function selectBundledMacroVersion(targetVersion, availableVersions) {
  if (!Array.isArray(availableVersions) || availableVersions.length === 0) {
    return null;
  }

  const validAvailable = availableVersions
    .filter((v) => parseOeVersion(v) !== null)
    .sort((a, b) => compareVersions(a, b));

  if (validAvailable.length === 0) {
    return null;
  }

  const parsedTarget = parseOeVersion(targetVersion);
  if (!parsedTarget) {
    return validAvailable[validAvailable.length - 1];
  }

  let bestFloor = null;
  for (const candidate of validAvailable) {
    const cmp = compareVersions(candidate, parsedTarget.normalized);
    if (cmp === 0) {
      return candidate;
    }
    if (cmp < 0) {
      bestFloor = candidate;
    }
  }

  return bestFloor !== null ? bestFloor : validAvailable[0];
}

module.exports = Object.freeze({
  parseOeVersion,
  compareVersions,
  pickHighestVersion,
  selectBundledMacroVersion,
});
