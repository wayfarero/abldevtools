'use strict';

const path = require('path');
const { resolveProfileProperty } = require('../../core/openedge/profileResolver');

const DEPLOYABLE_ABL_EXTENSIONS = new Set(['.p', '.cls', '.w']);

/**
 * Checks whether a file path has a deployable ABL source extension (`.p`, `.cls`, `.w`).
 *
 * @param {string} filePath
 * @returns {boolean}
 */
function isDeployableAblFile(filePath) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    return false;
  }
  return DEPLOYABLE_ABL_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/**
 * Replaces the extension of a file path with `.r`.
 *
 * @param {string} filePath
 * @returns {string}
 */
function toRcodePath(filePath) {
  const ext = path.extname(filePath);
  if (!ext) {
    return `${filePath}.r`;
  }
  return `${filePath.slice(0, -ext.length)}.r`;
}

/**
 * Checks whether `candidatePath` is inside (or equal to) `parentDir`, handling
 * Windows case-insensitivity safely.
 *
 * @param {string} parentDir
 * @param {string} candidatePath
 * @returns {boolean}
 */
function isPathInside(parentDir, candidatePath) {
  if (typeof parentDir !== 'string' || typeof candidatePath !== 'string') {
    return false;
  }

  const resolvedParent = path.resolve(parentDir);
  const resolvedCandidate = path.resolve(candidatePath);

  const normalizedParent =
    process.platform === 'win32' ? resolvedParent.toLowerCase() : resolvedParent;
  const normalizedCandidate =
    process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;

  const rel = path.relative(normalizedParent, normalizedCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolves the effective `buildDirectory` string from `openedge-project.json`,
 * honoring the active Riverside profile when present.
 *
 * @param {unknown} projectJson
 * @param {string | null | undefined} activeProfileName
 * @returns {string | null}
 */
function resolveEffectiveBuildDirectory(projectJson, activeProfileName) {
  const value = resolveProfileProperty(
    projectJson,
    activeProfileName,
    'buildDirectory',
    (candidate) => typeof candidate === 'string' && candidate.trim().length > 0
  );
  return typeof value === 'string' ? value.trim() : null;
}

/**
 * Resolves the effective `buildPath` array from `openedge-project.json`,
 * honoring the active Riverside profile when present.
 *
 * @param {unknown} projectJson
 * @param {string | null | undefined} activeProfileName
 * @returns {Array<object>}
 */
function resolveEffectiveBuildPath(projectJson, activeProfileName) {
  const value = resolveProfileProperty(projectJson, activeProfileName, 'buildPath', (candidate) =>
    Array.isArray(candidate)
  );
  return Array.isArray(value) ? value : [];
}

/**
 * Finds the most specific matching source `buildPath` entry containing `sourceFilePath`.
 *
 * @param {string} sourceFilePath
 * @param {string} projectDir
 * @param {Array<object>} buildPathEntries
 * @returns {{ sourceRoot: string, buildDir: string | null } | null}
 */
function findMatchingBuildPathEntry(sourceFilePath, projectDir, buildPathEntries) {
  let bestMatch = null;

  for (const entry of buildPathEntries) {
    if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') {
      continue;
    }

    const entryType = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : 'source';
    if (entryType !== 'source') {
      continue;
    }

    const trimmedPath = entry.path.trim();
    if (trimmedPath.length === 0) {
      continue;
    }

    const resolvedSourceRoot = path.isAbsolute(trimmedPath)
      ? path.resolve(trimmedPath)
      : path.resolve(projectDir, trimmedPath);

    if (!isPathInside(resolvedSourceRoot, sourceFilePath)) {
      continue;
    }

    if (!bestMatch || resolvedSourceRoot.length > bestMatch.sourceRoot.length) {
      const entryBuild =
        typeof entry.build === 'string' && entry.build.trim().length > 0
          ? entry.build.trim()
          : null;
      bestMatch = {
        sourceRoot: resolvedSourceRoot,
        buildDir: entryBuild,
      };
    }
  }

  return bestMatch;
}

/**
 * Resolves the compiled `.r` file location and its relative deploy path for a given
 * `.p`, `.cls`, or `.w` source file.
 *
 * @param {{
 *   sourceFilePath: string,
 *   workspaceRoot?: string | null,
 *   projectDir?: string | null,
 *   projectJson?: unknown,
 *   activeProfileName?: string | null,
 * }} params
 * @returns {{
 *   rcodePath: string,
 *   relativeDeployPath: string,
 *   sourceRoot: string,
 *   buildRoot: string,
 * }}
 */
function resolveRcodeInfo({
  sourceFilePath,
  workspaceRoot = null,
  projectDir = null,
  projectJson = null,
  activeProfileName = null,
}) {
  const resolvedSourceFile = path.resolve(sourceFilePath);

  if (projectDir && projectJson && typeof projectJson === 'object') {
    const resolvedProjectDir = path.resolve(projectDir);
    const effectiveBuildDir = resolveEffectiveBuildDirectory(projectJson, activeProfileName);
    const buildPathEntries = resolveEffectiveBuildPath(projectJson, activeProfileName);
    const matchedEntry = findMatchingBuildPathEntry(
      resolvedSourceFile,
      resolvedProjectDir,
      buildPathEntries
    );

    const sourceRoot = matchedEntry ? matchedEntry.sourceRoot : resolvedProjectDir;
    const configuredBuild = matchedEntry
      ? matchedEntry.buildDir || effectiveBuildDir
      : effectiveBuildDir;

    let buildRoot;
    if (configuredBuild) {
      buildRoot = path.isAbsolute(configuredBuild)
        ? path.resolve(configuredBuild)
        : path.resolve(resolvedProjectDir, configuredBuild);
    } else {
      buildRoot = sourceRoot;
    }

    const relativeSourcePath = isPathInside(sourceRoot, resolvedSourceFile)
      ? path.relative(sourceRoot, resolvedSourceFile)
      : path.basename(resolvedSourceFile);
    const relativeDeployPath = toRcodePath(relativeSourcePath);
    const rcodePath = path.join(buildRoot, relativeDeployPath);

    return {
      rcodePath,
      relativeDeployPath,
      sourceRoot,
      buildRoot,
    };
  }

  // No openedge-project.json found: look for sibling .r file in the same directory.
  const rcodePath = toRcodePath(resolvedSourceFile);
  const sourceRoot =
    workspaceRoot && isPathInside(workspaceRoot, resolvedSourceFile)
      ? path.resolve(workspaceRoot)
      : path.dirname(resolvedSourceFile);
  const relativeDeployPath =
    workspaceRoot && isPathInside(workspaceRoot, resolvedSourceFile)
      ? path.relative(sourceRoot, rcodePath)
      : path.basename(rcodePath);

  return {
    rcodePath,
    relativeDeployPath,
    sourceRoot,
    buildRoot: path.dirname(resolvedSourceFile),
  };
}

module.exports = Object.freeze({
  DEPLOYABLE_ABL_EXTENSIONS,
  isDeployableAblFile,
  toRcodePath,
  isPathInside,
  resolveEffectiveBuildDirectory,
  resolveEffectiveBuildPath,
  resolveRcodeInfo,
});
