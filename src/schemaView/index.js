'use strict';

const vscode = require('vscode');
const { COMMANDS, CONTEXT_KEYS } = require('../constants');
const { openSchemaView } = require('./schemaViewService');

const OPENEDGE_PROJECT_GLOB = '**/openedge-project.json';
const WORKSPACE_EXCLUDE_GLOB = '**/node_modules/**';

/**
 * Updates the `ablDevTools.hasOpenEdgeProject` context key used by editor context menus.
 *
 * @param {{ debug: Function, warn: Function }} logger
 */
async function refreshOpenEdgeProjectContext(logger) {
  try {
    const matches = await vscode.workspace.findFiles(
      OPENEDGE_PROJECT_GLOB,
      WORKSPACE_EXCLUDE_GLOB,
      1
    );
    const hasProject = matches.length > 0;
    await vscode.commands.executeCommand(
      'setContext',
      CONTEXT_KEYS.HAS_OPENEDGE_PROJECT,
      hasProject
    );
    logger.debug(`Updated ${CONTEXT_KEYS.HAS_OPENEDGE_PROJECT} = ${hasProject}`);
  } catch (err) {
    logger.warn(`Failed to evaluate ${CONTEXT_KEYS.HAS_OPENEDGE_PROJECT} context.`, err);
  }
}

/**
 * Registers the Schema View command and workspace OpenEdge project context tracking.
 *
 * @param {object} context
 * @param {{ logger: object, trustGuard: object }} services
 */
function registerSchemaView(context, services) {
  const { logger } = services;

  const openCommand = vscode.commands.registerCommand(COMMANDS.OPEN_SCHEMA_VIEW, async () => {
    try {
      await openSchemaView(context, services);
    } catch (err) {
      logger.error('Unexpected error while launching Schema View.', err);
      const selection = await vscode.window.showErrorMessage(
        'ABL Dev Tools: Unexpected error while launching Schema View.',
        'Show Output'
      );
      if (selection === 'Show Output') {
        logger.show(false);
      }
    }
  });

  const projectWatcher = vscode.workspace.createFileSystemWatcher(OPENEDGE_PROJECT_GLOB);
  const triggerRefresh = () => {
    void refreshOpenEdgeProjectContext(logger);
  };

  const onCreate = projectWatcher.onDidCreate(triggerRefresh);
  const onDelete = projectWatcher.onDidDelete(triggerRefresh);
  const onFoldersChange = vscode.workspace.onDidChangeWorkspaceFolders(triggerRefresh);

  context.subscriptions.push(openCommand, projectWatcher, onCreate, onDelete, onFoldersChange);

  triggerRefresh();
  logger.debug('Schema View module registered.');
}

module.exports = Object.freeze({
  registerSchemaView,
});
