// filepath: extension/src/v2/decision/flag-scoring.ts
/**
 * ============================================================================
 * V2 FLAG SCORING ENGINE — Unified Comment + Edited Detection
 * ============================================================================
 *
 * V1 ran comment and edited detection as two fully independent pipelines
 * in separate content scripts (comment_frame.content.ts and edited_frame.content.ts).
 * Each had its own MutationObserver, heartbeat, and scan pass.
 *
 * V2 unifies everything into a single function: scoreFlagsForPost().
 * One call → FlagDecision with full DecisionTrace for debugging.
 *
 * Detection Layers (Comment):
 *   L0: DOM Truth — Google's own comment container (.qCWAqb .huI6Cb)
 *   L1: Accessibility — aria-label/title text with count extraction
 *   L2: Button Heuristic — role="button" elements with comment keywords
 *   L3: Golden Selectors — class-based selectors (last resort)
 *   L4: Nuclear — TreeWalker full DOM scan for comment keywords
 *
 * Detection Layers (Edited):
 *   L1: Golden Selectors — date container class selectors
 *   L2: Semantic — aria-label/title attributes with date patterns
 *   L3: TreeWalker — full scan with parent context expansion
 *   L4: Exclusion — penalty for false-positive patterns
 *
 * @author Adham — this is the single most complex module in V2.
 *   spent 5 months getting these heuristics right. don't change
 *   the scoring thresholds without running the full test suite.
 * @since v4.0.0
 */

import {
  getCommentKeywords,
  getEditedKeywords,
  preloadKeywords,
  clearKeywordCache as clearLoaderKeywordCache,
  detectPageLanguage,
  normalizeText,
  normalizeForComparison,
  parseUnicodeInteger,
  hasDatePattern,
  CONFIDENCE_WEIGHTS,
  GOLDEN_SELECTORS,
  type CommentKeywords,
} from '../../v2/decision/keyword-loader';
import { ACTION_BUTTON_PATTERNS } from '../../core/detect/action-buttons';
import { PLAUSIBLE_COMMENT_COUNT } from '../../core/detect/ceilings';
import { MAX_COUNT_CHIP_LENGTH, parseCountChip } from '../../core/detect/numerals';
import { matchesNormalizedKeyword } from '../../core/detect/matching';
import { walkVisibleText } from '../shared/visible-text';

import {
  applyExclusions,
  isExcludedText,
  isInExcludedArea,
  getUserContentSelectors,
  type ExclusionResult,
} from '../../v2/decision/exclusion-engine';

// ============================================================================
// INTERNAL TYPES
// ============================================================================

/**
 * Internal result from a single detection layer.
 */
interface CommentLayerResult {
  score: number;
  count: number | null;
  matchedText: string | null;
  details: string;
}

interface EditedLayerResult {
  score: number;
  matchedText: string | null;
  hasDateProximity: boolean;
  usedParentContext: boolean;
  details: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * Action button patterns live in src/core/detect/action-buttons.ts — the one
 * canonical table (D3). This layer double-checks them for early exit; the
 * exclusion engine scores the same table with metadata.
 */

/** Longest comment-count label in words ("5 commentaires sur le cours" is 5). */
const MAX_COUNT_LABEL_TOKENS = 6;

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/** Check if text looks like an action button ("Add comment", etc.) */
function isActionButton(text: string): boolean {
  const normalized = normalizeForComparison(text);
  return ACTION_BUTTON_PATTERNS.some(p => p.test(normalized));
}

/**
 * Check if text contains any of the comment keywords (D6 semantics).
 *
 * Matching goes through the shared core matcher: phrases are consecutive
 * whole-token runs, single words are whole-token equality in space-delimited
 * scripts, and unspaced-script keywords keep substring containment.
 *
 * Evidence policy (D6): `classComment` entries — which include generic
 * phrases like the Arabic 'من الصف' ("from the class") that carry no comment
 * word of their own — only count as evidence in an authoritative attribute
 * context (aria-label/title). In plain text they are indistinguishable from
 * ordinary body copy, and a stray numeral or word-number in the same sentence
 * then becomes a phantom count. Layer 0 chip evidence short-circuits before
 * any keyword runs, so this restriction costs the layers nothing.
 */
function containsCommentKeyword(
  text: string,
  keywords: CommentKeywords,
  options: { attributeContext?: boolean } = {},
): string | null {
  const normalizedText = normalizeForComparison(text);
  const pool = options.attributeContext
    ? [...keywords.singular, ...keywords.plural, ...keywords.classComment]
    : [...keywords.singular, ...keywords.plural];
  for (const keyword of pool) {
    if (matchesNormalizedKeyword(normalizedText, normalizeForComparison(keyword))) {
      return keyword;
    }
  }
  return null;
}

/** True for an element inside user text, or a clickable card around some. */
function holdsUserText(el: Element): boolean {
  return isInExcludedArea(el) || el.querySelector(getUserContentSelectors().join(', ')) !== null;
}

/** Extract a numeric count from text using Unicode-aware parsing */
function extractCount(text: string): number | null {
  return parseUnicodeInteger(text);
}

/**
 * Count of a label-shaped text, or null. Classroom writes its comment count as
 * a short label with the number at one end ("5 class comments",
 * "コメント5件"). A sentence with a number in the middle ("I left 5 comments
 * on this post") is user text, not the label (#614).
 */
function extractLabelCount(text: string): number | null {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_COUNT_LABEL_TOKENS) return null;
  const edge = parseUnicodeInteger(tokens[0]) ?? parseUnicodeInteger(tokens[tokens.length - 1]);
  return edge === null ? null : extractCount(text);
}

