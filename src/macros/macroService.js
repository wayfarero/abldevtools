'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const {
  extractActiveProfileName,
  resolveProfileProperty,
} = require('../core/openedge/profileResolver');
const {
  parseOeVersion,
  pickHighestVersion,
  selectBundledMacroVersion,
} = require('./domain/versionSelector');
const { parsePdsoeTemplatesXml } = require('./domain/pdsoeXmlParser');

const OPENEDGE_PROJECT_GLOB = '**/openedge-project.json';
const WORKSPACE_EXCLUDE_GLOB = '**/node_modules/**';
const MACROS_RELATIVE_DIR = path.join('resources', 'macros');

/**
 * Reads and parses a JSON file asynchronously, returning `null` if missing or invalid.
 *
 * @param {string} filePath
 * @returns {Promise<unknown | null>}
 */
async function readJsonOptional(filePath) {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Reads the active Riverside profile name for a project directory if present.
 *
 * @param {string} projectDir
 * @returns {Promise<string | null>}
 */
async function readActiveProfileName(projectDir) {
  const candidates = [
    path.join(projectDir, '.vscode', 'profile.json'),
    path.join(projectDir, 'profile.json'),
  ];

  for (const candidate of candidates) {
    const profileJson = await readJsonOptional(candidate);
    const activeName = extractActiveProfileName(profileJson);
    if (activeName) {
      return activeName;
    }
  }

  return null;
}

/**
 * Scans all `openedge-project.json` files in the workspace and extracts their
 * effective `oeversion` strings (honoring active Riverside profiles when present).
 *
 * @param {{ debug: Function, warn: Function }} logger
 * @returns {Promise<Array<string>>}
 */
async function collectWorkspaceOeVersions(logger) {
  const projectUris = await vscode.workspace.findFiles(
    OPENEDGE_PROJECT_GLOB,
    WORKSPACE_EXCLUDE_GLOB
  );
  projectUris.sort((a, b) => a.fsPath.localeCompare(b.fsPath));

  const versions = [];

  for (const projectUri of projectUris) {
    const filePath = projectUri.fsPath;
    const projectDir = path.dirname(filePath);

    let projectJson;
    try {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      projectJson = JSON.parse(raw);
    } catch (err) {
      logger.warn(
        `Skipping unreadable openedge-project.json while reading oeversion: ${filePath}`,
        err
      );
      continue;
    }

    const activeProfileName = await readActiveProfileName(projectDir);
    const oeVersion = resolveProfileProperty(
      projectJson,
      activeProfileName,
      'oeversion',
      (candidate) => typeof candidate === 'string' && candidate.trim().length > 0
    );

    if (typeof oeVersion === 'string') {
      versions.push(oeVersion.trim());
      logger.debug(`Detected oeversion "${oeVersion.trim()}" in ${filePath}`);
    }
  }

  return versions;
}

/**
 * Resolves a fallback OpenEdge version from Riverside `abl.configuration` runtime settings
 * or `process.env.DLC` when workspace `openedge-project.json` files do not declare `oeversion`.
 *
 * @param {{ debug: Function }} logger
 * @returns {{ version: string, source: string } | null}
 */
function resolveFallbackRuntimeVersion(logger) {
  const ablConfig = vscode.workspace.getConfiguration('abl');
  const defaultRuntime = ablConfig.get('configuration.defaultRuntime');
  const runtimes = ablConfig.get('configuration.runtimes');

  if (Array.isArray(runtimes)) {
    let selectedRuntime = null;
    if (typeof defaultRuntime === 'string' && defaultRuntime.trim().length > 0) {
      selectedRuntime = runtimes.find(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          typeof entry.name === 'string' &&
          entry.name.trim() === defaultRuntime.trim()
      );
    }
    if (!selectedRuntime) {
      selectedRuntime = runtimes.find(
        (entry) => entry && typeof entry === 'object' && entry.default === true
      );
    }

    if (selectedRuntime) {
      const fromName = parseOeVersion(selectedRuntime.name);
      if (fromName) {
        logger.debug(
          `Resolved fallback oeversion "${fromName.normalized}" from Riverside runtime name.`
        );
        return { version: fromName.normalized, source: 'riverside-default-runtime' };
      }
      const fromPath = parseOeVersion(selectedRuntime.path);
      if (fromPath) {
        logger.debug(
          `Resolved fallback oeversion "${fromPath.normalized}" from Riverside runtime path.`
        );
        return { version: fromPath.normalized, source: 'riverside-default-runtime' };
      }
    }

    // If default runtime isn't set, check the highest recognizable version among configured runtimes.
    const runtimeVersions = [];
    for (const entry of runtimes) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const parsed = parseOeVersion(entry.name) || parseOeVersion(entry.path);
      if (parsed) {
        runtimeVersions.push(parsed.normalized);
      }
    }
    const highestRuntime = pickHighestVersion(runtimeVersions);
    if (highestRuntime) {
      logger.debug(
        `Resolved fallback oeversion "${highestRuntime}" from Riverside configured runtimes.`
      );
      return { version: highestRuntime, source: 'riverside-runtimes' };
    }
  }

  const fromDlc = parseOeVersion(process.env.DLC);
  if (fromDlc) {
    logger.debug(`Resolved fallback oeversion "${fromDlc.normalized}" from process.env.DLC.`);
    return { version: fromDlc.normalized, source: 'env-dlc' };
  }

  return null;
}

