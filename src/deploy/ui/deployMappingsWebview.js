'use strict';

const crypto = require('crypto');
const vscode = require('vscode');
const { EXTENSION_NAMESPACE, CONFIG_KEYS, VIEWS } = require('../../constants');
const { parseDeployMappings } = require('../domain/deployConfigParser');

/**
 * Generates a cryptographic nonce for the webview Content Security Policy.
 *
 * @returns {string}
 */
function createNonce() {
  return crypto.randomBytes(16).toString('base64');
}

/**
 * Reads validated deploy mappings for a single workspace folder.
 *
 * @param {object} folder
 * @param {{ get: Function }} configService
 * @returns {Array<{ pattern: string, targetDirectory: string }>}
 */
function readFolderMappings(folder, configService) {
  const raw = configService.get(CONFIG_KEYS.DEPLOY_MAPPINGS, [], folder.uri);
  return parseDeployMappings(raw).mappings;
}

/**
 * Persists an updated array of deploy mappings to workspace/folder settings.
 *
 * @param {object} folder
 * @param {Array<{ pattern: string, targetDirectory: string }>} mappings
 * @returns {Promise<void>}
 */
async function saveFolderMappings(folder, mappings) {
  const folders = vscode.workspace.workspaceFolders || [];
  const configTarget =
    folders.length > 1
      ? vscode.ConfigurationTarget.WorkspaceFolder
      : vscode.ConfigurationTarget.Workspace;

  const config = vscode.workspace.getConfiguration(EXTENSION_NAMESPACE, folder.uri);
  await config.update(CONFIG_KEYS.DEPLOY_MAPPINGS, mappings, configTarget);
}

/**
 * Resolves a workspace folder by its serialized URI string (falling back to the first folder).
 *
 * @param {string} folderUriString
 * @returns {object | undefined}
 */
function findWorkspaceFolder(folderUriString) {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length === 0) {
    return undefined;
  }

  if (typeof folderUriString === 'string' && folderUriString.length > 0) {
    const matched = folders.find((folder) => folder.uri.toString() === folderUriString);
    if (matched) {
      return matched;
    }
  }

  return folders[0];
}

/**
 * Builds the serialized workspace folders + mappings + tracked deployed `.r` files payload
 * sent to the webview.
 *
 * @param {{ get: Function }} configService
 * @param {{ getDeployedPaths: Function } | undefined} deployedFilesState
 * @returns {Array<{
 *   uri: string,
 *   name: string,
 *   mappings: Array<{ pattern: string, targetDirectory: string }>,
 *   deployedFiles: Array<string>,
 * }>}
 */
function buildFoldersState(configService, deployedFilesState) {
  const folders = vscode.workspace.workspaceFolders || [];
  return folders.map((folder) => {
    const uri = folder.uri.toString();
    return {
      uri,
      name: folder.name,
      mappings: readFolderMappings(folder, configService),
      deployedFiles: deployedFilesState ? deployedFilesState.getDeployedPaths(uri) : [],
    };
  });
}

/**
 * Validates incoming messages from the Deploy Mappings webview.
 *
 * @param {unknown} raw
 * @returns {object | null}
 */
function parseWebviewMessage(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') {
    return null;
  }

  switch (raw.type) {
    case 'ready':
      return { type: 'ready' };

    case 'addMapping': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      const pattern = typeof raw.pattern === 'string' ? raw.pattern.trim() : '';
      const targetDirectory =
        typeof raw.targetDirectory === 'string' ? raw.targetDirectory.trim() : '';
      if (!pattern || !targetDirectory) {
        return null;
      }
      return { type: 'addMapping', folderUri, pattern, targetDirectory };
    }

    case 'editMapping': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      const index = Number.isInteger(raw.index) ? raw.index : -1;
      const pattern = typeof raw.pattern === 'string' ? raw.pattern.trim() : '';
      const targetDirectory =
        typeof raw.targetDirectory === 'string' ? raw.targetDirectory.trim() : '';
      if (index < 0 || !pattern || !targetDirectory) {
        return null;
      }
      return { type: 'editMapping', folderUri, index, pattern, targetDirectory };
    }

    case 'deleteMapping': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      const index = Number.isInteger(raw.index) ? raw.index : -1;
      if (index < 0) {
        return null;
      }
      return { type: 'deleteMapping', folderUri, index };
    }

    case 'browseDirectory': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      const requestId = typeof raw.requestId === 'string' ? raw.requestId : '';
      if (!requestId) {
        return null;
      }
      return { type: 'browseDirectory', folderUri, requestId };
    }

    case 'deleteDeployedFile': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      const filePath = typeof raw.filePath === 'string' ? raw.filePath.trim() : '';
      if (!filePath) {
        return null;
      }
      return { type: 'deleteDeployedFile', folderUri, filePath };
    }

    case 'deleteAllDeployedFiles': {
      const folderUri = typeof raw.folderUri === 'string' ? raw.folderUri : '';
      return { type: 'deleteAllDeployedFiles', folderUri };
    }

    default:
      return null;
  }
}