/** Find an edited keyword in text (D6 shared-matcher semantics) */
function findEditedKeyword(text: string, keywords: string[]): string | null {
  const normalizedText = normalizeForComparison(text);
  for (const keyword of keywords) {
    if (matchesNormalizedKeyword(normalizedText, normalizeForComparison(keyword))) {
      return keyword;
    }
  }
  return null;
}

/**
 * Expand parent context — walk up the DOM to find date patterns
 * near an edited keyword. This catches cases where "Edited" and
 * "Dec 14, 2025" are in sibling elements.
 */
function expandParentContext(node: Node): { text: string; hasDate: boolean; level: number } {
  let current = node.parentElement;
  let level = 0;

  while (current && level < 3) {
    level++;
    const text = normalizeText(current.textContent || '');
    if (hasDatePattern(text)) {
      return { text, hasDate: true, level };
    }
    current = current.parentElement;
  }

  return { text: '', hasDate: false, level };
}

// ============================================================================
// COMMENT DETECTION LAYERS
// ============================================================================

/** Google's comment section of a post. The same attributes in every language. */
export const COMMENT_SECTION = '[data-type="2"][data-visibility]';

/**
 * Read the count from the shape of Google's comment section, not from its words
 * (live lab, 2026-12-25, 48 languages). Without comments the section is empty or
 * its heading is hidden. One comment is a shown heading, often without a digit
 * ("En klasskommentar"). More comments are a button with the number.
 */
function readCommentSection(post: HTMLElement, keywords: CommentKeywords): { count: number; text: string } | 'none' | null {
  const section = post.querySelector<HTMLElement>(COMMENT_SECTION);
  if (!section) return null;

  const chip = parseCountChip(section.textContent ?? '');
  if (chip) return chip;

  // Only a heading right in the section counts comments. The one deeper down is
  // the title "Class comments" of a details page.
  const heading = section.querySelector<HTMLElement>(':scope > h2');
  const label = heading ?? section.querySelector<HTMLElement>('button');
  const text = normalizeText(label?.textContent ?? '');
  if (!label || !text) return null;

  if (heading && getComputedStyle(heading).display === 'none') return 'none';
  const number = extractCount(text);
  if (!heading && number === null) {
    // Without a number this is "one comment" in words, or a link to add the first.
    if (section.hasAttribute('data-show-add-comments-link')) return 'none';
    if (!containsCommentKeyword(text, keywords)) return null;
  }
  const count = number ?? 1;
  return count > 0 && count < PLAUSIBLE_COMMENT_COUNT ? { count, text } : null;
}

/**
 * LAYER 0: DOM TRUTH — Google's own comment container.
 *
 * The most reliable source. Google renders comment counts in
 * .qCWAqb .huI6Cb elements. If we find this, it's authoritative.
 * Score: 100 (maximum).
 *
 * Authoritative does not mean unexamined (D5): the `.huI6Cb` paths accept only
 * what `parseCountChip` believes (value plausibility + chip shape — an id-like
 * or implausible numeral never gets this far), every container-level text path
 * is chip-gated too (D13 — a date in the shell must not win on its first digit
 * run), and the one exception is a dedicated count child span whose word-bearing
 * text carries its own comment keyword ("2 comments"). Word evidence anywhere
 * else belongs to the layers below. Identical rules to the structural chain's
 * S0 via the same core helper.
 */