/**
 * Lists available bundled PDSOE XML macro catalog versions inside `<extensionPath>/resources/macros`.
 *
 * @param {string} macrosDir
 * @returns {Promise<Array<{ version: string, filePath: string }>>}
 */
async function listBundledMacroCatalogs(macrosDir) {
  let entries;
  try {
    entries = await fs.promises.readdir(macrosDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const catalogs = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.xml$/i.test(entry.name)) {
      continue;
    }
    const versionLabel = entry.name.replace(/\.xml$/i, '');
    if (parseOeVersion(versionLabel)) {
      catalogs.push({
        version: versionLabel,
        filePath: path.join(macrosDir, entry.name),
      });
    }
  }

  return catalogs;
}

/**
 * Creates the Dev Studio Macro service that asynchronously resolves the highest workspace
 * `oeversion`, loads the matching bundled PDSOE XML macro catalog, and caches lookups.
 *
 * @param {object} context
 * @param {{ logger: object }} services
 */
function createMacroService(context, services) {
  const { logger } = services;
  let macroMap = new Map();
  let activeCatalogVersion = null;
  let detectedOeVersion = null;
  let reloadGeneration = 0;

  async function reload() {
    reloadGeneration += 1;
    const currentGeneration = reloadGeneration;

    const macrosDir = path.join(context.extensionPath, MACROS_RELATIVE_DIR);
    const catalogs = await listBundledMacroCatalogs(macrosDir);

    if (currentGeneration !== reloadGeneration) {
      return;
    }

    if (catalogs.length === 0) {
      macroMap = new Map();
      activeCatalogVersion = null;
      detectedOeVersion = null;
      logger.warn(`No bundled macro XML catalogs found in ${macrosDir}.`);
      return;
    }

    const workspaceVersions = await collectWorkspaceOeVersions(logger);
    if (currentGeneration !== reloadGeneration) {
      return;
    }

    let targetVersion = pickHighestVersion(workspaceVersions);
    let versionSource = 'openedge-project.json';

    if (!targetVersion) {
      const fallback = resolveFallbackRuntimeVersion(logger);
      if (fallback) {
        targetVersion = fallback.version;
        versionSource = fallback.source;
      } else {
        versionSource = 'bundled-default';
      }
    }

    const selectedVersion = selectBundledMacroVersion(
      targetVersion,
      catalogs.map((c) => c.version)
    );
    const selectedCatalog = catalogs.find((c) => c.version === selectedVersion);

    if (!selectedCatalog) {
      macroMap = new Map();
      activeCatalogVersion = null;
      detectedOeVersion = targetVersion;
      logger.warn('Failed to match a bundled macro XML catalog.');
      return;
    }

    let xmlContent;
    try {
      xmlContent = await fs.promises.readFile(selectedCatalog.filePath, 'utf8');
    } catch (err) {
      logger.error(`Failed to read macro catalog ${selectedCatalog.filePath}.`, err);
      return;
    }

    if (currentGeneration !== reloadGeneration) {
      return;
    }

    const parsed = parsePdsoeTemplatesXml(xmlContent);
    macroMap = parsed;
    activeCatalogVersion = selectedCatalog.version;
    detectedOeVersion = targetVersion;

    logger.info(
      `Loaded ${macroMap.size} OpenEdge Dev Studio macro(s) from ${path.basename(selectedCatalog.filePath)} (resolved oeversion: ${targetVersion || 'none'}, source: ${versionSource}).`
    );
  }

  return Object.freeze({
    reload,

    /**
     * Looks up a loaded PDSOE macro by trigger token (case-insensitive).
     *
     * @param {string} token
     * @returns {{ name: string, description: string, body: string } | undefined}
     */
    getMacro(token) {
      if (typeof token !== 'string' || token.length === 0) {
        return undefined;
      }
      return macroMap.get(token.toLowerCase());
    },

    getState() {
      return Object.freeze({
        macroCount: macroMap.size,
        activeCatalogVersion,
        detectedOeVersion,
      });
    },
  });
}

module.exports = Object.freeze({
  createMacroService,
});