/**
 * Generates the self-contained HTML document for the Explorer `Deploy Mappings` webview
 * with a strict nonce-based CSP and VS Code theme tokens.
 *
 * @param {string} nonce
 * @returns {string}
 */
function buildWebviewHtml(nonce) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Deploy Mappings</title>
  <style nonce="${nonce}">
    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      padding: 8px 10px 12px;
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.4;
    }

    .section {
      margin-bottom: 12px;
    }

    .section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin: 0 0 5px;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .section-title {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
      margin: 0;
    }

    label {
      display: block;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      margin-bottom: 2px;
    }

    input[type="text"],
    select {
      width: 100%;
      padding: 4px 6px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, transparent);
      border-radius: 2px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      outline: none;
    }

    input[type="text"]:focus,
    select:focus {
      border-color: var(--vscode-focusBorder);
    }

    .field {
      margin-bottom: 4px;
    }

    .field:last-of-type {
      margin-bottom: 0;
    }

    .input-row {
      display: flex;
      gap: 4px;
      align-items: center;
    }

    .input-row input[type="text"] {
      flex: 1;
      min-width: 0;
    }

    button {
      padding: 4px 8px;
      border: none;
      border-radius: 3px;
      cursor: pointer;
      font-family: var(--vscode-font-family);
      font-size: 12px;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    button:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: -1px;
    }

    button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    button.icon-btn {
      width: 20px;
      height: 20px;
      padding: 0;
      background: transparent;
      color: var(--vscode-icon-foreground, var(--vscode-foreground));
      flex-shrink: 0;
    }

    button.icon-btn:hover:not(:disabled) {
      background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
    }

    button.icon-btn.primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }

    button.icon-btn.primary:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
    }

    button.icon-btn.danger:hover:not(:disabled) {
      color: var(--vscode-errorForeground);
    }

    button.icon-btn svg {
      width: 14px;
      height: 14px;
      display: block;
      pointer-events: none;
    }

    .error-msg {
      color: var(--vscode-errorForeground);
      font-size: 11px;
      margin: 4px 0 0;
      min-height: 0;
    }

    .error-msg:empty {
      margin: 0;
    }

    .empty-state {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      padding: 6px 0;
    }

    .mapping-list {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .mapping-card {
      padding: 5px 7px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      border-radius: 3px;
      background: var(--vscode-editor-background, transparent);
    }

    .mapping-card:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .mapping-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .mapping-pattern {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 12px;
      font-weight: 600;
      line-height: 1.2;
      word-break: break-all;
      flex: 1;
      min-width: 0;
    }

    .mapping-actions {
      display: flex;
      gap: 2px;
      flex-shrink: 0;
    }

    .mapping-target {
      margin-top: 1px;
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
      line-height: 1.25;
      word-break: break-all;
    }

    .mapping-card.editing {
      border-color: var(--vscode-focusBorder);
    }

    .form-panel {
      padding: 8px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      border-radius: 3px;
      background: var(--vscode-editor-background, transparent);
    }

    .deployed-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .deployed-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 7px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      border-radius: 3px;
      background: var(--vscode-editor-background, transparent);
    }

    .deployed-row:hover {
      background: var(--vscode-list-hoverBackground);
    }

    .deployed-path {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      line-height: 1.25;
      word-break: break-all;
      flex: 1;
      min-width: 0;
    }

    .section-divider {
      border: none;
      border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      margin: 10px 0;
    }

    .hidden {
      display: none;
    }
  </style>
