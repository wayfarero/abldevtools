'use strict';

const vscode = require('vscode');
const { COMMANDS, CONTEXT_KEYS, VIEWS } = require('../constants');
const { buildResourcePathContextValues } = require('./domain/deployedFilesStore');
const { createDeployedFilesState } = require('./deployedFilesState');
const { deployChanges, undeployChanges, undeployPaths } = require('./deployService');
const { createDeployMappingsWebview } = require('./ui/deployMappingsWebview');

/**
 * Wraps an async command handler so unexpected errors are logged and surfaced cleanly.
 *
 * @param {string} label
 * @param {Function} handler
 * @param {{ error: Function, show: Function }} logger
 * @returns {Function}
 */
function withErrorHandling(label, handler, logger) {
  return async (...args) => {
    try {
      await handler(...args);
    } catch (err) {
      logger.error(`Unexpected error while executing ${label}.`, err);
      const selection = await vscode.window.showErrorMessage(
        `ABL Dev Tools: Unexpected error while executing ${label}.`,
        'Show Output'
      );
      if (selection === 'Show Output') {
        logger.show(false);
      }
    }
  };
}

/**
 * Registers the Dev Server Deploy & Undeploy commands, Explorer `Deploy Mappings`
 * WebviewView (with tracked Deployed Files list), and configuration reactivity listeners.
 *
 * @param {object} context
 * @param {{ logger: object, config: object, trustGuard: object }} services
 */
function registerDeploy(context, services) {
  const { logger, config } = services;
  const deployedFilesState = createDeployedFilesState(context.workspaceState);
  const deployServices = Object.freeze({
    ...services,
    deployedFilesState,
  });

  function syncDeployedContext() {
    const trackedSources = deployedFilesState.getAllTrackedSourcePaths();
    const contextValues = buildResourcePathContextValues(trackedSources);
    void Promise.resolve(
      vscode.commands.executeCommand(
        'setContext',
        CONTEXT_KEYS.DEPLOYED_SOURCE_PATHS,
        contextValues
      )
    ).catch((err) => {
      logger.warn('Failed to update deployed source paths context key.', err);
    });
  }

  let mappingsWebview = null;
  function refreshViewAndContext() {
    syncDeployedContext();
    if (mappingsWebview) {
      mappingsWebview.refresh();
    }
  }

  mappingsWebview = createDeployMappingsWebview(deployServices, {
    onUndeployPaths: (paths, folderUriString) =>
      undeployPaths(paths, deployServices, {
        folderUriString,
        refreshView: refreshViewAndContext,
      }),
  });
  const webviewProviderRegistration = vscode.window.registerWebviewViewProvider(
    VIEWS.DEPLOY_MAPPINGS,
    mappingsWebview.provider
  );

  const deployCommand = vscode.commands.registerCommand(
    COMMANDS.DEPLOY_CHANGES,
    withErrorHandling(
      'Deploy changes',
      (resourceUri, selectedUris) =>
        deployChanges(resourceUri, selectedUris, deployServices, {
          revealForNewMapping: mappingsWebview.revealForNewMapping,
          refreshView: refreshViewAndContext,
        }),
      logger
    )
  );

  const undeployCommand = vscode.commands.registerCommand(
    COMMANDS.UNDEPLOY_CHANGES,
    withErrorHandling(
      'Undeploy changes',
      (resourceUri, selectedUris) =>
        undeployChanges(resourceUri, selectedUris, deployServices, {
          revealForNewMapping: mappingsWebview.revealForNewMapping,
          refreshView: refreshViewAndContext,
        }),
      logger
    )
  );

  const configSubscription = config.onDidChange(() => {
    mappingsWebview.refresh();
  });

  const foldersSubscription = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    refreshViewAndContext();
  });

  syncDeployedContext();

  context.subscriptions.push(
    mappingsWebview,
    webviewProviderRegistration,
    deployCommand,
    undeployCommand,
    configSubscription,
    foldersSubscription
  );

  logger.debug('Dev Server Deploy module registered.');
}

module.exports = Object.freeze({
  registerDeploy,
});
