'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { CONFIG_KEYS } = require('../constants');
const { extractActiveProfileName } = require('../core/openedge/profileResolver');
const { parseDeployMappings } = require('./domain/deployConfigParser');
const { normalizeDeployedFilesList } = require('./domain/deployedFilesStore');
const { toPosixPath } = require('./domain/globMatcher');
const { isDeployableAblFile, isPathInside, resolveRcodeInfo } = require('./domain/rcodeResolver');
const { buildDeployPlan } = require('./domain/deployPlanner');
const { createFilesystemTarget } = require('./targets/filesystemTarget');

const OPENEDGE_PROJECT_FILENAME = 'openedge-project.json';

/**
 * Shows an error notification with a quick "Show Output" action.
 *
 * @param {string} message
 * @param {{ show: Function }} logger
 */
async function showActionableError(message, logger) {
  const selection = await vscode.window.showErrorMessage(message, 'Show Output');
  if (selection === 'Show Output') {
    logger.show(false);
  }
}

/**
 * Reads and parses a JSON file asynchronously, returning `null` if missing or invalid.
 *
 * @param {string} filePath
 * @returns {Promise<unknown | null>}
 */
async function readJsonOptional(filePath) {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Walks upward from `startDir` (stopping at `stopDir` if inside it) to locate the nearest
 * enclosing `openedge-project.json` file.
 *
 * @param {string} startDir
 * @param {string | null} stopDir
 * @param {{ debug: Function, warn: Function }} logger
 * @returns {Promise<{ projectDir: string, projectJson: object, activeProfileName: string | null } | null>}
 */
async function findEnclosingOpenEdgeProject(startDir, stopDir, logger) {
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
        logger.warn(
          `Failed to parse ${candidatePath}; falling back to sibling .r resolution.`,
          err
        );
        return null;
      }

      if (!projectJson || typeof projectJson !== 'object') {
        return null;
      }

      const profileCandidates = [
        path.join(currentDir, '.vscode', 'profile.json'),
        path.join(currentDir, 'profile.json'),
      ];
      let activeProfileName = null;
      for (const profilePath of profileCandidates) {
        const profileJson = await readJsonOptional(profilePath);
        const extracted = extractActiveProfileName(profileJson);
        if (extracted) {
          activeProfileName = extracted;
          logger.debug(
            `Active Riverside profile "${activeProfileName}" detected for ${candidatePath}`
          );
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
 * Collects unique deployable ABL file URIs from context-menu arguments or the active editor.
 *
 * @param {object} [resourceUri]
 * @param {Array<object>} [selectedUris]
 * @returns {Array<object>}
 */
function resolveSelectedFileUris(resourceUri, selectedUris) {
  let rawUris = [];
  if (Array.isArray(selectedUris) && selectedUris.length > 0) {
    rawUris = selectedUris;
  } else if (resourceUri) {
    rawUris = [resourceUri];
  } else if (vscode.window.activeTextEditor) {
    rawUris = [vscode.window.activeTextEditor.document.uri];
  }

  const seen = new Set();
  const result = [];

  for (const uri of rawUris) {
    if (!uri || uri.scheme !== 'file' || !isDeployableAblFile(uri.fsPath)) {
      continue;
    }
    const key = process.platform === 'win32' ? uri.fsPath.toLowerCase() : uri.fsPath;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(uri);
  }

  return result;
}

/**
 * Finds an open text document matching `filePath` if currently loaded in VS Code.
 *
 * @param {string} filePath
 * @returns {object | undefined}
 */
function findOpenTextDocument(filePath) {
  const normalizedTarget =
    process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
  return vscode.workspace.textDocuments.find((doc) => {
    if (doc.uri.scheme !== 'file') {
      return false;
    }
    const docPath =
      process.platform === 'win32'
        ? path.resolve(doc.uri.fsPath).toLowerCase()
        : path.resolve(doc.uri.fsPath);
    return docPath === normalizedTarget;
  });
}

/**
 * Builds candidate relative paths for glob pattern matching.
 *
 * @param {string} sourceFilePath
 * @param {string | null} workspaceRoot
 * @param {string | null} projectDir
 * @param {string} sourceRoot
 * @returns {Array<string>}
 */
function buildSourceCandidatePaths(sourceFilePath, workspaceRoot, projectDir, sourceRoot) {
  const candidates = [];

  if (workspaceRoot && isPathInside(workspaceRoot, sourceFilePath)) {
    candidates.push(path.relative(workspaceRoot, sourceFilePath));
  }
  if (projectDir && isPathInside(projectDir, sourceFilePath)) {
    candidates.push(path.relative(projectDir, sourceFilePath));
  }
  if (sourceRoot && isPathInside(sourceRoot, sourceFilePath)) {
    candidates.push(path.relative(sourceRoot, sourceFilePath));
  }
  if (candidates.length === 0) {
    candidates.push(path.basename(sourceFilePath));
  }

  return candidates;
}

/**
 * Builds a helpful default glob suggestion for an unmatched relative file path.
 *
 * @param {string} displayPath
 * @returns {string}
 */
function suggestPatternForPath(displayPath) {
  const posix = toPosixPath(displayPath);
  const firstSlash = posix.indexOf('/');
  if (firstSlash > 0) {
    return `${posix.slice(0, firstSlash)}/**/*`;
  }
  const ext = path.extname(posix);
  return ext ? `**/*${ext}` : '**/*';
}

/**
 * Prepares deployment operations for a single ABL source file (`.p`, `.cls`, `.w`).
 *
 * @param {object} fileUri
 * @param {{ logger: object, config: object }} services
 * @param {{ revealForNewMapping?: Function }} [uiHandlers]
 * @returns {Promise<{ operations: Array<object>, rcodeName: string } | null>}
 */
async function prepareFileDeployment(fileUri, services, uiHandlers = {}) {
  const { logger, config } = services;
  const sourceFilePath = fileUri.fsPath;
  const sourceFileName = path.basename(sourceFilePath);

  const openDoc = findOpenTextDocument(sourceFilePath);
  if (openDoc && openDoc.isDirty) {
    logger.warn(`Source file "${sourceFilePath}" has unsaved editor changes.`);
    const proceedDirty = await vscode.window.showWarningMessage(
      `ABL Dev Tools: "${sourceFileName}" has unsaved changes. Deploy existing compiled .r anyway?`,
      'Deploy Anyway',
      'Cancel'
    );
    if (proceedDirty !== 'Deploy Anyway') {
      logger.info(`Cancelled deployment of "${sourceFileName}" due to unsaved changes.`);
      return null;
    }
  }

  const workspaceFolder = vscode.workspace.getWorkspaceFolder(fileUri);
  const workspaceRoot = workspaceFolder ? workspaceFolder.uri.fsPath : null;

  const projectInfo = await findEnclosingOpenEdgeProject(
    path.dirname(sourceFilePath),
    workspaceRoot,
    logger
  );

  const rcodeInfo = resolveRcodeInfo({
    sourceFilePath,
    workspaceRoot,
    projectDir: projectInfo ? projectInfo.projectDir : null,
    projectJson: projectInfo ? projectInfo.projectJson : null,
    activeProfileName: projectInfo ? projectInfo.activeProfileName : null,
  });

  let sourceStat;
  try {
    sourceStat = await fs.promises.stat(sourceFilePath);
  } catch (err) {
    const message = `ABL Dev Tools: Source file could not be read at ${sourceFilePath}.`;
    logger.error(message, err);
    await showActionableError(message, logger);
    return null;
  }

  let rcodeStat;
  try {
    rcodeStat = await fs.promises.stat(rcodeInfo.rcodePath);
  } catch (err) {
    const message = `ABL Dev Tools: Compiled .r file not found at ${rcodeInfo.rcodePath}. Compile "${sourceFileName}" before deploying.`;
    logger.error(message, err);
    await showActionableError(message, logger);
    return null;
  }

  if (rcodeStat.mtimeMs < sourceStat.mtimeMs) {
    logger.warn(
      `Compiled .r file (${rcodeInfo.rcodePath}) is older than source file (${sourceFilePath}).`
    );
    const proceedStale = await vscode.window.showWarningMessage(
      `ABL Dev Tools: Compiled .r for "${sourceFileName}" is older than the source file. Deploy anyway?`,
      'Deploy Anyway',
      'Cancel'
    );
    if (proceedStale !== 'Deploy Anyway') {
      logger.info(
        `Cancelled deployment of "${sourceFileName}" because .r file is older than source.`
      );
      return null;
    }
  }

  const rawMappings = config.get(
    CONFIG_KEYS.DEPLOY_MAPPINGS,
    [],
    workspaceFolder ? workspaceFolder.uri : fileUri
  );
  const { mappings, invalidCount } = parseDeployMappings(rawMappings);
  if (invalidCount > 0) {
    logger.warn(`Ignored ${invalidCount} invalid entry/entries in ablDevTools.deploy.mappings.`);
  }

  const sourceCandidatePaths = buildSourceCandidatePaths(
    sourceFilePath,
    workspaceRoot,
    projectInfo ? projectInfo.projectDir : null,
    rcodeInfo.sourceRoot
  );

  const plan = buildDeployPlan({
    sourceCandidatePaths,
    rcodePath: rcodeInfo.rcodePath,
    relativeDeployPath: rcodeInfo.relativeDeployPath,
    mappings,
    workspaceRoot,
  });

  if (plan.operations.length === 0) {
    const displayPath = sourceCandidatePaths[0] || sourceFileName;
    logger.warn(`No deploy mapping matched "${displayPath}".`);
    const action = await vscode.window.showWarningMessage(
      `ABL Dev Tools: No deploy mapping matches "${displayPath}".`,
      'Add Mapping'
    );
    if (action === 'Add Mapping' && typeof uiHandlers.revealForNewMapping === 'function') {
      await uiHandlers.revealForNewMapping(workspaceFolder, suggestPatternForPath(displayPath));
    }
    return null;
  }

  return {
    operations: plan.operations,
    rcodeName: path.basename(rcodeInfo.rcodePath),
    sourceFilePath,
    folderUriString: workspaceFolder ? workspaceFolder.uri.toString() : '',
  };
}

/**
 * Resolves all mapped destination `.r` paths for a single ABL source file (`.p`, `.cls`, `.w`)
 * without requiring the local compiled `.r` file to exist on disk.
 *
 * @param {object} fileUri
 * @param {{ logger: object, config: object }} services
 * @param {{ revealForNewMapping?: Function }} [uiHandlers]
 * @returns {Promise<Array<string>>}
 */
async function resolveMappedTargetsForUndeploy(fileUri, services, uiHandlers = {}) {
  const { logger, config } = services;
  const sourceFilePath = fileUri.fsPath;
  const sourceFileName = path.basename(sourceFilePath);

  const workspaceFolder = vscode.workspace.getWorkspaceFolder(fileUri);
  const workspaceRoot = workspaceFolder ? workspaceFolder.uri.fsPath : null;

  const projectInfo = await findEnclosingOpenEdgeProject(
    path.dirname(sourceFilePath),
    workspaceRoot,
    logger
  );

  const rcodeInfo = resolveRcodeInfo({
    sourceFilePath,
    workspaceRoot,
    projectDir: projectInfo ? projectInfo.projectDir : null,
    projectJson: projectInfo ? projectInfo.projectJson : null,
    activeProfileName: projectInfo ? projectInfo.activeProfileName : null,
  });

  const rawMappings = config.get(
    CONFIG_KEYS.DEPLOY_MAPPINGS,
    [],
    workspaceFolder ? workspaceFolder.uri : fileUri
  );
  const { mappings, invalidCount } = parseDeployMappings(rawMappings);
  if (invalidCount > 0) {
    logger.warn(`Ignored ${invalidCount} invalid entry/entries in ablDevTools.deploy.mappings.`);
  }

  const sourceCandidatePaths = buildSourceCandidatePaths(
    sourceFilePath,
    workspaceRoot,
    projectInfo ? projectInfo.projectDir : null,
    rcodeInfo.sourceRoot
  );

  const plan = buildDeployPlan({
    sourceCandidatePaths,
    rcodePath: rcodeInfo.rcodePath,
    relativeDeployPath: rcodeInfo.relativeDeployPath,
    mappings,
    workspaceRoot,
  });

  if (plan.operations.length === 0) {
    const displayPath = sourceCandidatePaths[0] || sourceFileName;
    logger.warn(`No deploy mapping matched "${displayPath}" for undeploy.`);
    const action = await vscode.window.showWarningMessage(
      `ABL Dev Tools: No deploy mapping matches "${displayPath}".`,
      'Add Mapping'
    );
    if (action === 'Add Mapping' && typeof uiHandlers.revealForNewMapping === 'function') {
      await uiHandlers.revealForNewMapping(workspaceFolder, suggestPatternForPath(displayPath));
    }
    return [];
  }

  return plan.operations.map((operation) => operation.destinationPath);
}

/**
 * Prompts the user for modal confirmation listing full deploy paths, deletes the `.r` files
 * asynchronously via `filesystemTarget.undeploy` (leaving parent directories intact and
 * skipping missing `ENOENT` files), and synchronizes `deployedFilesState`.
 *
 * @param {Array<string>} rawPaths
 * @param {{ logger: object, trustGuard: object, deployedFilesState?: object }} services
 * @param {{ folderUriString?: string, refreshView?: Function }} [options]
 * @returns {Promise<{ deletedCount: number, missingCount: number, failedCount: number, cancelled: boolean }>}
 */
async function undeployPaths(rawPaths, services, options = {}) {
  const { logger, trustGuard, deployedFilesState } = services;
  const { folderUriString, refreshView } = options;

  if (!trustGuard.requireTrustedWorkspace('Undeploy changes')) {
    return { deletedCount: 0, missingCount: 0, failedCount: 0, cancelled: true };
  }

  const paths = normalizeDeployedFilesList(rawPaths);
  if (paths.length === 0) {
    return { deletedCount: 0, missingCount: 0, failedCount: 0, cancelled: false };
  }

  const confirmMessage =
    paths.length === 1
      ? 'Remove the following deployed file?'
      : `Remove the following ${paths.length} deployed file(s)?`;

  const confirmation = await vscode.window.showWarningMessage(
    confirmMessage,
    {
      modal: true,
      detail: paths.join('\n'),
    },
    'Remove'
  );

  if (confirmation !== 'Remove') {
    logger.info(`Cancelled undeploy of ${paths.length} file path(s).`);
    return { deletedCount: 0, missingCount: 0, failedCount: 0, cancelled: true };
  }

  const target = createFilesystemTarget();
  const progressTitle =
    paths.length === 1
      ? `Undeploying ${path.basename(paths[0])}...`
      : `Undeploying ${paths.length} deployed file(s)...`;

  let deletedCount = 0;
  let missingCount = 0;
  let cancelled = false;
  const removedFromState = [];
  const failures = [];

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: progressTitle,
      cancellable: true,
    },
    async (progress, token) => {
      const increment = 100 / paths.length;

      for (const destinationPath of paths) {
        if (token.isCancellationRequested) {
          cancelled = true;
          break;
        }

        progress.report({
          increment,
          message: destinationPath,
        });

        try {
          const outcome = await target.undeploy({ destinationPath }, token);
          removedFromState.push(destinationPath);
          if (outcome.status === 'deleted') {
            deletedCount += 1;
            logger.info(`Undeployed ${destinationPath}`);
          } else {
            missingCount += 1;
            logger.info(`Skipped missing deployed file ${destinationPath}`);
          }
        } catch (err) {
          if (err && err.code === 'ECANCELLED') {
            cancelled = true;
            break;
          }
          logger.error(`Failed to undeploy ${destinationPath}.`, err);
          failures.push({ destinationPath, error: err });
        }
      }
    }
  );

  if (removedFromState.length > 0 && deployedFilesState) {
    await deployedFilesState.removeDeployedPaths(removedFromState, folderUriString);
  }
  if (typeof refreshView === 'function') {
    refreshView();
  }

  if (cancelled) {
    logger.info(`Undeploy cancelled after removing ${deletedCount} file(s).`);
    await vscode.window.showWarningMessage(
      `ABL Dev Tools: Undeploy cancelled (${deletedCount} removed before cancellation).`
    );
    return {
      deletedCount,
      missingCount,
      failedCount: failures.length,
      cancelled: true,
    };
  }

  if (failures.length > 0) {
    const message = `ABL Dev Tools: Removed ${deletedCount} deployed file(s), but ${failures.length} failed.`;
    await showActionableError(message, logger);
    return {
      deletedCount,
      missingCount,
      failedCount: failures.length,
      cancelled: false,
    };
  }

  if (deletedCount === 0 && missingCount > 0) {
    await vscode.window.showInformationMessage(
      `ABL Dev Tools: No deployed files found on disk (${missingCount} already missing).`
    );
  } else if (missingCount > 0) {
    await vscode.window.showInformationMessage(
      `ABL Dev Tools: Removed ${deletedCount} deployed file(s) (${missingCount} already missing).`
    );
  } else {
    await vscode.window.showInformationMessage(
      `ABL Dev Tools: Removed ${deletedCount} deployed file(s).`
    );
  }

  return {
    deletedCount,
    missingCount,
    failedCount: 0,
    cancelled: false,
  };
}

/**
 * Orchestrates the `ABL Dev Tools: Undeploy changes` command for one or more selected
 * `.p`, `.cls`, or `.w` files.
 *
 * @param {object} [resourceUri]
 * @param {Array<object>} [selectedUris]
 * @param {{ logger: object, config: object, trustGuard: object, deployedFilesState?: object }} services
 * @param {{ revealForNewMapping?: Function, refreshView?: Function }} [uiHandlers]
 */
async function undeployChanges(resourceUri, selectedUris, services, uiHandlers = {}) {
  const { trustGuard } = services;

  if (!trustGuard.requireTrustedWorkspace('Undeploy changes')) {
    return;
  }

  const fileUris = resolveSelectedFileUris(resourceUri, selectedUris);
  if (fileUris.length === 0) {
    await vscode.window.showWarningMessage(
      'ABL Dev Tools: Select a .p, .cls, or .w file to undeploy.'
    );
    return;
  }

  const candidateDestinationPaths = [];
  for (const fileUri of fileUris) {
    const mappedPaths = await resolveMappedTargetsForUndeploy(fileUri, services, uiHandlers);
    candidateDestinationPaths.push(...mappedPaths);
  }

  if (candidateDestinationPaths.length === 0) {
    return;
  }

  await undeployPaths(candidateDestinationPaths, services, {
    refreshView: uiHandlers.refreshView,
  });
}

/**
 * Orchestrates the `ABL Dev Tools: Deploy changes` command for one or more selected
 * `.p`, `.cls`, or `.w` files.
 *
 * @param {object} [resourceUri]
 * @param {Array<object>} [selectedUris]
 * @param {{ logger: object, config: object, trustGuard: object }} services
 * @param {{ revealForNewMapping?: Function }} [uiHandlers]
 */
async function deployChanges(resourceUri, selectedUris, services, uiHandlers = {}) {
  const { logger, trustGuard, deployedFilesState } = services;

  if (!trustGuard.requireTrustedWorkspace('Deploy changes')) {
    return;
  }

  const fileUris = resolveSelectedFileUris(resourceUri, selectedUris);
  if (fileUris.length === 0) {
    await vscode.window.showWarningMessage(
      'ABL Dev Tools: Select a .p, .cls, or .w file to deploy.'
    );
    return;
  }

  const allOperations = [];
  const deployedFileNames = new Set();

  for (const fileUri of fileUris) {
    const prepared = await prepareFileDeployment(fileUri, services, uiHandlers);
    if (prepared && prepared.operations.length > 0) {
      for (const operation of prepared.operations) {
        allOperations.push({
          ...operation,
          sourceFilePath: prepared.sourceFilePath,
          folderUriString: prepared.folderUriString,
        });
      }
      deployedFileNames.add(prepared.rcodeName);
    }
  }

  if (allOperations.length === 0) {
    return;
  }

  const target = createFilesystemTarget();
  const progressTitle =
    deployedFileNames.size === 1
      ? `Deploying ${[...deployedFileNames][0]}...`
      : `Deploying ${deployedFileNames.size} compiled .r file(s)...`;

  let succeededCount = 0;
  let cancelled = false;
  const failures = [];
  const deployedByFolder = new Map();

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: progressTitle,
      cancellable: true,
    },
    async (progress, token) => {
      const increment = 100 / allOperations.length;

      for (const operation of allOperations) {
        if (token.isCancellationRequested) {
          cancelled = true;
          break;
        }

        progress.report({
          increment,
          message: operation.destinationPath,
        });

        try {
          await target.deploy(operation, token);
          succeededCount += 1;
          const bucketKey = operation.folderUriString || '';
          if (!deployedByFolder.has(bucketKey)) {
            deployedByFolder.set(bucketKey, []);
          }
          deployedByFolder.get(bucketKey).push({
            destinationPath: operation.destinationPath,
            sourceFilePath: operation.sourceFilePath,
          });
          logger.info(
            `Deployed ${operation.sourcePath} -> ${operation.destinationPath} (pattern: "${operation.pattern}")`
          );
        } catch (err) {
          if (err && err.code === 'ECANCELLED') {
            cancelled = true;
            break;
          }
          logger.error(
            `Failed to deploy ${operation.sourcePath} -> ${operation.destinationPath}.`,
            err
          );
          failures.push({ operation, error: err });
        }
      }
    }
  );

  if (deployedByFolder.size > 0 && deployedFilesState) {
    for (const [folderUriString, deployedPaths] of deployedByFolder.entries()) {
      await deployedFilesState.addDeployedPaths(folderUriString, deployedPaths);
    }
    if (typeof uiHandlers.refreshView === 'function') {
      uiHandlers.refreshView();
    }
  }

  if (cancelled) {
    logger.info(`Deployment cancelled after ${succeededCount} file copy operation(s).`);
    await vscode.window.showWarningMessage(
      `ABL Dev Tools: Deployment cancelled (${succeededCount} copied before cancellation).`
    );
    return;
  }

  if (failures.length > 0) {
    const message = `ABL Dev Tools: Deployed ${succeededCount} target(s), but ${failures.length} failed.`;
    await showActionableError(message, logger);
    return;
  }

  const summary =
    deployedFileNames.size === 1
      ? `ABL Dev Tools: Deployed ${[...deployedFileNames][0]} to ${succeededCount} target(s).`
      : `ABL Dev Tools: Deployed ${deployedFileNames.size} file(s) across ${succeededCount} target(s).`;
  await vscode.window.showInformationMessage(summary);
}

module.exports = Object.freeze({
  deployChanges,
  undeployChanges,
  undeployPaths,
});
