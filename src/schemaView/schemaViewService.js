'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { resolveDlcPath, resolveProgressExecutable } = require('../core/openedge/runtimeResolver');
const { spawnDetachedProcess } = require('../core/process/processRunner');
const {
  extractActiveProfileName,
  extractProjectConnections,
  dedupeConnectionStrings,
} = require('./domain/openEdgeProjectParser');
const { formatPfContent, redactConnectionString } = require('./domain/pfFileFormatter');

const OPENEDGE_PROJECT_GLOB = '**/openedge-project.json';
const WORKSPACE_EXCLUDE_GLOB = '**/node_modules/**';
const ABL_RELATIVE_DIR = path.join('resources', 'abl');
const START_SCRIPT_FILENAME = 'startSchemaView.p';
const SCHEMAVIEW_FILENAME = 'schemaview.w';
const DBCONN_PF_FILENAME = 'dbconn.pf';

/**
 * Shows an error notification with optional quick-recovery actions.
 *
 * @param {string} message
 * @param {{ show: Function }} logger
 * @param {boolean} [includeSettingsAction]
 */
async function showActionableError(message, logger, includeSettingsAction = false) {
  const actions = includeSettingsAction ? ['Open Settings', 'Show Output'] : ['Show Output'];
  const selection = await vscode.window.showErrorMessage(message, ...actions);

  if (selection === 'Open Settings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'abl.configuration');
  } else if (selection === 'Show Output') {
    logger.show(false);
  }
}

/**
 * Reads and parses a JSON file asynchronously, returning `null` if missing or invalid.
 *
 * @param {string} filePath
 * @returns {Promise<unknown | null>}
 */
async function readJsonFileOptional(filePath) {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Detects the active Riverside profile name for a project folder by checking
 * `<projectDir>/.vscode/profile.json` and `<projectDir>/profile.json`.
 *
 * @param {string} projectDir
 * @returns {Promise<string | null>}
 */
async function readActiveProfileName(projectDir) {
  const candidates = [
    path.join(projectDir, '.vscode', 'profile.json'),
    path.join(projectDir, 'profile.json'),
  ];

  for (const candidate of candidates) {
    const profileJson = await readJsonFileOptional(candidate);
    const activeName = extractActiveProfileName(profileJson);
    if (activeName) {
      return activeName;
    }
  }

  return null;
}

/**
 * Scans all `openedge-project.json` files in the workspace and collects deduplicated
 * OpenEdge database connection strings.
 *
 * @param {{ debug: Function, warn: Function }} logger
 * @returns {Promise<Array<string>>}
 */
async function collectWorkspaceConnections(logger) {
  const projectUris = await vscode.workspace.findFiles(
    OPENEDGE_PROJECT_GLOB,
    WORKSPACE_EXCLUDE_GLOB
  );

  projectUris.sort((a, b) => a.fsPath.localeCompare(b.fsPath));

  const allConnections = [];

  for (const projectUri of projectUris) {
    const filePath = projectUri.fsPath;
    const projectDir = path.dirname(filePath);

    let projectJson;
    try {
      const rawContent = await fs.promises.readFile(filePath, 'utf8');
      projectJson = JSON.parse(rawContent);
    } catch (err) {
      logger.warn(`Skipping unreadable or invalid openedge-project.json: ${filePath}`, err);
      continue;
    }

    const activeProfileName = await readActiveProfileName(projectDir);
    if (activeProfileName) {
      logger.debug(`Active Riverside profile "${activeProfileName}" detected for ${filePath}`);
    }

    const connections = extractProjectConnections(projectJson, {
      projectDir,
      activeProfileName,
    });
    allConnections.push(...connections);
  }

  return dedupeConnectionStrings(allConnections);
}

/**
 * Launches a new independent OpenEdge Schema View session via `startSchemaView.p`.
 * Multiple concurrent instances are supported without locking.
 *
 * @param {object} context
 * @param {{ logger: object, trustGuard: object }} services
 */
async function openSchemaView(context, services) {
  const { logger, trustGuard } = services;

  if (!trustGuard.requireTrustedWorkspace('Schema View')) {
    return;
  }

  const ablDir = path.join(context.extensionPath, ABL_RELATIVE_DIR);
  const startScriptPath = path.join(ablDir, START_SCRIPT_FILENAME);
  const schemaViewPath = path.join(ablDir, SCHEMAVIEW_FILENAME);

  for (const requiredFile of [startScriptPath, schemaViewPath]) {
    try {
      await fs.promises.access(requiredFile, fs.constants.F_OK);
    } catch {
      const message = `ABL Dev Tools: Required ABL file not found at ${requiredFile}.`;
      logger.error(message);
      await showActionableError(message, logger);
      return;
    }
  }

  const dlcInfo = resolveDlcPath(logger);
  if (!dlcInfo) {
    const message =
      'ABL Dev Tools: Could not resolve OpenEdge DLC. Configure a default runtime in the OpenEdge ABL extension settings or set the DLC environment variable.';
    logger.error(message);
    await showActionableError(message, logger, true);
    return;
  }

  const progressExec = await resolveProgressExecutable(dlcInfo.dlcPath);
  if (!progressExec.exists) {
    const message = `ABL Dev Tools: OpenEdge executable not found at ${progressExec.executablePath}. Verify your OpenEdge runtime or DLC setting.`;
    logger.error(message);
    await showActionableError(message, logger, true);
    return;
  }

  const connections = await collectWorkspaceConnections(logger);
  const baseAdeValue = `${dlcInfo.dlcPath},${ablDir}`;
  const args = ['-baseADE', baseAdeValue, '-p', startScriptPath];

  if (connections.length > 0) {
    const dbConnPfPath = path.join(context.extensionPath, DBCONN_PF_FILENAME);
    const pfContent = formatPfContent(connections);

    try {
      await fs.promises.writeFile(dbConnPfPath, pfContent, 'utf8');
    } catch (err) {
      const message = `ABL Dev Tools: Failed to write database connection file at ${dbConnPfPath}.`;
      logger.error(message, err);
      await showActionableError(message, logger);
      return;
    }

    logger.info(`Refreshed workspace database connection string(s) into ${dbConnPfPath}.`);
    logger.debug(
      'Resolved database connections',
      connections.map((entry) => redactConnectionString(entry))
    );
    args.push('-pf', dbConnPfPath);
  } else {
    logger.warn(
      'No database connection strings found in workspace openedge-project.json files; launching Schema View without -pf.'
    );
  }

  const env = {
    ...process.env,
    DLC: dlcInfo.dlcPath,
  };
  if (typeof process.env.PROPATH === 'string' && process.env.PROPATH.trim().length > 0) {
    env.PROPATH = `${ablDir}${path.delimiter}${process.env.PROPATH}`;
  }

  spawnDetachedProcess({
    executable: progressExec.executablePath,
    args,
    cwd: ablDir,
    env,
    logger,
    onFailure(reason) {
      void showActionableError(`ABL Dev Tools: ${reason}`, logger);
    },
  });
}

module.exports = Object.freeze({
  openSchemaView,
});
