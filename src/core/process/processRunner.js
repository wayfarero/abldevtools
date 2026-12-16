'use strict';

const { spawn } = require('child_process');

const MAX_STDERR_BYTES = 16 * 1024;

/**
 * Formats a single command token as it would be typed in a Windows `cmd` terminal.
 *
 * @param {string} value
 * @returns {string}
 */
function formatCmdToken(value) {
  const str = String(value);
  if (str.length === 0) {
    return '""';
  }
  if (/[\s,"&|<>^()%]/.test(str)) {
    return `"${str.replace(/"/g, '\\"')}"`;
  }
  return str;
}

/**
 * Formats an executable and argument array into a copy-pasteable `cmd` command line.
 *
 * @param {string} executable
 * @param {Array<string>} args
 * @returns {string}
 */
function formatCommandLine(executable, args) {
  const parts = [formatCmdToken(executable)];
  if (Array.isArray(args)) {
    for (const arg of args) {
      parts.push(formatCmdToken(arg));
    }
  }
  return parts.join(' ');
}

/**
 * Spawns an independent detached child process using an explicit argument array
 * (never shell interpolation). Multiple concurrent instances are supported freely.
 *
 * @param {{
 *   executable: string,
 *   args: Array<string>,
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   logger: { info: Function, warn: Function, error: Function, debug: Function },
 *   onFailure?: (message: string) => void
 * }} options
 * @returns {{ pid: number | undefined }}
 */
function spawnDetachedProcess(options) {
  const { executable, args, cwd, env, logger, onFailure } = options;

  const child = spawn(executable, args, {
    cwd,
    env,
    detached: true,
    windowsHide: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const pidTag = `[pid:${child.pid ?? 'unknown'}]`;
  logger.info(`${pidTag} Spawned process: ${formatCommandLine(executable, args)}`);

  let stderrBuffer = '';

  if (child.stderr) {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      if (stderrBuffer.length < MAX_STDERR_BYTES) {
        stderrBuffer += chunk.slice(0, MAX_STDERR_BYTES - stderrBuffer.length);
      }
    });
    if (typeof child.stderr.unref === 'function') {
      child.stderr.unref();
    }
  }

  if (child.stdout) {
    child.stdout.resume();
    if (typeof child.stdout.unref === 'function') {
      child.stdout.unref();
    }
  }

  child.on('error', (err) => {
    logger.error(`${pidTag} Process failed to start.`, err);
    if (typeof onFailure === 'function') {
      onFailure(`Failed to start process: ${err.message}`);
    }
  });

  child.on('exit', (code, signal) => {
    const trimmedStderr = stderrBuffer.trim();
    if (trimmedStderr.length > 0) {
      logger.warn(`${pidTag} Process stderr output`, trimmedStderr);
    }

    if (typeof code === 'number' && code !== 0) {
      logger.error(`${pidTag} Process exited with code ${code}.`);
      if (typeof onFailure === 'function') {
        onFailure(`Schema View process exited with code ${code}.`);
      }
      return;
    }

    if (signal) {
      logger.info(`${pidTag} Process terminated by signal ${signal}.`);
      return;
    }

    logger.debug(`${pidTag} Process exited normally.`);
  });

  child.unref();

  return { pid: child.pid };
}

module.exports = Object.freeze({
  spawnDetachedProcess,
});