function commentLayer0_DOMTruth(post: HTMLElement, keywords: CommentKeywords): CommentLayerResult {

  // Primary: .qCWAqb .huI6Cb
  const huI6Cb = post.querySelector<HTMLElement>('.qCWAqb .huI6Cb');
  if (huI6Cb) {
    const chip = parseCountChip(huI6Cb.textContent ?? '');
    if (chip) {
      return {
        score: 100,
        count: chip.count,
        matchedText: chip.text,
        details: `L0-DOMTruth: "${chip.text}" via .qCWAqb .huI6Cb (count: ${chip.count})`,
      };
    }
    // Word-bearing chip ("3 comments", "3 Kurskommentare", "コメント3件",
    // "تعليقات الصف ٣" — live sweep 2026-09-20): some surfaces/locales render
    // the word inside the authoritative chip. Same acceptance contract as the
    // D13 span path: a parsed, plausible count CORROBORATED by a comment
    // keyword in the chip's own text, within the chip length bound. Without
    // the keyword the numeral is a stray id, not a count.
    const text = normalizeText(huI6Cb.textContent ?? '');
    const count = extractCount(text);
    if (
      count !== null &&
      count > 0 &&
      count < PLAUSIBLE_COMMENT_COUNT &&
      text.length <= MAX_COUNT_CHIP_LENGTH &&
      containsCommentKeyword(text, keywords, { attributeContext: true })
    ) {
      return {
        score: 100,
        count,
        matchedText: text,
        details: `L0-DOMTruth: "${text}" via .qCWAqb .huI6Cb word-bearing chip (count: ${count})`,
      };
    }
  }

  // Fallback 1: .qCWAqb.seqYL container
  const container = post.querySelector<HTMLElement>('.qCWAqb.seqYL');
  if (container) {
    // Try specific child selectors
    const textSpan = container.querySelector<HTMLElement>(
      '.mUIrbf-vQzf8d, .jzdBjc, span[aria-hidden="true"]',
    );
    if (textSpan) {
      const text = normalizeText(textSpan.textContent?.trim() || '');
      const chip = parseCountChip(text);
      if (chip) {
        return { score: 100, count: chip.count, matchedText: chip.text, details: `L0-DOMTruth: "${chip.text}" in .qCWAqb.seqYL span (count: ${chip.count})` };
      }
      // A dedicated count child may carry words ("2 comments"): a parsed count
      // corroborated by a comment keyword in the same span is still DOM truth.
      // Bare dates ("12 mart") carry no comment keyword and stay out (D13).
      const count = extractCount(text);
      if (count !== null && count > 0 && count < PLAUSIBLE_COMMENT_COUNT && containsCommentKeyword(text, keywords)) {
        return { score: 100, count, matchedText: text, details: `L0-DOMTruth: "${text}" in .qCWAqb.seqYL span (count: ${count})` };
      }
    }

    // Try .huI6Cb inside the container
    const icon = container.querySelector<HTMLElement>('.huI6Cb');
    if (icon) {
      const chip = parseCountChip(icon.textContent ?? '');
      if (chip) {
        return { score: 100, count: chip.count, matchedText: chip.text, details: `L0-DOMTruth: "${chip.text}" via .huI6Cb (count: ${chip.count})` };
      }
    }

    // Direct text content — chip-gated like every container path (D13): a
    // date in the shell ("12 mart") must not win on its first digit run.
    const directChip = parseCountChip(container.textContent || '');
    if (directChip) {
      return { score: 100, count: directChip.count, matchedText: directChip.text, details: `L0-DOMTruth: "${directChip.text}" direct (count: ${directChip.count})` };
    }
  }

  // Fallback 2: .seqYL alone
  const seqYL = post.querySelector<HTMLElement>('.seqYL');
  if (seqYL && seqYL !== container) {
    const chip = parseCountChip(seqYL.textContent || '');
    if (chip) {
      return { score: 95, count: chip.count, matchedText: chip.text, details: `L0-DOMTruth: "${chip.text}" via .seqYL (count: ${chip.count})` };
    }
    // Word-bearing variant of the bare .seqYL shell — same keyword
    // corroboration contract as the word-bearing .huI6Cb chip above.
    const seqText = normalizeText(seqYL.textContent || '');
    const seqCount = extractCount(seqText);
    if (
      seqCount !== null &&
      seqCount > 0 &&
      seqCount < PLAUSIBLE_COMMENT_COUNT &&
      seqText.length <= MAX_COUNT_CHIP_LENGTH &&
      containsCommentKeyword(seqText, keywords, { attributeContext: true })
    ) {
      return { score: 95, count: seqCount, matchedText: seqText, details: `L0-DOMTruth: "${seqText}" via .seqYL word-bearing chip (count: ${seqCount})` };
    }
  }

  return { score: 0, count: null, matchedText: null, details: 'L0: No DOM truth found' };
}

