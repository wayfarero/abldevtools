'use strict';

const { STATE_KEYS } = require('../constants');
const {
  normalizeDeployedRecords,
  addDeployedRecords,
  removeDeployedRecords,
  collectTrackedSourcePaths,
} = require('./domain/deployedFilesStore');

const DEFAULT_BUCKET_KEY = '__default__';

/**
 * Normalizes a workspace folder URI key for `workspaceState` storage.
 *
 * @param {string | undefined | null} folderUriString
 * @returns {string}
 */
function resolveBucketKey(folderUriString) {
  return typeof folderUriString === 'string' && folderUriString.trim().length > 0
    ? folderUriString.trim()
    : DEFAULT_BUCKET_KEY;
}

/**
 * Creates a workspace-scoped persistence wrapper over `context.workspaceState`
 * storing tracked deployed `.r` records (`{ destinationPath, sourcePaths }`)
 * per workspace folder.
 *
 * @param {{ get: Function, update: Function }} workspaceState
 */
function createDeployedFilesState(workspaceState) {
  function readAllBuckets() {
    const raw = workspaceState.get(STATE_KEYS.DEPLOYED_FILES);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }

    const cleaned = {};
    for (const [key, value] of Object.entries(raw)) {
      const normalized = normalizeDeployedRecords(value);
      if (normalized.length > 0) {
        cleaned[key] = normalized;
      }
    }
    return cleaned;
  }

  async function writeAllBuckets(buckets) {
    const cleaned = {};
    for (const [key, value] of Object.entries(buckets)) {
      const normalized = normalizeDeployedRecords(value);
      if (normalized.length > 0) {
        cleaned[key] = normalized;
      }
    }
    await workspaceState.update(STATE_KEYS.DEPLOYED_FILES, cleaned);
  }

  return Object.freeze({
    /**
     * Returns tracked deployed `.r` full destination paths for a workspace folder.
     *
     * @param {string | undefined | null} folderUriString
     * @returns {Array<string>}
     */
    getDeployedPaths(folderUriString) {
      const buckets = readAllBuckets();
      const records = buckets[resolveBucketKey(folderUriString)] || [];
      return records.map((record) => record.destinationPath);
    },

    /**
     * Returns all unique source file paths (`.p`, `.cls`, `.w`) across all workspace folders
     * that currently have at least one tracked deployed `.r` file.
     *
     * @returns {Array<string>}
     */
    getAllTrackedSourcePaths() {
      const buckets = readAllBuckets();
      const allRecords = [];
      for (const records of Object.values(buckets)) {
        allRecords.push(...records);
      }
      return collectTrackedSourcePaths(allRecords);
    },

    /**
     * Adds newly deployed `.r` records (`{ destinationPath, sourceFilePath }` or path strings)
     * for a workspace folder and persists.
     *
     * @param {string | undefined | null} folderUriString
     * @param {Array<string | { destinationPath: string, sourceFilePath?: string }>} entries
     * @returns {Promise<Array<string>>}
     */
    async addDeployedPaths(folderUriString, entries) {
      if (!Array.isArray(entries) || entries.length === 0) {
        return this.getDeployedPaths(folderUriString);
      }

      const buckets = readAllBuckets();
      const key = resolveBucketKey(folderUriString);
      const updated = addDeployedRecords(buckets[key] || [], entries);
      buckets[key] = updated;
      await writeAllBuckets(buckets);
      return updated.map((record) => record.destinationPath);
    },

    /**
     * Removes undeployed `.r` destination paths from the specified workspace folder, or across
     * all workspace folders when `folderUriString` is omitted.
     *
     * @param {Array<string>} paths
     * @param {string | undefined | null} [folderUriString]
     * @returns {Promise<void>}
     */
    async removeDeployedPaths(paths, folderUriString) {
      if (!Array.isArray(paths) || paths.length === 0) {
        return;
      }

      const buckets = readAllBuckets();
      if (typeof folderUriString === 'string' && folderUriString.trim().length > 0) {
        const key = resolveBucketKey(folderUriString);
        if (!buckets[key]) {
          return;
        }
        const updated = removeDeployedRecords(buckets[key], paths);
        if (updated.length > 0) {
          buckets[key] = updated;
        } else {
          delete buckets[key];
        }
        await writeAllBuckets(buckets);
        return;
      }

      let changed = false;
      for (const [key, existing] of Object.entries(buckets)) {
        const updated = removeDeployedRecords(existing, paths);
        if (updated.length !== existing.length) {
          changed = true;
          if (updated.length > 0) {
            buckets[key] = updated;
          } else {
            delete buckets[key];
          }
        }
      }

      if (changed) {
        await writeAllBuckets(buckets);
      }
    },
  });
}

module.exports = Object.freeze({
  createDeployedFilesState,
});
