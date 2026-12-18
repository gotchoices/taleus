/**
 * The viewer shell's stylesheet, as a TypeScript **string** injected via a `<style>` element (see
 * `shell.ts`). It is a string rather than an imported `.css` file on purpose: under `NodeNext` + `tsc` a
 * `import './x.css'` needs a module `.d.ts` shim, and a plain string sidesteps that with no build plumbing.
 *
 * ── Layout ─────────────────────────────────────────────────────────────────────────────────────────
 * A column: a fixed-height top bar, a load-error banner row, then the body. The body shows one of two layouts:
 * the **graph layout** — a five-region CSS grid (task panel | graph | inspector, with a full-width bottom bar
 * under the three) used by the graph modes — or the **Experiments layout** (a sweep pickers panel + the chart).
 * The graph and chart containers are `position: relative` so an absolutely-positioned child (the renderer's
 * tooltip / camera cluster / WebGL-missing message) anchors to them.
 *
 * ── Theming ────────────────────────────────────────────────────────────────────────────────────────
 * Chrome colours come from CSS custom properties (`--tsv-*`) that the shell sets from the active palette on
 * every theme switch; the graph surface itself is painted by the renderer (`container.style.background`), so
 * a re-theme touches only variables + one renderer call, never the layout.
 */

/** The shell stylesheet. Injected once by {@link import('./shell.js').mountShell}. */
export const SHELL_CSS = `
:root {
	--tsv-surface: #ffffff;
	--tsv-page: #f9f9f9;
	--tsv-text: #191919;
	--tsv-text-secondary: #666666;
	--tsv-border: rgba(11, 11, 11, 0.1);
	--tsv-highlight: #f47230;
}

* {
	box-sizing: border-box;
}

html, body, #app {
	margin: 0;
	height: 100%;
}

#tsv-app {
	display: flex;
	flex-direction: column;
	height: 100%;
	font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
	color: var(--tsv-text);
	background: var(--tsv-page);
}

/* ── Top bar ── */
#tsv-topbar {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	padding: 0.5rem 1rem;
	border-bottom: 1px solid var(--tsv-border);
	background: var(--tsv-page);
}

#tsv-worldbar {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	min-width: 0;
}

#tsv-world {
	font-size: 1rem;
	font-weight: 600;
	margin: 0;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	max-width: 16rem;
}

#tsv-badge {
	font-size: 0.65rem;
	text-transform: uppercase;
	letter-spacing: 0.05em;
	font-weight: 600;
	padding: 0.1rem 0.4rem;
	border-radius: 3px;
	background: var(--tsv-text);
	color: var(--tsv-surface);
}

#tsv-runlive {
	font-size: 0.7rem;
	font-weight: 600;
	padding: 0.15rem 0.5rem;
	border-radius: 3px;
}

#tsv-runlive:disabled {
	opacity: 0.5;
	cursor: not-allowed;
}

#tsv-topbar-right {
	margin-left: auto;
	display: flex;
	align-items: center;
	gap: 0.5rem;
}

#tsv-help-button {
	min-width: 2rem;
	font-weight: 600;
}

/* ── Load-error banner ── */
#tsv-banner {
	padding: 0.5rem 1rem;
	border-bottom: 1px solid var(--tsv-border);
	border-left: 3px solid #c0392b;
	background: rgba(192, 57, 43, 0.1);
	color: var(--tsv-text);
	font-size: 0.85rem;
	white-space: pre-wrap;
}

#tsv-body {
	display: flex;
	flex: 1;
	min-height: 0;
}

/* ── Five-region graph layout ── */
#tsv-graph-layout {
	flex: 1;
	min-height: 0;
	min-width: 0;
	display: grid;
	grid-template-columns: 300px 1fr 320px;
	grid-template-rows: 1fr auto;
	grid-template-areas:
		"task graph inspector"
		"bottom bottom bottom";
}

#tsv-graph-layout.tsv-inspector-collapsed {
	grid-template-columns: 300px 1fr 2.25rem;
}

#tsv-task-panel {
	grid-area: task;
	padding: 1rem;
	border-right: 1px solid var(--tsv-border);
	background: var(--tsv-page);
	overflow-y: auto;
	min-height: 0;
	display: flex;
	flex-direction: column;
	gap: 1rem;
}

#tsv-graph {
	grid-area: graph;
	position: relative;
	min-width: 0;
	background: var(--tsv-surface);
}

#tsv-inspector {
	grid-area: inspector;
	border-left: 1px solid var(--tsv-border);
	background: var(--tsv-page);
	overflow-y: auto;
	min-height: 0;
	display: flex;
	flex-direction: column;
}

#tsv-inspector-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	padding: 0.5rem 0.75rem;
	border-bottom: 1px solid var(--tsv-border);
}

#tsv-inspector-body {
	padding: 0.75rem;
	flex: 1;
	color: var(--tsv-text-secondary);
	font-size: 0.85rem;
}

#tsv-app #tsv-inspector-toggle {
	min-width: 1.5rem;
	padding: 0.1rem 0.35rem;
	line-height: 1.2;
}

/* Collapsed: the column is a thin strip holding only the toggle. */
#tsv-graph-layout.tsv-inspector-collapsed #tsv-inspector-title,
#tsv-graph-layout.tsv-inspector-collapsed #tsv-inspector-body {
	display: none;
}

#tsv-graph-layout.tsv-inspector-collapsed #tsv-inspector-header {
	padding: 0.5rem 0.25rem;
	justify-content: center;
}

#tsv-bottombar {
	grid-area: bottom;
	min-height: 0;
	border-top: 1px solid var(--tsv-border);
	background: var(--tsv-page);
}

/* ── Empty state (start card) ── */
/* No world loaded: the grid collapses to the single graph cell; task/inspector/bottom are hidden. The start card
   is a sibling that shares that cell (grid-area: graph) and covers the empty graph with its own background. */
#tsv-graph-layout.tsv-empty {
	grid-template-columns: 1fr;
	grid-template-rows: 1fr;
	grid-template-areas: "graph";
}

#tsv-graph-layout.tsv-empty #tsv-task-panel,
#tsv-graph-layout.tsv-empty #tsv-inspector,
#tsv-graph-layout.tsv-empty #tsv-bottombar,
#tsv-graph-layout.tsv-empty #tsv-toolbar-host,
#tsv-graph-layout.tsv-empty #tsv-lens-host,
#tsv-graph-layout.tsv-empty #tsv-legend-host {
	display: none;
}

#tsv-start-card {
	grid-area: graph;
	z-index: 10;
	overflow-y: auto;
	background: var(--tsv-page);
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 1.5rem;
	padding: 2rem;
	text-align: center;
}

#tsv-start-headline {
	font-size: 1.1rem;
	color: var(--tsv-text);
	margin: 0;
	max-width: 42rem;
}

#tsv-start-cards {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 1rem;
}

#tsv-app .tsv-start-choice {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
	width: 15rem;
	min-height: 6rem;
	padding: 1rem;
	text-align: left;
	border-radius: 6px;
}

.tsv-start-choice-title {
	font-weight: 600;
	font-size: 0.95rem;
}

.tsv-start-choice-blurb {
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
}

/* On the filled primary card, the blurb rides the inverted text colour so it stays legible. */
#tsv-app .tsv-start-choice.tsv-primary .tsv-start-choice-blurb {
	color: var(--tsv-surface);
	opacity: 0.85;
}

#tsv-start-more {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 0.4rem 0.75rem;
	max-width: 42rem;
	font-size: 0.85rem;
	color: var(--tsv-text-secondary);
}

#tsv-start-more-label {
	font-weight: 600;
}

#tsv-app .tsv-start-link {
	border: 1px solid transparent;
	background: transparent;
	padding: 0.1rem 0.3rem;
	color: var(--tsv-text);
	text-decoration: underline;
	text-underline-offset: 2px;
}

#tsv-app .tsv-start-link:not(:disabled):hover {
	color: var(--tsv-text-secondary);
	border-color: transparent;
}

#tsv-app .tsv-start-link:disabled {
	text-decoration: none;
	color: var(--tsv-text-secondary);
}

#tsv-start-drophint {
	font-size: 0.85rem;
	color: var(--tsv-text-secondary);
	margin: 0;
}

/* ── Experiments layout (its own panel + chart, not the five-region grid) ── */
#tsv-experiments-layout {
	display: flex;
	flex: 1;
	min-height: 0;
}

#tsv-sweep-controls {
	width: 18rem;
	flex: 0 0 18rem;
	padding: 1rem;
	border-right: 1px solid var(--tsv-border);
	background: var(--tsv-page);
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 1rem;
}

#tsv-chart {
	position: relative;
	flex: 1;
	min-width: 0;
	background: var(--tsv-surface);
}

.tsv-section-title {
	font-size: 0.75rem;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--tsv-text-secondary);
	margin: 0 0 0.25rem;
}

.tsv-field {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
}

#tsv-app button {
	font: inherit;
	color: var(--tsv-text);
	background: var(--tsv-surface);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	padding: 0.35rem 0.6rem;
	cursor: pointer;
}

#tsv-app button:hover {
	border-color: var(--tsv-text-secondary);
}

#tsv-app button:disabled {
	opacity: 0.5;
	cursor: default;
}

#tsv-app button:disabled:hover {
	border-color: var(--tsv-border);
}

/* The one primary (filled) button — exactly one is visible at any time (see shell.ts setPrimary). */
#tsv-app button.tsv-primary {
	background: var(--tsv-text);
	color: var(--tsv-surface);
	border-color: var(--tsv-text);
}

#tsv-app input[type='text'],
#tsv-app input[type='number'] {
	font: inherit;
	color: var(--tsv-text);
	background: var(--tsv-surface);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	padding: 0.35rem 0.5rem;
}

#tsv-app select {
	font: inherit;
	color: var(--tsv-text);
	background: var(--tsv-surface);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	padding: 0.3rem 0.4rem;
	max-width: 100%;
}

/* ── Mode tabs (One payment | Long run | Experiments) ── */
#tsv-mode {
	display: flex;
	gap: 0.25rem;
}

#tsv-app #tsv-mode button.tsv-mode-active {
	background: var(--tsv-text);
	color: var(--tsv-surface);
	border-color: var(--tsv-text);
}

/* ── Dropdown menus (Open / Save) ── */
.tsv-menu {
	position: relative;
}

.tsv-menu-popup {
	position: absolute;
	top: 100%;
	left: 0;
	margin-top: 0.25rem;
	z-index: 20;
	min-width: 12rem;
	padding: 0.25rem;
	display: flex;
	flex-direction: column;
	gap: 0.1rem;
	background: var(--tsv-surface);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}

#tsv-app .tsv-menu-item {
	width: 100%;
	text-align: left;
	border: 1px solid transparent;
	background: transparent;
	border-radius: 3px;
}

#tsv-app .tsv-menu-item:not(:disabled):hover {
	background: var(--tsv-page);
	border-color: var(--tsv-border);
}

.tsv-menu-subhead {
	font-size: 0.7rem;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--tsv-text-secondary);
	padding: 0.3rem 0.6rem 0.1rem;
}

.tsv-menu-empty {
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	padding: 0 0.6rem 0.3rem 1.1rem;
}

/* Submenu child action items (Open ▸ Samples) sit indented under their subhead. */
#tsv-app .tsv-menu-subitem {
	padding-left: 1.1rem;
}

/* ── Help overlay ── */
#tsv-help-overlay {
	position: fixed;
	inset: 0;
	z-index: 50;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(0, 0, 0, 0.45);
}

#tsv-help-panel {
	background: var(--tsv-surface);
	color: var(--tsv-text);
	border: 1px solid var(--tsv-border);
	border-radius: 6px;
	width: 90%;
	max-width: 46rem;
	max-height: 80vh;
	overflow-y: auto;
	box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
}

#tsv-help-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 0.75rem 1rem;
	border-bottom: 1px solid var(--tsv-border);
}

#tsv-app #tsv-help-close {
	min-width: 1.75rem;
	line-height: 1.1;
}

#tsv-help-body {
	padding: 1rem;
	color: var(--tsv-text-secondary);
	font-size: 0.9rem;
	line-height: 1.5;
}

/* Help overlay content (built by app/help-content.ts): the controls table + the full legend. */
.tsv-help-section + .tsv-help-section {
	margin-top: 1rem;
}

.tsv-help-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 0.85rem;
}

.tsv-help-table td {
	padding: 0.25rem 0.5rem;
	border-bottom: 1px solid var(--tsv-border);
	color: var(--tsv-text);
}

.tsv-help-mouse {
	color: var(--tsv-text-secondary);
	white-space: nowrap;
}

.tsv-help-key {
	text-align: right;
	font-family: monospace;
	white-space: nowrap;
}

.tsv-help-legend-group {
	margin-top: 0.75rem;
}

.tsv-help-legend-subhead {
	margin: 0.5rem 0 0.25rem;
	font-size: 0.8rem;
	font-weight: 600;
	color: var(--tsv-text);
}

.tsv-help-legend-rows {
	display: flex;
	flex-direction: column;
	gap: 0.3rem;
	margin-bottom: 0.25rem;
}

.tsv-help-legend-row {
	display: flex;
	align-items: center;
	gap: 0.4rem;
}

.tsv-help-legend-label {
	color: var(--tsv-text);
}

.tsv-help-note {
	margin: 0.25rem 0 0.5rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	font-style: italic;
}

/* ── Live-run form (kept mounted, hidden in phase 1) ── */
.tsv-live {
	display: flex;
	flex-direction: column;
	gap: 0.4rem;
}

.tsv-live-field {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
}

.tsv-live-label {
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
}

#tsv-app .tsv-live-input {
	width: 9rem;
	max-width: 55%;
}

.tsv-live-buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 0.35rem;
	margin-top: 0.5rem;
}

.tsv-live-readout {
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	font-variant-numeric: tabular-nums;
}

.tsv-live-status {
	font-size: 0.85rem;
	color: var(--tsv-text-secondary);
	min-height: 1rem;
	white-space: pre-wrap;
}

.tsv-live-error {
	font-size: 0.85rem;
	color: #c0392b;
	min-height: 1rem;
	white-space: pre-wrap;
}

/* ── Live-run step area (step 3 paths list / step 5 outcome + cost) ── */
.tsv-live-steps {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
	margin-top: 0.25rem;
}

.tsv-live-note {
	font-size: 0.85rem;
	color: var(--tsv-text-secondary);
	white-space: pre-wrap;
}

.tsv-live-paths {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
}

#tsv-app button.tsv-live-path {
	text-align: left;
	font-variant-numeric: tabular-nums;
	font-size: 0.85rem;
	padding: 0.25rem 0.4rem;
	width: 100%;
}

#tsv-app button.tsv-live-path.tsv-live-path-selected {
	border-color: var(--tsv-text);
	font-weight: 600;
}

.tsv-live-cost {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 0.5rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
}

.tsv-live-cost-value {
	font-variant-numeric: tabular-nums;
	color: var(--tsv-text);
}

/* ── Live-run activity log (issuer-tagged command strip: who drove each action — you / agent / cli, in seq order) ── */
.tsv-live-activity {
	display: flex;
	flex-direction: column;
	gap: 0.2rem;
	margin-top: 0.25rem;
}

.tsv-live-activity-list {
	list-style: none;
	margin: 0;
	padding: 0;
	max-height: 7rem;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 0.1rem;
}

.tsv-live-activity-line {
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	font-variant-numeric: tabular-nums;
	padding: 0.05rem 0.1rem;
	border-radius: 0.2rem;
}

/* A newly-arrived FOREIGN (agent/cli) command line flashes once so a following viewer notices it. The li is
   recreated every render, so the animation class plays exactly once on creation (controls.ts renderActivity).
   Theme-safe: the warm accent --tsv-highlight (set per palette in shell.ts) is mixed to a translucent wash so it
   reads on either surface and fades to nothing. */
@keyframes tsv-activity-flash {
	from {
		background: color-mix(in srgb, var(--tsv-highlight) 35%, transparent);
	}
	to {
		background: transparent;
	}
}

.tsv-live-activity-line-flash {
	animation: tsv-activity-flash 1.2s ease-out;
}

/* ── Live-run active-faults list (ux.md § Faults: one row per injected fault + a remove button, in the build panel) ── */
.tsv-live-faults {
	display: flex;
	flex-direction: column;
	gap: 0.2rem;
	margin-top: 0.25rem;
}

.tsv-live-faults-list {
	display: flex;
	flex-direction: column;
	gap: 0.15rem;
}

.tsv-live-fault {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.4rem;
	font-size: 0.8rem;
	font-variant-numeric: tabular-nums;
}

.tsv-live-fault-label {
	color: var(--tsv-text);
}

#tsv-app button.tsv-live-fault-remove {
	padding: 0 0.3rem;
	line-height: 1.4;
	font-size: 0.75rem;
	color: var(--tsv-text-secondary);
}

/* ── Inspector fault group (ux.md § Faults: "Make this entity" / "Cut or slow this link"; live runs only) ── */
.tsv-inspector-faults {
	display: flex;
	flex-wrap: wrap;
	gap: 0.3rem;
	margin-top: 0.15rem;
}

#tsv-app button.tsv-inspector-fault {
	font-size: 0.8rem;
	padding: 0.2rem 0.4rem;
}

/* ── Live-service connection indicator (top bar) ── */
.tsv-conn {
	font-size: 0.78rem;
	font-variant-numeric: tabular-nums;
	padding: 0.1rem 0.4rem;
	border-radius: 0.3rem;
	white-space: nowrap;
}

.tsv-conn-connected {
	color: #1e8e3e;
}

.tsv-conn-connecting {
	color: var(--tsv-text-secondary);
}

.tsv-conn-disconnected {
	color: #c0392b;
}

.tsv-conn-neutral {
	color: var(--tsv-text-secondary);
}

/* ── Sweep chart main container ── */
.tsv-chart-host {
	display: flex;
	flex-direction: column;
	width: 100%;
	height: 100%;
	padding: 0.75rem;
}

.tsv-chart-plot {
	flex: 1 1 auto;
	min-height: 0;
	min-width: 0;
}

.tsv-chart-legend {
	flex: 0 0 auto;
	max-height: 9rem;
	overflow-y: auto;
	margin-top: 0.5rem;
}

.tsv-chart-empty {
	flex: 1;
	display: none;
	align-items: center;
	justify-content: center;
	text-align: center;
	padding: 2rem;
	color: var(--tsv-text-secondary);
}

/* uPlot's legend/axis colours ride the shell theme variables (the chart injects only structural CSS). */
#tsv-chart .u-legend,
#tsv-chart .u-legend .u-value {
	color: var(--tsv-text);
}

#tsv-chart .u-axis {
	color: var(--tsv-text-secondary);
}

/* ── Sweep panel controls ── */
.tsv-sweep-row {
	display: flex;
	flex-direction: column;
	gap: 0.3rem;
}

.tsv-sweep-label {
	font-size: 0.75rem;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--tsv-text-secondary);
}

.tsv-sweep-control {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
}

.tsv-sweep-series {
	display: flex;
	flex-direction: column;
	gap: 0.2rem;
}

.tsv-sweep-check {
	font-size: 0.85rem;
	display: flex;
	align-items: center;
	gap: 0.3rem;
}

.tsv-sweep-note {
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

.tsv-sweep-status {
	color: #c0392b;
	font-size: 0.85rem;
	min-height: 1rem;
	white-space: pre-wrap;
}

#tsv-summary {
	font-size: 0.85rem;
	color: var(--tsv-text-secondary);
	line-height: 1.5;
}

#tsv-summary dl {
	margin: 0;
	display: grid;
	grid-template-columns: auto 1fr;
	gap: 0.15rem 0.75rem;
}

#tsv-summary dt {
	color: var(--tsv-text-secondary);
}

#tsv-summary dd {
	margin: 0;
	color: var(--tsv-text);
	font-variant-numeric: tabular-nums;
}

#tsv-search-miss {
	color: #c0392b;
	font-size: 0.8rem;
	min-height: 1rem;
}

.tsv-tooltip {
	background: var(--tsv-surface);
	color: var(--tsv-text);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	padding: 0.35rem 0.5rem;
	font-size: 0.8rem;
	line-height: 1.4;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
	max-width: 16rem;
}

/* ── View toolbar (shell.ts; top-left over the graph: camera buttons + Find box + phase-3 Focus/Filter/Lens stubs) ── */
/* A SIBLING of the graph cell (grid-area: graph), like #tsv-legend-host, so teardown()'s graph.textContent clear
   never wipes it. The host passes pointer events through; only the toolbar + strip (pointer-events: auto) catch them.
   The one-time gesture strip sits full-width at the top; while it shows (.tsv-has-strip) the toolbar drops below it. */
#tsv-toolbar-host {
	grid-area: graph;
	position: relative;
	pointer-events: none;
	z-index: 6;
	overflow: hidden;
}

.tsv-toolbar {
	position: absolute;
	left: 0.75rem;
	top: 0.75rem;
	max-width: calc(100% - 1.5rem);
	pointer-events: auto;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.3rem;
}

#tsv-toolbar-host.tsv-has-strip .tsv-toolbar {
	top: 2.75rem;
}

#tsv-app .tsv-toolbar-button {
	min-width: 2rem;
}

/* The Lens toolbar button when the sticky lens is on: the filled/pressed look (mirrors the mode-tab active state),
   so the toggle's state is visible. The momentary Shift lens leaves the button alone. */
#tsv-app .tsv-toolbar-button.tsv-lens-active {
	background: var(--tsv-text);
	color: var(--tsv-surface);
	border-color: var(--tsv-text);
}

/* The large-network Focus control: a "Focus" label + a <select>, both catching pointer events within the toolbar. */
.tsv-toolbar-focus-group {
	display: flex;
	align-items: center;
	gap: 0.3rem;
	pointer-events: auto;
}

.tsv-toolbar-focus-group > span {
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
}

#tsv-app .tsv-toolbar-select {
	font-size: 0.8rem;
	padding: 0.25rem 0.3rem;
}

/* The large-network Filter control: a "Filter ▾" trigger, an absolutely-positioned popup of number-input rows, and a
   count chip. position:relative anchors the popup; every piece catches pointer events within the toolbar. */
.tsv-toolbar-filter-group {
	position: relative;
	display: flex;
	align-items: center;
	gap: 0.3rem;
	pointer-events: auto;
}

.tsv-filter-popup {
	position: absolute;
	top: 100%;
	left: 0;
	margin-top: 0.25rem;
	z-index: 20;
	min-width: 12rem;
	padding: 0.4rem;
	display: flex;
	flex-direction: column;
	gap: 0.3rem;
	background: var(--tsv-surface);
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}

.tsv-filter-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.4rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
}

#tsv-app .tsv-filter-row input {
	width: 5rem;
	font-size: 0.8rem;
	padding: 0.2rem 0.3rem;
}

/* The count chip ("showing M of N") with its clear (×) button; the shell shows it only while a filter is active. */
.tsv-filter-chip {
	display: flex;
	align-items: center;
	gap: 0.25rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	padding: 0.15rem 0.1rem 0.15rem 0.5rem;
	border: 1px solid var(--tsv-border);
	border-radius: 999px;
	background: var(--tsv-surface);
}

#tsv-app .tsv-filter-chip-clear {
	min-width: 0;
	padding: 0 0.3rem;
	line-height: 1.2;
}

.tsv-toolbar-sep {
	align-self: stretch;
	width: 1px;
	min-height: 1.5rem;
	margin: 0 0.15rem;
	background: var(--tsv-border);
}

/* The Find box: the input with its miss note stacked under it; the note takes no space until it has text. */
.tsv-toolbar-find {
	display: flex;
	flex-direction: column;
	gap: 0.1rem;
}

#tsv-app .tsv-toolbar-find #tsv-search {
	min-width: 9rem;
}

.tsv-toolbar-find #tsv-search-miss {
	min-height: 0;
}

/* The one-time gesture strip, full-width across the top of the graph (replaces the old bottom-right hint). */
.tsv-camera-strip {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	pointer-events: auto;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 0.5rem;
	padding: 0.4rem 0.75rem;
	background: var(--tsv-surface);
	color: var(--tsv-text-secondary);
	border-bottom: 1px solid var(--tsv-border);
	font-size: 0.8rem;
}

#tsv-app .tsv-camera-strip-dismiss {
	min-width: 0;
	padding: 0 0.3rem;
	line-height: 1.2;
}

/* ── Lens ring (shell.ts; the round outline that follows the cursor while the magnifying lens is active) ── */
/* A SIBLING of the graph cell (grid-area: graph), like #tsv-toolbar-host, so teardown()'s graph.textContent clear
   never wipes it. It passes pointer events through (the ring must never catch a pan/hover) and clips the ring at
   the graph edge. z-index 5: above the canvas (0) and the mark layer (4), below the toolbar/legend (6) and tooltip
   (10) — purely a paint order, since pointer-events is none. */
#tsv-lens-host {
	grid-area: graph;
	position: relative;
	pointer-events: none;
	z-index: 5;
	overflow: hidden;
}

/* The ring itself: an outline-only circle centred on the cursor (left/top = the cursor's viewport px within the
   graph, then pulled back by half its own size so the centre sits under the cursor). Its diameter tracks the lens
   radius, set inline by shell.ts. Colours ride the chrome vars so it re-themes; the faint 1px surface halo keeps it
   visible over both dark hubs and the light surface. */
.tsv-lens-ring {
	position: absolute;
	box-sizing: border-box;
	border-radius: 50%;
	pointer-events: none;
	transform: translate(-50%, -50%);
	border: 1.5px solid var(--tsv-text-secondary);
	box-shadow: 0 0 0 1px var(--tsv-surface);
	opacity: 0.6;
}

/* Fine aiming (shell.ts; hold Ctrl while the lens is on): hide the OS cursor so the developer aims with the ring, not
   the invisible, diverged OS cursor. "!important" because sigma writes the container's inline cursor on every hover
   update — a normal rule would lose to that inline style, an important author rule wins over it. */
#tsv-graph.tsv-lens-fine {
	cursor: none !important;
}

.tsv-webgl-missing {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	text-align: center;
	padding: 2rem;
	color: var(--tsv-text-secondary);
}

/* ── Role-ring / vote-badge overlay (render tier's marks.ts; positioned by JS, coloured inline) ── */
/* The layer sits above the canvas (z-index 0) but below the toolbar/legend (z 6) and the tooltip (10), and
   passes every pointer through so it never intercepts a pan/hover meant for the graph. */
.tsv-mark-layer {
	position: absolute;
	inset: 0;
	pointer-events: none;
	overflow: hidden;
	z-index: 4;
}

/* One node's ring: an outline-only circle centred on the node (left/top = the node's viewport px, then
   translated back by half its own size). Border width/style/colour are set inline per ring; a badges-only
   mark has border: none. */
.tsv-mark {
	position: absolute;
	box-sizing: border-box;
	border-radius: 50%;
	pointer-events: none;
	transform: translate(-50%, -50%);
}

/* The badge row, anchored just outside the ring's top-right. */
.tsv-mark-badges {
	position: absolute;
	top: 0;
	left: 100%;
	display: flex;
	gap: 1px;
	pointer-events: none;
}

/* A fixed-size badge chip (does not scale with zoom — stays readable); background + glyph colour set inline. */
.tsv-mark-badge {
	width: 12px;
	height: 12px;
	border-radius: 3px;
	font-size: 9px;
	line-height: 12px;
	text-align: center;
	font-weight: 600;
}

.tsv-replay {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	font-size: 0.85rem;
}

.tsv-replay-disabled {
	opacity: 0.55;
}

.tsv-transport {
	display: flex;
	align-items: center;
	gap: 0.4rem;
	flex-wrap: wrap;
}

.tsv-replay-time {
	color: var(--tsv-text-secondary);
	font-variant-numeric: tabular-nums;
}

/* ── Five-step task panel (bound to core/steps.ts) ── */
.tsv-steps {
	display: flex;
	flex-direction: column;
	gap: 0.3rem;
}

.tsv-step {
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	background: var(--tsv-surface);
	overflow: hidden;
}

/* The current step stands out; unreached steps read as inert (muted). */
.tsv-step-current {
	border-color: var(--tsv-text-secondary);
}

.tsv-step-unreached {
	opacity: 0.55;
}

#tsv-app .tsv-step-head {
	display: flex;
	align-items: center;
	gap: 0.4rem;
	width: 100%;
	text-align: left;
	border: none;
	border-radius: 0;
	background: transparent;
	padding: 0.4rem 0.5rem;
	font: inherit;
}

/* Only a done step's head is an actionable button (reopen); current/unreached heads are plain divs. */
#tsv-app button.tsv-step-head {
	cursor: pointer;
}

#tsv-app button.tsv-step-head:hover {
	background: var(--tsv-page);
	border: none;
}

.tsv-step-num {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 1.3rem;
	height: 1.3rem;
	flex: 0 0 auto;
	border-radius: 50%;
	border: 1px solid var(--tsv-border);
	font-size: 0.75rem;
	font-variant-numeric: tabular-nums;
	color: var(--tsv-text-secondary);
}

.tsv-step-current .tsv-step-num {
	background: var(--tsv-text);
	color: var(--tsv-surface);
	border-color: var(--tsv-text);
}

.tsv-step-done .tsv-step-num {
	color: var(--tsv-text);
}

.tsv-step-title {
	font-weight: 600;
	flex: 1 1 auto;
}

.tsv-step-chevron {
	flex: 0 0 auto;
	color: var(--tsv-text-secondary);
	font-size: 0.75rem;
}

.tsv-step-summary {
	padding: 0 0.6rem 0.5rem 2.2rem;
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

.tsv-step-body {
	display: flex;
	flex-direction: column;
	gap: 0.4rem;
	padding: 0 0.6rem 0.6rem 2.2rem;
}

.tsv-step-line {
	color: var(--tsv-text);
	font-size: 0.85rem;
	line-height: 1.4;
}

.tsv-step-note {
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

/*
 * The unnumbered payment heading above the numbered steps: same card language as a step (border + surface from
 * the .tsv-step base) but no numeral badge and no done/current/unreached phase styling — it is informational. A
 * little extra bottom gap sets it apart from the numbered sequence, and its picker body needs no numeral indent.
 */
.tsv-step-heading {
	margin-bottom: 0.2rem;
}

.tsv-step-heading .tsv-step-title {
	color: var(--tsv-text);
}

.tsv-step-heading .tsv-step-body {
	padding-left: 0.6rem;
}

/* The payment heading's recorded-payment picker (replaces the old session dropdown). */
.tsv-payment-list {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
}

#tsv-app .tsv-payment {
	width: 100%;
	text-align: left;
	font-variant-numeric: tabular-nums;
}

#tsv-app .tsv-payment-active {
	border-color: var(--tsv-text);
	font-weight: 600;
}

/* Step 4: the settle sub-phase checklist. */
.tsv-settle-checklist {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.2rem;
}

.tsv-settle-item {
	display: flex;
	justify-content: space-between;
	gap: 0.5rem;
	font-size: 0.8rem;
}

.tsv-settle-label {
	color: var(--tsv-text-secondary);
}

.tsv-settle-value {
	color: var(--tsv-text);
	font-variant-numeric: tabular-nums;
	text-align: right;
}

/* Step 5: the outcome line + action buttons. */
.tsv-outcome-line {
	font-weight: 600;
	font-size: 0.9rem;
	line-height: 1.35;
}

.tsv-step-buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 0.35rem;
	margin-top: 0.2rem;
}

#tsv-app .tsv-step-action {
	flex: 0 0 auto;
}

.tsv-replay-routes {
	list-style: none;
	margin: 0.25rem 0 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
}

#tsv-app .tsv-replay-route {
	width: 100%;
	text-align: left;
}

#tsv-app .tsv-replay-route-active {
	border-color: var(--tsv-text);
}

.tsv-replay-hint {
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

/* The voter-model breakdown below a settled lift's route: a reset list of participant voters plus one text line
   per member set. Text is the non-colour channel for a member's state, so it reads like the panel's other notes. */
.tsv-replay-voters {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	margin-top: 0.25rem;
}

.tsv-replay-voter-list {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.15rem;
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

.tsv-replay-voter-line {
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
	line-height: 1.4;
}

/* ── Bottom bar: narration line, transport, phase-segmented timeline, event log ── */
.tsv-bottombar-inner {
	display: flex;
	flex-direction: column;
	gap: 0.4rem;
	padding: 0.5rem 1rem;
	font-size: 0.85rem;
}

/* The plain-English sentence for the current head event; muted + lighter at rest (no event yet). */
.tsv-narration {
	font-weight: 600;
	min-height: 1.2rem;
	color: var(--tsv-text);
	line-height: 1.3;
}

.tsv-narration-resting {
	font-weight: 400;
	color: var(--tsv-text-secondary);
}

.tsv-transport-buttons {
	display: flex;
	gap: 0.25rem;
}

#tsv-app .tsv-transport-step {
	min-width: 2rem;
}

.tsv-replay-speed-group {
	display: flex;
	align-items: center;
	gap: 0.3rem;
	color: var(--tsv-text-secondary);
	font-size: 0.8rem;
}

/* The scrub is a native range input absolutely overlaid on the segmented background; only its thumb shows. */
.tsv-phase-timeline {
	position: relative;
	flex: 1 1 12rem;
	min-width: 8rem;
	height: 1.6rem;
}

.tsv-phase-segments {
	position: absolute;
	inset: 0;
	border: 1px solid var(--tsv-border);
	border-radius: 4px;
	overflow: hidden;
	background: var(--tsv-surface);
}

.tsv-phase-seg {
	position: absolute;
	top: 0;
	bottom: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 0.6rem;
	text-transform: uppercase;
	letter-spacing: 0.03em;
	color: var(--tsv-text-secondary);
	border-right: 1px solid var(--tsv-border);
	overflow: hidden;
	white-space: nowrap;
	pointer-events: none;
}

.tsv-phase-seg:last-child {
	border-right: none;
}

/* Subtle per-phase tints — the segment label names the phase, so colour is never the sole channel. */
.tsv-phase-seg[data-phase='search'] {
	background: rgba(37, 125, 224, 0.1);
}

.tsv-phase-seg[data-phase='promise'] {
	background: rgba(0, 184, 148, 0.12);
}

.tsv-phase-seg[data-phase='vote'] {
	background: rgba(242, 166, 0, 0.12);
}

.tsv-phase-seg[data-phase='settle'] {
	background: rgba(0, 138, 23, 0.14);
}

#tsv-app .tsv-phase-timeline .tsv-replay-scrub {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	margin: 0;
	background: transparent;
	-webkit-appearance: none;
	appearance: none;
	cursor: pointer;
}

.tsv-phase-timeline .tsv-replay-scrub::-webkit-slider-runnable-track {
	height: 100%;
	background: transparent;
}

.tsv-phase-timeline .tsv-replay-scrub::-moz-range-track {
	height: 100%;
	background: transparent;
}

.tsv-phase-timeline .tsv-replay-scrub::-webkit-slider-thumb {
	-webkit-appearance: none;
	appearance: none;
	width: 0.5rem;
	height: 1.6rem;
	border-radius: 2px;
	background: var(--tsv-text);
	border: 1px solid var(--tsv-surface);
	cursor: pointer;
}

.tsv-phase-timeline .tsv-replay-scrub::-moz-range-thumb {
	width: 0.5rem;
	height: 1.6rem;
	border-radius: 2px;
	background: var(--tsv-text);
	border: 1px solid var(--tsv-surface);
	cursor: pointer;
}

.tsv-eventlog {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
}

#tsv-app .tsv-eventlog-toggle {
	align-self: flex-start;
	border: 1px solid transparent;
	background: transparent;
	padding: 0.1rem 0.3rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
}

#tsv-app .tsv-eventlog-toggle:hover {
	border-color: var(--tsv-border);
}

.tsv-eventlog-list {
	list-style: none;
	margin: 0;
	padding: 0;
	max-height: 7rem;
	overflow-y: auto;
	display: flex;
	flex-direction: column;
	gap: 0.1rem;
}

.tsv-eventlog.tsv-eventlog-collapsed .tsv-eventlog-list {
	display: none;
}

#tsv-app .tsv-eventlog-line {
	width: 100%;
	text-align: left;
	border: 1px solid transparent;
	background: transparent;
	padding: 0.1rem 0.35rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	font-variant-numeric: tabular-nums;
}

#tsv-app .tsv-eventlog-line:hover {
	background: var(--tsv-page);
	border-color: var(--tsv-border);
}

#tsv-app .tsv-eventlog-line.tsv-eventlog-current {
	color: var(--tsv-text);
	border-color: var(--tsv-text);
}

/* ── Legend panel (controls.ts; bottom-left over the graph, its own collapse + "Colour by" chooser) ── */
/* NOTE: the legend owns the bottom-LEFT corner outright now — the camera chrome moved to the TOP of the graph (the
   top-left view toolbar and the full-width one-time strip, both in #tsv-toolbar-host). The host sits above the mark
   layer (z 4); its z-index 6 keeps the panel's <select> + collapse clickable. The host passes pointer events
   through; only the panel itself (pointer-events: auto) catches it. */
#tsv-legend-host {
	grid-area: graph;
	position: relative;
	pointer-events: none;
	z-index: 6;
	overflow: hidden;
}

/* "Arranging network…" indicator: a small, non-blocking pill centred near the top of the graph cell, shown while
   a freshly-loaded network settles into its layout (ux.md § Large networks item 4). A sibling of the graph cell
   (grid-area: graph), so teardown()'s graph.textContent clear can never remove it; pointer-events: none keeps the
   graph interactive underneath. Colours follow the theme via the chrome CSS vars. */
#tsv-arranging {
	grid-area: graph;
	justify-self: center;
	align-self: start;
	margin-top: 0.75rem;
	z-index: 7;
	pointer-events: none;
	padding: 0.3rem 0.7rem;
	background: var(--tsv-surface);
	color: var(--tsv-text-secondary);
	border: 1px solid var(--tsv-border);
	border-radius: 999px;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
	font-size: 0.8rem;
}

.tsv-legend-panel {
	position: absolute;
	left: 0.75rem;
	bottom: 0.75rem;
	pointer-events: auto;
	max-width: 15rem;
	max-height: 60%;
	overflow-y: auto;
	background: var(--tsv-surface);
	color: var(--tsv-text);
	border: 1px solid var(--tsv-border);
	border-radius: 6px;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
	font-size: 0.8rem;
}

.tsv-legend-header {
	display: flex;
	align-items: center;
	gap: 0.4rem;
	padding: 0.4rem 0.5rem;
	border-bottom: 1px solid var(--tsv-border);
}

.tsv-legend-title {
	font-size: 0.75rem;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--tsv-text-secondary);
	margin-right: auto;
}

#tsv-app .tsv-legend-colourby {
	padding: 0.15rem 0.3rem;
	font-size: 0.75rem;
	max-width: 8rem;
}

#tsv-app .tsv-legend-collapse {
	min-width: 1.5rem;
	padding: 0.1rem 0.35rem;
	line-height: 1.2;
}

.tsv-legend-rows {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	padding: 0.4rem 0.5rem;
}

.tsv-legend-row {
	display: flex;
	align-items: center;
	gap: 0.4rem;
}

.tsv-legend-label {
	color: var(--tsv-text);
	line-height: 1.3;
}

/* Collapsed: hide the rows and the chooser (kept built), and drop the header's divider. */
.tsv-legend-panel.tsv-legend-collapsed .tsv-legend-rows,
.tsv-legend-panel.tsv-legend-collapsed .tsv-legend-colourby {
	display: none;
}

.tsv-legend-panel.tsv-legend-collapsed .tsv-legend-header {
	border-bottom: none;
}

/* The base swatch: a small filled rounded rect. entity-fill / tally-colour just set a background inline. The
   modifier classes below are defined AFTER the base, so at equal specificity their source order wins. */
.tsv-legend-swatch {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	flex: 0 0 auto;
	width: 16px;
	height: 12px;
	border-radius: 2px;
}

/* entity-ring: an outline-only circle; its border (style/width/colour) is set inline per role. */
.tsv-legend-swatch-ring {
	width: 14px;
	height: 14px;
	border-radius: 50%;
	background: transparent;
}

/* entity-badge: a glyph chip (the marks.ts .tsv-mark-badge idiom); background + glyph colour set inline. */
.tsv-legend-swatch-badge {
	width: 12px;
	height: 12px;
	border-radius: 3px;
	font-size: 9px;
	line-height: 12px;
	font-weight: 600;
}

/* entity-size: two neutral dots of different radius (no single hue). */
.tsv-legend-swatch-size {
	gap: 2px;
	background: transparent;
}

.tsv-legend-dot {
	display: inline-block;
	border-radius: 50%;
}

.tsv-legend-dot-small {
	width: 5px;
	height: 5px;
}

.tsv-legend-dot-large {
	width: 9px;
	height: 9px;
}

/* tally-thickness: a thick capacity bar (background set inline). */
.tsv-legend-swatch-thickness {
	height: 6px;
	border-radius: 3px;
}

/* tally-arrow: a stock→foil arrow glyph (colour set inline). */
.tsv-legend-swatch-arrow {
	background: transparent;
	font-size: 0.85rem;
	font-weight: 700;
}

/* ── Inspector panel (replay/inspector-view.ts; rendered into #tsv-inspector-body on a pinned selection) ── */
/* Every colour is a --tsv-* variable, so a theme switch re-themes the panel with no JS repaint. */
.tsv-inspector-empty {
	color: var(--tsv-text-secondary);
	font-size: 0.85rem;
	line-height: 1.4;
}

.tsv-inspector-head {
	font-size: 0.95rem;
	font-weight: 600;
	color: var(--tsv-text);
	margin-bottom: 0.5rem;
}

.tsv-inspector-section {
	margin-bottom: 0.6rem;
}

/* The subhead reuses .tsv-section-title's look; here it only adds spacing above each section. */
.tsv-inspector-subhead {
	margin-top: 0.1rem;
}

.tsv-inspector-row {
	color: var(--tsv-text);
	font-size: 0.8rem;
	line-height: 1.35;
	padding: 0.05rem 0.1rem;
	font-variant-numeric: tabular-nums;
}

.tsv-inspector-role {
	color: var(--tsv-text);
	font-size: 0.8rem;
	line-height: 1.35;
}

/* Clickable what-happened lines and Balances rows: full-width left-aligned buttons, mirroring .tsv-eventlog-line. */
#tsv-app .tsv-inspector-event,
#tsv-app .tsv-inspector-balance {
	width: 100%;
	text-align: left;
	border: 1px solid transparent;
	background: transparent;
	padding: 0.1rem 0.35rem;
	font-size: 0.8rem;
	color: var(--tsv-text-secondary);
	font-variant-numeric: tabular-nums;
}

#tsv-app .tsv-inspector-event:hover,
#tsv-app .tsv-inspector-balance:hover {
	background: var(--tsv-page);
	border-color: var(--tsv-border);
	color: var(--tsv-text);
}
`
