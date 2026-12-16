'use strict';

const { createCoreServices } = require('./core');
const { registerSchemaView } = require('./schemaView');
const { registerMacros } = require('./macros');
const { registerDeploy } = require('./deploy');
const { registerIndexMarkup } = require('./indexMarkup');
const { registerIntegrations } = require('./integrations');

/**
 * Extension entry point invoked lazily by VS Code.
 *
 * @param {object} context
 * @returns {Promise<void>}
 */
async function activate(context) {
  const services = await createCoreServices(context);

  registerSchemaView(context, services);
  registerMacros(context, services);
  registerDeploy(context, services);
  registerIndexMarkup(context, services);
  registerIntegrations(context, services);

  services.logger.info('ABL Dev Tools activated.');
}

/**
 * Extension shutdown hook.
 */
function deactivate() {
  // All extension resources are disposed via context.subscriptions.
}

module.exports = {
  activate,
  deactivate,
};
