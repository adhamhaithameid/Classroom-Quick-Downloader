// filepath: extension/src/engines/v3/engine-v3.ts
/**
 * ============================================================================
 * ENGINE V3 — API-Enhanced Engine (Future)
 * ============================================================================
 *
 * V3 extends V2 with Google Classroom API integration for file discovery.
 *
 * The idea is simple but POWERFUL:
 * - V2 discovers files by scanning the DOM (which can miss things)
 * - V3 ALSO queries the Classroom API for the assignment's file list
 * - If the API returns files that V2 didn't find in the DOM, V3 knows
 *   there are hidden/lazy-loaded files and can handle them
 *
 * This solves the #1 frustration with the current system: files that
 * are "there" but not visible until you scroll down or click "Show more."
 *
 * CURRENT STATUS: activation-gated assist (S13). The registry activates this
 * engine ONLY when isApiConfigured() (see api/config.ts) AND the user
 * explicitly selected the 'API (beta)' Engine Mode (consent, #398). Once
 * active, EngineV3 is the COMPOSITION ROOT for the ApiDetector
 * (src/strategies/detect/api-detector.ts): it wires the real token provider
 * and its own discovery service into the detector's deps, pre-resolves the
 * token+snapshot cache during init on student-work views (the refresh
 * contract — observe never fetches), and runs the detector's observe pass
 * over V2's tracked posts to publish the 'api-corroboration' LayerTraces on
 * the debug/explanation surface (getApiCorroborationTrace).
 *
 * RENDERED-FLAGS WIRING (csaa.1 / p8tq, DONE — this supersedes the old
 * "floor does not yet alter rendered flags" scoping): V2 exposes an optional
 * `flagCorroborator` Detector that its private pipeline (ingestPost →
 * detectFlags → scoreFlagsForPost) hands through as the optional observe
 * path. This engine assigns its ApiDetector in the constructor and runs one
 * V2-level fullScan after each snapshot refresh (rescanCorroboratedFlags),
 * so badges scored before the cache was warm upgrade late-but-never-wrong.
 * The additive-only floor contract is pinned in strategies/api-detector
 * tests; the rendered wiring is pinned in tests/v2-flag-corroborator.test.ts.
 * The debug-surface pass (runApiCorroborationPass → getApiCorroborationTrace)
 * remains as the explanation surface alongside the rendered floor.
 *
 * PRIVACY (#398): token acquisition is non-interactive and happens ONLY on
 * student-work views while v3 is active — never on other views, never in the
 * background. The full privacy model lives in docs/engine/api-assist-setup.md.
 *
 * Still required for full API-enhanced discovery (Phase 8-9):
 * 1. Owner OAuth setup (identity permission + oauth2 client_id — setup doc)
 * 2. Rate limiting (Google API quotas are strict)
 *
 * @author Adham — planning for the future while building the present
 * @since v4.2.1 (planned)
 */

import {
  ViewKind,
  type CQDEngine,
  type PostNode,
  type FlagDecision,
  type PlacementDecision,
  type DecisionTrace,
  type LayerTrace,
} from '../types';
import type { DetectContext, PostObservation } from '../../contracts/detection';
import { ApiDetector } from '../../strategies/detect/api-detector';
import { keywordDetector } from '../../detect/keyword/keyword-detector';
import { EngineV2 } from '../v2/engine-v2';
import { getEngineBase } from '../engine-base';
import { reconcileApiFiles } from './file-reconciler';
import type { ClassroomApiSnapshot, ClassroomApiTokenProvider } from './api';
import { ChromeIdentityTokenProvider } from './api/token-provider';
import {
  createDefaultApiDiscoveryService,
  publishStudentWorkApiSnapshot,
  resolveClassroomApiRouteContext,
  sharedClassroomRateLimiter,
  type ApiDiscoveryService,
} from './api';

// ============================================================================
// V3 ENGINE — Extends V2 with API integration
// ============================================================================

/**
 * EngineV3 — V2 + Google Classroom API.
 *
 * This EXTENDS V2 rather than replacing it. All DOM-based functionality
 * comes from V2. V3 adds an API correlation layer on top.
 */