</head>
<body>
  <div id="folderSection" class="section hidden">
    <label for="folderSelect">Workspace Folder</label>
    <select id="folderSelect"></select>
  </div>

  <div class="section">
    <div class="section-header">
      <div class="section-title">Configured Mappings</div>
      <button id="openAddBtn" type="button" class="icon-btn" title="Add mapping" aria-label="Add mapping">
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M14 7v1H8v6H7V8H1V7h6V1h1v6h6z"/>
        </svg>
      </button>
    </div>
    <div id="mappingList" class="mapping-list"></div>
    <div id="emptyState" class="empty-state hidden">
      No deploy mappings configured yet. Click + to add a mapping.
    </div>
  </div>

  <div id="mappingFormSection" class="section form-panel hidden">
    <div class="section-header">
      <div id="formTitle" class="section-title">Add Mapping</div>
      <div class="header-actions">
        <button id="formSaveBtn" type="button" class="icon-btn primary" title="Save mapping" aria-label="Save mapping">
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M14.431 3.323l-8.47 10-.79-.036-3.35-4.77.818-.574 2.978 4.24 8.051-9.506.763.646z"/>
          </svg>
        </button>
        <button id="formCancelBtn" type="button" class="icon-btn" title="Cancel" aria-label="Cancel">
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M8 8.707l3.646 3.647.708-.707L8.707 8l3.647-3.646-.707-.708L8 7.293 4.354 3.646l-.707.708L7.293 8l-3.646 3.646.707.708L8 8.707z"/>
          </svg>
        </button>
      </div>
    </div>
    <div class="field">
      <label for="formPattern">File Pattern (glob)</label>
      <input id="formPattern" type="text" placeholder="tests/**/* or src/**/*.p" />
    </div>
    <div class="field">
      <label for="formTarget">Target Directory</label>
      <div class="input-row">
        <input id="formTarget" type="text" placeholder="C:\\deploy\\rcode or \\\\server\\share" />
        <button id="formBrowseBtn" type="button" class="icon-btn" title="Browse for folder" aria-label="Browse for folder">
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M1.5 2A1.5 1.5 0 0 0 0 3.5v9A1.5 1.5 0 0 0 1.5 14h11.08a1.5 1.5 0 0 0 1.45-1.12l1.42-5.5A1.5 1.5 0 0 0 14 5.5H3.5A1.5 1.5 0 0 0 2.05 6.62L1 10.67V3.5a.5.5 0 0 1 .5-.5h4.29l1.35 1.35.15.15H13.5a.5.5 0 0 1 .5.5v.5h1V5a1.5 1.5 0 0 0-1.5-1.5H7.71L6.35 2.15 6.21 2H1.5zm1.52 4.88A.5.5 0 0 1 3.5 6.5H14a.5.5 0 0 1 .48.63l-1.42 5.5a.5.5 0 0 1-.48.37H1.5l1.52-6.12z"/>
          </svg>
        </button>
      </div>
    </div>
    <div id="formError" class="error-msg"></div>
  </div>

  <hr class="section-divider" />

  <div class="section">
    <div class="section-header">
      <div class="section-title">Deployed Files</div>
      <button id="deleteAllDeployedBtn" type="button" class="icon-btn danger" title="Remove all deployed files" aria-label="Remove all deployed files" disabled>
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M10 3h3v1h-1v9l-1 1H4l-1-1V4H2V3h3V2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zM9 2H6v1h3V2zM4 13h7V4H4v9zm2-8H5v7h1V5zm1 0h1v7H7V5zm2 0h1v7H9V5z"/>
        </svg>
      </button>
    </div>
    <div id="deployedList" class="deployed-list"></div>
    <div id="deployedEmptyState" class="empty-state hidden">
      No deployed .r files tracked yet.
    </div>
  </div>

  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();
      const savedState = vscode.getState() || {};

      let folders = [];
      let selectedFolderUri =
        typeof savedState.selectedFolderUri === 'string' ? savedState.selectedFolderUri : '';
      let formMode =
        savedState.formMode === 'add' || savedState.formMode === 'edit'
          ? savedState.formMode
          : 'none';
      let editingIndex = Number.isInteger(savedState.editingIndex) ? savedState.editingIndex : -1;
      let browseSeq = 0;
      const pendingBrowse = new Map();

      const folderSectionEl = document.getElementById('folderSection');
      const folderSelectEl = document.getElementById('folderSelect');
      const openAddBtn = document.getElementById('openAddBtn');
      const mappingListEl = document.getElementById('mappingList');
      const emptyStateEl = document.getElementById('emptyState');
      const mappingFormSectionEl = document.getElementById('mappingFormSection');
      const formTitleEl = document.getElementById('formTitle');
      const formPatternEl = document.getElementById('formPattern');
      const formTargetEl = document.getElementById('formTarget');
      const formBrowseBtn = document.getElementById('formBrowseBtn');
      const formErrorEl = document.getElementById('formError');
      const formSaveBtn = document.getElementById('formSaveBtn');
      const formCancelBtn = document.getElementById('formCancelBtn');
      const deleteAllDeployedBtn = document.getElementById('deleteAllDeployedBtn');
      const deployedListEl = document.getElementById('deployedList');
      const deployedEmptyStateEl = document.getElementById('deployedEmptyState');

      if (typeof savedState.draftPattern === 'string') {
        formPatternEl.value = savedState.draftPattern;
      }
      if (typeof savedState.draftTarget === 'string') {
        formTargetEl.value = savedState.draftTarget;
      }

      const SVG_NS = 'http://www.w3.org/2000/svg';
      const ICON_PATHS = {
        edit:
          'M13.23 1h-1.46L3.52 9.25l-.16.22L1 13.59 2.41 15l4.12-2.36.22-.16L15 4.23V2.77L13.23 1zM2.41 13.59l1.51-3 1.45 1.45-2.96 1.55zm3.83-2.06L4.47 9.76l8-8 1.77 1.77-8 8z',
        trash:
          'M10 3h3v1h-1v9l-1 1H4l-1-1V4H2V3h3V2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zM9 2H6v1h3V2zM4 13h7V4H4v9zm2-8H5v7h1V5zm1 0h1v7H7V5zm2 0h1v7H9V5z',
      };

      function createIconButton(iconKey, tooltip, extraClass) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = extraClass ? 'icon-btn ' + extraClass : 'icon-btn';
        btn.title = tooltip;
        btn.setAttribute('aria-label', tooltip);

        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('fill', 'currentColor');
        svg.setAttribute('aria-hidden', 'true');

        const pathEl = document.createElementNS(SVG_NS, 'path');
        pathEl.setAttribute('d', ICON_PATHS[iconKey]);
        svg.appendChild(pathEl);
        btn.appendChild(svg);
        return btn;
      }

      function persistUiState() {
        vscode.setState({
          selectedFolderUri,
          formMode,
          editingIndex,
          draftPattern: formPatternEl.value,
          draftTarget: formTargetEl.value,
        });
      }

      function getActiveFolder() {
        if (folders.length === 0) {
          return null;
        }
        const match = folders.find((f) => f.uri === selectedFolderUri);
        return match || folders[0];
      }

      function requestBrowse(callback) {
        const folder = getActiveFolder();
        if (!folder) {
          return;
        }
        browseSeq += 1;
        const requestId = 'browse-' + String(browseSeq);
        pendingBrowse.set(requestId, callback);
        vscode.postMessage({
          type: 'browseDirectory',
          folderUri: folder.uri,
          requestId,
        });
      }

      function renderForm() {
        const folder = getActiveFolder();
        if (!folder || formMode === 'none') {
          mappingFormSectionEl.classList.add('hidden');
          formErrorEl.textContent = '';
          return;
        }

        formTitleEl.textContent = formMode === 'edit' ? 'Edit Mapping' : 'Add Mapping';
        mappingFormSectionEl.classList.remove('hidden');
      }

      function openAddForm(prefillPattern) {
        formMode = 'add';
        editingIndex = -1;
        formPatternEl.value = typeof prefillPattern === 'string' ? prefillPattern : '';
        formTargetEl.value = '';
        formErrorEl.textContent = '';
        renderForm();
        renderMappings();
        persistUiState();
        formPatternEl.focus();
        formPatternEl.select();
      }

      function openEditForm(index, mapping) {
        formMode = 'edit';
        editingIndex = index;
        formPatternEl.value = mapping.pattern;
        formTargetEl.value = mapping.targetDirectory;
        formErrorEl.textContent = '';
        renderForm();
        renderMappings();
        persistUiState();
        formPatternEl.focus();
        formPatternEl.select();
      }

      function closeForm() {
        formMode = 'none';
        editingIndex = -1;
        formPatternEl.value = '';
        formTargetEl.value = '';
        formErrorEl.textContent = '';
        renderForm();
        renderMappings();
        persistUiState();
      }

      function renderFolders() {
        folderSelectEl.textContent = '';
        if (folders.length <= 1) {
          folderSectionEl.classList.add('hidden');
          selectedFolderUri = folders[0] ? folders[0].uri : '';
          return;
        }

        folderSectionEl.classList.remove('hidden');
        const active = getActiveFolder();
        selectedFolderUri = active ? active.uri : '';

        for (const folder of folders) {
          const opt = document.createElement('option');
          opt.value = folder.uri;
          opt.textContent = folder.name;
          if (folder.uri === selectedFolderUri) {
            opt.selected = true;
          }
          folderSelectEl.appendChild(opt);
        }
      }

      function renderMappings() {
        mappingListEl.textContent = '';
        const folder = getActiveFolder();

        if (!folder) {
          emptyStateEl.textContent = 'Open a workspace folder to configure deploy mappings.';
          emptyStateEl.classList.remove('hidden');
          openAddBtn.disabled = true;
          return;
        }

        openAddBtn.disabled = false;
        const mappings = folder.mappings || [];

        if (mappings.length === 0) {
          emptyStateEl.textContent =
            'No deploy mappings configured yet. Click + to add a mapping.';
          emptyStateEl.classList.remove('hidden');
          return;
        }

        emptyStateEl.classList.add('hidden');

        mappings.forEach((mapping, index) => {
          const card = document.createElement('div');
          card.className =
            formMode === 'edit' && editingIndex === index
              ? 'mapping-card editing'
              : 'mapping-card';

          const header = document.createElement('div');
          header.className = 'mapping-header';

          const patternEl = document.createElement('div');
          patternEl.className = 'mapping-pattern';
          patternEl.textContent = mapping.pattern;
          patternEl.title = mapping.pattern;

          const actionsEl = document.createElement('div');
          actionsEl.className = 'mapping-actions';

          const editBtn = createIconButton('edit', 'Edit mapping');
          editBtn.addEventListener('click', () => {
            openEditForm(index, mapping);
          });

          const deleteBtn = createIconButton('trash', 'Delete mapping', 'danger');
          deleteBtn.addEventListener('click', () => {
            vscode.postMessage({
              type: 'deleteMapping',
              folderUri: folder.uri,
              index,
            });
          });

          actionsEl.appendChild(editBtn);
          actionsEl.appendChild(deleteBtn);
          header.appendChild(patternEl);
          header.appendChild(actionsEl);

          const targetEl = document.createElement('div');
          targetEl.className = 'mapping-target';
          targetEl.textContent = mapping.targetDirectory;
          targetEl.title = mapping.targetDirectory;

          card.appendChild(header);
          card.appendChild(targetEl);
          mappingListEl.appendChild(card);
        });
      }

      function renderDeployedFiles() {
        deployedListEl.textContent = '';
        const folder = getActiveFolder();
        const deployedFiles = folder && Array.isArray(folder.deployedFiles)
          ? folder.deployedFiles
          : [];

        deleteAllDeployedBtn.disabled = !folder || deployedFiles.length === 0;

        if (!folder) {
          deployedEmptyStateEl.textContent = 'Open a workspace folder to view deployed files.';
          deployedEmptyStateEl.classList.remove('hidden');
          return;
        }

        if (deployedFiles.length === 0) {
          deployedEmptyStateEl.textContent = 'No deployed .r files tracked yet.';
          deployedEmptyStateEl.classList.remove('hidden');
          return;
        }

        deployedEmptyStateEl.classList.add('hidden');

        deployedFiles.forEach((filePath) => {
          const row = document.createElement('div');
          row.className = 'deployed-row';

          const pathEl = document.createElement('div');
          pathEl.className = 'deployed-path';
          pathEl.textContent = filePath;
          pathEl.title = filePath;

          const deleteBtn = createIconButton('trash', 'Remove deployed file', 'danger');
          deleteBtn.addEventListener('click', () => {
            vscode.postMessage({
              type: 'deleteDeployedFile',
              folderUri: folder.uri,
              filePath,
            });
          });

          row.appendChild(pathEl);
          row.appendChild(deleteBtn);
          deployedListEl.appendChild(row);
        });
      }

      function submitForm() {
        const folder = getActiveFolder();
        if (!folder || formMode === 'none') {
          return;
        }

        const pattern = formPatternEl.value.trim();
        const targetDirectory = formTargetEl.value.trim();

        if (!pattern || !targetDirectory) {
          formErrorEl.textContent = 'Both file pattern and target directory are required.';
          return;
        }

        const mode = formMode;
        const targetIndex = editingIndex;
        closeForm();

        if (mode === 'edit' && targetIndex >= 0) {
          vscode.postMessage({
            type: 'editMapping',
            folderUri: folder.uri,
            index: targetIndex,
            pattern,
            targetDirectory,
          });
        } else {
          vscode.postMessage({
            type: 'addMapping',
            folderUri: folder.uri,
            pattern,
            targetDirectory,
          });
        }
      }

      folderSelectEl.addEventListener('change', () => {
        selectedFolderUri = folderSelectEl.value;
        closeForm();
        renderDeployedFiles();
      });

      deleteAllDeployedBtn.addEventListener('click', () => {
        const folder = getActiveFolder();
        if (!folder || !Array.isArray(folder.deployedFiles) || folder.deployedFiles.length === 0) {
          return;
        }
        vscode.postMessage({
          type: 'deleteAllDeployedFiles',
          folderUri: folder.uri,
        });
      });

      openAddBtn.addEventListener('click', () => {
        openAddForm('');
      });

      formPatternEl.addEventListener('input', () => {
        formErrorEl.textContent = '';
        persistUiState();
      });

      formTargetEl.addEventListener('input', () => {
        formErrorEl.textContent = '';
        persistUiState();
      });

      const onFormKeyDown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          submitForm();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeForm();
        }
      };
      formPatternEl.addEventListener('keydown', onFormKeyDown);
      formTargetEl.addEventListener('keydown', onFormKeyDown);

      formBrowseBtn.addEventListener('click', () => {
        requestBrowse((chosenPath) => {
          formTargetEl.value = chosenPath;
          formErrorEl.textContent = '';
          persistUiState();
        });
      });

      formSaveBtn.addEventListener('click', submitForm);
      formCancelBtn.addEventListener('click', closeForm);

      window.addEventListener('message', (event) => {
        const message = event.data;
        if (!message || typeof message !== 'object') {
          return;
        }

        if (message.type === 'state' && Array.isArray(message.folders)) {
          folders = message.folders;
          renderFolders();
          if (formMode === 'edit') {
            const active = getActiveFolder();
            const count = active && Array.isArray(active.mappings) ? active.mappings.length : 0;
            if (editingIndex < 0 || editingIndex >= count) {
              formMode = 'none';
              editingIndex = -1;
            }
          }
          renderForm();
          renderMappings();
          renderDeployedFiles();
          persistUiState();
        } else if (message.type === 'browseResult' && typeof message.requestId === 'string') {
          const cb = pendingBrowse.get(message.requestId);
          pendingBrowse.delete(message.requestId);
          if (cb && typeof message.path === 'string' && message.path.length > 0) {
            cb(message.path);
          }
        } else if (message.type === 'prefillPattern') {
          if (typeof message.folderUri === 'string' && message.folderUri.length > 0) {
            selectedFolderUri = message.folderUri;
            renderFolders();
          }
          openAddForm(typeof message.pattern === 'string' ? message.pattern : '');
        }
      });

      vscode.postMessage({ type: 'ready' });
    })();
  </script>
