# ABL Dev Tools

**ABL Dev Tools** (`abldevtools`) is a hybrid VS Code Extension and Extension Pack by **Wayfare** for **Progress OpenEdge (ABL)** development.

## Included Extensions (`extensionPack`)

Installing **ABL Dev Tools** automatically installs:

- **OpenEdge ABL** (`riversidesoftware.openedge-abl-lsp`) — core OpenEdge ABL language server support.
- **CrossWayAI** (`wayfare.crosswayai`) — OpenEdge ABL dependency visualization and AI-assisted analysis.
- **ABLUnit Runner** (`wayfare.ablunitrunner`) — scalable ABLUnit test execution integrated with VS Code Test Explorer.

## Custom OpenEdge Tooling

Built directly into **ABL Dev Tools**:

- **Schema View** — launch an OpenEdge GUI Schema View session, using Riverside project profiles and database connections.
- **Deploy & Undeploy Changes** — deploy compiled `.r` files for `.p`, `.cls`, and `.w` sources to matching target directories configured in the Explorer sidebar, undeploy mapped targets, and manage tracked deployed `.r` files directly in **Deploy Mappings**.
- **OpenEdge Dev Studio Macros** — expand preconfigured PDSOE ABL abbreviations on Space (e.g. `dvch` + `Space`) using versioned bundled macro catalogs.
- **ABL Index Markup** — display CodeLens index usage lines directly above ABL query statements from compiled `.builder/*.xref` files, highlighting `WHOLE-INDEX` and `SORT-ACCESS` flags.

### Schema View

Open **ABL Dev Tools: Schema View** from the Command Palette or the editor context menu.

Schema View discovers all workspace `openedge-project.json` files, including active Riverside profile connections when available. Local relative `-db` paths are resolved against their project directories. Connections are deduplicated and written to `dbconn.pf`; this file is kept for troubleshooting.

DLC resolution uses the Riverside OpenEdge ABL default/runtime setting first, then falls back to the `DLC` environment variable. On Windows the extension launches `prowin.exe` (falling back to `prowin32.exe`); on other platforms it uses `_progres`.

Each invocation launches an independent Schema View process, so multiple windows can remain open concurrently.

### Deploy & Undeploy Changes

Right-click a `.p`, `.cls`, or `.w` file in the editor or Explorer and select **Deploy changes** to copy its compiled `.r` file to all matching target directories while preserving relative subdirectories, or **Undeploy changes** (shown only while the file has at least one tracked deployed `.r` file) to confirm and remove all mapped destination `.r` files (skipping missing targets and leaving directories intact).

Configure workspace-level `(file pattern, target directory)` glob mappings (`ablDevTools.deploy.mappings` in `.vscode/settings.json`) directly from the **Deploy Mappings** section in the Explorer sidebar. Compiled `.r` files are resolved using `buildPath[].build` or `buildDirectory` from `openedge-project.json` (honoring active Riverside profiles), falling back to the sibling `.r` in the source directory. Deployed `.r` full paths are tracked per workspace folder under **Deployed Files** inside **Deploy Mappings**, with per-entry **Delete** and section-level **Delete All** icon buttons (both prompting with a confirmation listing the full deploy paths to be removed).

### OpenEdge Dev Studio Macros

Type a preconfigured PDSOE macro trigger followed by **Space** inside any `.p`, `.cls`, `.w`, or `.i` file (for example, `dvch` + `Space` → `define variable <cursor> as character no-undo.`). Expansion is case-insensitive, skips comments and string literals, and supports atomic undo (`Ctrl+Z`).

On startup, the extension reads `oeversion` across all workspace `openedge-project.json` files and loads the bundled PDSOE XML catalog matching the highest OpenEdge version (falling back to Riverside's configured runtimes, `DLC`, or the highest bundled catalog). Expanded keyword casing automatically matches the predominant keyword casing in the current file, using Riverside OpenEdge ABL's `abl.completion.upperCase` setting as the default on empty files or exact ties.

### ABL Index Markup

Open any compiled ABL file (`.p`, `.cls`, `.w`) or included `.i` file with classic text `.xref` output in `<projectDir>/.builder/` to view inline CodeLens index markup above `FOR`, `FIND`, `OPEN QUERY`, `PRESELECT`, and `CAN-FIND` statements for both database tables and `TEMP-TABLE`s. For `.i` include files, index entries are resolved automatically from the `.p` / `.cls` / `.w` `.xref` files that include them.

- Displays bare `<buffer>.<index>` labels (without class/procedure prefixes, omitting `.default` when no explicit index is defined) and highlights `WHOLE-INDEX` scans with `⚠️` and `[𝗪𝗛𝗢𝗟𝗘-𝗜𝗡𝗗𝗘𝗫]` alongside `SORT-ACCESS` details.
- Places CodeLens accurately on each level of nested query statements, handling multi-line joins and named `DEFINE BUFFER` aliases (including buffers declared in `.i` include files).
- Automatically refreshes when `.builder/**/*.xref` files are updated on compile.
- Enabled by default; toggle globally or filter individual flags and statement types anytime in VS Code Settings (User or Workspace scope):
  - Master toggle: `ablDevTools.indexMarkup.enabled`
  - Flag filters: `ablDevTools.indexMarkup.flags.wholeIndex`, `tableScan`, `sortAccess`, `tempTable`
  - Statement filters: `ablDevTools.indexMarkup.statements.for`, `find`, `openQuery`, `preselect`, `canFind`

## Release Notes

### 1.4.1 - 2026-12-10

- **Context-Aware `Undeploy changes` Visibility**: **`Undeploy changes`** now appears in the editor and Explorer right-click context menus only while the selected `.p`, `.cls`, or `.w` file has at least one tracked deployed `.r` file in `workspaceState`, automatically showing after deploy and hiding once all deployed targets for that file are removed.
- **ABL Index Markup Nested Statement Placement**: Fixed statement anchoring so nested query statements (such as an inner `FOR EACH` using a named `DEFINE BUFFER` or include-defined buffer alias inside an outer multi-table `FOR EACH` join) each display their CodeLens index markup on their own nesting level instead of collapsing onto the outer statement. Improved header termination to ignore `table.field` dots, `:u`/`:t` string attributes, and `#`-prefixed block labels.

See [CHANGELOG.md](CHANGELOG.md) for previous versions and full details.

## License

MIT License.
