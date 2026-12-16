'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const RIVERSIDE_CONFIG_SECTION = 'abl';

/**
 * Resolves the OpenEdge `DLC` directory path following the required precedence:
 * 1. Default runtime from Riverside Software's OpenEdge ABL extension configuration
 *    (`abl.configuration.defaultRuntime` matched in `abl.configuration.runtimes`,
 *    or an entry marked `default: true`).
 * 2. Fallback to the OS `DLC` environment variable (`process.env.DLC`).
 *
 * @param {{ debug: Function, info: Function }} logger
 * @returns {{ dlcPath: string, source: string, runtimeName: string } | null}
 */
function resolveDlcPath(logger) {
  const ablConfig = vscode.workspace.getConfiguration(RIVERSIDE_CONFIG_SECTION);
  const runtimes = ablConfig.get('configuration.runtimes');
  const defaultRuntimeName = ablConfig.get('configuration.defaultRuntime');

  if (Array.isArray(runtimes) && runtimes.length > 0) {
    let matchedRuntime = null;

    if (typeof defaultRuntimeName === 'string' && defaultRuntimeName.trim().length > 0) {
      const targetName = defaultRuntimeName.trim();
      matchedRuntime =
        runtimes.find(
          (rt) =>
            rt &&
            typeof rt === 'object' &&
            typeof rt.name === 'string' &&
            rt.name.trim() === targetName
        ) ||
        runtimes.find(
          (rt) =>
            rt &&
            typeof rt === 'object' &&
            typeof rt.name === 'string' &&
            rt.name.trim().toLowerCase() === targetName.toLowerCase()
        ) ||
        null;
    }

    if (!matchedRuntime) {
      matchedRuntime =
        runtimes.find((rt) => rt && typeof rt === 'object' && rt.default === true) || null;
    }

    if (
      matchedRuntime &&
      typeof matchedRuntime.path === 'string' &&
      matchedRuntime.path.trim().length > 0
    ) {
      const dlcPath = path.normalize(matchedRuntime.path.trim());
      const runtimeName = typeof matchedRuntime.name === 'string' ? matchedRuntime.name.trim() : '';
      logger.debug(
        `Resolved DLC from Riverside default runtime (${runtimeName || 'default'}): ${dlcPath}`
      );
      return {
        dlcPath,
        source: 'riverside-default-runtime',
        runtimeName,
      };
    }
  }

  if (typeof process.env.DLC === 'string' && process.env.DLC.trim().length > 0) {
    const dlcPath = path.normalize(process.env.DLC.trim());
    logger.debug(`Resolved DLC from OS environment variable DLC: ${dlcPath}`);
    return {
      dlcPath,
      source: 'env-dlc',
      runtimeName: '',
    };
  }

  return null;
}

/**
 * Resolves and asynchronously verifies the OpenEdge GUI client executable inside `dlcPath`
 * (`prowin.exe` with fallback to `prowin32.exe` on Windows; `_progres` on non-Windows).
 *
 * @param {string} dlcPath
 * @returns {Promise<{ executablePath: string, exists: boolean }>}
 */
async function resolveProgressExecutable(dlcPath) {
  const candidates = process.platform === 'win32' ? ['prowin.exe', 'prowin32.exe'] : ['_progres'];

  for (const binaryName of candidates) {
    const executablePath = path.join(dlcPath, 'bin', binaryName);
    try {
      await fs.promises.access(executablePath, fs.constants.F_OK);
      return { executablePath, exists: true };
    } catch {
      // Try next candidate executable.
    }
  }

  return {
    executablePath: path.join(dlcPath, 'bin', candidates[0]),
    exists: false,
  };
}

module.exports = Object.freeze({
  resolveDlcPath,
  resolveProgressExecutable,
});
