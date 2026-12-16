'use strict';

/**
 * Safely extracts the active profile name from a Riverside `profile.json` object.
 *
 * @param {unknown} profileJson
 * @returns {string | null}
 */
function extractActiveProfileName(profileJson) {
  if (!profileJson || typeof profileJson !== 'object') {
    return null;
  }

  const profileName = profileJson.profile;
  if (typeof profileName !== 'string' || profileName.trim().length === 0) {
    return null;
  }

  return profileName.trim();
}

/**
 * Resolves a property from an `openedge-project.json` object by walking the active
 * Riverside profile (and its `inherits` chain, with cycle protection) before falling back
 * to the top-level property on `projectJson`.
 *
 * @param {unknown} projectJson
 * @param {string | null | undefined} activeProfileName
 * @param {string} propertyName
 * @param {(value: unknown) => boolean} isValidValue
 * @returns {unknown}
 */
function resolveProfileProperty(projectJson, activeProfileName, propertyName, isValidValue) {
  if (!projectJson || typeof projectJson !== 'object') {
    return undefined;
  }

  if (
    typeof activeProfileName === 'string' &&
    activeProfileName.trim().length > 0 &&
    Array.isArray(projectJson.profiles)
  ) {
    const profileMap = new Map();
    for (const entry of projectJson.profiles) {
      if (entry && typeof entry === 'object' && typeof entry.name === 'string') {
        profileMap.set(entry.name.trim(), entry);
      }
    }

    const visited = new Set();
    let currentName = activeProfileName.trim();

    while (currentName && !visited.has(currentName)) {
      visited.add(currentName);
      const profile = profileMap.get(currentName);
      if (!profile) {
        break;
      }

      if (profile.value && typeof profile.value === 'object') {
        const candidate = profile.value[propertyName];
        if (isValidValue(candidate)) {
          return candidate;
        }
      }

      currentName =
        typeof profile.inherits === 'string' && profile.inherits.trim().length > 0
          ? profile.inherits.trim()
          : '';
    }
  }

  const topLevelValue = projectJson[propertyName];
  return isValidValue(topLevelValue) ? topLevelValue : undefined;
}

module.exports = Object.freeze({
  extractActiveProfileName,
  resolveProfileProperty,
});
