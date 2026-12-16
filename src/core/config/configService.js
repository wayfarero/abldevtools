'use strict';

const vscode = require('vscode');
const { EXTENSION_NAMESPACE } = require('../../constants');

/**
 * Creates a multi-root aware configuration service scoped to the `ablDevTools` namespace.
 *
 * @param {{ debug: Function }} logger
 */
function createConfigService(logger) {
  const listeners = new Set();

  const changeSubscription = vscode.workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration(EXTENSION_NAMESPACE)) {
      return;
    }

    logger.debug('ABL Dev Tools configuration changed.');
    for (const listener of listeners) {
      listener(event);
    }
  });

  return Object.freeze({
    /**
     * Reads a configuration setting under `ablDevTools.*` for an optional workspace scope.
     *
     * @param {string} key
     * @param {unknown} defaultValue
     * @param {vscode.ConfigurationScope} [scope]
     */
    get(key, defaultValue, scope) {
      const config = vscode.workspace.getConfiguration(EXTENSION_NAMESPACE, scope);
      return config.get(key, defaultValue);
    },

    /**
     * Subscribes to changes affecting `ablDevTools.*` settings.
     *
     * @param {Function} listener
     * @returns {{ dispose: Function }}
     */
    onDidChange(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('Configuration change listener must be a function.');
      }

      listeners.add(listener);
      return {
        dispose() {
          listeners.delete(listener);
        },
      };
    },

    dispose() {
      listeners.clear();
      changeSubscription.dispose();
    },
  });
}

module.exports = Object.freeze({
  createConfigService,
});