/**
 * LAYER 1: Accessibility Scan — aria-label and title attributes.
 *
 * Google sets aria-labels with comment info for screen readers.
 * Score: LAYER_2_SEMANTIC (35) + bonuses.
 */
function commentLayer1_Accessibility(post: HTMLElement, keywords: CommentKeywords): CommentLayerResult {
  // Scan aria-label attributes
  const ariaElements = post.querySelectorAll('[aria-label]');
  for (const el of ariaElements) {
    const label = normalizeText(el.getAttribute('aria-label') || '');
    if (!label || label.length < 2) continue;
    if (isExcludedText(label, 'comment')) continue;
    if (isActionButton(label)) continue;

    const match = containsCommentKeyword(label, keywords, { attributeContext: true });
    if (match && !isInExcludedArea(el)) {
      const count = extractCount(label);
      if (count !== null && count > 0) {
        return {
          score: CONFIDENCE_WEIGHTS.LAYER_2_SEMANTIC + CONFIDENCE_WEIGHTS.ARIA_MATCH_BONUS + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
          count,
          matchedText: label,
          details: `L1-Aria: "${match}" in "${label}" (count: ${count})`,
        };
      }
    }
  }

  // Scan title attributes
  const titleElements = post.querySelectorAll('[title]');
  for (const el of titleElements) {
    const title = normalizeText(el.getAttribute('title') || '');
    if (!title || title.length < 2) continue;
    if (isExcludedText(title, 'comment')) continue;
    if (isActionButton(title)) continue;

    const match = containsCommentKeyword(title, keywords, { attributeContext: true });
    if (match && !isInExcludedArea(el)) {
      const count = extractCount(title);
      if (count !== null && count > 0) {
        return {
          score: CONFIDENCE_WEIGHTS.LAYER_2_SEMANTIC + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
          count,
          matchedText: title,
          details: `L1-Title: "${match}" in "${title}" (count: ${count})`,
        };
      }
    }
  }

  return { score: 0, count: null, matchedText: null, details: 'L1: No accessibility match' };
}

/**
 * LAYER 2: Button Heuristic — role="button" elements.
 *
 * Google sometimes puts comment info in button text.
 * Score: LAYER_3_STRUCTURAL (20) + bonuses.
 */
function commentLayer2_ButtonHeuristic(post: HTMLElement, keywords: CommentKeywords): CommentLayerResult {
  const buttons = post.querySelectorAll('[role="button"], button, [jsaction*="click"]');

  for (const el of buttons) {
    const text = normalizeText(el.textContent || '');
    if (!text || text.length < 2) continue;
    if (isExcludedText(text, 'comment')) continue;
    if (isActionButton(text)) continue;

    const match = containsCommentKeyword(text, keywords);
    if (match && !holdsUserText(el)) {
      const count = extractCount(text);
      if (count !== null && count > 0) {
        return {
          score: CONFIDENCE_WEIGHTS.LAYER_3_STRUCTURAL + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
          count,
          matchedText: text,
          details: `L2-Button: "${match}" (count: ${count})`,
        };
      }
    }

    // Also check button's own aria-label
    const ariaLabel = normalizeText(el.getAttribute('aria-label') || '');
    if (ariaLabel && !isActionButton(ariaLabel) && !isExcludedText(ariaLabel, 'comment')) {
      const match = containsCommentKeyword(ariaLabel, keywords, { attributeContext: true });
      if (match && !isInExcludedArea(el)) {
        const count = extractCount(ariaLabel);
        if (count !== null && count > 0) {
          return {
            score: CONFIDENCE_WEIGHTS.LAYER_3_STRUCTURAL + CONFIDENCE_WEIGHTS.ARIA_MATCH_BONUS,
            count,
            matchedText: ariaLabel,
            details: `L2-ButtonAria: "${match}" (count: ${count})`,
          };
        }
      }
    }
  }

  return { score: 0, count: null, matchedText: null, details: 'L2: No button heuristic match' };
}

