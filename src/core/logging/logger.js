'use strict';

const vscode = require('vscode');
const { OUTPUT_CHANNEL_NAME } = require('../../constants');

const SECRET_PATTERNS = [
  /(password|passwd|pwd|secret|token|apikey|api_key|authorization)\s*([:=])\s*([^\s,;'"`]+)/gi,
  /(bearer\s+)([^\s,;'"`]+)/gi,
];

/**
 * Redacts common credential/token patterns from log text before writing to output.
 *
 * @param {string} text
 * @returns {string}
 */
function redactSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return '';
  }

  let sanitized = text;
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, (match, prefix, sep) => {
      if (sep === ':' || sep === '=') {
        return `${prefix}${sep}[REDACTED]`;
      }
      return `${prefix}[REDACTED]`;
    });
  }

  return sanitized;
}

/**
 * Formats an error or arbitrary value safely for diagnostic logging.
 *
 * @param {unknown} detail
 * @returns {string}
 */
function formatDetail(detail) {
  if (detail instanceof Error) {
    return redactSecrets(detail.stack || detail.message);
  }
  if (typeof detail === 'string') {
    return redactSecrets(detail);
  }
  if (detail === undefined || detail === null) {
    return '';
  }
  try {
    return redactSecrets(JSON.stringify(detail));
  } catch {
    return redactSecrets(String(detail));
  }
}

/**
 * Removes or truncates persisted `.log` files under the extension's log directory
 * so `LogOutputChannel` starts clean across VS Code startups and window reloads.
 *
 * @param {object} [logUri]
 * @returns {Promise<string[]>} Non-fatal diagnostic warnings encountered during cleanup.
 */
async function clearPersistedLogFiles(logUri) {
  const warnings = [];
  if (!logUri) {
    return warnings;
  }

  let entries;
  try {
    entries = await vscode.workspace.fs.readDirectory(logUri);
  } catch (err) {
    if (err && (err.code === 'FileNotFound' || err.code === 'ENOENT')) {
      return warnings;
    }
    warnings.push(`Unable to read extension log directory: ${formatDetail(err)}`);
    return warnings;
  }

  const emptyContent = new Uint8Array();
  for (const [name, fileType] of entries) {
    if (fileType !== vscode.FileType.File || !/\.log$/i.test(name)) {
      continue;
    }

    const fileUri = vscode.Uri.joinPath(logUri, name);
    try {
      await vscode.workspace.fs.delete(fileUri, { useTrash: false });
    } catch (deleteErr) {
      try {
        await vscode.workspace.fs.writeFile(fileUri, emptyContent);
      } catch (truncateErr) {
        warnings.push(
          `Unable to clear persisted log file "${name}" (delete: ${formatDetail(deleteErr)}; truncate: ${formatDetail(truncateErr)})`
        );
      }
    }
  }

  return warnings;
}

/**
 * Creates a structured logger backed by VS Code's LogOutputChannel.
 * Clears persisted log files under `logUri` before channel creation so each VS Code
 * startup or window reload starts with a clean output channel.
 *
 * @param {object} [logUri]
 * @returns {Promise<object>}
 */
async function createLogger(logUri) {
  const cleanupWarnings = await clearPersistedLogFiles(logUri);

  const channel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
  channel.clear();

  function buildMessage(message, detail) {
    const safeMessage = redactSecrets(String(message));
    if (detail === undefined) {
      return safeMessage;
    }
    const safeDetail = formatDetail(detail);
    return safeDetail ? `${safeMessage} | ${safeDetail}` : safeMessage;
  }

  const logger = Object.freeze({
    trace(message, detail) {
      channel.trace(buildMessage(message, detail));
    },
    debug(message, detail) {
      channel.debug(buildMessage(message, detail));
    },
    info(message, detail) {
      channel.info(buildMessage(message, detail));
    },
    warn(message, detail) {
      channel.warn(buildMessage(message, detail));
    },
    error(message, detail) {
      channel.error(buildMessage(message, detail));
    },
    clear() {
      channel.clear();
    },
    show(preserveFocus = true) {
      channel.show(preserveFocus);
    },
    dispose() {
      channel.dispose();
    },
  });

  for (const warning of cleanupWarnings) {
    logger.debug(warning);
  }

  return logger;
}

module.exports = Object.freeze({
  createLogger,
  redactSecrets,
});
