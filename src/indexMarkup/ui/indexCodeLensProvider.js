'use strict';

const vscode = require('vscode');
const { CONFIG_KEYS, EXTENSION_NAMESPACE } = require('../../constants');
const {
  groupEntriesByLine,
  filterIndexEntries,
  formatLineIndexMarkup,
} = require('../domain/indexLensFormatter');
const { anchorEntriesToDocument } = require('../domain/statementAnchor');

/**
 * Reads all ABL Index Markup enablement, flag, and statement-type filter settings.
 *
 * @returns {{
 *   enabled: boolean,
 *   flags: { wholeIndex: boolean, tableScan: boolean, sortAccess: boolean, tempTable: boolean },
 *   statements: { for: boolean, find: boolean, openQuery: boolean, preselect: boolean, canFind: boolean },
 * }}
 */
function readIndexMarkupOptions() {
  const wsConfig = vscode.workspace.getConfiguration(EXTENSION_NAMESPACE);
  return {
    enabled: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_ENABLED, true) === true,
    flags: {
      wholeIndex: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_FLAG_WHOLE_INDEX, true) === true,
      tableScan: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_FLAG_TABLE_SCAN, true) === true,
      sortAccess: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_FLAG_SORT_ACCESS, true) === true,
      tempTable: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_FLAG_TEMP_TABLE, true) === true,
    },
    statements: {
      for: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_STMT_FOR, true) === true,
      find: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_STMT_FIND, true) === true,
      openQuery: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_STMT_OPEN_QUERY, true) === true,
      preselect: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_STMT_PRESELECT, true) === true,
      canFind: wsConfig.get(CONFIG_KEYS.INDEX_MARKUP_STMT_CAN_FIND, true) === true,
    },
  };
}

/**
 * Creates a `vscode.CodeLensProvider` that displays OpenEdge index usage markup
 * lines directly above ABL query statements based on `.builder/*.xref` files.
 *
 * @param {{ getIndexEntriesForDocument: Function }} xrefResolver
 * @param {{ logger: object, config: object }} services
 */
function createIndexCodeLensProvider(xrefResolver, services) {
  const { logger } = services;
  const onDidChangeEmitter = new vscode.EventEmitter();

  function refresh() {
    onDidChangeEmitter.fire();
  }

  const provider = {
    onDidChangeCodeLenses: onDidChangeEmitter.event,

    async provideCodeLenses(document, token) {
      if (!document || token.isCancellationRequested) {
        return [];
      }

      const options = readIndexMarkupOptions();
      if (!options.enabled) {
        logger.debug(`Index Markup disabled for ${document.fileName}; returning 0 CodeLenses.`);
        return [];
      }

      try {
        const resolved = await xrefResolver.getIndexEntriesForDocument(document, token);
        if (!resolved || token.isCancellationRequested || resolved.entries.length === 0) {
          return [];
        }

        const groupedByXrefLine = groupEntriesByLine(resolved.entries);
        const anchoredByEditorLine = anchorEntriesToDocument(document.getText(), groupedByXrefLine);
        const lenses = [];

        for (const [lineIndex, lineEntries] of anchoredByEditorLine.entries()) {
          if (lineIndex < 0 || lineIndex >= document.lineCount) {
            continue;
          }

          const filteredEntries = filterIndexEntries(lineEntries, options);
          if (filteredEntries.length === 0) {
            continue;
          }

          const formatted = formatLineIndexMarkup(filteredEntries);
          if (!formatted) {
            continue;
          }

          const range = new vscode.Range(lineIndex, 0, lineIndex, 0);
          lenses.push(
            new vscode.CodeLens(range, {
              title: formatted.title,
              tooltip: formatted.tooltip,
              command: '',
            })
          );
        }

        return lenses;
      } catch (err) {
        logger.warn(`Failed to build index markup for ${document.fileName}.`, err);
        return [];
      }
    },
  };

  return Object.freeze({
    provider,
    refresh,
    dispose() {
      onDidChangeEmitter.dispose();
    },
  });
}

module.exports = Object.freeze({
  createIndexCodeLensProvider,
});
