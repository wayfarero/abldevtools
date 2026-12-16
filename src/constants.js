'use strict';

const EXTENSION_NAMESPACE = 'ablDevTools';
const OUTPUT_CHANNEL_NAME = 'ABL Dev Tools';

const VIEWS = Object.freeze({
  DEPLOY_MAPPINGS: 'ablDevTools.deployMappings',
});

const COMMANDS = Object.freeze({
  OPEN_SCHEMA_VIEW: 'ablDevTools.schemaView.open',
  DEPLOY_CHANGES: 'ablDevTools.deploy.deployChanges',
  UNDEPLOY_CHANGES: 'ablDevTools.deploy.undeployChanges',
});

const STATE_KEYS = Object.freeze({
  DEPLOYED_FILES: 'ablDevTools.deploy.deployedFiles',
});

const CONFIG_KEYS = Object.freeze({
  DEPLOY_MAPPINGS: 'deploy.mappings',
  INDEX_MARKUP_SECTION: 'indexMarkup',
  INDEX_MARKUP_ENABLED: 'indexMarkup.enabled',
  INDEX_MARKUP_FLAG_WHOLE_INDEX: 'indexMarkup.flags.wholeIndex',
  INDEX_MARKUP_FLAG_TABLE_SCAN: 'indexMarkup.flags.tableScan',
  INDEX_MARKUP_FLAG_SORT_ACCESS: 'indexMarkup.flags.sortAccess',
  INDEX_MARKUP_FLAG_TEMP_TABLE: 'indexMarkup.flags.tempTable',
  INDEX_MARKUP_STMT_FOR: 'indexMarkup.statements.for',
  INDEX_MARKUP_STMT_FIND: 'indexMarkup.statements.find',
  INDEX_MARKUP_STMT_OPEN_QUERY: 'indexMarkup.statements.openQuery',
  INDEX_MARKUP_STMT_PRESELECT: 'indexMarkup.statements.preselect',
  INDEX_MARKUP_STMT_CAN_FIND: 'indexMarkup.statements.canFind',
});

const CONTEXT_KEYS = Object.freeze({
  HAS_OPENEDGE_PROJECT: 'ablDevTools.hasOpenEdgeProject',
  DEPLOYED_SOURCE_PATHS: 'ablDevTools.deployedSourcePaths',
});

const BUNDLED_EXTENSIONS = Object.freeze({
  OPENEDGE_ABL_LSP: 'riversidesoftware.openedge-abl-lsp',
  CROSSWAY_AI: 'wayfare.crosswayai',
  ABLUNIT_RUNNER: 'wayfare.ablunitrunner',
});

module.exports = Object.freeze({
  EXTENSION_NAMESPACE,
  OUTPUT_CHANNEL_NAME,
  VIEWS,
  COMMANDS,
  STATE_KEYS,
  CONFIG_KEYS,
  CONTEXT_KEYS,
  BUNDLED_EXTENSIONS,
});
