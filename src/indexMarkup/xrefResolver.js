'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const {
  extractActiveProfileName,
  resolveProfileProperty,
} = require('../core/openedge/profileResolver');
const { isPathInside } = require('../deploy/domain/rcodeResolver');
const { normalizeComparePath, parseClassicXref } = require('./domain/xrefParser');

const OPENEDGE_PROJECT_FILENAME = 'openedge-project.json';
const BUILDER_DIR_NAME = '.builder';
const INCLUDE_FILE_EXTENSION = '.i';
const INCLUDE_SCAN_BATCH_SIZE = 16;

/**
 * Reads and parses a JSON file asynchronously, returning `null` if missing or invalid.
 *
 * @param {string} filePath
 * @returns {Promise<unknown | null>}
 */
async function readJsonOptional(filePath) {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Strips the file extension from a path.
 *
 * @param {string} filePath
 * @returns {string}
 */
function stripExtension(filePath) {
  const ext = path.extname(filePath);
  return ext ? filePath.slice(0, -ext.length) : filePath;
}

/**
 * Walks upward from `startDir` (stopping at `stopDir` if provided) to locate the
 * nearest enclosing `openedge-project.json` and active Riverside profile.
 *
 * @param {string} startDir
 * @param {string | null} stopDir
 * @param {{ debug: Function, warn: Function }} logger
 * @returns {Promise<{ projectDir: string, projectJson: object, activeProfileName: string | null } | null>}
 */
async function findEnclosingProject(startDir, stopDir, logger) {
  let currentDir = path.resolve(startDir);
  const resolvedStopDir = stopDir ? path.resolve(stopDir) : null;

  while (true) {
    const candidatePath = path.join(currentDir, OPENEDGE_PROJECT_FILENAME);
    let exists = false;
    try {
      await fs.promises.access(candidatePath, fs.constants.F_OK);
      exists = true;
    } catch {
      exists = false;
    }

    if (exists) {
      let projectJson = null;
      try {
        const raw = await fs.promises.readFile(candidatePath, 'utf8');
        projectJson = JSON.parse(raw);
      } catch (err) {
        logger.warn(`Failed to parse ${candidatePath} while resolving .xref.`, err);
        return null;
      }

      if (!projectJson || typeof projectJson !== 'object') {
        return null;
      }

      let activeProfileName = null;
      for (const profilePath of [
        path.join(currentDir, '.vscode', 'profile.json'),
        path.join(currentDir, 'profile.json'),
      ]) {
        const profileJson = await readJsonOptional(profilePath);
        const extracted = extractActiveProfileName(profileJson);
        if (extracted) {
          activeProfileName = extracted;
          break;
        }
      }

      return {
        projectDir: currentDir,
        projectJson,
        activeProfileName,
      };
    }

    if (
      resolvedStopDir &&
      (process.platform === 'win32'
        ? currentDir.toLowerCase() === resolvedStopDir.toLowerCase()
        : currentDir === resolvedStopDir)
    ) {
      break;
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  return null;
}

/**
 * Finds the most specific source `buildPath` root containing `sourceFilePath`, if configured.
 *
 * @param {string} sourceFilePath
 * @param {string} projectDir
 * @param {object} projectJson
 * @param {string | null} activeProfileName
 * @returns {string | null}
 */
function resolveMatchingSourceRoot(sourceFilePath, projectDir, projectJson, activeProfileName) {
  const buildPath = resolveProfileProperty(projectJson, activeProfileName, 'buildPath', (val) =>
    Array.isArray(val)
  );
  if (!Array.isArray(buildPath)) {
    return null;
  }

  let bestRoot = null;
  for (const entry of buildPath) {
    if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') {
      continue;
    }
    const entryType = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : 'source';
    if (entryType !== 'source') {
      continue;
    }
    const trimmed = entry.path.trim();
    if (!trimmed) {
      continue;
    }
    const resolvedRoot = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(projectDir, trimmed);
    if (isPathInside(resolvedRoot, sourceFilePath)) {
      if (!bestRoot || resolvedRoot.length > bestRoot.length) {
        bestRoot = resolvedRoot;
      }
    }
  }

  return bestRoot;
}

/**
 * Returns `fs.Stats` for `filePath` if it exists and is a regular file, else `null`.
 *
 * @param {string} filePath
 * @returns {Promise<fs.Stats | null>}
 */
async function statFileOptional(filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

/**
 * Computes direct candidate `.xref` paths inside `builderDir` from relative source paths.
 *
 * @param {string} builderDir
 * @param {Array<string>} relativeSourcePaths
 * @returns {Array<string>}
 */
function buildDirectXrefCandidates(builderDir, relativeSourcePaths) {
  const seen = new Set();
  const candidates = [];

  function pushUnique(candidatePath) {
    const key = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(candidatePath);
    }
  }

  for (const rel of relativeSourcePaths) {
    if (!rel) {
      continue;
    }
    const withoutExt = stripExtension(rel);
    pushUnique(path.join(builderDir, `${rel}.xref`));
    pushUnique(path.join(builderDir, `${withoutExt}.xref`));
    pushUnique(path.join(builderDir, `${withoutExt}.r.xref`));
  }

  return candidates;
}

/**
 * Scores a discovered `.xref` path under `.builder/` by how closely its suffix matches
 * the source file's relative paths (higher score = better match).
 *
 * @param {string} xrefPath
 * @param {Array<string>} relativeSourcePaths
 * @returns {number}
 */
function scoreFallbackXrefCandidate(xrefPath, relativeSourcePaths) {
  const normalizedXref = normalizeComparePath(xrefPath);
  let bestScore = 0;

  for (const rel of relativeSourcePaths) {
    const normRel = normalizeComparePath(rel);
    const normNoExt = normalizeComparePath(stripExtension(rel));
    if (
      normalizedXref.endsWith(`/${normRel}.xref`) ||
      normalizedXref.endsWith(`/${normNoExt}.xref`) ||
      normalizedXref.endsWith(`/${normNoExt}.r.xref`)
    ) {
      bestScore = Math.max(bestScore, normRel.length + 100);
    }
  }

  return bestScore;
}

/**
 * Returns `true` if `dirPath` exists and is a directory, else `false`.
 *
 * @param {string} dirPath
 * @returns {Promise<boolean>}
 */
async function isExistingDirectory(dirPath) {
  try {
    const stat = await fs.promises.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Recursively collects all `.xref` file paths inside `rootDir` using `fs.promises.readdir`,
 * bypassing VS Code's `.gitignore` / `files.exclude` filters (since `.builder/` is normally
 * gitignored).
 *
 * @param {string} rootDir
 * @param {{ isCancellationRequested?: boolean }} [token]
 * @returns {Promise<Array<string>>}
 */
async function collectXrefFilesInDir(rootDir, token) {
  const xrefPaths = [];
  const pendingDirs = [rootDir];

  while (pendingDirs.length > 0) {
    if (token && token.isCancellationRequested) {
      return [];
    }

    const currentDir = pendingDirs.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        pendingDirs.push(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.xref')) {
        xrefPaths.push(fullPath);
      }
    }
  }

  return xrefPaths;
}

/**
 * Creates an async `.builder/*.xref` resolver with an mtime/size-keyed parse cache
 * for compile units (`.p`, `.cls`, `.w`) and an invalidated scan cache for include files (`.i`).
 *
 * @param {{ debug: Function, warn: Function }} logger
 */
function createXrefResolver(logger) {
  const parseCache = new Map();
  const includeCache = new Map();

  function invalidate(xrefPath) {
    includeCache.clear();
    if (!xrefPath) {
      parseCache.clear();
      return;
    }
    const targetPrefix = `${process.platform === 'win32' ? xrefPath.toLowerCase() : xrefPath}|`;
    for (const key of parseCache.keys()) {
      if (key.startsWith(targetPrefix)) {
        parseCache.delete(key);
      }
    }
  }

  /**
   * Collects unique existing `.builder` directories to scan for `.i` include references,
   * starting with the enclosing project's `.builder` directory and falling back to other
   * open workspace folders' `.builder` directories.
   *
   * @param {string | null} primaryBuilderDir
   * @returns {Promise<Array<string>>}
   */
  async function collectCandidateBuilderDirs(primaryBuilderDir) {
    const seen = new Set();
    const dirs = [];

    async function addIfExists(dirPath) {
      if (!dirPath) {
        return;
      }
      const resolved = path.resolve(dirPath);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      if (await isExistingDirectory(resolved)) {
        dirs.push(resolved);
      }
    }

    await addIfExists(primaryBuilderDir);

    for (const folder of vscode.workspace.workspaceFolders || []) {
      if (folder && folder.uri && folder.uri.scheme === 'file') {
        await addIfExists(path.join(folder.uri.fsPath, BUILDER_DIR_NAME));
      }
    }

    if (dirs.length === 0) {
      const projectFiles = await vscode.workspace.findFiles(
        `**/${OPENEDGE_PROJECT_FILENAME}`,
        '**/node_modules/**',
        20
      );
      for (const projectUri of projectFiles) {
        if (projectUri && projectUri.scheme === 'file') {
          await addIfExists(path.join(path.dirname(projectUri.fsPath), BUILDER_DIR_NAME));
        }
      }
    }

    return dirs;
  }

  /**
   * Scans `.builder/**\/*.xref` files asynchronously for column-2 entries belonging to an
   * include file (`.i`), using a fast case-insensitive filename pre-filter and bounded batch
   * concurrency, and caches the aggregated entries until any `.xref` changes.
   *
   * @param {string} sourceFilePath
   * @param {Array<string>} candidateMatchPaths
   * @param {string} fileName
   * @param {string | null} primaryBuilderDir
   * @param {{ isCancellationRequested?: boolean }} [token]
   * @returns {Promise<{ xrefPath: string, entries: Array<object> } | null>}
   */
  async function getIncludeEntriesFromBuilderDirs(
    sourceFilePath,
    candidateMatchPaths,
    fileName,
    primaryBuilderDir,
    token
  ) {
    const builderDirs = await collectCandidateBuilderDirs(primaryBuilderDir);
    if (builderDirs.length === 0 || (token && token.isCancellationRequested)) {
      return null;
    }

    const cacheKey = `${builderDirs
      .map((dir) => (process.platform === 'win32' ? dir.toLowerCase() : dir))
      .join(';')}|${process.platform === 'win32' ? sourceFilePath.toLowerCase() : sourceFilePath}`;
    const cached = includeCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const fileNameLower = fileName.toLowerCase();
    const collectedEntries = [];
    const matchedXrefPaths = [];

    for (const builderDir of builderDirs) {
      if (token && token.isCancellationRequested) {
        return null;
      }

      const xrefPaths = await collectXrefFilesInDir(builderDir, token);
      if (token && token.isCancellationRequested) {
        return null;
      }

      for (let i = 0; i < xrefPaths.length; i += INCLUDE_SCAN_BATCH_SIZE) {
        if (token && token.isCancellationRequested) {
          return null;
        }

        const batch = xrefPaths.slice(i, i + INCLUDE_SCAN_BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (xrefPath) => {
            let content;
            try {
              content = await fs.promises.readFile(xrefPath, 'utf8');
            } catch {
              return null;
            }

            // Fast pre-filter: skip .xref files that do not reference this .i filename at all.
            if (!content.toLowerCase().includes(fileNameLower)) {
              return null;
            }

            const entries = parseClassicXref(content, candidateMatchPaths);
            return entries.length > 0 ? { xrefPath, entries } : null;
          })
        );

        for (const item of batchResults) {
          if (item) {
            matchedXrefPaths.push(item.xrefPath);
            collectedEntries.push(...item.entries);
          }
        }
      }
    }

    if (token && token.isCancellationRequested) {
      return null;
    }

    const result = {
      xrefPath: matchedXrefPaths[0] || builderDirs[0],
      entries: collectedEntries,
    };
    includeCache.set(cacheKey, result);

    logger.debug(
      `Parsed ${collectedEntries.length} include index markup record(s) for ${fileName} across ${matchedXrefPaths.length} .xref file(s).`
    );

    return result;
  }

  /**
   * Locates and parses the classic `.xref` file(s) corresponding to `document`.
   * For compile units (`.p`, `.cls`, `.w`), resolves the matching `.builder/*.xref` directly.
   * For include files (`.i`), scans `.builder/**\/*.xref` for column-2 entries matching the `.i`
   * when no standalone `.i.xref` exists.
   *
   * @param {object} document
   * @param {{ isCancellationRequested?: boolean }} [token]
   * @returns {Promise<{ xrefPath: string, entries: Array<object> } | null>}
   */
  async function getIndexEntriesForDocument(document, token) {
    if (!document || !document.uri || document.uri.scheme !== 'file') {
      return null;
    }

    if (token && token.isCancellationRequested) {
      return null;
    }

    const sourceFilePath = path.resolve(document.uri.fsPath);
    const fileExt = path.extname(sourceFilePath).toLowerCase();
    const isIncludeFile = fileExt === INCLUDE_FILE_EXTENSION;
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    const workspaceRoot = workspaceFolder ? path.resolve(workspaceFolder.uri.fsPath) : null;

    const projectInfo = await findEnclosingProject(
      path.dirname(sourceFilePath),
      workspaceRoot,
      logger
    );
    if (token && token.isCancellationRequested) {
      return null;
    }

    const projectDir = projectInfo ? projectInfo.projectDir : workspaceRoot;
    const builderDir = projectDir ? path.join(projectDir, BUILDER_DIR_NAME) : null;
    const hasPrimaryBuilderDir = builderDir ? await isExistingDirectory(builderDir) : false;

    const sourceRoot = projectInfo
      ? resolveMatchingSourceRoot(
          sourceFilePath,
          projectInfo.projectDir,
          projectInfo.projectJson,
          projectInfo.activeProfileName
        )
      : null;

    const relativeSourcePaths = [];
    if (sourceRoot && isPathInside(sourceRoot, sourceFilePath)) {
      relativeSourcePaths.push(path.relative(sourceRoot, sourceFilePath));
    }
    if (projectDir && isPathInside(projectDir, sourceFilePath)) {
      relativeSourcePaths.push(path.relative(projectDir, sourceFilePath));
    }
    if (workspaceRoot && isPathInside(workspaceRoot, sourceFilePath)) {
      relativeSourcePaths.push(path.relative(workspaceRoot, sourceFilePath));
    }

    const fileName = path.basename(sourceFilePath);
    const baseWithoutExt = stripExtension(fileName);
    const candidateMatchPaths =
      relativeSourcePaths.length > 0
        ? [sourceFilePath, ...relativeSourcePaths]
        : [sourceFilePath, fileName];

    if (isIncludeFile) {
      return getIncludeEntriesFromBuilderDirs(
        sourceFilePath,
        candidateMatchPaths,
        fileName,
        hasPrimaryBuilderDir ? builderDir : null,
        token
      );
    }

    if (!hasPrimaryBuilderDir || !builderDir) {
      return null;
    }

    let matchedXrefPath = null;
    let matchedStat = null;

    const directCandidates = buildDirectXrefCandidates(builderDir, relativeSourcePaths);
    for (const candidate of directCandidates) {
      if (token && token.isCancellationRequested) {
        return null;
      }
      const stat = await statFileOptional(candidate);
      if (stat) {
        matchedXrefPath = candidate;
        matchedStat = stat;
        break;
      }
    }

    if (!matchedXrefPath) {
      if (token && token.isCancellationRequested) {
        return null;
      }

      const targetBaseNames = new Set([
        `${fileName}.xref`.toLowerCase(),
        `${baseWithoutExt}.xref`.toLowerCase(),
        `${baseWithoutExt}.r.xref`.toLowerCase(),
      ]);
      const allXrefPaths = await collectXrefFilesInDir(builderDir, token);
      const discovered = allXrefPaths.filter((candidatePath) =>
        targetBaseNames.has(path.basename(candidatePath).toLowerCase())
      );

      if (discovered.length > 0) {
        discovered.sort(
          (a, b) =>
            scoreFallbackXrefCandidate(b, relativeSourcePaths) -
            scoreFallbackXrefCandidate(a, relativeSourcePaths)
        );
        const topPath = discovered[0];
        const stat = await statFileOptional(topPath);
        if (stat) {
          matchedXrefPath = topPath;
          matchedStat = stat;
        }
      }
    }

    if (!matchedXrefPath || !matchedStat) {
      return null;
    }

    if (token && token.isCancellationRequested) {
      return null;
    }

    const cacheKey = `${
      process.platform === 'win32' ? matchedXrefPath.toLowerCase() : matchedXrefPath
    }|${process.platform === 'win32' ? sourceFilePath.toLowerCase() : sourceFilePath}`;
    const cached = parseCache.get(cacheKey);
    if (cached && cached.mtimeMs === matchedStat.mtimeMs && cached.size === matchedStat.size) {
      return {
        xrefPath: matchedXrefPath,
        entries: cached.entries,
      };
    }

    let content;
    try {
      content = await fs.promises.readFile(matchedXrefPath, 'utf8');
    } catch (err) {
      logger.warn(`Failed to read .xref file ${matchedXrefPath}.`, err);
      return null;
    }

    if (token && token.isCancellationRequested) {
      return null;
    }

    const entries = parseClassicXref(content, [...candidateMatchPaths, fileName]);

    parseCache.set(cacheKey, {
      mtimeMs: matchedStat.mtimeMs,
      size: matchedStat.size,
      entries,
    });

    logger.debug(
      `Parsed ${entries.length} index markup record(s) for ${fileName} from ${matchedXrefPath}.`
    );

    return {
      xrefPath: matchedXrefPath,
      entries,
    };
  }

  return Object.freeze({
    getIndexEntriesForDocument,
    invalidate,
    clearCache() {
      parseCache.clear();
      includeCache.clear();
    },
  });
}

module.exports = Object.freeze({
  createXrefResolver,
});
