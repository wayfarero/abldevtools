# Changelog

## [1.4.2] - 2026-12-17

### Fixed

- Extension package icon and metadata fixes.

## [1.4.1] - 2026-12-10

### Changed

- **Context-Aware `Undeploy changes` Visibility**: **`Undeploy changes`** now appears in the editor and Explorer right-click context menus only while the selected `.p`, `.cls`, or `.w` file has at least one tracked deployed `.r` file in `workspaceState`, automatically showing after deploy and hiding once all deployed targets for that file are removed.

### Fixed

- **ABL Index Markup Nested Statement Placement**: Fixed statement anchoring so nested query statements (such as an inner `FOR EACH` using a named `DEFINE BUFFER` or include-defined buffer alias inside an outer multi-table `FOR EACH` join) each display their CodeLens index markup on their own nesting level instead of collapsing onto the outer statement. Improved header termination to ignore `table.field` dots, `:u`/`:t` string attributes, and `#`-prefixed block labels.

## [1.4.0] - 2026-12-10

### Added

- **Undeploy changes** (`ABL Dev Tools: Undeploy changes`): Placed next to **Deploy changes** in the editor and Explorer file right-click context menus for `.p`, `.cls`, and `.w` files (hidden from the Command Palette). Gathers all matching deploy mappings for the selected file(s) without requiring the local `.r` file to exist, prompts with a modal confirmation listing all corresponding destination `.r` paths regardless of disk existence, deletes existing `.r` files asynchronously while skipping already-missing files (`ENOENT`) and leaving parent directories intact, and synchronizes the tracked deployed files list.
- **Deployed Files section in Explorer `Deploy Mappings` view**: Tracks deployed `.r` full paths per workspace folder in VS Code `workspaceState` (persisting across reloads without modifying `.vscode/settings.json`) and displays them below **Configured Mappings** with per-entry **Delete** icon buttons and a section-level **Delete All** icon button, both prompting with a modal confirmation listing the full deploy path(s) to be removed.

## [1.3.0] - 2026-12-10

### Added

- **ABL Index Markup**: Displays non-destructive VS Code CodeLens lines directly above ABL query statements (`FOR`, `FIND`, `OPEN QUERY`, `PRESELECT`, `CAN-FIND`) for both database tables and `TEMP-TABLE`s in `.p`, `.cls`, `.w`, and `.i` files by parsing classic text `.xref` files under `<projectDir>/.builder/` (resolving `.i` include entries from the `.p`/`.cls`/`.w` `.xref` files that include them). Filters entries strictly to the active source file (excluding `.i` include bleed-through), anchors `.xref` entries onto matching query statements to handle line-number drift, displays bare `<buffer>.<index>` labels (stripping class/procedure prefixes and omitting `.default` when no explicit index exists), emphasizes `WHOLE-INDEX` scans with `⚠️` and `[𝗪𝗛𝗢𝗟𝗘-𝗜𝗡𝗗𝗘𝗫]` alongside `SORT-ACCESS` and `TABLE-SCAN` details, refreshes automatically via `.builder/**/*.xref` file watching, and provides window-scoped VS Code settings (User and Workspace, all enabled by default) for global toggling (`ablDevTools.indexMarkup.enabled`), individual flag filtering (`ablDevTools.indexMarkup.flags.wholeIndex`, `tableScan`, `sortAccess`, `tempTable`), and individual statement filtering (`ablDevTools.indexMarkup.statements.for`, `find`, `openQuery`, `preselect`, `canFind`).

## [1.2.0] - 2026-12-07

### Added

- **OpenEdge Dev Studio Macros**: Verbatim built-in Progress Developer Studio for OpenEdge (PDSOE) Space-bar editor macros extracted from OpenEdge 12.8 (`src/macros/data/12.8.xml`, 93 templates) with no local `DLC`/`oeide` dependency. Automatically detects the highest `oeversion` across workspace `openedge-project.json` files on startup (falling back to Riverside runtimes, `DLC`, or the highest bundled catalog), expands triggers case-insensitively on Space in `.p`, `.cls`, `.w`, and `.i` files while skipping comments and string literals, and adapts expanded ABL keyword casing to the predominant casing of the active file (using Riverside's `abl.completion.upperCase` setting as the default on empty files or exact ties).

## [1.1.0] - 2026-12-04

### Added

- **Deploy changes** (`ABL Dev Tools: Deploy changes`): Right-click `.p`, `.cls`, or `.w` files in the editor or Explorer to copy their compiled `.r` files to all matching target directories (local paths, relative workspace paths, or UNC network shares) while preserving relative subdirectories. Resolves `.r` locations from `openedge-project.json` (`buildPath[].build` / `buildDirectory` with active Riverside profile support, falling back to sibling `.r`), errors when `.r` is missing, and warns before deploying stale `.r` files or editors with unsaved changes.
- **Deploy Mappings** Explorer view: Maintain workspace-level `(file pattern, target directory)` glob mappings (`ablDevTools.deploy.mappings` in `.vscode/settings.json`) directly in the Explorer sidebar via a compact inline form with icon buttons (Add, Edit, Delete, Browse, Save, Cancel).

## [1.0.0] - 2026-12-04

### Added

- **Schema View** (`ABL Dev Tools: Schema View`): Launch OpenEdge GUI Schema View sessions from the Command Palette and editor right-click context menu in Riverside OpenEdge workspaces. Automatically discovers workspace `openedge-project.json` files (respecting active Riverside profiles), resolves local relative `-db` paths, writes deduplicated connections to `dbconn.pf`, resolves `DLC` from Riverside settings or `process.env.DLC`, and supports multiple concurrent OpenEdge GUI instances.

## [0.0.1] - 2026-12-03

### Added

- Initial hybrid VS Code extension and extension pack (`abldevtools`) embedding Wayfare's **CrossWayAI** (`wayfare.crosswayai`) and **ABLUnit Runner** (`wayfare.ablunitrunner`) extensions alongside **OpenEdge ABL** (`riversidesoftware.openedge-abl-lsp`).
