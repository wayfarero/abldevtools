'use strict';

const os = require('os');
const vscode = require('vscode');
const { toVsCodeSnippet } = require('../domain/pdsoeXmlParser');
const { detectPredominantCasing, applyCasingToTemplate } = require('../domain/casingDetector');
const {
  isMacroEligibleFile,
  isInsideCommentOrString,
  extractMacroTokenBeforeSpace,
} = require('../domain/macroTrigger');

/**
 * Reads Riverside OpenEdge ABL's `abl.completion.upperCase` setting for `documentUri`
 * to determine the default macro casing (`'upper'` when `true`, `'lower'` otherwise).
 *
 * @param {object} documentUri
 * @returns {'lower' | 'upper'}
 */
function resolveDefaultMacroCasing(documentUri) {
  const ablConfig = vscode.workspace.getConfiguration('abl', documentUri);
  return ablConfig.get('completion.upperCase') === true ? 'upper' : 'lower';
}

/**
 * Registers the Space-bar-only PDSOE macro expander on ABL text documents.
 *
 * @param {{ getMacro: Function }} macroService
 * @param {{ debug: Function, warn: Function }} logger
 * @returns {{ dispose: Function }}
 */
function registerMacroExpander(macroService, logger) {
  let isExpanding = false;

  const subscription = vscode.workspace.onDidChangeTextDocument((event) => {
    if (isExpanding) {
      return;
    }

    if (
      event.reason === vscode.TextDocumentChangeReason.Undo ||
      event.reason === vscode.TextDocumentChangeReason.Redo
    ) {
      return;
    }

    if (event.contentChanges.length !== 1) {
      return;
    }

    const change = event.contentChanges[0];
    if (change.text !== ' ' || change.rangeLength !== 0) {
      return;
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document !== event.document) {
      return;
    }

    const document = event.document;
    if (!isMacroEligibleFile(document.fileName, document.languageId)) {
      return;
    }

    const changeLine = change.range.start.line;
    const spaceColumn = change.range.start.character;
    if (spaceColumn <= 0) {
      return;
    }

    const lineText = document.lineAt(changeLine).text;
    const linePrefixBeforeSpace = lineText.slice(0, spaceColumn);
    const extracted = extractMacroTokenBeforeSpace(linePrefixBeforeSpace);
    if (!extracted) {
      return;
    }

    const macro = macroService.getMacro(extracted.token);
    if (!macro) {
      return;
    }

    const textBeforeToken = document.getText(
      new vscode.Range(0, 0, changeLine, extracted.startColumn)
    );
    if (isInsideCommentOrString(textBeforeToken)) {
      return;
    }

    const defaultCase = resolveDefaultMacroCasing(document.uri);
    const predominantCase = detectPredominantCasing(document.getText(), defaultCase);
    const casedBody = applyCasingToTemplate(macro.body, predominantCase);

    let userName = '';
    try {
      userName = os.userInfo().username || '';
    } catch {
      userName = '';
    }

    const snippetText = toVsCodeSnippet(casedBody, { userName });
    const replaceRange = new vscode.Range(
      changeLine,
      extracted.startColumn,
      changeLine,
      spaceColumn + 1
    );

    isExpanding = true;
    void Promise.resolve(
      editor.insertSnippet(new vscode.SnippetString(snippetText), replaceRange, {
        undoStopBefore: true,
        undoStopAfter: true,
      })
    )
      .then(
        (applied) => {
          if (applied) {
            logger.debug(
              `Expanded macro "${macro.name}" (case: ${predominantCase}, default: ${defaultCase}).`
            );
          }
        },
        (err) => {
          logger.warn(`Failed to expand macro "${macro.name}".`, err);
        }
      )
      .finally(() => {
        isExpanding = false;
      });
  });

  return subscription;
}

module.exports = Object.freeze({
  registerMacroExpander,
});