/**
 * LAYER 3: Golden Selectors — class-based comment containers.
 *
 * Uses GOLDEN_SELECTORS.commentContainer from detection-keywords.ts.
 * Score: LAYER_1_GOLDEN (40) + bonuses.
 */
function commentLayer3_GoldenSelectors(post: HTMLElement, keywords: CommentKeywords): CommentLayerResult {
  for (const selector of GOLDEN_SELECTORS.commentContainer) {
    try {
      const elements = post.querySelectorAll<HTMLElement>(selector);
      for (const element of elements) {
        if (isInExcludedArea(element)) continue;
        // Priority 1: aria-label on the element
        const ariaLabel = element.getAttribute('aria-label');
        if (ariaLabel) {
          const normalized = normalizeText(ariaLabel);
          if (!isExcludedText(normalized, 'comment') && !isActionButton(normalized)) {
            const match = containsCommentKeyword(normalized, keywords, { attributeContext: true });
            if (match) {
              const count = extractCount(normalized);
              if (count !== null && count > 0) {
                return {
                  score: CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
                  count,
                  matchedText: normalized,
                  details: `L3-Golden-Aria: "${match}" via "${selector}" (count: ${count})`,
                };
              }
            }
          }
        }

        // Priority 2: Pure number child elements (badge-style)
        for (const child of element.querySelectorAll<HTMLElement>('span, div')) {
          const childText = normalizeText(child.textContent || '');
          if (/^\d+$/.test(childText.trim()) && child.children.length === 0) {
            const count = parseInt(childText.trim(), 10);
            if (count > 0 && count < PLAUSIBLE_COMMENT_COUNT) {
              const parentText = normalizeText(element.textContent || '');
              const match = containsCommentKeyword(parentText, keywords);
              if (match) {
                return {
                  score: CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
                  count,
                  matchedText: `${count} (${match})`,
                  details: `L3-Golden-Badge: "${match}" via "${selector}" (count: ${count})`,
                };
              }
            }
          }
        }

        // Priority 3: .jzdBjc label (Classwork tab)
        const label = element.querySelector<HTMLElement>('.jzdBjc');
        if (label) {
          const text = normalizeText(label.textContent || '');
          if (!isExcludedText(text, 'comment') && !isActionButton(text)) {
            const match = containsCommentKeyword(text, keywords);
            if (match) {
              const count = extractCount(text);
              if (count !== null && count > 0) {
                return {
                  score: CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
                  count,
                  matchedText: text,
                  details: `L3-Golden-Label: "${match}" via jzdBjc (count: ${count})`,
                };
              }
            }
          }
        }

        // Priority 4: Leaf node text
        if (element.children.length === 0) {
          const text = normalizeText(element.textContent || '');
          if (!text || text.length < 2) continue;
          if (isExcludedText(text, 'comment') || isActionButton(text)) continue;

          const match = containsCommentKeyword(text, keywords);
          if (match) {
            const count = extractCount(text);
            if (count !== null && count > 0) {
              return {
                score: CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN + CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS,
                count,
                matchedText: text,
                details: `L3-Golden-Leaf: "${match}" via "${selector}" (count: ${count})`,
              };
            }
          }
        }
      }
    } catch {
      continue;
    }
  }

  return { score: 0, count: null, matchedText: null, details: 'L3: No golden selector match' };
}

/**
 * LAYER 4: Nuclear TreeWalker — scans ALL visible text nodes.
 *
 * The last resort. Walks every text node in the post,
 * skipping hidden elements and user content areas.
 * Score: LOW_CONFIDENCE (15) + bonuses.
 */
function commentLayer4_Nuclear(post: HTMLElement, keywords: CommentKeywords): CommentLayerResult {
  // Text tests run first; the style check runs only for a possible match.
  const walk = walkVisibleText(post, {
    userContentSelector: getUserContentSelectors().join(', '),
  });

  let bestMatch: CommentLayerResult | null = null;
  let node: Node | null;

  while ((node = walk.next())) {
    const text = normalizeText(node.textContent || '');
    if (!text || text.length < 2 || text.length > 100) continue;
    if (isExcludedText(text, 'comment') || isActionButton(text)) continue;

    const match = containsCommentKeyword(text, keywords);
    if (match) {
      const count = extractLabelCount(text);
      if (count !== null && count > 0 && walk.isVisible(node)) {
        if (!bestMatch || count > (bestMatch.count || 0)) {
          bestMatch = {
            score: CONFIDENCE_WEIGHTS.LOW_CONFIDENCE + (count > 1 ? CONFIDENCE_WEIGHTS.NUMBER_PRESENT_BONUS : 0),
            count,
            matchedText: text,
            details: `L4-Nuclear: "${match}" in DOM text (count: ${count})`,
          };
        }
      }
    }
  }

  return bestMatch || { score: 0, count: null, matchedText: null, details: 'L4: No nuclear match' };
}

