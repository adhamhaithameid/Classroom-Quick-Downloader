/**
 * Real store reviews backing the testimonials section.
 * Collected 2026-09-19 from the Chrome Web Store, Edge Add-ons, and Firefox
 * Add-ons; full dataset with verification notes lives in
 * docs/testimonials/data/reviews.json. Every entry links back to its public
 * source. Review text is verbatim — never rewritten.
 */

export type TestimonialStore = 'chrome' | 'edge' | 'firefox';

export interface Testimonial {
  store: TestimonialStore;
  name: string;
  rating: 4 | 5;
  date: string;
  text: string;
  href: string;
  avatar?: string;
  initial?: string;
  initialBg?: string;
  rtl?: boolean;
  gloss?: string;
  helpful?: string;
}

const RATING_STORES = ['chrome', 'edge', 'firefox'] as const;

/**
 * The visible average and rating counts, from the per-store numbers of the site
 * snapshot (live, or the checked-in bootstrap file). Null when no store has both
 * a rating and a count.
 */
export function summarizeRatings(
  browsers: ReadonlyArray<{ key: string; rating?: unknown; ratingCount?: unknown }>
) {
  const rows = RATING_STORES.flatMap((store) => {
    const row = browsers.find((b) => b.key === store);
    const average = Number(row?.rating);
    const count = Number(row?.ratingCount);
    return average >= 1 && average <= 5 && count > 0 ? [{ store, average, count }] : [];
  });
  const ratings = rows.reduce((sum, r) => sum + r.count, 0);
  if (ratings === 0) return null;
  const score = rows.reduce((sum, r) => sum + r.average * r.count, 0) / ratings;
  return { score: score.toFixed(1), ratings, stores: rows };
}

const CHROME_REVIEWS_URL =
  'https://chromewebstore.google.com/detail/classroom-quick-downloade/oemoongiefmpmomjikcjmkkkhffcbdid/reviews';
const EDGE_REVIEWS_URL =
  'https://microsoftedge.microsoft.com/addons/detail/classroom-quick-downloade/ecojbijjkcjdolpeoiemnccgmaeomcmn';
const OMAR_FF_URL =
  'https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/reviews/2548746/';
const ROUBY_FF_URL =
  'https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/reviews/2548748/';

const avatar = (file: string) => `/testimonials/avatars/${file}`;

const INITIAL_COLORS = [
  'linear-gradient(135deg, #1a8b55, #0f6b3f)',
  'linear-gradient(135deg, #0078d4, #005a9e)',
  'linear-gradient(135deg, #b45309, #92400e)',
  'linear-gradient(135deg, #7c3aed, #5b21b6)',
  'linear-gradient(135deg, #be185d, #9d174d)'
];

const STORE_PAGES: Record<TestimonialStore, string> = {
  chrome: CHROME_REVIEWS_URL,
  edge: EDGE_REVIEWS_URL,
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/reviews/'
};

/**
 * Merge live store reviews (from the Cloudflare worker snapshot) with the
 * curated baseline. Every review with 4 or 5 stars shows exactly as the store
 * has it; a review with 3 stars or less never shows. The developer identity is
 * never attributed. A baseline entry keeps its avatar picture and gloss while
 * the live text is the same; a changed live text replaces it.
 */