export class EngineV3 implements CQDEngine {
  readonly name = 'engine-v3';
  readonly version = '4.2.1-stub';

  /**
   * The V2 engine that handles all DOM-based functionality.
   * V3 delegates to V2 for everything except API-enhanced discovery.
   */
  private v2: EngineV2;
  private apiDiscovery: ApiDiscoveryService;
  private latestApiSnapshot: ClassroomApiSnapshot | null = null;
  private currentView: ViewKind | null = null;

  /**
   * The S13 API-assist detector, composed here (composition root — see the
   * header). Base detector: the shared keywordDetector (stateless, the same
   * instance V2 resets on teardown). deps feed off this engine's own token
   * provider and discovery result, so refresh() adds NO extra network
   * round-trip for the snapshot — only the (Chrome-cached, non-interactive)
   * token check.
   */
  private apiDetector: ApiDetector;
  private tokenProvider: ClassroomApiTokenProvider;

  /** Per-post ApiDetector observations from the latest corroboration pass. */
  private apiCorroboration: Map<string, PostObservation> = new Map();

  constructor() {
    this.v2 = new EngineV2();
    this.apiDiscovery = createDefaultApiDiscoveryService();
    this.tokenProvider = new ChromeIdentityTokenProvider();
    this.apiDetector = new ApiDetector(keywordDetector, {
      getToken: () => this.tokenProvider.getAccessToken(false),
      getSnapshot: async () => this.latestApiSnapshot,
    });
    // csaa.1 / p8tq: rendered decisions now flow through the ApiDetector, so
    // its additive-only floor upgrades real-but-sub-threshold comment
    // findings. Plain V2 (no API layer) never sets the field.
    this.v2.flagCorroborator = this.apiDetector;
  }

  // ========================================================================
  // LIFECYCLE (delegated to V2)
  // ========================================================================

  async init(viewKind: ViewKind, signal: AbortSignal): Promise<void> {
    await this.v2.init(viewKind, signal);
    this.currentView = viewKind;
    await this.refreshApiSnapshot(signal);
    // Corroborate whatever posts V2's init scan already tracked. On a live
    // signal this is the real init scan; on an aborted one (tests, teardown
    // races) it is a no-op and fullScan picks the posts up instead.
    this.runApiCorroborationPass();
    this.rescanCorroboratedFlags();
    // v3-base (2026-11-18 design): merge the snapshot's submission files into
    // the tracked post AFTER the re-scan (the scan re-ingests posts and would
    // otherwise wipe what an earlier pass merged).
    this.applyApiFileReconciliation();
    // csaa.6 / bug 2.2: the whole-classroom button is driven by the
    // ORCHESTRATOR (orchestrator.syncClassroomButton, on the view-change
    // path) for every EngineV2-DOM mode — v2 and v3 alike. This engine no
    // longer calls ensureClassroomButton: the orchestrator knows the mode
    // and the API-config gate, and double-driving from here would be
    // redundant work on every init/scan.

    console.log(
      `[Engine V3] Initialized for view: ${viewKind} (API assist: ${this.latestApiSnapshot ? 'snapshot ready' : 'fallback to DOM'})`,
    );
  }

  destroy(): void {
    this.v2.destroy();
    this.apiDiscovery.clear();
    this.apiDetector.reset();
    this.latestApiSnapshot = null;
    this.currentView = null;
    this.apiCorroboration.clear();
    publishStudentWorkApiSnapshot(null);
    sharedClassroomRateLimiter.reset();
    // Button removal is the orchestrator's job too (syncClassroomButton on
    // view change / stop) — see the note in init().
    console.log('[Engine V3] Destroyed');
  }

  // ========================================================================
  // MUTATIONS & SCANNING (delegated to V2)
  // ========================================================================