// ============================================================================
// EDITED DETECTION LAYERS
// ============================================================================

/**
 * EDITED LAYER 1: Golden Selectors — date container classes.
 *
 * Scans GOLDEN_SELECTORS.dateContainer for edited keywords.
 * Score: LAYER_1_GOLDEN (40) + bonuses.
 */
function editedLayer1_GoldenSelectors(post: HTMLElement, keywords: string[]): EditedLayerResult {
  for (const selector of GOLDEN_SELECTORS.dateContainer) {
    const container = post.querySelector<HTMLElement>(selector);
    if (!container) continue;

    const text = normalizeText(container.textContent || '');
    const match = findEditedKeyword(text, keywords);
    if (match) {
      const datePresent = hasDatePattern(text);
      let score = CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN;
      if (datePresent) score += CONFIDENCE_WEIGHTS.DATE_PROXIMITY_BONUS;

      return {
        score,
        matchedText: match,
        hasDateProximity: datePresent,
        usedParentContext: false,
        details: `EditedL1: "${match}" in "${selector}" (date: ${datePresent})`,
      };
    }
  }

  return { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: 'EditedL1: No golden match' };
}

/**
 * EDITED LAYER 2: Semantic Attributes — aria-label/title.
 *
 * Score: LAYER_2_SEMANTIC (35) + bonuses.
 */
function editedLayer2_Semantic(post: HTMLElement, keywords: string[]): EditedLayerResult {
  for (const attribute of ['aria-label', 'title']) {
    for (const el of post.querySelectorAll(`[${attribute}]`)) {
      const label = normalizeText(el.getAttribute(attribute) || '');
      const match = findEditedKeyword(label, keywords);
      if (!match || isInExcludedArea(el)) continue;

      const datePresent = hasDatePattern(label);
      let score = CONFIDENCE_WEIGHTS.LAYER_2_SEMANTIC;
      if (datePresent) score += CONFIDENCE_WEIGHTS.DATE_PROXIMITY_BONUS;

      return {
        score,
        matchedText: match,
        hasDateProximity: datePresent,
        usedParentContext: false,
        details: `EditedL2: "${match}" in ${attribute} (date: ${datePresent})`,
      };
    }
  }

  return { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: 'EditedL2: No semantic match' };
}

/** "Dec 11 (Edited 12:10 AM)": a number, then the word and a number in brackets. */
const EDITED_DATE_LINE = /^[^()（）]*\p{N}[^()（）]*[(（][^()（）]*\p{N}[^()（）]*[)）]$/u;

/**
 * EDITED LAYER 3: TreeWalker with parent context expansion.
 *
 * Full DOM scan with sliding window — if the direct text node
 * has an edited keyword but no date, check parent/grandparent.
 * Score: LAYER_3_STRUCTURAL (20) + bonuses.
 */
