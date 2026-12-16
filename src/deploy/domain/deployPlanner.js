'use strict';

const path = require('path');
const { matchesGlob, toPosixPath } = require('./globMatcher');

/**
 * Resolves a configured `targetDirectory` against `workspaceRoot` if relative,
 * preserving absolute paths and Windows UNC shares (`\\server\share`).
 *
 * @param {string} targetDirectory
 * @param {string | null | undefined} workspaceRoot
 * @returns {string}
 */
function resolveTargetDirectory(targetDirectory, workspaceRoot) {
  if (path.isAbsolute(targetDirectory) || /^\\\\[^\\]/.test(targetDirectory)) {
    return path.normalize(targetDirectory);
  }

  if (typeof workspaceRoot === 'string' && workspaceRoot.trim().length > 0) {
    return path.resolve(workspaceRoot, targetDirectory);
  }

  return path.resolve(targetDirectory);
}

/**
 * Builds a deduplicated deployment plan for a compiled `.r` file by matching candidate
 * relative paths of the source file against all configured `(pattern, targetDirectory)` rules.
 *
 * @param {{
 *   sourceCandidatePaths: Array<string>,
 *   rcodePath: string,
 *   relativeDeployPath: string,
 *   mappings: Array<{ pattern: string, targetDirectory: string }>,
 *   workspaceRoot?: string | null,
 * }} params
 * @returns {{
 *   matchedMappings: Array<{ pattern: string, targetDirectory: string }>,
 *   operations: Array<{
 *     sourcePath: string,
 *     destinationPath: string,
 *     pattern: string,
 *     targetDirectory: string,
 *   }>,
 * }}
 */
function buildDeployPlan({
  sourceCandidatePaths,
  rcodePath,
  relativeDeployPath,
  mappings,
  workspaceRoot = null,
}) {
  const candidates = Array.isArray(sourceCandidatePaths)
    ? [...new Set(sourceCandidatePaths.map((p) => toPosixPath(p)).filter((p) => p.length > 0))]
    : [];

  const matchedMappings = [];
  const operations = [];
  const seenDestinations = new Set();

  for (const mapping of mappings) {
    const isMatch = candidates.some((candidate) => matchesGlob(candidate, mapping.pattern));
    if (!isMatch) {
      continue;
    }

    matchedMappings.push(mapping);

    const resolvedTargetDir = resolveTargetDirectory(mapping.targetDirectory, workspaceRoot);
    const destinationPath = path.join(resolvedTargetDir, relativeDeployPath);
    const dedupeKey =
      process.platform === 'win32' ? destinationPath.toLowerCase() : destinationPath;

    if (seenDestinations.has(dedupeKey)) {
      continue;
    }

    seenDestinations.add(dedupeKey);
    operations.push({
      sourcePath: rcodePath,
      destinationPath,
      pattern: mapping.pattern,
      targetDirectory: resolvedTargetDir,
    });
  }

  return {
    matchedMappings,
    operations,
  };
}

module.exports = Object.freeze({
  resolveTargetDirectory,
  buildDeployPlan,
});
