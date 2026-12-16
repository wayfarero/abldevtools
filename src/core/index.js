'use strict';

const { createLogger } = require('./logging/logger');
const { createConfigService } = require('./config/configService');
const { createTrustGuard } = require('./trust/trustGuard');

/**
 * Bootstraps shared core services and registers their disposables with the extension context.
 *
 * @param {object} context
 * @returns {Promise<object>}
 */
async function createCoreServices(context) {
  const logger = await createLogger(context.logUri);
  const config = createConfigService(logger);
  const trustGuard = createTrustGuard(logger);

  context.subscriptions.push(logger, config);

  return Object.freeze({
    logger,
    config,
    trustGuard,
  });
}

module.exports = Object.freeze({
  createCoreServices,
});