function editedLayer3_TreeWalker(post: HTMLElement, keywords: string[]): EditedLayerResult {
  // Text tests run first; the style check runs only for a possible match.
  const walk = walkVisibleText(post, {
    userContentSelector: getUserContentSelectors().join(', '),
    // Skip more/less toggle buttons
    rejectElement: (el) => {
      if (el.tagName.toLowerCase() !== 'button' && el.getAttribute('role') !== 'button') return false;
      const text = normalizeText(el.textContent || '').toLowerCase();
      return /more|less|show|hide|voir|mehr|menos/i.test(text);
    },
  });

  let bestWithDate: EditedLayerResult | null = null;
  let bestWithoutDate: EditedLayerResult | null = null;
  let node: Node | null;

  while ((node = walk.next())) {
    const text = normalizeText(node.textContent || '');
    if (!text || text.length < 3) continue;
    if (isExcludedText(text, 'edited')) continue;

    const match = findEditedKeyword(text, keywords);
    if (match && walk.isVisible(node)) {
      let datePresent = hasDatePattern(text);
      let usedParentContext = false;

      // Sliding window: check parent context for dates
      if (!datePresent) {
        const expanded = expandParentContext(node);
        if (expanded.hasDate) {
          datePresent = true;
          usedParentContext = true;
        }
      }

      // Google's own line, on every page and in every language. Google may
      // write it as two text nodes, so read the element.
      const line = normalizeText(node.parentElement?.textContent || '');
      const isDateLine = line.length <= 80 && EDITED_DATE_LINE.test(line);
      if (isDateLine) datePresent = true;

      let score = isDateLine ? CONFIDENCE_WEIGHTS.LAYER_1_GOLDEN : CONFIDENCE_WEIGHTS.LAYER_3_STRUCTURAL;
      if (datePresent) score += CONFIDENCE_WEIGHTS.DATE_PROXIMITY_BONUS;
      if (usedParentContext) score += CONFIDENCE_WEIGHTS.PARENT_CONTEXT_BONUS;

      const result: EditedLayerResult = {
        score,
        matchedText: match,
        hasDateProximity: datePresent,
        usedParentContext,
        details: `EditedL3: "${match}" (date: ${datePresent}, parent: ${usedParentContext})`,
      };

      if (datePresent) {
        if (!bestWithDate || result.score > bestWithDate.score) {
          bestWithDate = result;
        }
      } else {
        if (!bestWithoutDate || result.score > bestWithoutDate.score) {
          bestWithoutDate = result;
        }
      }
    }
  }

  if (bestWithDate) return bestWithDate;
  if (bestWithoutDate) {
    return {
      ...bestWithoutDate,
      score: bestWithoutDate.score / 2,
      details: bestWithoutDate.details + ' (no date - reduced)',
    };
  }

  return { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: 'EditedL3: No TreeWalker match' };
}

/**
 * EDITED LAYER 4: Exclusion penalty for false positives.
 *
 * Score: LAYER_4_EXCLUSION (-25) if matched.
 */
function editedLayer4_Exclusion(post: HTMLElement, matchedText: string | null): EditedLayerResult {
  if (!matchedText) {
    return { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: 'EditedL4: Nothing to validate' };
  }

  // Check if matched text is in an excluded pattern
  if (isExcludedText(matchedText, 'edited')) {
    return {
      score: CONFIDENCE_WEIGHTS.LAYER_4_EXCLUSION,
      matchedText,
      hasDateProximity: false,
      usedParentContext: false,
      details: `EditedL4: PENALTY - "${matchedText}" excluded`,
    };
  }

  // Check if matched text appears in user content areas
  const userContentSelectors = getUserContentSelectors().slice(0, 4);
  for (const selector of userContentSelectors) {
    const userContent = post.querySelector(selector);
    if (userContent) {
      const userText = normalizeForComparison(userContent.textContent || '');
      if (matchesNormalizedKeyword(userText, normalizeForComparison(matchedText))) {
        return {
          score: CONFIDENCE_WEIGHTS.LAYER_4_EXCLUSION,
          matchedText,
          hasDateProximity: false,
          usedParentContext: false,
          details: `EditedL4: PENALTY - Found in user content "${selector}"`,
        };
      }
    }
  }

  return { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: 'EditedL4: Passed' };
}

// ============================================================================
// PUBLIC API
// ============================================================================

// Combined deduped keyword sets are static per language, but scoreComments /
// scoreEdited run per post per scan — memoize the Set rebuilds. Keyword
// tables rebuild deterministically, so an entry can never go stale.
const COMBINED_COMMENT_CACHE = new Map<string, CommentKeywords>();
const COMBINED_EDITED_CACHE = new Map<string, string[]>();

function getCombinedCommentKeywords(lang: string): CommentKeywords {
  const cached = COMBINED_COMMENT_CACHE.get(lang);
  if (cached) return cached;
  const keywords = getCommentKeywords(lang);
  const enKeywords = getCommentKeywords('en');
  const arKeywords = getCommentKeywords('ar');
  const combined: CommentKeywords = {
    singular: [...new Set([...keywords.singular, ...enKeywords.singular, ...arKeywords.singular])],
    plural: [...new Set([...keywords.plural, ...enKeywords.plural, ...arKeywords.plural])],
    classComment: [...new Set([...keywords.classComment, ...enKeywords.classComment, ...arKeywords.classComment])],
  };
  COMBINED_COMMENT_CACHE.set(lang, combined);
  return combined;
}

function getCombinedEditedKeywords(lang: string): string[] {
  const cached = COMBINED_EDITED_CACHE.get(lang);
  if (cached) return cached;
  const keywords = getEditedKeywords(lang);
  const enKeywords = getEditedKeywords('en');
  const arKeywords = getEditedKeywords('ar');
  const combined = [...new Set([...keywords, ...enKeywords, ...arKeywords])];
  COMBINED_EDITED_CACHE.set(lang, combined);
  return combined;
}

