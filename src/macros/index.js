'use strict';

const vscode = require('vscode');
const { createMacroService } = require('./macroService');
const { registerMacroExpander } = require('./ui/macroExpander');

const OPENEDGE_PROJECT_GLOB = '**/openedge-project.json';

/**
 * Registers the OpenEdge Dev Studio Macros service, Space-bar expander, and workspace
 * listeners for dynamic `oeversion` reloads.
 *
 * @param {object} context
 * @param {{ logger: object }} services
 */
function registerMacros(context, services) {
  const { logger } = services;
  const macroService = createMacroService(context, services);
  const expanderDisposable = registerMacroExpander(macroService, logger);

  const triggerReload = () => {
    void macroService.reload().catch((err) => {
      logger.error('Failed to reload OpenEdge Dev Studio macros.', err);
    });
  };

  const projectWatcher = vscode.workspace.createFileSystemWatcher(OPENEDGE_PROJECT_GLOB);
  const onProjectCreate = projectWatcher.onDidCreate(triggerReload);
  const onProjectChange = projectWatcher.onDidChange(triggerReload);
  const onProjectDelete = projectWatcher.onDidDelete(triggerReload);
  const onFoldersChange = vscode.workspace.onDidChangeWorkspaceFolders(triggerReload);
  const onAblConfigChange = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('abl.configuration')) {
      triggerReload();
    }
  });

  context.subscriptions.push(
    expanderDisposable,
    projectWatcher,
    onProjectCreate,
    onProjectChange,
    onProjectDelete,
    onFoldersChange,
    onAblConfigChange
  );

  // Kick off async catalog loading without blocking activate().
  triggerReload();
  logger.debug('OpenEdge Dev Studio Macros module registered.');
}

module.exports = Object.freeze({
  registerMacros,
});