</body>
</html>`;
}

/**
 * Creates the Explorer `WebviewViewProvider` for maintaining workspace-level
 * `(file pattern, target directory)` deploy mappings directly in the sidebar.
 *
 * @param {{ logger: object, config: object }} services
 */
function createDeployMappingsWebview(services, handlers = {}) {
  const { logger, config, deployedFilesState } = services;
  const { onUndeployPaths } = handlers;
  let activeView = null;
  let viewDisposables = [];
  let pendingPrefill = null;

  function disposeViewListeners() {
    for (const disposable of viewDisposables) {
      disposable.dispose();
    }
    viewDisposables = [];
  }

  function postState() {
    if (!activeView) {
      return;
    }
    void activeView.webview.postMessage({
      type: 'state',
      folders: buildFoldersState(config, deployedFilesState),
    });
  }

  function flushPendingPrefill() {
    if (!activeView || !pendingPrefill) {
      return;
    }
    const payload = pendingPrefill;
    pendingPrefill = null;
    void activeView.webview.postMessage({
      type: 'prefillPattern',
      folderUri: payload.folderUri,
      pattern: payload.pattern,
    });
  }

  async function handleMessage(rawMessage) {
    const message = parseWebviewMessage(rawMessage);
    if (!message) {
      logger.warn('Ignored malformed message from Deploy Mappings webview.');
      return;
    }

    if (message.type === 'ready') {
      postState();
      flushPendingPrefill();
      return;
    }

    const folder = findWorkspaceFolder(message.folderUri);
    if (!folder) {
      await vscode.window.showWarningMessage(
        'ABL Dev Tools: Open a workspace folder before configuring deploy mappings.'
      );
      return;
    }

    if (message.type === 'browseDirectory') {
      const selected = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: folder.uri,
        openLabel: 'Select Target Directory',
      });
      if (activeView && selected && selected.length > 0) {
        void activeView.webview.postMessage({
          type: 'browseResult',
          requestId: message.requestId,
          path: selected[0].fsPath,
        });
      }
      return;
    }

    if (message.type === 'deleteDeployedFile') {
      if (typeof onUndeployPaths === 'function') {
        await onUndeployPaths([message.filePath], folder.uri.toString());
      }
      return;
    }

    if (message.type === 'deleteAllDeployedFiles') {
      const deployedPaths = deployedFilesState
        ? deployedFilesState.getDeployedPaths(folder.uri.toString())
        : [];
      if (deployedPaths.length > 0 && typeof onUndeployPaths === 'function') {
        await onUndeployPaths(deployedPaths, folder.uri.toString());
      }
      return;
    }

    const existing = readFolderMappings(folder, config);

    if (message.type === 'addMapping') {
      const updated = [
        ...existing,
        { pattern: message.pattern, targetDirectory: message.targetDirectory },
      ];
      await saveFolderMappings(folder, updated);
      logger.info(`Added deploy mapping "${message.pattern}" -> "${message.targetDirectory}".`);
      postState();
      return;
    }

    if (message.type === 'editMapping') {
      if (message.index >= existing.length) {
        postState();
        return;
      }
      const updated = existing.map((entry, idx) =>
        idx === message.index
          ? { pattern: message.pattern, targetDirectory: message.targetDirectory }
          : entry
      );
      await saveFolderMappings(folder, updated);
      logger.info(`Updated deploy mapping "${message.pattern}" -> "${message.targetDirectory}".`);
      postState();
      return;
    }

    if (message.type === 'deleteMapping') {
      if (message.index >= existing.length) {
        postState();
        return;
      }
      const current = existing[message.index];
      const confirmation = await vscode.window.showWarningMessage(
        `Delete deploy mapping "${current.pattern}" -> "${current.targetDirectory}"?`,
        { modal: true },
        'Delete'
      );
      if (confirmation !== 'Delete') {
        return;
      }
      const updated = existing.filter((_, idx) => idx !== message.index);
      await saveFolderMappings(folder, updated);
      logger.info(`Deleted deploy mapping "${current.pattern}" -> "${current.targetDirectory}".`);
      postState();
    }
  }

  const provider = {
    resolveWebviewView(webviewView) {
      disposeViewListeners();
      activeView = webviewView;

      webviewView.webview.options = {
        enableScripts: true,
        localResourceRoots: [],
      };

      const nonce = createNonce();
      webviewView.webview.html = buildWebviewHtml(nonce);

      const messageSub = webviewView.webview.onDidReceiveMessage((raw) => {
        void handleMessage(raw).catch((err) => {
          logger.error('Unexpected error while handling Deploy Mappings webview message.', err);
        });
      });

      const visibilitySub = webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          postState();
          flushPendingPrefill();
        }
      });

      const disposeSub = webviewView.onDidDispose(() => {
        if (activeView === webviewView) {
          activeView = null;
        }
        disposeViewListeners();
      });

      viewDisposables.push(messageSub, visibilitySub, disposeSub);
    },
  };

  async function revealForNewMapping(folder, suggestedPattern) {
    pendingPrefill = {
      folderUri: folder ? folder.uri.toString() : '',
      pattern: typeof suggestedPattern === 'string' ? suggestedPattern : '',
    };

    if (activeView) {
      activeView.show(false);
      flushPendingPrefill();
    } else {
      await vscode.commands.executeCommand(`${VIEWS.DEPLOY_MAPPINGS}.focus`);
    }
  }

  return Object.freeze({
    provider,
    refresh: postState,
    revealForNewMapping,
    dispose() {
      disposeViewListeners();
      activeView = null;
    },
  });
}

module.exports = Object.freeze({
  createDeployMappingsWebview,
  parseWebviewMessage,
});