export function mergeLiveTestimonials(
  baseline: Testimonial[],
  live: Array<{
    reviewer: string;
    rating: number;
    text: string;
    dateText?: string;
    store?: string;
    reviewUrl?: string;
  }> | undefined
): Testimonial[] {
  if (!live || live.length === 0) return baseline;
  const person = (store: string, name: string) => `${store}:${name}`;
  // Whitespace-normalised: store text keeps "\n", live text uses spaces.
  const textKey = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const developerPattern = /adham\s+haitham/i;
  let kept = [...baseline];
  const added: Testimonial[] = [];
  const seen = new Set<string>();
  for (const item of live) {
    const name = String(item.reviewer ?? '').trim();
    if (!name || developerPattern.test(name)) continue;
    const text = String(item.text ?? '').trim();
    // Only commas: broken text from the old Firefox page parser, not a review.
    if (/^[\s,]*,[\s,]*$/.test(text)) continue;
    const store = (item.store && item.store in STORE_PAGES ? item.store : 'chrome') as TestimonialStore;
    const who = person(store, name);
    if (item.rating !== 4 && item.rating !== 5) {
      kept = kept.filter((r) => person(r.store, r.name) !== who);
      continue;
    }
    const key = `${who}:${textKey(text)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const index = kept.findIndex(
      (r) => person(r.store, r.name) === who && (!text || textKey(r.text) === textKey(text))
    );
    if (index >= 0) {
      kept[index] = { ...kept[index], rating: item.rating };
      continue;
    }
    // A new text from a baseline reviewer is an edited review.
    if (text) kept = kept.filter((r) => person(r.store, r.name) !== who);
    const code = [...name].reduce((sum, c) => sum + c.codePointAt(0)!, 0);
    added.push({
      store,
      name,
      rating: item.rating,
      date: String(item.dateText ?? ''),
      text,
      href: item.reviewUrl || STORE_PAGES[store],
      initial: [...name][0].toUpperCase(),
      initialBg: INITIAL_COLORS[code % INITIAL_COLORS.length]
    });
  }
  return [...kept, ...added];
}

export const TESTIMONIALS: Testimonial[] = [
  {
    store: 'chrome', name: 'Ziad 320230025', rating: 5, date: 'Mar 8, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('ziad-320230025.png'),
    text: "That's really impressive, I was really struggling with downloading, especially when I opened all my materials in another tab to download them, and now it only takes one click to download."
  },
  {
    store: 'chrome', name: 'ANAS HANY', rating: 5, date: 'Apr 1, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('anas-hany.png'), helpful: '1 person found this helpful',
    text: 'very effective and fast\nthanks for this amazing work'
  },
  {
    store: 'chrome', name: 'Mohamed Alaa Eddin', rating: 5, date: 'Mar 30, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('mohamed-alaa-eddin.png'),
    text: 'Absolute Geniuses Working on it, keep it up gentlemen'
  },
  {
    store: 'chrome', name: 'Ahmed 320230045', rating: 5, date: 'Mar 25, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('ahmed-320230045.png'), text: 'PERFECT!'
  },
  {
    store: 'chrome', name: 'Moustafa Abdelhamid', rating: 5, date: 'Mar 3, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('moustafa-abdelhamid.png'), text: 'Best extension I have ever seen'
  },
  {
    store: 'chrome', name: 'Itz_Mt3l', rating: 5, date: 'Jan 16, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('itz-mt3l.png'), helpful: '1 person found this helpful',
    text: 'that was actually helpful!! thanks'
  },
  {
    store: 'chrome', name: 'Mahmoud Elbahie', rating: 5, date: 'Dec 21, 2025', href: CHROME_REVIEWS_URL,
    avatar: avatar('mahmoud-elbahie.png'),
    text: 'it works perfectly and made my learning process much faster'
  },
  {
    store: 'chrome', name: 'Beedo Beedo', rating: 5, date: 'Dec 20, 2025', href: CHROME_REVIEWS_URL,
    avatar: avatar('beedo-beedo.png'), text: 'Best extension ever. Please download !!!!'
  },
  {
    store: 'chrome', name: 'Omar Khaled', rating: 5, date: 'Dec 19, 2025', href: CHROME_REVIEWS_URL,
    avatar: avatar('omar-khaled.png'), text: 'working perfectly and saves a lot of time'
  },
  {
    store: 'chrome', name: 'Amr Hendawy', rating: 5, date: 'Dec 19, 2025', href: CHROME_REVIEWS_URL,
    avatar: avatar('amr-hendawy.png'),
    text: 'This saves me a ton of headache when I download the study material from google classroom.'
  },
  {
    store: 'chrome', name: 'Delroy P', rating: 5, date: 'Aug 4, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('delroy-p.png'), text: 'Just Works. ONE CLICK , YAY!'
  },
  {
    store: 'chrome', name: 'Muhammad Ukasha', rating: 5, date: 'Jun 15, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('muhammad-ukasha.png'), text: 'Easy to use, Fast, Efficient and free.'
  },
  {
    store: 'chrome', name: 'B TED', rating: 5, date: 'Jun 8, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('b-ted.png'), text: 'DUDE PERFECT'
  },
  {
    store: 'chrome', name: 'Ashraful Islam', rating: 5, date: 'Sep 7, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('ashraful-islam.png'), text: 'thanks broo.'
  },
  {
    store: 'chrome', name: 'Adham Ahmed', rating: 5, date: 'Feb 26, 2026', href: CHROME_REVIEWS_URL,
    avatar: avatar('adham-ahmed.png'), text: 'very helpful'
  },
  {
    store: 'chrome', name: 'Adham 320230021', rating: 5, date: 'Dec 19, 2025', href: CHROME_REVIEWS_URL,
    avatar: avatar('adham-320230021.png'),
    text: 'it is really useful and made my downloading process faster'
  },
  {
    store: 'edge', name: 'Mohamed', rating: 5, date: 'Feb 16, 2026', href: EDGE_REVIEWS_URL,
    initial: 'M', initialBg: 'linear-gradient(135deg, #0078d4, #005a9e)',
    text: 'this was very helpful'
  },
  {
    store: 'firefox', name: 'Omar', rating: 5, date: 'Jan 4, 2026', href: OMAR_FF_URL,
    initial: 'O', initialBg: 'linear-gradient(135deg, #ff9500, #ff7139)',
    text: 'Best extension ever. Please download !!!!'
  },
  {
    store: 'firefox', name: 'rouby', rating: 5, date: 'Jan 4, 2026', href: ROUBY_FF_URL,
    initial: 'R', initialBg: 'linear-gradient(135deg, #ff9500, #ff7139)',
    rtl: true, gloss: 'Egyptian Arabic: \u201Cabsolutely awesome\u201D',
    text: 'جامد فشخ'
  }
];