  handleMutations(mutations: MutationRecord[]): void {
    this.v2.handleMutations(mutations);
    // v3-base (2026-11-18 design): a targeted re-scan re-ingests touched posts
    // and REPLACES their file list from the DOM (ingestPost), which would
    // revert the API union until the next fullScan — the Download All count
    // would flap (3 → 2 → 3). Re-apply right after; the flag/view/snapshot/
    // single-post gates inside make this a no-op when OFF (and the known
    // phase-2 edges — corrections path, details: post — stay out of scope).
    this.applyApiFileReconciliation();
  }

  fullScan(): void {
    this.v2.fullScan();
    // Button re-checks on SPA navigation live in the orchestrator
    // (syncClassroomButton) — see the note in init().
    if (this.currentView && isStudentWorkView(this.currentView)) {
      // Refresh the cache, THEN corroborate the posts V2 just tracked — the
      // pass reads the detector's cache, so it must not race the refresh.
      void this.refreshApiSnapshot().then(() => {
        this.runApiCorroborationPass();
        this.rescanCorroboratedFlags();
        // v3-base: after the re-scan, same ordering reason as init().
        this.applyApiFileReconciliation();
      });
    }
  }

  // ========================================================================
  // DATA ACCESSORS (delegated to V2)
  // ========================================================================

  getTrackedPosts(): PostNode[] {
    return this.v2.getTrackedPosts();
  }

  getPlacementDecisions(): PlacementDecision[] {
    return this.v2.getPlacementDecisions();
  }

  getFlagDecisions(): FlagDecision[] {
    return this.v2.getFlagDecisions();
  }

  getDecisionTrace(postId: string): DecisionTrace | null {
    return this.v2.getDecisionTrace(postId);
  }

  getLatestApiSnapshot(): ClassroomApiSnapshot | null {
    return this.latestApiSnapshot;
  }

  /**
   * The 'api-corroboration' LayerTrace ApiDetector produced for this post on
   * the last corroboration pass, or null when the API had nothing to add
   * (denied token, no snapshot, post never observed). Debug/explanation
   * surface only — see the scoping note in the header.
   */
  getApiCorroborationTrace(postId: string): LayerTrace | null {
    const observation = this.apiCorroboration.get(postId);
    if (!observation?.debug) return null;
    return observation.debug.find((t) => t.layerName === 'api-corroboration') ?? null;
  }

  private async refreshApiSnapshot(signal?: AbortSignal): Promise<void> {
    const viewAtStart = this.currentView;
    if (!viewAtStart || !isStudentWorkView(viewAtStart)) {
      this.latestApiSnapshot = null;
      this.apiDetector.reset();
      publishStudentWorkApiSnapshot(null);
      return;
    }

    const context = resolveClassroomApiRouteContext(window.location.href);
    if (!context) {
      this.latestApiSnapshot = null;
      this.apiDetector.reset();
      publishStudentWorkApiSnapshot(null);
      return;
    }

    try {
      const discovered = await this.apiDiscovery.discover(context, { signal });
      // The route died while discovery was in flight (destroy() or SPA
      // navigation): publishing would re-arm the dead route's snapshot the
      // teardown just cleared (bead trgm). Abort and view change both land
      // here — discover ignores the signal's success path.
      if (signal?.aborted || this.currentView !== viewAtStart) return;
      this.latestApiSnapshot = discovered;
      publishStudentWorkApiSnapshot(this.latestApiSnapshot);
      // The refresh contract: pre-resolve the detector cache AFTER the
      // snapshot exists. deps.getSnapshot returns the already-fetched
      // snapshot, so this adds no second discovery request.
      await this.apiDetector.refresh();
    } catch (error) {
      if (signal?.aborted) return;
      console.warn('[Engine V3] API base discovery failed:', error);
    }
  }

