'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Creates a pluggable `DeployTarget` adapter that copies compiled `.r` files
 * asynchronously to local filesystem directories or Windows UNC network shares.
 */
function createFilesystemTarget() {
  return Object.freeze({
    name: 'filesystem',

    /**
     * Copies a single compiled `.r` file to its destination, creating missing parent
     * directories automatically and overwriting any existing file at the destination.
     *
     * @param {{ sourcePath: string, destinationPath: string }} operation
     * @param {{ isCancellationRequested?: boolean }} [cancellationToken]
     * @returns {Promise<{ sourcePath: string, destinationPath: string }>}
     */
    async deploy(operation, cancellationToken) {
      if (cancellationToken && cancellationToken.isCancellationRequested) {
        const err = new Error('Deployment cancelled.');
        err.code = 'ECANCELLED';
        throw err;
      }

      const { sourcePath, destinationPath } = operation;
      const destinationDir = path.dirname(destinationPath);

      await fs.promises.mkdir(destinationDir, { recursive: true });

      if (cancellationToken && cancellationToken.isCancellationRequested) {
        const err = new Error('Deployment cancelled.');
        err.code = 'ECANCELLED';
        throw err;
      }

      await fs.promises.copyFile(sourcePath, destinationPath);

      return {
        sourcePath,
        destinationPath,
      };
    },

    /**
     * Deletes a single deployed `.r` file from its target destination without removing any
     * parent directories. Skips already-missing (`ENOENT`) files cleanly.
     *
     * @param {{ destinationPath: string }} operation
     * @param {{ isCancellationRequested?: boolean }} [cancellationToken]
     * @returns {Promise<{ destinationPath: string, status: 'deleted' | 'missing' }>}
     */
    async undeploy(operation, cancellationToken) {
      if (cancellationToken && cancellationToken.isCancellationRequested) {
        const err = new Error('Undeployment cancelled.');
        err.code = 'ECANCELLED';
        throw err;
      }

      const { destinationPath } = operation;

      try {
        await fs.promises.unlink(destinationPath);
        return {
          destinationPath,
          status: 'deleted',
        };
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return {
            destinationPath,
            status: 'missing',
          };
        }
        throw err;
      }
    },
  });
}

module.exports = Object.freeze({
  createFilesystemTarget,
});
