// filepath: entrypoints/popup/App.tsx

import { useEffect, useId, useMemo, useReducer, useRef, useState, useCallback, type KeyboardEvent, type MouseEvent } from 'react';
import { ignoreRejection } from '../../src/shared/ignore-rejection';
// Stillwater foundation (tokens, reset, focus, motion collapse) — shared
// with the options page; App.css keeps the popup's surface rules.
import '../../src/ui/stillwater.css';
import './App.css';
import logoSrc from '../../assets/CQD.png';
import logoGraySrc from '../../assets/CQD-gray.png';
import bmcLogoSrc from '../../assets/bmc-logo.svg';
import chromeSvg from '../../assets/Chrome.svg';
import firefoxSvg from '../../assets/Firefox.svg';
import edgeSvg from '../../assets/Edge.svg';
// 64 px WebP (shown at 20 px, sharp up to 3x DPR). Was a 568 KB 3024 px JPEG.
import avatarSrc from '../../assets/me.webp';
import {
  fetchChangelogDetailed,
  getMatchingRule,
  getRuleClasses,
  isVersionSeen,
  markAsSeen,
  getLatestChange,
  UPDATE_PILL_RULE,
  type ChangelogData,
  type ChangelogFetchResult
} from '../utils/changelog';
import {
  CHANGELOG_SEEN_KEY,
  UPDATE_STATE_KEY,
  type UpdateState,
} from '../utils/update-state';
import { updateTarget } from '../../src/update/update-state';
import { popupMessage } from './i18n';
import { CHANGELOG_SITE_URL, WEBSITE_BASE_URL } from '../utils/analytics/constants';
import { isApiConfigured } from '../../src/engines/v3/api/config';
import {
  loadSettings,
  saveSetting,
  watchSettings,
  type Settings,
} from '../../src/ui/settings/store';
import { MilestoneCelebration } from './MilestoneCelebration';
import { LifetimeTrackerCard } from './LifetimeTrackerCard';
import {
  deriveEngineRowView,
  deriveExtensionStatus,
  derivePopupView,
  POPUP_CORE_INITIAL,
  popupCoreReducer,
  type PopupEngineMode,
} from '../../src/ui/popup/view-state';
import { QUEUE_PORT_NAME, type QueueView } from '../../src/ui/popup/queue-port';
import { downloadOnlyTotals } from '../utils/analytics/download-counts';
import { HISTORY_KEY } from '../../src/history/history-store';

// External Links
const SURVEY_URL = 'https://forms.gle/wPU2b1Qxa7svHqJa6';
const GITHUB_REPO_URL =
  'https://github.com/adhamhaithameid/classroom-quick-downloader';
const GITHUB_PROFILE_URL = 'https://github.com/adhamhaithameid';
const GITHUB_STAR_URL = `${GITHUB_REPO_URL}/stargazers`;
const GITHUB_AVATAR_URL = avatarSrc;
const BUY_ME_COFFEE_URL = 'https://buymeacoffee.com/adhamhaithameid';
// Legal round 2, surface 01 T2: the ledger foot's "Full privacy policy" link
// (legal-round2.html). The store listing + this site page carry the policy;
// the ledger stays three lines and never inlines it.
const PRIVACY_POLICY_URL = `${WEBSITE_BASE_URL}/privacy`;

// Extension Store URLs for each browser
const EXTENSION_STORE_URLS = {
  chrome: 'https://chromewebstore.google.com/detail/classroom-quick-downloade/oemoongiefmpmomjikcjmkkkhffcbdid',
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/',
  edge: 'https://microsoftedge.microsoft.com/addons/detail/classroom-quick-downloade/ecojbijjkcjdolpeoiemnccgmaeomcmn',
};

type BrowserType = 'chrome' | 'firefox' | 'edge';

type BrowserDetection = {
  browser: BrowserType;
  isCertain: boolean;
};

function detectBrowser(): BrowserDetection {
  const ua = navigator.userAgent.toLowerCase();
  // Firefox detection - certain
  if (ua.includes('firefox')) {
    return { browser: 'firefox', isCertain: true };
  }
  // Edge detection - certain (edg/ for desktop, edga/ for Android, edgios/ for iOS)
  if (ua.includes('edg/') || ua.includes('edga/') || ua.includes('edgios/')) {
    return { browser: 'edge', isCertain: true };
  }
  // Brave sends a plain Chrome user agent; only navigator.brave tells them apart.
  const isBrave = typeof (navigator as Navigator & { brave?: unknown }).brave === 'object';
  // Chrome detection - only certain if explicitly Chrome
  if (ua.includes('chrome') && !ua.includes('opr') && !ua.includes('opera') && !isBrave) {
    return { browser: 'chrome', isCertain: true };
  }
  // Default to Chrome for other Chromium browsers - not certain
  return { browser: 'chrome', isCertain: false };
}

// Settings type + defaults live in the shared store (0h4d.1.8,
// src/ui/settings/store.ts) — popup and options consume the same source.

type ToggleRowProps = {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  loading?: boolean;
  primary?: boolean;
};

type StatItem = { id: string; label: string; value: number; color: string };

// Base colors - vibrant starting points for triadic harmony generation
const BASE_COLORS = [
  '#dc2626', // Red
  '#ea580c', // Orange
  '#d97706', // Amber
  '#65a30d', // Lime
  '#16a34a', // Green
  '#059669', // Emerald
  '#0d9488', // Teal
  '#0891b2', // Cyan
  '#0284c7', // Sky
  '#2563eb', // Blue
  '#4f46e5', // Indigo
  '#7c3aed', // Violet
  '#9333ea', // Purple
  '#c026d3', // Fuchsia
  '#db2777', // Pink
  '#e11d48', // Rose
  '#78350f', // Brown
  '#1e3a8a', // Navy
  '#064e3b', // Forest
  '#7f1d1d', // Maroon
];

// LocalStorage key for persistent color assignments
const COLOR_STORAGE_KEY = 'cqd_type_color_assignments_v2';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Convert hex to HSL
 */
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return { h: 0, s: 70, l: 50 };
  
  const r = parseInt(result[1], 16) / 255;
  const g = parseInt(result[2], 16) / 255;
  const b = parseInt(result[3], 16) / 255;
  
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }
  
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/**
 * Convert HSL to hex
 */
function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Generate triadic color - rotate hue by 120° or 240° (complementary positions on color wheel)
 */
function getTriadicColor(baseHex: string, position: number): string {
  const hsl = hexToHsl(baseHex);
  // Rotate hue by 120° * position for triadic harmony
  const newHue = (hsl.h + (120 * position)) % 360;
  return hslToHex(newHue, Math.min(hsl.s + 5, 85), Math.max(hsl.l, 40));
}

/**
 * Simple hash function to convert string to number
 */
function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

/**
 * Determine if a hex color is dark (needs white border) or light (needs black border)
 */
function isColorDark(hexColor: string): boolean {
  const hex = hexColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

/**
 * Calculate distance between two hex colors (simple RGB Euclidean distance)
 * Returns value between 0 (identical) and ~441 (opposite)
 */
function getColorDistance(hex1: string, hex2: string): number {
  const r1 = parseInt(hex1.slice(1, 3), 16);
  const g1 = parseInt(hex1.slice(3, 5), 16);
  const b1 = parseInt(hex1.slice(5, 7), 16);
  
  const r2 = parseInt(hex2.slice(1, 3), 16);
  const g2 = parseInt(hex2.slice(3, 5), 16);
  const b2 = parseInt(hex2.slice(5, 7), 16);
  
  return Math.sqrt(
    Math.pow(r1 - r2, 2) +
    Math.pow(g1 - g2, 2) +
    Math.pow(b1 - b2, 2)
  );
}

/**
 * Get distinct color for a file type, ensuring no collisions with already used colors
 * @param typeId - file type ID
 * @param position - position in the list (for triadic harmony)
 * @param usedColors - set of already assigned colors to avoid
 * @param assignments - in-memory color assignment map
 */
function getDistinctColorForTypeAtPosition(
  typeId: string, 
  position: number, 
  usedColors: Set<string>,
  assignments: Record<string, string>
): string {
  const key = `${typeId}_pos${position}`;
  
  // Deterministic candidate generation
  const baseIndex = hashString(typeId) % BASE_COLORS.length;
  const baseColor = BASE_COLORS[baseIndex];
  let candidate = getTriadicColor(baseColor, position);
  
  // Use stored if available AND distinct enough from *others* in the current used list
  // Note: We prioritize the *stored* color if it exists, but we MUST check collision
  if (assignments[key]) {
    candidate = assignments[key];
  }
  
  // Conflict resolution: if candidate is too close to any used color, shift it
  // Threshold 100 is roughly "visually distinct"
  let attempts = 0;
  let isdistinct = false;
  
  while (!isdistinct && attempts < 20) {
    let collision = false;
    for (const used of usedColors) {
      if (getColorDistance(candidate, used) < 100) { // Collision threshold
        collision = true;
        break;
      }
    }
    
    if (collision) {
      // Rotate hue by 45 degrees to find a free spot
      const hsl = hexToHsl(candidate);
      candidate = hslToHex((hsl.h + 45) % 360, hsl.s, hsl.l);
      attempts++;
    } else {
      isdistinct = true;
    }
  }
  
  // If we still have collision after rotations (crowded), try lightening/darkening
  if (!isdistinct) {
     const hsl = hexToHsl(candidate);
     candidate = hslToHex(hsl.h, hsl.s, Math.max(20, Math.min(80, hsl.l + (attempts % 2 === 0 ? 20 : -20))));
  }
  
  // Save into the shared in-memory assignment map.
  assignments[key] = candidate;

  return candidate;
}

function loadColorAssignments(): Record<string, string> {
  try {
    const stored = localStorage.getItem(COLOR_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const sanitized: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string' && HEX_COLOR_RE.test(value)) {
          sanitized[key] = value;
        }
      }
      return sanitized;
    }
  } catch {
    // Ignore storage parse/read failures and fall back to empty map.
  }
  return {};
}

