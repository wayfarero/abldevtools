'use strict';

/**
 * Placeholder registration for companion extension integrations
 * (CrossWayAI, ABLUnit Runner, OpenEdge ABL LSP).
 * Runtime companion discovery and command bridges are deferred to a future milestone.
 *
 * @param {object} _context
 * @param {{ logger: { debug: Function } }} services
 */
function registerIntegrations(_context, services) {
  services.logger.debug('Companion integrations module placeholder registered.');
}

module.exports = Object.freeze({
  registerIntegrations,
});