  /**
   * Run ApiDetector.observe over every post V2 currently tracks. The
   * detector falls back to the base keyword observation verbatim whenever
   * the API has nothing usable (token denied, snapshot missing/stale, route
   * mismatch) — the pass is silent by construction. Results feed
   * getApiCorroborationTrace.
   */
  /**
   * csaa.1 / p8tq: one V2-LEVEL full scan after the snapshot refresh. The
   * first scan on a student-work view necessarily renders unfloored (the
   * snapshot is async); this re-detects every tracked post through the
   * corroborator now that its cache is warm, so late badges appear — never
   * wrong. V2-level ON PURPOSE: a V3 fullScan here would re-discover the
   * snapshot and re-arm this chain — an infinite ping-pong. Budget-bounded
   * like every scan; the freshness check makes the next refresh a no-op.
   */
  private rescanCorroboratedFlags(): void {
    this.v2.fullScan();
  }

  /**
   * v3-base (2026-11-18 design, "Target design" §1): merge the API snapshot's
   * submission attachments into the tracked post's file list — API truth can
   * ADD files the DOM misses. Runs ONLY when:
   *   - the engineBase flag is ON ('v3'; the shipped default 'v2' returns
   *     immediately — zero behavior change), and
   *   - the current view is a student-work view (the only views the snapshot
   *     covers), and
   *   - a snapshot exists (every matrix failure row — 401/403/offline/quota —
   *     leaves latestApiSnapshot null, so reconciliation silently degrades to
   *     DOM verbatim).
   * Mapping rule (design doc): reconciliation is per submission, and this
   * phase maps ONE submission ONLY when the page is an UNAMBIGUOUS single-
   * submission view — exactly one tracked post. Zero posts (nothing scanned)
   * or 2+ posts (a list view with no post-to-student mapping) skip; DOM stays
   * the source there (phase 2).
   * Cache-first: reconcileApiFiles + applyExternalFiles add NO API calls —
   * the snapshot comes from the existing discovery cache (pinned in
   * tests/v3-engine-base-files.test.ts, (a-cache)).
   */
  private applyApiFileReconciliation(): void {
    if (getEngineBase() !== 'v3') return;
    if (!this.currentView || !isStudentWorkView(this.currentView)) return;
    if (!this.latestApiSnapshot) return;
    // The snapshot is tied to a route, not to a post (9v3g, cheap partial).
    // Re-resolve the route now: after an SPA move to another submission the
    // cached snapshot belongs to the old one and must not add files here.
    const route = resolveClassroomApiRouteContext(window.location.href);
    if (
      !route ||
      route.studentSubmissionId !== this.latestApiSnapshot.context.studentSubmissionId
    ) {
      return;
    }

    const posts = this.v2.getTrackedPosts();
    if (posts.length !== 1) return;

    const post = posts[0];
    const added = reconcileApiFiles(this.latestApiSnapshot, post, Date.now());
    if (added.length > 0) this.v2.applyExternalFiles(post.id, added);
  }

  private runApiCorroborationPass(): void {
    if (!this.currentView || !isStudentWorkView(this.currentView)) return;

    for (const post of this.v2.getTrackedPosts()) {
      const ctx: DetectContext = { postId: post.id, viewKind: this.currentView };
      this.apiCorroboration.set(post.id, this.apiDetector.observe(post.element, ctx));
    }
  }

  // ========================================================================
  // API INTEGRATION STUBS (Phase 8-9)
  // ========================================================================

  /**
   * Query the Google Classroom API for course materials.
   *
   * STUB — will be implemented in Phase 8.
   *
   * The plan:
   * 1. Extract the courseId from the current URL
   * 2. Call courses.courseWork.list to get all assignments
   * 3. For each assignment, get the materials[] array
   * 4. Compare with V2's DOM-discovered files
   * 5. Create FileNodes for any files found via API but not DOM
   *
   * Rate limiting: Max 10 API calls per page load, cached for 5 min.
   *
   * @throws Error - Not yet implemented
   */
  // private async correlateWithApi(
  //   _viewKind: ViewKind,
  //   _signal: AbortSignal,
  // ): Promise<void> {
  //   throw new Error('[Engine V3] API integration not yet implemented');
  // }
}

function isStudentWorkView(viewKind: ViewKind): boolean {
  return viewKind === ViewKind.STUDENT_WORK_TEACHER ||
    viewKind === ViewKind.STUDENT_SUBMISSIONS;
}
