'use strict';

const vscode = require('vscode');
const { CONFIG_KEYS, EXTENSION_NAMESPACE } = require('../constants');
const { createXrefResolver } = require('./xrefResolver');
const { createIndexCodeLensProvider } = require('./ui/indexCodeLensProvider');

const XREF_WATCH_GLOB = '**/.builder/**/*.xref';
const INDEX_MARKUP_SECTION_KEY = `${EXTENSION_NAMESPACE}.${CONFIG_KEYS.INDEX_MARKUP_SECTION}`;
const FULL_ENABLED_SETTING_KEY = `${EXTENSION_NAMESPACE}.${CONFIG_KEYS.INDEX_MARKUP_ENABLED}`;
const ABL_DOCUMENT_SELECTOR = [
  { scheme: 'file', language: 'abl' },
  { scheme: 'file', pattern: '**/*.{p,cls,w,i}' },
];

/**
 * Checks whether a configuration change event affects any `ablDevTools.indexMarkup.*` setting
 * globally or in any open workspace folder / visible editor.
 *
 * @param {object} event
 * @returns {boolean}
 */
function affectsIndexMarkupSetting(event) {
  if (
    event.affectsConfiguration(INDEX_MARKUP_SECTION_KEY) ||
    event.affectsConfiguration(EXTENSION_NAMESPACE)
  ) {
    return true;
  }

  for (const editor of vscode.window.visibleTextEditors || []) {
    if (event.affectsConfiguration(INDEX_MARKUP_SECTION_KEY, editor.document.uri)) {
      return true;
    }
  }

  for (const folder of vscode.workspace.workspaceFolders || []) {
    if (event.affectsConfiguration(INDEX_MARKUP_SECTION_KEY, folder.uri)) {
      return true;
    }
  }

  return false;
}

/**
 * Registers the ABL Index Markup CodeLens provider, `.builder/*.xref` file watcher,
 * and configuration/editor listeners (controlled via `ablDevTools.indexMarkup.enabled`).
 *
 * @param {object} context
 * @param {{ logger: object, config: object }} services
 */
function registerIndexMarkup(context, services) {
  const { logger } = services;
  const xrefResolver = createXrefResolver(logger);
  const codeLensController = createIndexCodeLensProvider(xrefResolver, services);

  const providerRegistration = vscode.languages.registerCodeLensProvider(
    ABL_DOCUMENT_SELECTOR,
    codeLensController.provider
  );

  const xrefWatcher = vscode.workspace.createFileSystemWatcher(XREF_WATCH_GLOB);
  const handleXrefEvent = (uri) => {
    xrefResolver.invalidate(uri ? uri.fsPath : undefined);
    codeLensController.refresh();
  };

  const onXrefCreate = xrefWatcher.onDidCreate(handleXrefEvent);
  const onXrefChange = xrefWatcher.onDidChange(handleXrefEvent);
  const onXrefDelete = xrefWatcher.onDidDelete(handleXrefEvent);

  const onConfigChange = vscode.workspace.onDidChangeConfiguration((event) => {
    if (affectsIndexMarkupSetting(event)) {
      if (event.affectsConfiguration(FULL_ENABLED_SETTING_KEY)) {
        const enabled =
          vscode.workspace
            .getConfiguration(EXTENSION_NAMESPACE)
            .get(CONFIG_KEYS.INDEX_MARKUP_ENABLED, true) === true;
        logger.info(`ABL Index Markup ${enabled ? 'enabled' : 'disabled'}.`);
      } else {
        logger.debug('ABL Index Markup filter settings changed; refreshing CodeLens.');
      }
      codeLensController.refresh();
    }
  });

  const onActiveEditorChange = vscode.window.onDidChangeActiveTextEditor(() => {
    codeLensController.refresh();
  });

  const onVisibleEditorsChange = vscode.window.onDidChangeVisibleTextEditors(() => {
    codeLensController.refresh();
  });

  const onDocumentSave = vscode.workspace.onDidSaveTextDocument(() => {
    codeLensController.refresh();
  });

  const onFoldersChange = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    xrefResolver.clearCache();
    codeLensController.refresh();
  });

  context.subscriptions.push(
    codeLensController,
    providerRegistration,
    xrefWatcher,
    onXrefCreate,
    onXrefChange,
    onXrefDelete,
    onConfigChange,
    onActiveEditorChange,
    onVisibleEditorsChange,
    onDocumentSave,
    onFoldersChange
  );

  logger.debug('ABL Index Markup module registered.');
}

module.exports = Object.freeze({
  registerIndexMarkup,
});