function saveColorAssignments(assignments: Record<string, string>): void {
  try {
    localStorage.setItem(COLOR_STORAGE_KEY, JSON.stringify(assignments));
  } catch {
    // Ignore storage write failures.
  }
}

function haveColorAssignmentsChanged(
  previous: Record<string, string>,
  next: Record<string, string>
): boolean {
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (previousKeys.length !== nextKeys.length) {
    return true;
  }

  for (const key of nextKeys) {
    if (previous[key] !== next[key]) {
      return true;
    }
  }

  return false;
}

function App() {
  // CORE VIEW STATE (bead r5bu, 0fvf phase B): one reducer owns the six
  // former view hooks with atomic transitions; the derivations in
  // view-state.ts stay the decision owners. Local aliases keep every read
  // site identical.
  const [core, dispatch] = useReducer(popupCoreReducer, POPUP_CORE_INITIAL);
  const settings = core.settings;
  const isClassroomTab = core.isClassroomTab;
  const loadingState = core.settingsLoading;
  const engineMode = core.engine.mode;
  const engineModeLoading = core.engine.loading;
  const apiConfirmOpen = core.engine.confirmOpen;

  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  const [copiedBrowser, setCopiedBrowser] = useState<BrowserType | null>(null);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [browserDetection] = useState<BrowserDetection>(detectBrowser);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);

  // REAL STATS STATE
  const [stats, setStats] = useState<StatItem[]>([]);
  const [totalDownloads, setTotalDownloads] = useState(0);
  const [hoveredStatId, setHoveredStatId] = useState<string | null>(null);

  // CHANGELOG STATE
  const [changelogData, setChangelogData] = useState<ChangelogData | null>(null);
  const [showChangelog, setShowChangelog] = useState(false);
  const [changelogStatus, setChangelogStatus] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const [changelogStatusMessage, setChangelogStatusMessage] = useState<string | null>(null);

  // UPDATE-AVAILABLE STATE (bead 08fg.3) — the background owns the live
  // /changelog check plus the browser update events (onInstalled /
  // onUpdateAvailable); the popup mirrors its storage key and computes the
  // same dot target for the pill pulse.
  const [updateTargetVersion, setUpdateTargetVersion] = useState<string | null>(null);
  useEffect(() => {
    const browserApi = (globalThis as any).chrome;
    if (!browserApi?.storage?.local?.get) return;
    let alive = true;
    const recompute = async () => {
      try {
        const [stateRes, seenRes] = await Promise.all([
          browserApi.storage.local.get(UPDATE_STATE_KEY),
          browserApi.storage.local.get(CHANGELOG_SEEN_KEY),
        ]);
        const state = stateRes?.[UPDATE_STATE_KEY] as UpdateState | undefined;
        const seen =
          (seenRes?.[CHANGELOG_SEEN_KEY] as Record<string, string | undefined> | undefined) ?? {};
        const target = updateTarget({
          pendingVersion: state?.pendingVersion ?? null,
          latestVersion: state?.latestVersion ?? null,
          installedVersion: version ?? '',
          seenVersions: seen,
        });
        if (alive) setUpdateTargetVersion(target.version);
      } catch {
        if (alive) setUpdateTargetVersion(null);
      }
    };
    void recompute();
    const listener = (changes: any, area: string) => {
      if (area !== 'local') return;
      if (changes[UPDATE_STATE_KEY] || changes[CHANGELOG_SEEN_KEY]) void recompute();
    };
    browserApi.storage.onChanged.addListener(listener);
    return () => {
      alive = false;
      browserApi.storage.onChanged.removeListener(listener);
    };
  }, [version]);

  // ENGINE MODE STATE — lives in the core reducer above (bead r5bu); the
  // initial value mirrors the runtime default (mode-controller.ts
  // DEFAULT_MODE 'v2': fresh installs run v2, audit finding 12).
  // S13: read once — the manifest's identity/oauth2 setup does not change
  // while the popup is open (a reload picks up a redelivered manifest).
  const [apiConfigured] = useState(isApiConfigured);

  // COLLAPSIBLE SETTINGS STATE (persisted)
  const [settingsCollapsed, setSettingsCollapsed] = useState(true);

  // QUEUE PANEL (0h4d.1.2) — live snapshot while the popup is open
  const [queueRows, setQueueRows] = useState<
    Array<{ requestId: string; queued: boolean; filename: string; ext?: string }>
  >([]);
  const [queuePaused, setQueuePausedFlag] = useState(false);
  useEffect(() => {
    const browserApi = (globalThis as any).chrome;
    if (!browserApi?.runtime) return;
    let alive = true;
    const apply = (res: QueueView | undefined) => {
      if (alive && res?.ok) {
        setQueueRows(res.rows ?? []);
        setQueuePausedFlag(!!res.paused);
      }
    };
    // Push, not poll: the background sends a view on connect and on every
    // queue change, so the service worker can sleep when nothing happens.
    // If the worker restarts, the port drops: reconnect a few times, then
    // fall back to one snapshot.
    const snapshotOnce = () => {
      browserApi.runtime.sendMessage?.({ type: 'CQD_QUEUE_SNAPSHOT' }, (res: QueueView) => {
        void chrome.runtime.lastError;
        apply(res);
      });
    };
    if (typeof browserApi.runtime.connect !== 'function') {
      // Hosts without ports (tests, dev preview).
      snapshotOnce();
      return () => {
        alive = false;
      };
    }
    let port: chrome.runtime.Port | null = null;
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      try {
        port = browserApi.runtime.connect({ name: QUEUE_PORT_NAME });
      } catch {
        port = null;
      }
      if (!port) {
        snapshotOnce();
        return;
      }
      port.onMessage.addListener((res: QueueView) => {
        retries = 0;
        apply(res);
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        port = null;
        if (!alive) return;
        if (retries >= 3) {
          snapshotOnce();
          return;
        }
        retries += 1;
        retryTimer = setTimeout(open, 250 * retries);
      });
    };
    open();
    return () => {
      alive = false;
      clearTimeout(retryTimer);
      port?.disconnect();
    };
  }, []);

  // HISTORY PANEL (0h4d.1.6) — search + re-download + clear
  const [historyRows, setHistoryRows] = useState<
    Array<{
      id: string;
      ts: number;
      filename: string;
      ext?: string;
      bytes?: number;
      status: string;
      errorCode?: string;
      host: string;
      url: string;
    }>
  >([]);
  const [historyQuery, setHistoryQuery] = useState('');
  useEffect(() => {
    const browserApi = (globalThis as any).chrome;
    if (!browserApi?.runtime?.sendMessage) return;
    let alive = true;
    const fetchRows = () => {
      browserApi.runtime.sendMessage({ type: 'CQD_HISTORY_GET', query: historyQuery }, (res: any) => {
        void chrome.runtime.lastError;
        if (alive && res?.ok) setHistoryRows(res.rows ?? []);
      });
    };
    const timer = setTimeout(fetchRows, 200);
    // A download that finishes while the popup is open adds its row right
    // away, like the activity ring and the lifetime card already do.
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && HISTORY_KEY in changes) fetchRows();
    };
    browserApi.storage?.onChanged?.addListener?.(onChanged);
    return () => {
      alive = false;
      clearTimeout(timer);
      browserApi.storage?.onChanged?.removeListener?.(onChanged);
    };
  }, [historyQuery]);

  // Load collapse state from storage
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (!browserApi?.storage?.local) return;
    browserApi.storage.local.get('cqdSettingsCollapsed', (res: { cqdSettingsCollapsed?: boolean }) => {
      setSettingsCollapsed(res.cqdSettingsCollapsed !== false); // default collapsed
    });
  }, []);

  // Track scroll to add blur/shadow under header when not at top
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleScroll = () => {
      setScrolled(el.scrollTop > 0);
    };

    el.addEventListener('scroll', handleScroll);
    handleScroll();

    return () => {
      el.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // --- DETECT IF ON CLASSROOM & LOAD VERSION ---
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    
    // Dev environment fallback
    if (!browserApi || !browserApi.tabs || !browserApi.tabs.query) {
       dispatch({ type: 'tab-detected', isClassroomTab: true }); // Default to true in dev so we see the main UI
       setVersion('dev');
       return;
    }

    // Load version from manifest
    try {
      const manifest = browserApi.runtime.getManifest();
      if (manifest && manifest.version) {
        setVersion(manifest.version);
      }
    } catch {
      // Ignore version loading errors
    }

    // Query active tab
    browserApi.tabs.query({ active: true, currentWindow: true }, (tabs: any[]) => {
      if (browserApi.runtime.lastError) {
        // Fallback or ignore
        return;
      }
      if (tabs && tabs.length > 0) {
        const url = tabs[0].url || '';
        // Use proper URL parsing to avoid security issues with substring matching
        try {
          const parsedUrl = new URL(url);
          const hostname = parsedUrl.hostname.toLowerCase();
          dispatch({ type: 'tab-detected', isClassroomTab: hostname === 'classroom.google.com' });
        } catch {
          // Invalid URL, not a Classroom tab
          dispatch({ type: 'tab-detected', isClassroomTab: false });
        }
      }
    });
  }, []);

  // --- STATS LOADING LOGIC ---
  useEffect(() => {
    let isMounted = true;
    let latestStatsRequestId = 0;

    // 1. Function to process stats from storage format to Chart format
    const loadStats = async () => {
      const requestId = ++latestStatsRequestId;
      const isStale = () => !isMounted || requestId !== latestStatsRequestId;

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const browserApi = (globalThis as any).chrome;
        if (!browserApi || !browserApi.storage || !browserApi.storage.local) {
            if (isStale()) return;
            setTotalDownloads(0);
            setStats([]); // Empty stats in dev
            return;
        }

        // Wrapper for Firefox which doesn't return Promise for 'chrome' namespace
        const result = await new Promise<any>((resolve) => {
           // eslint-disable-next-line @typescript-eslint/no-explicit-any
           (browserApi.storage.local).get('local_stats', (res: any) => {
             // In Firefox/Chrome callback, result is the object
             if (browserApi.runtime.lastError) {
               resolve({});
             } else {
               resolve(res || {});
             }
           });
        });
        if (isStale()) return;
        // Downloads only: records from older versions also counted router
        // decisions, entitlement checks and runtime errors here.
        const raw = downloadOnlyTotals(result.local_stats);
        const totalDownloadsNext = raw.total;

        // Convert byType object to sorted array
        const entries = Object.entries(raw.byType);
        
        // Sort by count descending
        entries.sort((a, b) => b[1] - a[1]);

        // Take top 4, group others
        const top = entries.slice(0, 4);
        const others = entries.slice(4);
        const otherCount = others.reduce((acc, curr) => acc + curr[1], 0);

        const usedColors = new Set<string>();
        const persistedAssignments = loadColorAssignments();
        const colorAssignments = { ...persistedAssignments };

        const mapped: StatItem[] = top.map(([key, val], index) => {
          const color = getDistinctColorForTypeAtPosition(key, index, usedColors, colorAssignments);
          usedColors.add(color);
          return {
            id: key,
            label: key.charAt(0).toUpperCase() + key.slice(1), // Capitalize
            value: val,
            color
          };
        });

        if (otherCount > 0) {
          const otherColor = getDistinctColorForTypeAtPosition('other', mapped.length, usedColors, colorAssignments);
          usedColors.add(otherColor);
          mapped.push({
            id: 'other',
            label: 'Other',
            value: otherCount,
            color: otherColor
          });
        }

        if (isStale()) return;
        if (haveColorAssignmentsChanged(persistedAssignments, colorAssignments)) {
          saveColorAssignments(colorAssignments);
        }
        if (isStale()) return;
        setTotalDownloads(totalDownloadsNext);
        setStats(mapped);

      } catch (e) {
        if (!isStale()) {
          console.warn('Failed to load stats', e);
        }
      }
    };

    void loadStats();

    // 2. Listen for live updates (if user downloads while popup is open)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let listener: ((changes: any, area: string) => void) | null = null;
    if (browserApi && browserApi.storage && browserApi.storage.onChanged) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        listener = (changes: any, area: string) => {
          if (area === 'local' && changes.local_stats) {
            void loadStats();
          }
        };
        browserApi.storage.onChanged.addListener(listener);
    }
    return () => {
      isMounted = false;
      latestStatsRequestId += 1;
      if (listener && browserApi && browserApi.storage && browserApi.storage.onChanged) {
        browserApi.storage.onChanged.removeListener(listener);
      }
    };
  }, []);

  // --- CHANGELOG LOADING ---
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const applyChangelogFetchResult = (result: ChangelogFetchResult) => {
      if (cancelled) return;
      if (result.data) {
        setChangelogData(result.data);
      }
      if (result.status === 'cache-fallback') {
        setChangelogStatus('offline');
        setChangelogStatusMessage(result.error || 'Oracle is unreachable. Showing cached changelog.');
        return;
      }
      if (result.status === 'error') {
        setChangelogStatus('error');
        setChangelogStatusMessage(result.error || 'Unable to load changelog from Oracle.');
        return;
      }
      setChangelogStatus('ready');
      if (result.status === 'empty') {
        setChangelogStatusMessage('No changelog entries are available yet.');
      } else {
        setChangelogStatusMessage(null);
      }
    };

    const loadChangelog = async () => {
      if (inFlight) return;
      inFlight = true;
      if (!changelogData) {
        setChangelogStatus('loading');
      }
      try {
        const result = await fetchChangelogDetailed(true);
        applyChangelogFetchResult(result);
      } finally {
        inFlight = false;
      }
    };

    void loadChangelog();

    return () => {
      cancelled = true;
    };
    // Mount-only: the 'loading' check reads the first render's data on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- ESCAPE KEY TO CLOSE CHANGELOG ---
  useEffect(() => {
    if (!showChangelog) return;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowChangelog(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showChangelog]);

  // --- SEEN STATE ---
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!version) return;
    // A slower answer for an older version must not overwrite a newer one.
    let stale = false;
    isVersionSeen(version, changelogData).then(
      (value) => {
        if (!stale) setSeen(value);
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
    // Keyed on the revision token on purpose: a new object with the same
    // token must not re-run the storage read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, changelogData?.revisionToken]);

  // --- GLOBAL SETTINGS LOGIC ---
  useEffect(() => {
    // Safety check for non-extension environment (e.g. pnpm dev)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (!browserApi || !browserApi.storage || !browserApi.storage.local) {
      dispatch({ type: 'dev-fallback-settings' });
      return;
    }

    // Initial load + live sync through the shared settings store (0h4d.1.8):
    // one load/save/watch API, shared with the options page.
    void loadSettings().then((loaded) => {
      dispatch({ type: 'settings-loaded', settings: loaded });
    });
    const unwatch = watchSettings((updated) => {
      dispatch({ type: 'settings-synced', settings: updated });
    });
    return unwatch;
  }, []);

  function handleToggleExtension() {
    if (!settings) return;
    const nextState = !settings.extensionEnabled;

    // Optimistic update
    dispatch({ type: 'settings-patched', settings: { ...settings, extensionEnabled: nextState } });

    // Save through the shared store (0h4d.1.8)
    void saveSetting('extensionEnabled', nextState);
  }

  // In-app reduce motion (Stillwater, audit finding 9): optimistic save only —
  // every surface (content scripts included) watches the flat storage key.
  function handleToggleReduceMotion() {
    if (!settings) return;
    const nextState = !settings.reducedMotionPreferred;
    dispatch({ type: 'settings-patched', settings: { ...settings, reducedMotionPreferred: nextState } });
    void saveSetting('reducedMotionPreferred', nextState);
  }

  function handleToggleSettingsCollapse() {
    const next = !settingsCollapsed;
    setSettingsCollapsed(next);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (browserApi?.storage?.local) {
      browserApi.storage.local.set({ cqdSettingsCollapsed: next });
    }
  }

  function handleToggleFlag(flag: 'commentsFlagEnabled' | 'editedFlagEnabled' | 'combinedFlagEnabled') {
    if (!settings) return;
    const nextState = !settings[flag];
    const updatedSettings = { ...settings, [flag]: nextState };
    dispatch({ type: 'settings-patched', settings: updatedSettings });

    // Save through the shared store (0h4d.1.8)
    void saveSetting(flag, nextState);

    // Notify content scripts
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (browserApi?.tabs?.query) {
      browserApi.tabs.query({ active: true, currentWindow: true }, (tabs: any[]) => {
        if (tabs?.[0]?.id) {
          browserApi.tabs.sendMessage(tabs[0].id, {
            type: 'cqd-flag-toggle',
            flag,
            enabled: nextState,
          }, () => { void chrome.runtime.lastError; });
        }
      });
    }
  }

  // --- ENGINE MODE LOADING ---
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (!browserApi?.storage?.local) {
      dispatch({ type: 'engine-load-skipped' });
      return;
    }
    browserApi.storage.local.get('cqdV2Mode', (res: { cqdV2Mode?: string }) => {
      // Same source of truth as the runtime (mode-controller.ts readMode):
      // a saved mode wins, no/invalid saved value falls back to DEFAULT_MODE.
      dispatch({ type: 'engine-resolved', mode: resolveEngineMode(res.cqdV2Mode) });
    });

    // Listen for mode changes from content script or other tabs
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listener = (changes: any, area: string) => {
      if (area === 'local' && changes.cqdV2Mode) {
        dispatch({ type: 'engine-remote-updated', mode: resolveEngineMode(changes.cqdV2Mode.newValue) });
      }
    };
    if (browserApi.storage.onChanged) {
      browserApi.storage.onChanged.addListener(listener);
      return () => browserApi.storage.onChanged.removeListener(listener);
    }
  }, []);

  function handleEngineModeSelect(nextMode: 'legacy' | 'v2' | 'v3' | 'auto') {
    // Any engine decision closes the confirm card first (surface 03 T2:
    // picking another engine while the card is open is a decline + switch).
    if (apiConfirmOpen) dispatch({ type: 'engine-confirm-closed' });
    // Legal round 2, surface 03 Treatment 2: the FIRST API (beta) pick opens
    // the confirm card — the three facts as choices, with the way back named.
    // The previous engine stays selected until the user confirms; later picks
    // (apiBetaConfirmed persisted) skip the card.
    if (nextMode === 'v3' && !settings?.apiBetaConfirmed) {
      dispatch({ type: 'engine-confirm-opened' });
      return;
    }
    if (nextMode === engineMode) return;
    commitEngineMode(nextMode);
  }

  /** The shared persistence + live-switch path for an engine decision. */
  function commitEngineMode(nextMode: 'legacy' | 'v2' | 'v3' | 'auto') {
    dispatch({ type: 'engine-mode-committed', mode: nextMode });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome;
    if (browserApi?.storage?.local) {
      browserApi.storage.local.set({ cqdV2Mode: nextMode });
    }
    // Live-switch: notify the Classroom tab's mode controller (no reload).
    if (browserApi?.tabs?.query) {
      browserApi.tabs.query({ active: true, currentWindow: true }, (tabs: any[]) => {
        if (tabs?.[0]?.id) {
          browserApi.tabs.sendMessage(tabs[0].id, { type: 'cqd-set-mode', mode: nextMode }, () => { void chrome.runtime.lastError; });
        }
      });
    }
  }

  /** Confirm on the API-beta card: persist the flat consent key, then run
   *  the v3 switch the user asked for (legal round 2, surface 03 T2). */
  function handleApiBetaConfirm() {
    dispatch({ type: 'engine-confirm-closed' });
    if (settings) {
      dispatch({ type: 'settings-patched', settings: { ...settings, apiBetaConfirmed: true } });
    }
    void saveSetting('apiBetaConfirmed', true);
    commitEngineMode('v3');
  }

  /** Decline (Stay on New): close the card; the selection never moved. */
  function handleApiBetaDecline() {
    dispatch({ type: 'engine-confirm-closed' });
  }

  function handleOpenClassroomClick() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome as typeof chrome | undefined;
    if (!browserApi?.tabs) return;

    try {
      ignoreRejection(browserApi.tabs.create({
        url: 'https://classroom.google.com/',
      }));
    } catch {
      // ignore
    }
  }

  function openExternalUrl(url: string): void {
    if (!url) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browserApi = (globalThis as any).chrome as typeof chrome | undefined;
    const openInWindow = () => {
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch {
        // ignore
      }
    };

    if (browserApi?.tabs?.create) {
      try {
        // MV3 returns a Promise: a rejection skips the catch below, so the
        // window.open fallback must also run when the Promise rejects.
        const created: unknown = browserApi.tabs.create({ url });
        if (created && typeof (created as PromiseLike<unknown>).then === 'function') {
          (created as PromiseLike<unknown>).then(undefined, openInWindow);
        }
        return;
      } catch {
        // fallback below
      }
    }

    openInWindow();
  }

  function handleChangelogWebsiteClick(event: MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault();
    openExternalUrl(CHANGELOG_SITE_URL);
  }

  const handleCopyLink = async (browser: BrowserType) => {
    try {
      await navigator.clipboard.writeText(EXTENSION_STORE_URLS[browser]);
      setCopiedBrowser(browser);
      setTimeout(() => setCopiedBrowser(null), 2000);
    } catch {
      // Silent fail
    }
  };

  const browserIcons: Record<BrowserType, React.ReactNode> = {
    chrome: <img src={chromeSvg} alt="Chrome" width="20" height="20" />,
    firefox: <img src={firefoxSvg} alt="Firefox" width="20" height="20" />,
    edge: <img src={edgeSvg} alt="Edge" width="20" height="20" />,
  };

  // --- Donut chart calculation (Dynamic) ---
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const gapAngle = 3; // Gap angle in degrees between segments
  const gapLength = (gapAngle / 360) * circumference; // Convert gap to stroke units
  const chartSegments = useMemo(() => {
    let offset = 0;
    return stats.map((stat, index) => {
      const percentage = totalDownloads === 0 ? 0 : stat.value / totalDownloads;
      const fullStrokeLength = percentage * circumference;
      const strokeLength = Math.max(0, fullStrokeLength - gapLength);
      const currentOffset = offset + (gapLength / 2);
      offset += fullStrokeLength;
      return {
        ...stat,
        strokeLength,
        offset: -currentOffset,
        index,
      };
    });
  }, [stats, totalDownloads, circumference, gapLength]);

  const matchedRule = version ? getMatchingRule(changelogData?.config, version) : null;
  const fallbackRule = !matchedRule && changelogData?.entries?.length
    ? {
        id: 'fallback-unseen',
        target: 'all',
        priority: 'minor' as const,
        effect: 'glow' as const,
      }
    : null;
  const effectiveRule = matchedRule ?? fallbackRule;
  // Any active update signal (newer unseen live release, just-updated, or
  // scheduled) pulses the pill (08fg.3); dismissal falls back to the manual
  // rules.
  const pillRule = updateTargetVersion ? UPDATE_PILL_RULE : effectiveRule;

  const isLoadingSettings = loadingState || settings == null;
  const isEnabled = settings?.extensionEnabled ?? true;

  // One decision type per view decision (bead 0fvf): the derivations in
  // src/ui/popup/view-state.ts own what the popup shows; the useState flags
  // above are only inputs.
  const view = derivePopupView(isClassroomTab);
  const extensionStatus = deriveExtensionStatus({
    settingsLoaded: !isLoadingSettings,
    isClassroomTab,
    isEnabled,
  });
  const engineRow = deriveEngineRowView({
    engineModeLoading,
    engineMode,
    apiConfirmOpen,
  });

  const extensionStatusLabel: string =
    extensionStatus === 'off-site'
      ? 'Open on Google Classroom'
      : extensionStatus === 'loading'
        ? 'Loading…'
        : extensionStatus === 'enabled'
          ? 'Extension Enabled'
          : 'Extension Disabled';

  // Choose logo based on whether we’re on a Classroom tab
  const logoToUse = isClassroomTab ? logoSrc : logoGraySrc;

  return (
    <main className={`cqd-app ${settings?.reducedMotionPreferred ? 'cqd-reduce-motion' : ''}`}>
      {/* 1.9.0 confetti: milestone celebration overlay (toast + burst). */}
      <MilestoneCelebration />
      <div className="cqd-scroll-container" ref={scrollRef}>
        {/* HEADER – always visible */}
        <header
          className={`cqd-header ${scrolled ? 'cqd-header-scrolled' : ''}`}
        >
          <div className="cqd-brand-row">
            <img
              src={logoToUse}
              alt="Extension logo"
              className="cqd-brand-logo"
            />
            <div className="cqd-brand-text">
              <div className="cqd-brand-name">Classroom Quick Downloader</div>
              <div className="cqd-brand-meta">
                {/* Dot reflects this tab's effective state only */}
                <span
                  className={`cqd-brand-status-dot ${
                    isClassroomTab && isEnabled ? 'on' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="cqd-brand-status-text">
                  {extensionStatusLabel}
                </span>
                {version && (
                  <button
                    type="button"
                    className={`cqd-brand-version ${getRuleClasses(pillRule, seen)}`}
                    aria-label={`Version ${version} - View changelog`}
                    title={getLatestChange(changelogData) ? `Latest: ${getLatestChange(changelogData)}` : "View changelog"}
                    onClick={async () => {
                       setShowChangelog(true);
                       // Only fetch if we don't have data yet or last fetch was >30s ago
                       if (!changelogData) {
                         const latest = await fetchChangelogDetailed(true);
                         if (latest.data) {
                           setChangelogData(latest.data);
                         }
                         if (latest.status === 'cache-fallback') {
                           setChangelogStatus('offline');
                           setChangelogStatusMessage(latest.error || 'Oracle is unreachable. Showing cached changelog.');
                         } else if (latest.status === 'error') {
                           setChangelogStatus('error');
                           setChangelogStatusMessage(latest.error || 'Unable to load changelog from Oracle.');
                         } else {
                           setChangelogStatus('ready');
                           setChangelogStatusMessage(latest.status === 'empty' ? 'No changelog entries are available yet.' : null);
                         }
                       }
                       if (version) {
                         await markAsSeen(version, changelogData);
                         setSeen(true);
                       }
                       if (updateTargetVersion && updateTargetVersion !== version) {
                         // Dismiss the update dot + pill for the target version.
                         await markAsSeen(updateTargetVersion, changelogData);
                         setUpdateTargetVersion(null);
                       }
                    }}
                  >
                    <span>v{version}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </header>

        <div className="cqd-content-area">
          {/* ChangeLog Overlay */}
          <div
            className={`cqd-changelog-overlay ${showChangelog ? 'open' : ''}`}
            aria-hidden={!showChangelog}
          >
            <div
              className="cqd-changelog-card"
              role={showChangelog ? 'dialog' : undefined}
              aria-modal={showChangelog ? true : undefined}
              aria-labelledby={showChangelog ? 'changelog-title' : undefined}
            >
              <div className="cqd-cl-header">
                <h3 id="changelog-title" className="cqd-cl-title">
                  <span className="btn-bullet">📜</span> What's New
                </h3>
                <button
                  type="button"
                  className="cqd-cl-back"
                  onClick={() => setShowChangelog(false)}
                  aria-label="Go back"
                  title="Go back"
                >
                  <svg
                    className="cqd-cl-back-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden="true"
                  >
                    <path d="M19 12H5M12 19l-7-7 7-7" />
                  </svg>
                  Back
                </button>
              </div>
              <div className="cqd-cl-body">
                {changelogStatus === 'loading' && (
                  <div className="cqd-cl-state cqd-cl-state-loading">Loading latest changelog from Oracle…</div>
                )}

                {changelogStatus === 'offline' && (
                  <div className="cqd-cl-state cqd-cl-state-warn">
                    {changelogStatusMessage || 'Offline fallback active. Showing cached changelog.'}
                  </div>
                )}

                {changelogStatus === 'error' && (
                  <div className="cqd-cl-state cqd-cl-state-error">
                    <div>{changelogStatusMessage || 'Could not load changelog.'}</div>
                    <button
                      type="button"
                      className="cqd-cl-retry-btn"
                      aria-label="Retry loading changelog"
                      title="Retry loading changelog"
                      onClick={async () => {
                        setChangelogStatus('loading');
                        const retryResult = await fetchChangelogDetailed(true);
                        if (retryResult.data) setChangelogData(retryResult.data);
                        if (retryResult.status === 'cache-fallback') {
                          setChangelogStatus('offline');
                          setChangelogStatusMessage(retryResult.error || 'Oracle is unreachable. Showing cached changelog.');
                        } else if (retryResult.status === 'error') {
                          setChangelogStatus('error');
                          setChangelogStatusMessage(retryResult.error || 'Unable to load changelog from Oracle.');
                        } else {
                          setChangelogStatus('ready');
                          setChangelogStatusMessage(retryResult.status === 'empty' ? 'No changelog entries are available yet.' : null);
                        }
                      }}
                    >
                      Retry
                    </button>
                  </div>
                )}

                {changelogData?.entries?.length ? (
                  changelogData.entries.map((entry) => {
                    const isCurrent = version && entry.version === version;
                    const isNewerThanInstalled = version && entry.version !== version && 
                      entry.version.localeCompare(version, undefined, { numeric: true }) > 0;
                    return (
                      <div key={entry.id} className="cqd-cl-entry">
                        <div className="cqd-cl-ver-row">
                          <span className="cqd-cl-version">v{entry.version}</span>
                          {isCurrent && (
                            <span className="cqd-cl-tag cqd-cl-tag-current">Current</span>
                          )}
                          {!isCurrent && isNewerThanInstalled && (
                            <span className="cqd-cl-tag cqd-cl-tag-new">New</span>
                          )}
                          <span className="cqd-cl-date">{new Date(entry.date).toLocaleDateString('en-US', { timeZone: 'UTC' })}</span>
                        </div>
                        <ul className="cqd-cl-list">
                          {entry.changes.map((change, i) => (
                            <li key={i}>{change}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })
                ) : (
                  <div className="cqd-cl-empty">
                    {changelogStatusMessage || 'No changelog entries found.'}
                  </div>
                )}
              </div>
              
              {/* Footer Link */}
              <div className="cqd-cl-footer">
                <a
                  href={CHANGELOG_SITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleChangelogWebsiteClick}
                  aria-label="Open changelog website"
                  title="Open changelog website"
                  className="cqd-cl-footer-link cqd-cl-footer-link-secondary"
                >
                  <span className="cqd-cl-footer-link-content">
                    <span className="cqd-cl-footer-link-title">Changelog</span>
                  </span>
                </a>
                <a 
                  href={SURVEY_URL} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  aria-label="Report an issue or request a feature"
                  title="Report an issue or request a feature"
                  className="cqd-cl-footer-link"
                >
                  <span className="cqd-cl-footer-link-content">
                    <span className="cqd-cl-footer-link-title">Report Issue</span>
                  </span>
                </a>
              </div>
            </div>
          </div>

          {/* Error banner */}
          {error && (
            <div className="cqd-banner cqd-banner-error" role="alert">
              <div className="cqd-banner-content">
                <div className="cqd-banner-indicator" aria-hidden="true" />
                <div className="cqd-banner-text">
                  <strong>Oops.</strong> {error}
                </div>
              </div>
              <button
                type="button"
                className="cqd-banner-close"
                onClick={() => setError(null)}
                aria-label="Dismiss error message"
                title="Dismiss error message"
              >
                ×
              </button>
            </div>
          )}

          {/* MAIN BODY: depends on whether we are on Classroom */}
          {view.kind === 'classroom' ? (
            <>
              {/* Section 1: Analytics (only on Classroom) */}
              <section className="cqd-panel">
                <div className="cqd-card cqd-card-analytics">
                  <div className="cqd-card-header">
                    <h2 className="cqd-card-title">Download Activity</h2>
                    <p className="cqd-card-subtitle">
                      Your lifetime downloads with this extension.
                    </p>
                  </div>
                  <div className="cqd-analytics-layout">
                    <div
                      className="cqd-analytics-circle-wrapper"
                      aria-hidden="true"
                    >
                      <svg
                        width="100"
                        height="100"
                        viewBox="0 0 100 100"
                        className="cqd-analytics-svg"
                      >
                        <circle
                          cx="50"
                          cy="50"
                          r={radius}
                          fill="none"
                          stroke="var(--cqd-ring-track)"
                          strokeWidth="10"
                        />
                        {totalDownloads > 0 ? (
                          chartSegments.map((seg) => (
                            <circle
                              key={seg.id}
                              cx="50"
                              cy="50"
                              r={radius}
                              fill="none"
                              stroke={seg.color}
                              strokeWidth={hoveredStatId === seg.id ? '12' : '10'}
                              strokeDasharray={`${seg.strokeLength} ${circumference}`}
                              strokeDashoffset={seg.offset}
                              className={`cqd-ring-segment ${hoveredStatId === seg.id ? 'hovered' : ''}`}
                              style={{ cursor: 'pointer', transition: 'stroke-width 0.15s ease' }}
                              onMouseEnter={() => setHoveredStatId(seg.id)}
                              onMouseLeave={() => setHoveredStatId(null)}
                            >
                              <title>{`${seg.label}: ${seg.value}`}</title>
                            </circle>
                          ))
                        ) : (
                          // Empty state ring
                          <circle
                            cx="50"
                            cy="50"
                            r={radius}
                            fill="none"
                            stroke="var(--cqd-ring-track)"
                            strokeWidth="10"
                            className="cqd-ring-segment"
                          />
                        )}
                      </svg>
                      <div className="cqd-analytics-circle-inner">
                        <div key={totalDownloads} className="cqd-analytics-main-number">
                          {totalDownloads}
                        </div>
                      </div>
                    </div>

                    <div className="cqd-analytics-side">
                      <ul className="cqd-analytics-legend">
                        {stats.length > 0 ? (
                          stats.map((stat) => (
                            <li 
                              key={stat.id}
                              className={`cqd-legend-item ${hoveredStatId === stat.id ? 'hovered' : ''}`}
                              onMouseEnter={() => setHoveredStatId(stat.id)}
                              onMouseLeave={() => setHoveredStatId(null)}
                              onFocus={() => setHoveredStatId(stat.id)}
                              onBlur={() => setHoveredStatId(null)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setHoveredStatId(stat.id);
                                }
                              }}
                              tabIndex={0}
                              role="button"
                              aria-label={`Highlight ${stat.label}: ${stat.value} downloads`}
                              title={`Highlight ${stat.label}: ${stat.value} downloads`}
                              style={{ cursor: 'pointer' }}
                            >
                              <span
                                className={`cqd-legend-dot ${hoveredStatId === stat.id ? 'hovered' : ''}`}
                                style={{
                                  backgroundColor: stat.color,
                                  border: isColorDark(stat.color)
                                    ? '1.5px solid rgba(255, 255, 255, 0.8)'
                                    : '1.5px solid rgba(0, 0, 0, 0.25)',
                                }}
                              />
                              <span className="cqd-legend-label">{stat.label}</span>
                              <span className="cqd-legend-val">({stat.value})</span>
                            </li>
                          ))
                        ) : (
                          <li className="cqd-muted-text">No downloads yet</li>
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              </section>

              {/* Section 1.5: Download queue (0h4d.1.2) — visible while work is queued/active */}
              {queueRows.length > 0 && (
                <section className="cqd-panel" aria-label="Download queue">
                  <div className="cqd-card cqd-card-queue">
                    <div className="cqd-queue-head">
                      <span className="cqd-queue-title">
                        Downloads ({queueRows.filter((r) => !r.queued).length} active ·{' '}
                        {queueRows.filter((r) => r.queued).length} queued)
                      </span>
                      <button
                        type="button"
                        className="cqd-queue-pause-btn"
                        onClick={() => {
                          const browserApi = (globalThis as any).chrome;
                          browserApi?.runtime?.sendMessage?.(
                            { type: 'CQD_QUEUE_PAUSE', paused: !queuePaused },
                            () => {
                              void chrome.runtime.lastError;
                            },
                          );
                        }}
                      >
                        {queuePaused ? 'Resume' : 'Pause'}
                      </button>
                    </div>
                    <ul className="cqd-queue-list">
                      {queueRows.map((row) => (
                        <li key={row.requestId} className="cqd-queue-row">
                          <span
                            className={`cqd-queue-state ${row.queued ? 'cqd-queue-state-queued' : 'cqd-queue-state-active'}`}
                          >
                            {row.queued ? 'Queued' : 'Downloading'}
                          </span>
                          <span className="cqd-queue-name" title={row.filename}>
                            {row.filename}
                          </span>
                          <button
                            type="button"
                            className="cqd-queue-cancel"
                            aria-label={`Cancel ${row.filename}`}
                            onClick={() => {
                              const browserApi = (globalThis as any).chrome;
                              browserApi?.runtime?.sendMessage?.(
                                { type: 'CQD_CANCEL_DOWNLOAD', requestId: row.requestId },
                                () => {
                                  void chrome.runtime.lastError;
                                },
                              );
                            }}
                          >
                            ✕
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              {/* 1.9.0 confetti: lifetime download tracker (analytics/history area). */}
              <LifetimeTrackerCard />

              {/* Section 1.7: Download history (0h4d.1.6) — search, re-download, clear */}
              <section className="cqd-panel" aria-label="Download history">
                <div className="cqd-card cqd-card-history">
                  <HistoryPanel
                    rows={historyRows}
                    query={historyQuery}
                    onQueryChange={setHistoryQuery}
                    onClear={() => {
                      const browserApi = (globalThis as any).chrome;
                      browserApi?.runtime?.sendMessage?.({ type: 'CQD_HISTORY_CLEAR' }, () => {
                        void chrome.runtime.lastError;
                      });
                      setHistoryRows([]);
                    }}
                    onRedownload={(url) => {
                      const browserApi = (globalThis as any).chrome;
                      browserApi?.runtime?.sendMessage?.(
                        { type: 'CQD_HISTORY_REDOWNLOAD', url },
                        () => {
                          void chrome.runtime.lastError;
                        },
                      );
                    }}
                  />
                </div>
              </section>

              {/* Section 2: Settings (collapsible) */}
              <section className="cqd-panel">
                <div className="cqd-card cqd-card-settings">
                  <button
                    type="button"
                    className="cqd-card-header cqd-settings-collapse-btn"
                    onClick={handleToggleSettingsCollapse}
                    aria-expanded={!settingsCollapsed}
                    aria-controls="cqd-settings-body"
                    aria-label={settingsCollapsed ? 'Open extension settings section' : 'Close extension settings section'}
                    title={settingsCollapsed ? 'Open extension settings section' : 'Close extension settings section'}
                  >
                    <div>
                      <h2 className="cqd-card-title">{popupMessage('popupExtensionSettings')}</h2>
                      <p className="cqd-card-subtitle">
                        Downloads and flags.
                      </p>
                    </div>
                    <span className="cqd-settings-toggle-pill" aria-hidden="true">
                      <span className="cqd-settings-toggle-pill-label">
                        {settingsCollapsed ? 'Open' : 'Close'}
                      </span>
                      <svg
                        className={`cqd-settings-chevron ${settingsCollapsed ? '' : 'cqd-settings-chevron-open'}`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        width="16"
                        height="16"
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </span>
                  </button>

                  {/* 0h4d.1.8: advanced settings moved to the options page */}
                  <div className="cqd-settings-links">
                    <button
                      type="button"
                      className="cqd-settings-options-link"
                      onClick={() => {
                        const browserApi = (globalThis as any).chrome;
                        browserApi?.runtime?.openOptionsPage?.(() => {
                          void chrome.runtime.lastError;
                        });
                      }}
                    >
                      All settings
                    </button>
                    {/* 0h4d.1.7: the copyable PII-free diagnostics report */}
                    <button
                      type="button"
                      className="cqd-settings-options-link"
                      onClick={() => {
                        const browserApi = (globalThis as any).chrome;
                        browserApi?.tabs?.create?.({ url: 'diagnostics.html' }, () => {
                          void chrome.runtime.lastError;
                        });
                      }}
                    >
                      Diagnostics report
                    </button>
                  </div>

                  <div
                    id="cqd-settings-body"
                    className={`cqd-settings-body ${settingsCollapsed ? 'cqd-settings-body-collapsed' : ''}`}
                  >
                    <div className="cqd-settings-list">
                      <div className="cqd-settings-section">
                        <div className="cqd-settings-section-label">{popupMessage('popupSettingsSectionGeneral')}</div>
                        <div className="cqd-toggle-group">
                          <ToggleRow
                            label="Enable Extension"
                            description="Turn the extension on or off globally."
                            checked={settings?.extensionEnabled ?? true}
                            loading={isLoadingSettings}
                            onToggle={handleToggleExtension}
                            disabled={isLoadingSettings}
                            primary
                          />
                          <ToggleRow
                            label="Reduce motion"
                            description="Minimize animations across the extension."
                            checked={settings?.reducedMotionPreferred ?? false}
                            loading={isLoadingSettings}
                            onToggle={handleToggleReduceMotion}
                            disabled={isLoadingSettings}
                          />
                        </div>
                      </div>

                      <div className="cqd-settings-section">
                        <div className="cqd-settings-section-label">{popupMessage('popupSettingsSectionEngine')}</div>
                        <div className="cqd-toggle-group">
                          <EngineModeRow
                            mode={engineRow.phase === 'ready' ? engineRow.mode : engineMode}
                            loading={engineRow.phase === 'loading'}
                            apiConfigured={apiConfigured}
                            onSelect={handleEngineModeSelect}
                          />
                          {/* Legal round 2, surface 03 Treatment 2
                              (legal-round2.html .confirm, ask state): one
                              explicit "try it" with the way back shown first.
                              Copy verbatim from the approved prototype;
                              hardcoded English per popup convention. */}
                          {engineRow.phase === 'ready' && engineRow.confirmOpen && (
                            <div className="cqd-api-confirm" role="group" aria-label="Before you switch to the beta">
                              <h5>Before you switch to the beta</h5>
                              <ul>
                                <li>Google asks for permission on Google's own screen.</li>
                                <li>
                                  Your sign-in is used only while you run a
                                  beta download — never in the background.
                                </li>
                                <li>One click returns you to New at any time.</li>
                              </ul>
                              <div className="cqd-api-confirm-actions">
                                <button
                                  type="button"
                                  className="cqd-api-confirm-stay"
                                  onClick={handleApiBetaDecline}
                                >
                                  Stay on New
                                </button>
                                <button
                                  type="button"
                                  className="cqd-api-confirm-try"
                                  onClick={handleApiBetaConfirm}
                                >
                                  Try the beta
                                </button>
                              </div>
                            </div>
                          )}
                          <div className="cqd-settings-section-note">
                            New runs the rewritten engine. Switch back to Legacy any time — one
                            click rolls everything back.
                          </div>
                        </div>
                      </div>

                      <div className="cqd-settings-section">
                        <div className="cqd-settings-section-label">{popupMessage('popupSettingsSectionFlags')}</div>
                        <div className="cqd-toggle-group">
                          {/* Stillwater pills (A design): one pill per flat
                              flag key — Comment / Edited / Both. */}
                          <FlagPills
                            comments={settings?.commentsFlagEnabled ?? true}
                            edited={settings?.editedFlagEnabled ?? true}
                            combined={settings?.combinedFlagEnabled ?? true}
                            disabled={isLoadingSettings}
                            onToggle={handleToggleFlag}
                          />
                        </div>
                        <div className="cqd-settings-section-note">Flag detection is experimental and may not always be accurate.</div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </>
          ) : (
            // Non-Classroom view: friendly message + redesigned button
            <section className="cqd-panel">
              <div className="cqd-card">
                <div className="cqd-card-header">
                  <h2 className="cqd-card-title">Use it on Google Classroom</h2>
                  <p className="cqd-card-subtitle">
                    This extension is built specifically for{' '}
                    <strong>classroom.google.com</strong>.
                  </p>
                </div>
                <p className="cqd-muted-text" style={{ marginTop: 8 }}>
                  Open Google Classroom, then click the extension again from
                  that tab to see your download controls.
                </p>
                {/* Direction A main action: the ONE filled element — the
                    prototype's .cta geometry (icon + title + sub). Same
                    handler and truthful aria contract as before; the class
                    cqd-button is dropped so the hero owns its geometry. */}
                <button
                  type="button"
                  className="cqd-open-classroom-btn"
                  onClick={handleOpenClassroomClick}
                  aria-label="Open Google Classroom in a new tab"
                  title="Open Google Classroom in a new tab"
                >
                  <span className="cqd-cta-icon" aria-hidden="true">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M8 2v8m0 0 3-3m-3 3L5 7"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M2.5 12.5h11"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <span className="cqd-cta-text">
                    <span className="cqd-cta-title">Open Google Classroom</span>
                    <span className="cqd-cta-sub">Opens in a new tab</span>
                  </span>
                </button>
              </div>
            </section>
          )}

          {/* Section 3: Info & Credits – always visible */}
          <section className="cqd-panel">
            <div className="cqd-card cqd-card-info">
              <div className="cqd-card-header">
                <h2 className="cqd-card-title">About</h2>
                <div className="cqd-designer-wrapper">
                  <p className="cqd-designer-credit">
                    <a
                      className="cqd-designer-main-line"
                      href={GITHUB_PROFILE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open Adham Haitham GitHub profile"
                      title="Open GitHub profile"
                    >
                      <img
                        src={GITHUB_AVATAR_URL}
                        alt="Adham Haitham avatar"
                        className="cqd-designer-avatar"
                        width={20}
                        height={20}
                        loading="lazy"
                        decoding="async"
                      />
                      <span>
                        Designed &amp; built by{' '}
                        <span className="cqd-designer-name">Adham Haitham</span>
                      </span>
                    </a>
                    <span className="cqd-designer-extra">
                      Junior Software Engineer • UI/UX Designer
                    </span>
                  </p>
                </div>
              </div>

              <div className="cqd-info-actions">
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="cqd-button cqd-button-primary"
                  aria-label="Open the GitHub repository"
                  title="Open the GitHub repository"
                >
                  <span className="cqd-button-icon">
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      aria-hidden="true"
                    >
                      <path
                        fill="currentColor"
                        d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405 1.02 0 2.04.135 3 .405 2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.285 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"
                      />
                    </svg>
                  </span>
                </a>

                <button
                  type="button"
                  className="cqd-coffee-button"
                  onClick={() =>
                    window.open(
                      BUY_ME_COFFEE_URL,
                      '_blank',
                      'noopener,noreferrer',
                    )
                  }
                  aria-label="Support the developer on Buy Me a Coffee"
                  title="Support the developer on Buy Me a Coffee"
                >
                  {/* Stillwater star shimmer (Phase 4 D3, effects.html B):
                      five staggered stars + one periodic sheen pass, purely
                      decorative — the button's a11y surface is unchanged. */}
                  <svg
                    className="cqd-coffee-star"
                    width="14"
                    height="14"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                  >
                    <path d="M6 0 7.2 4.8 12 6 7.2 7.2 6 12 4.8 7.2 0 6 4.8 4.8Z" fill="#FFE566" />
                  </svg>
                  <svg
                    className="cqd-coffee-star"
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                  >
                    <path d="M6 0 7.2 4.8 12 6 7.2 7.2 6 12 4.8 7.2 0 6 4.8 4.8Z" fill="#FFF3B0" />
                  </svg>
                  <svg
                    className="cqd-coffee-star"
                    width="13"
                    height="13"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                  >
                    <path d="M6 0 7.2 4.8 12 6 7.2 7.2 6 12 4.8 7.2 0 6 4.8 4.8Z" fill="#FFE566" />
                  </svg>
                  <svg
                    className="cqd-coffee-star"
                    width="9"
                    height="9"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                  >
                    <path d="M6 0 7.2 4.8 12 6 7.2 7.2 6 12 4.8 7.2 0 6 4.8 4.8Z" fill="#FFF3B0" />
                  </svg>
                  <svg
                    className="cqd-coffee-star"
                    width="11"
                    height="11"
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                  >
                    <path d="M6 0 7.2 4.8 12 6 7.2 7.2 6 12 4.8 7.2 0 6 4.8 4.8Z" fill="#FFE566" />
                  </svg>
                  <span className="cqd-coffee-sheen" aria-hidden="true" />
                  <span className="cqd-coffee-icon-clip">
                    <img
                      src={bmcLogoSrc}
                      alt="Buy Me a Coffee"
                      className="cqd-coffee-icon"
                    />
                  </span>
                </button>

                <button
                  type="button"
                  className={`cqd-button cqd-button-ghost ${showSharePanel ? 'active' : ''}`}
                  onClick={() => setShowSharePanel(!showSharePanel)}
                  title="Share extension links"
                  aria-label="Share extension links"
                  aria-expanded={showSharePanel}
                  aria-controls="cqd-share-panel"
                >
                  <span className="cqd-button-icon">
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <circle cx="18" cy="5" r="3"></circle>
                      <circle cx="6" cy="12" r="3"></circle>
                      <circle cx="18" cy="19" r="3"></circle>
                      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
                    </svg>
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* Share Panel - Expandable */}
          {showSharePanel && (
            <section id="cqd-share-panel" className="cqd-panel">
              <div className="cqd-card cqd-card-share">
                <div className="cqd-card-header">
                  <h2 className="cqd-card-title">Share Extension</h2>
                  <p className="cqd-card-subtitle">
                    Copy the extension link for your browser.
                  </p>
                </div>
                <div className="cqd-share-links">
                  {(Object.keys(EXTENSION_STORE_URLS) as BrowserType[]).map((browser) => (
                    <div 
                      key={browser} 
                      className={`cqd-share-link-row ${browser === browserDetection.browser && browserDetection.isCertain ? 'detected' : ''}`}
                    >
                      <a 
                        href={EXTENSION_STORE_URLS[browser]}
                        target="_blank"
                        rel="noreferrer"
                        className="cqd-share-browser-icon"
                        title={`Open ${browser.charAt(0).toUpperCase() + browser.slice(1)} Web Store`}
                        aria-label={`Open ${browser.charAt(0).toUpperCase() + browser.slice(1)} Web Store`}
                      >
                        {browserIcons[browser]}
                      </a>
                      <span className="cqd-share-browser-name">
                        {browser.charAt(0).toUpperCase() + browser.slice(1)}
                        {browser === browserDetection.browser && browserDetection.isCertain && (
                          <span className="cqd-share-detected-badge">current</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className={`cqd-share-copy-btn ${copiedBrowser === browser ? 'copied' : ''}`}
                        onClick={() => handleCopyLink(browser)}
                        aria-label={`Copy ${browser} extension link`}
                        title={`Copy ${browser} extension link`}
                      >
                        {copiedBrowser === browser ? (
                          <>
                            <svg
                              viewBox="0 0 24 24"
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            <span>Copied!</span>
                          </>
                        ) : (
                          <>
                            <svg
                              viewBox="0 0 24 24"
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                            </svg>
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* FOOTER – always visible */}
          <footer className="cqd-footer">
            <div className="cqd-footer-inner">
              <p className="cqd-footer-text">
                Have a suggestion or problem?{' '}
                <a
                  href={SURVEY_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="cqd-footer-link"
                  aria-label="Report an issue or suggestion"
                  title="Report an issue or suggestion"
                >
                  Report it here
                </a>
              </p>
              {/* The ONLY approved legal surface (Phase 4 D4, legal.html
                  surface 03 via legal-round2.html's footer composite): the
                  affiliation notice on its own 10px legal line. Hardcoded
                  English — the popup's current convention; i18n sweep will
                  adopt it. */}
              <p className="cqd-footer-affil">
                <strong>Not affiliated with Google.</strong> Downloads belong
                to their owners — follow your school's policies.
              </p>
              {/* Legal round 2, surface 01 Treatment 2 (legal-round2.html): the
                  "Privacy & data" pill expands the Reads / Keeps / Sends ledger
                  in place — one tap, three data directions. Copy rules: short
                  sentences, plain words, and the Sends row tells the truth
                  about the anonymous usage counts the analytics pipeline sends.
                  Hardcoded English per the popup convention; i18n sweep will
                  adopt it. */}
              <PrivacyLedger />
            </div>
          </footer>

        </div>
      </div>
    </main>
  );
}

// --- Subcomponents ---

/** Shared icons for the ledger's three data directions (legal-round2.html
 *  stage 01 T2: eye = reads, device = keeps, arrow = sends). Purely
 *  decorative — the text lines carry the meaning. */
function LedgerIcon({ kind }: { kind: 'reads' | 'keeps' | 'sends' }) {
  if (kind === 'reads') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M1.5 8s2.4-4.2 6.5-4.2S14.5 8 14.5 8s-2.4 4.2-6.5 4.2S1.5 8 1.5 8Z" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="8" cy="8" r="1.8" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (kind === 'keeps') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2.5" y="3" width="11" height="7.5" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
        <path d="M5.5 13h5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 8h8m0 0L7 5m3 3-3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.5 3.5h2M12.5 12.5h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The privacy ledger (legal round 2, surface 01 Treatment 2, owner-approved):
 * a "Privacy & data" pill in the footer expands a small ledger card in place —
 * Reads / Keeps on this device / Sends, one question per line. Copy rules:
 * short sentences, plain words, no fear language, and TRUTHFUL about the
 * Sends direction — the analytics pipeline (entrypoints/utils/analytics)
 * sends anonymous usage counts (download outcomes, file types, error types —
 * no file names, no file contents) to the operator's worker, while the files
 * themselves travel from Google to the user directly.
 *
 * Keyboard: the pill is a real button (aria-expanded/aria-controls); the
 * collapsed panel is visibility:hidden so nothing inside is tabbable; "Got it"
 * closes and returns focus to the pill. The collapse animation rides the
 * shared Stillwater motion token; the global reduce-motion collapse flattens
 * it (in-app setting and OS preference both).
 */
export function PrivacyLedger() {
  const [open, setOpen] = useState(false);
  const pillRef = useRef<HTMLButtonElement | null>(null);

  const close = () => {
    setOpen(false);
    pillRef.current?.focus();
  };

  return (
    <div className="cqd-priv-row">
      <button
        type="button"
        ref={pillRef}
        className="cqd-priv-pill"
        aria-expanded={open}
        aria-controls="cqd-priv-ledger"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path
            d="M6 1 1.8 2.8v2.9c0 2.5 1.8 4.3 4.2 5.3 2.4-1 4.2-2.8 4.2-5.3V2.8L6 1Z"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
        </svg>
        Privacy &amp; data
      </button>
      <div id="cqd-priv-ledger" className={`cqd-priv-ledger-wrap ${open ? 'open' : ''}`}>
        <div className="cqd-priv-ledger" role="group" aria-label="Privacy and data summary">
          <h4>Where your files and data go</h4>
          <div className="cqd-lg-line">
            <span className="cqd-lg-ic" aria-hidden="true">
              <LedgerIcon kind="reads" />
            </span>
            <span className="cqd-lg-txt">
              <b>Reads</b>
              <span>The Classroom pages you open, to find posts and attachments.</span>
            </span>
          </div>
          <div className="cqd-lg-line">
            <span className="cqd-lg-ic" aria-hidden="true">
              <LedgerIcon kind="keeps" />
            </span>
            <span className="cqd-lg-txt">
              <b>Keeps on this device</b>
              <span>Your settings and your download history. They stay on this device.</span>
            </span>
          </div>
          <div className="cqd-lg-line">
            <span className="cqd-lg-ic" aria-hidden="true">
              <LedgerIcon kind="sends" />
            </span>
            <span className="cqd-lg-txt">
              <b>Sends</b>
              <span>
                Anonymous usage stats — outcomes, file types, browser, system,
                app version, language, timing, and errors. Never file names or
                file contents. Files travel from Google to you, directly.
              </span>
            </span>
          </div>
          <div className="cqd-priv-ledger-foot">
            <a
              href={PRIVACY_POLICY_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Open the full privacy policy"
            >
              Full privacy policy ↗
            </a>
            <button type="button" className="cqd-priv-ledger-close" onClick={close}>
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The engine modes the popup exposes (#684). The type lives in
 *  src/ui/popup/view-state.ts (bead 0fvf); re-exported here for the
 *  popup-engine-mode contract tests. S13: the API (beta) option is
 *  the CONSENT surface (#398) — it renders only as a disabled, tooltip'd
 *  hint until the install is OAuth-configured (isApiConfigured(): identity
 *  permission + oauth2 client_id, docs/engine/api-assist-setup.md), and
 *  selecting it while enabled is the user's explicit consent that sets
 *  cqdV2Mode 'v3'. */
export type { PopupEngineMode };

/**
 * Resolve the popup's engine-mode display from raw storage — the same
 * fallback the runtime applies (mode-controller.ts readMode): a saved mode
 * wins; a missing, empty or invalid value (fresh install, corruption, key
 * removal) falls back to DEFAULT_MODE 'v2'. 'shadow' is not a popup mode
 * (the selector never offered it), so it resolves to the default too.
 * The old `res.cqdV2Mode || 'legacy'` read showed Legacy selected on fresh
 * installs while the runtime ran v2 — the documented label quirk (audit
 * finding 12).
 */
export function resolveEngineMode(stored: unknown): PopupEngineMode {
  if (stored === 'legacy' || stored === 'v2' || stored === 'v3' || stored === 'auto') {
    return stored;
  }
  return 'v2';
}

/** Tooltip shown while the API option is disabled — the owner setup path. */
const API_SETUP_TOOLTIP = 'Requires OAuth setup (see docs)';

/** Tooltip on the enabled API option — the privacy model in one line (#398):
 *  no background token acquisition; the Classroom API is only queried on
 *  student-work views while v3 is active. Full model: docs/engine/
 *  api-assist-setup.md. */
const API_PRIVACY_TOOLTIP =
  'Queries the Classroom API only on student-work views while active — no background token requests. Requires OAuth setup (see docs).';

interface EngineModeRowProps {
  mode: string;
  loading?: boolean;
  /** S13: whether this install can run the API engine at all (manifest
   *  identity permission + oauth2 client_id). Gates the API option. */
  apiConfigured?: boolean;
  onSelect: (mode: PopupEngineMode) => void;
}

/** Separate Engine Mode control (#684 decision: not folded into flag
 *  toggles — engine selection changes the whole page pipeline, flags tune
 *  one feature). Stillwater SEGMENTED control (prototypes/components.html
 *  option 1, owner-approved): a radiogroup whose three segments carry
 *  role="radio" + aria-checked, roving tabindex, and arrow-key selection —
 *  selection follows focus, ←/→/↑/↓ wrap and skip the disabled API segment.
 *  Labels resolve via chrome.i18n with en fallback (bead 770).
 *  The API (beta) option is disabled-with-tooltip until OAuth is configured
 *  (S13) — a hidden option is not a shipped option, and neither is an
 *  option that silently does nothing. */
export interface HistoryRow {
  id: string;
  ts: number;
  filename: string;
  ext?: string;
  bytes?: number;
  status: string;
  errorCode?: string;
  host: string;
  url: string;
}

export function HistoryPanel({
  rows,
  query,
  onQueryChange,
  onClear,
  onRedownload,
}: {
  rows: HistoryRow[];
  query: string;
  onQueryChange: (q: string) => void;
  onClear: () => void;
  onRedownload: (url: string) => void;
}) {
  return (
    <>
      <div className="cqd-history-head">
        <span className="cqd-history-title">History</span>
        <button type="button" className="cqd-history-clear" onClick={onClear}>
          Clear all
        </button>
      </div>
      <input
        type="search"
        className="cqd-history-search"
        placeholder="Search history…"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        aria-label="Search download history"
      />
      {rows.length === 0 ? (
        <div className="cqd-history-empty">No downloads yet</div>
      ) : (
        <ul className="cqd-history-list">
          {rows.map((row) => (
            <li key={row.id} className="cqd-history-row">
              <span
                className={`cqd-history-state ${row.status === 'success' ? 'cqd-history-state-ok' : 'cqd-history-state-fail'}`}
                title={row.errorCode || row.status}
              >
                {row.status === 'success' ? '✓' : '✕'}
              </span>
              <span className="cqd-history-name" title={row.host}>
                {row.filename}
              </span>
              <span className="cqd-history-date">{new Date(row.ts).toLocaleDateString()}</span>
              <button
                type="button"
                className="cqd-history-redownload"
                aria-label={`Download ${row.filename} again`}
                onClick={() => onRedownload(row.url)}
              >
                ⤓
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function EngineModeRow({ mode, loading, apiConfigured, onSelect }: EngineModeRowProps) {
  const options: Array<{ value: PopupEngineMode; label: string; disabled: boolean; title: string }> = [
    { value: 'legacy', label: popupMessage('popupEngineModeLegacy'), disabled: false, title: '' },
    { value: 'v2', label: popupMessage('popupEngineModeNew'), disabled: false, title: '' },
    {
      value: 'v3',
      label: popupMessage('popupEngineModeApi'),
      disabled: !apiConfigured,
      title: apiConfigured ? API_PRIVACY_TOOLTIP : API_SETUP_TOOLTIP,
    },
    {
      value: 'auto',
      label: 'Auto',
      disabled: false,
      title: 'Picks the best engine for you from your own download results. Never sends page data.',
    },
  ];

  /** Arrow-key selection (radio pattern): ←/↑ step back, →/↓ step forward,
   *  wrapping; disabled segments are skipped. Selection follows focus. */
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') {
      return;
    }
    const enabled = options.filter((option) => !option.disabled);
    if (enabled.length === 0) return;
    const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    const next = (enabled.findIndex((option) => option.value === mode) + delta + enabled.length) % enabled.length;
    const target = enabled[next];
    e.preventDefault();
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${target.value}"]`)?.focus();
    onSelect(target.value);
  };

  return (
    <div
      className="cqd-engine-mode"
      role="radiogroup"
      aria-label={popupMessage('popupEngineMode')}
      onKeyDown={handleKeyDown}
    >
      {options.map((option) => {
        const checked = mode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            className="cqd-engine-mode-option"
            data-mode={option.value}
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={!!loading || option.disabled}
            title={option.title || undefined}
            onClick={() => { if (!option.disabled) onSelect(option.value); }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** The popup's flag-selection pills (Stillwater, direction A "pills",
 *  owner-approved incl. the new Both card). Each pill IS one flat store
 *  key — Comment -> commentsFlagEnabled, Edited -> editedFlagEnabled,
 *  Both -> combinedFlagEnabled — an independent aria-pressed toggle, the
 *  combinations the prototype allows (no pill forces another). The mini
 *  before/after stage previews the flag's treatment; its cycle freezes on
 *  the AFTER state under reduced motion (batch D1 conventions). */
export type FlagPillKey = 'commentsFlagEnabled' | 'editedFlagEnabled' | 'combinedFlagEnabled';

const FLAG_PILLS: ReadonlyArray<{
  key: FlagPillKey;
  label: string;
  variant: 'comment' | 'edited' | 'both';
  title: string;
}> = [
  {
    key: 'commentsFlagEnabled',
    label: 'Comment',
    variant: 'comment',
    title: 'Highlight posts with teacher comments.',
  },
  {
    key: 'editedFlagEnabled',
    label: 'Edited',
    variant: 'edited',
    title: 'Highlight posts edited after publishing.',
  },
  {
    key: 'combinedFlagEnabled',
    label: 'Both',
    variant: 'both',
    title: 'Comment and edited highlights in one combined flag.',
  },
];

export function FlagPills({
  comments,
  edited,
  combined,
  disabled,
  onToggle,
}: {
  comments: boolean;
  edited: boolean;
  combined: boolean;
  disabled?: boolean;
  onToggle: (key: FlagPillKey) => void;
}) {
  const values: Record<FlagPillKey, boolean> = {
    commentsFlagEnabled: comments,
    editedFlagEnabled: edited,
    combinedFlagEnabled: combined,
  };
  return (
    <div className="cqd-flag-pills" role="group" aria-label="Highlight changes">
      {FLAG_PILLS.map((pill) => (
        <button
          key={pill.key}
          type="button"
          className={`cqd-flag-pill cqd-flag-pill-${pill.variant}`}
          data-flag={pill.key}
          aria-pressed={values[pill.key]}
          disabled={!!disabled}
          title={pill.title}
          onClick={() => onToggle(pill.key)}
        >
          <span className="cqd-flag-pill-stage" aria-hidden="true">
            <span className="cqd-flag-pill-post" />
            <span className="cqd-flag-pill-ring" />
            <span className="cqd-flag-pill-badge" />
          </span>
          {pill.label}
        </button>
      ))}
    </div>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onToggle,
  disabled,
  loading,
  primary,
}: ToggleRowProps) {
  const isDisabled = !!disabled || !!loading;
  const descriptionId = useId();

  const handleChange = () => {
    if (!isDisabled) {
      onToggle();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isDisabled) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      handleChange();
    }
  };

  return (
    <div
      className={`cqd-toggle-row ${
        primary ? 'cqd-toggle-row-primary' : ''
      } ${isDisabled ? 'disabled' : ''}`}
    >
      <div
        className="cqd-toggle-text"
        onClick={handleChange}
        style={{ cursor: isDisabled ? 'not-allowed' : 'pointer' }}
      >
        <div className="cqd-toggle-label">{label}</div>
        {description && (
          <p id={descriptionId} className="cqd-toggle-description">
            {description}
          </p>
        )}
      </div>
      <label
        className={`cqd-switch ${loading ? 'cqd-switch-loading' : ''}`}
      >
        <input
          type="checkbox"
          role="switch"
          aria-checked={checked}
          checked={checked}
          disabled={isDisabled}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          aria-label={label}
          aria-describedby={description ? descriptionId : undefined}
        />
        <div className="cqd-switch-slider">
          <div className="cqd-switch-circle">
            <svg
              className="cqd-switch-cross"
              viewBox="0 0 365.696 365.696"
              width="6"
              height="6"
              aria-hidden="true"
            >
              <path
                fill="currentColor"
                d="M243.188 182.86 356.32 69.726c12.5-12.5 12.5-32.766 0-45.247L341.238 9.398c-12.504-12.503-32.77-12.503-45.25 0L182.86 122.528 69.727 9.374c-12.5-12.5-32.766-12.5-45.247 0L9.375 24.457c-12.5 12.504-12.5 32.77 0 45.25l113.152 113.152L9.398 295.99c-12.503 12.503-12.503 32.769 0 45.25L24.48 356.32c12.5 12.5 32.766 12.5 45.247 0l113.132-113.132L295.99 356.32c12.503 12.5 32.769 12.5 45.25 0l15.081-15.082c12.5-12.504 12.5-32.77 0-45.25zm0 0"
              />
            </svg>
            <svg
              className="cqd-switch-checkmark"
              viewBox="0 0 24 24"
              width="10"
              height="10"
              aria-hidden="true"
            >
              <path
                fill="currentColor"
                d="M9.707 19.121a.997.997 0 0 1-1.414 0l-5.646-5.647a1.5 1.5 0 0 1 0-2.121l.707-.707a1.5 1.5 0 0 1 2.121 0L9 14.171l9.525-9.525a1.5 1.5 0 0 1 2.121 0l.707.707a1.5 1.5 0 0 1 0 2.121z"
              />
            </svg>
          </div>
        </div>
      </label>
    </div>
  );
}

export default App;
