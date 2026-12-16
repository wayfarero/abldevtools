'use strict';

const vscode = require('vscode');

/**
 * Creates a Workspace Trust guard for operations that execute external binaries,
 * scripts, macros, or server deployments.
 *
 * @param {{ warn: Function }} logger
 */
function createTrustGuard(logger) {
  return Object.freeze({
    /**
     * Returns whether the current workspace is trusted.
     *
     * @returns {boolean}
     */
    isTrusted() {
      return vscode.workspace.isTrusted === true;
    },

    /**
     * Checks workspace trust before executing a privileged operation.
     * Displays an actionable warning if the workspace is untrusted.
     *
     * @param {string} operationName
     * @returns {boolean}
     */
    requireTrustedWorkspace(operationName) {
      if (vscode.workspace.isTrusted === true) {
        return true;
      }

      const label =
        typeof operationName === 'string' && operationName.trim().length > 0
          ? operationName.trim()
          : 'This operation';

      logger.warn(`Blocked "${label}" because the current workspace is untrusted.`);
      vscode.window.showWarningMessage(
        `ABL Dev Tools: ${label} requires a trusted workspace. Trust this workspace to continue.`
      );
      return false;
    },

    /**
     * Subscribes to Workspace Trust grant events.
     *
     * @param {Function} listener
     * @returns {vscode.Disposable}
     */
    onDidGrantTrust(listener) {
      return vscode.workspace.onDidGrantWorkspaceTrust(listener);
    },
  });
}

module.exports = Object.freeze({
  createTrustGuard,
});