/** Clear the loader cache and the combined-set memo together. */
function clearKeywordCache(): void {
  clearLoaderKeywordCache();
  COMBINED_COMMENT_CACHE.clear();
  COMBINED_EDITED_CACHE.clear();
}

/**
 * Score comment flags for a single post.
 *
 * Runs all 5 comment detection layers and returns the best result.
 *
 * @param post - The post element to analyze
 * @param lang - Page language code
 * @returns Comment detection result with score, count, and layer details
 */
export function scoreComments(
  post: HTMLElement,
  lang: string,
): { score: number; count: number | null; matchedText: string | null; layers: CommentLayerResult[] } {
  const combined = getCombinedCommentKeywords(lang);

  // Google's comment section decides alone. The word layers below would read a
  // number in its "Add a comment" button, which holds the word for "one".
  const section = readCommentSection(post, combined);
  if (section) {
    const found = section === 'none' ? { score: 0, count: null, matchedText: null } : { score: 100, count: section.count, matchedText: section.text };
    return { ...found, layers: [{ ...found, details: `L0-Section: ${found.matchedText ?? 'no comments'}` }] };
  }

  // Layer 0: DOM Truth — if found, return immediately
  const l0 = commentLayer0_DOMTruth(post, combined);
  if (l0.score > 0 && l0.count !== null && l0.count > 0) {
    return { score: l0.score, count: l0.count, matchedText: l0.matchedText, layers: [l0] };
  }

  // Remaining layers
  const l1 = commentLayer1_Accessibility(post, combined);
  const l2 = commentLayer2_ButtonHeuristic(post, combined);
  const l3 = commentLayer3_GoldenSelectors(post, combined);
  const l4 = commentLayer4_Nuclear(post, combined);

  const allLayers = [l0, l1, l2, l3, l4];

  // Find best match by priority order
  let best: CommentLayerResult = { score: 0, count: null, matchedText: null, details: '' };
  if (l1.score > 0 && l1.count) best = l1;
  else if (l2.score > 0 && l2.count) best = l2;
  else if (l3.score > 0 && l3.count) best = l3;
  else if (l4.score > 0 && l4.count) best = l4;

  return { score: best.score, count: best.count, matchedText: best.matchedText, layers: allLayers };
}

/**
 * Score edited flags for a single post.
 *
 * Runs all 4 edited detection layers and returns the best result
 * (including exclusion penalty from Layer 4).
 *
 * @param post - The post element to analyze
 * @param lang - Page language code
 * @returns Edited detection result with score, match, and layer details
 */
export function scoreEdited(
  post: HTMLElement,
  lang: string,
): { score: number; matchedText: string | null; hasDateProximity: boolean; layers: EditedLayerResult[] } {
  const combined = getCombinedEditedKeywords(lang);

  const l1 = editedLayer1_GoldenSelectors(post, combined);
  const l2 = editedLayer2_Semantic(post, combined);
  const l3 = editedLayer3_TreeWalker(post, combined);

  // Find primary match
  let primary: EditedLayerResult = { score: 0, matchedText: null, hasDateProximity: false, usedParentContext: false, details: '' };
  if (l1.score > 0 && l1.matchedText) primary = l1;
  else if (l2.score > 0 && l2.matchedText) primary = l2;
  else if (l3.score > 0 && l3.matchedText) primary = l3;

  // Apply exclusion layer
  const l4 = editedLayer4_Exclusion(post, primary.matchedText);
  const finalScore = primary.score + l4.score;

  return {
    score: finalScore,
    matchedText: primary.matchedText,
    hasDateProximity: primary.hasDateProximity,
    layers: [l1, l2, l3, l4],
  };
}

// ============================================================================
// SEAM RE-EXPORTS
// ============================================================================

/**
 * Exported so KeywordDetector can build a PostObservation from the layer
 * results without re-deriving their shape.
 */
export type { CommentLayerResult, EditedLayerResult };

/**
 * Re-exported so KeywordDetector needs no keyword-loader or exclusion-engine
 * import of its own. src/detect/keyword/ is the only directory allowed to
 * reach those modules, and this keeps that allowlist to one entry.
 */
export { detectPageLanguage, preloadKeywords, clearKeywordCache, applyExclusions };
export type { ExclusionResult };
