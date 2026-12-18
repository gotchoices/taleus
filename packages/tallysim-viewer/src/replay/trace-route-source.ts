/**
 * Build a {@link ReplayRouteSource} from a loaded trace — the loaded-trace half of the found-route wiring that
 * already exists for a live run. A live run hands the replay controller a route source built from the
 * originator's `QueryOutcome.plans` (`live/service-session.ts`'s `refreshRouteInputs`); this builds the exact
 * same shape from a recorded trace's `plan-found` events, so the controller's discovery isolate branch
 * (`controls.ts`'s `currentIsolate()` → `reconstructRoute` + `routeEdgeTallies`, via the de-anonymiser) draws a
 * loaded trace's found routes with real data, the same way it does for a live run.
 *
 * ── Why the replay tier (not `core/`) ──────────────────────────────────────────────────────────────
 * `core/` must not import `replay/`, and {@link ReplayRouteSource}/{@link RouteInput} live in the replay tier.
 * So, like `live/service-session.ts`, this builder sits outside `core/` and projects a {@link TraceIndex} (a
 * `core/` type) into the replay-tier route-source shape.
 *
 * ── A thin projection, no reconstruction ───────────────────────────────────────────────────────────
 * Each `plan-found` event already carries the originator's own plan as an ordered list of link **nonces**
 * (`path`) plus per-hop `terms` (format v3 — the originator owns the result, so this discloses nothing; see
 * `tallynet`'s `trace.ts`). This builder only reads those off the event into `RouteInput`s, best-first in the
 * order the producer emitted them (arrival order == ranked order, the producer's invariant). The actual node
 * path + tally decode is `routes.ts`'s job, driven lazily by the controller when a route is isolated.
 */

import type { TraceIndex } from '../core/trace-index.js'
import type { ReplayRouteSource } from './controls.js'
import type { RouteInput } from './routes.js'

/**
 * A {@link ReplayRouteSource} over a loaded trace's index. `routesForSession(code)`:
 *   - returns `undefined` when `code` is not a session the header declares (matching the live source's contract
 *     of `undefined` for an unknown code — the controller then isolates nothing);
 *   - otherwise returns one {@link RouteInput} per `plan-found` event of that session, in arrival order, each
 *     `{ from, to }` from the session's query entry and `{ linkNonces, terms }` from the event. A session with
 *     no `plan-found` events (a no-path / discovery-only session) yields `[]` — `isolateRoute(any)` is then a
 *     no-op, degrading cleanly.
 */
export function createTraceRouteSource(index: TraceIndex): ReplayRouteSource {
	return {
		routesForSession(sessionCode: string): readonly RouteInput[] | undefined {
			const query = index.queryFor(sessionCode)
			if (query === undefined) {
				return undefined
			}
			// NOTE: re-scans the session's events on every call, and `currentIsolate()` calls this a few times per
			// frame while a route stays isolated. Fine for planned trace sizes (same O(events)-per-frame profile as
			// the existing ×4 active-set derivations); if a large trace stutters while a route is isolated during
			// playback, memoise the projection per session (safe — a loaded trace's index is immutable).
			const routes: RouteInput[] = []
			for (const event of index.eventsForSession(sessionCode)) {
				// Narrow to `plan-found` so `event.path` / `event.terms` are visible (every other event is path-less).
				if (event.type === 'plan-found') {
					routes.push({ from: query.from, to: query.to, linkNonces: event.path, terms: event.terms })
				}
			}
			return routes
		},
	}
}
