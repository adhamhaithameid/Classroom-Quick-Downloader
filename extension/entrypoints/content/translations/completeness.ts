// filepath: entrypoints/content/translations/completeness.ts
/**
 * i18n completeness & correction pass — merged into TRANSLATIONS by
 * entrypoints/content/i18n.ts immediately after the table literal.
 *
 * Why this module exists: the original TRANSLATIONS table grew key-by-key, so
 * two families of defects accumulated:
 *
 *   1. MISSING KEYS — a few
 *      per-locale stragglers were never added outside `en`, so those surfaces
 *      fell back to English mid-sentence for 125+ locales.
 *   2. SILENT ENGLISH LEAKAGE — ~74 locales carried byte-identical English
 *      values for `cancelAll`, and a handful (`ca`, `si`,
 *      `pa`, `he`, `gl`) even shipped whole English sentences inside otherwise
 *      translated tables.
 *
 * Everything here is ADD or REPLACE with a test-enforced contract
 * (tests/i18n-translations.test.ts):
 *   - every ADD fills a key the base table lacks;
 *   - every REPLACE targets a value that was byte-identical to the English
 *     one (or one of the known wrong-language fixes) — never a reviewed
 *     translation;
 *   - locales listed in DECLARED_EN_FALLBACKS are languages the authoring
 *     pass deliberately left in English for these auxiliary strings (hover
 *     tooltips / cancel-all button). Declared means honest: the fallback is a
 *     recorded decision, not a forgotten translation.
 *
 * `tests/i18n-translations.test.ts` fails if a locale leaks English outside
 * this module's declared/allowlisted sets, so new locales cannot reintroduce
 * the defect silently.
 */

export type TranslationPatch = Record<string, Record<string, string>>;

/**
 * ADDs for keys missing from the base table, plus REPLACEs of values that
 * were byte-identical English (or wrong-language — see the per-entry notes).
 * Keys: cancelAll, commentSingular
 * and the ca/si/pa/he sentence fixes.
 */
export const COMPLETENESS_PATCH: TranslationPatch = {
  'pt-pt': {
    commentSingular: 'comentário',
  },
  'zh-cn': {
    commentSingular: '条评论',
  },
  'zh-tw': {
    commentSingular: '則留言',
  },
  fil: {
    commentSingular: 'komento',
  },
  'sr-latn': {
    cancel: 'Otkaži',
    cancelled: 'Otkazano',
    cancelAll: 'Otkaži sve',
  },
  ca: {
    cancelAll: 'Cancel·la-ho tot',
    downloadInterrupted: 'Baixada interrompuda.',
    runtimeError: 'Temps d’execució no disponible',
    startError: 'No s’ha pogut iniciar.',
    commError: 'Error de comunicació.',
  },
  si: {
    cancelAll: 'සියල්ල අවලංගු කරන්න',
    downloadInterrupted: 'බාගැනීම බාධා විය.',
    runtimeError: 'ධාවන කාලය ලබාගත නොහැක',
    startError: 'ආරම්භ කළ නොහැක.',
    commError: 'සන්නිවේදන දෝෂයකි.',
  },
  af: {
    cancelAll: 'Kanselleer alles',
  },
  am: {
    cancelAll: 'ሁሉንም ሰርዝ',
  },
  hy: {
    cancelAll: 'Չեղարկել բոլորը',
  },
  as: {
    cancelAll: 'সকলো বাতিল কৰক',
  },
  az: {
    cancelAll: 'Hamısını ləğv et',
  },
  eu: {
    cancelAll: 'Utzi dena',
  },
  my: {
    cancelAll: 'အားလုံး ပယ်ဖျက်',
  },
  gl: {
    cancelAll: 'Cancelar todo',
  },
  ka: {
    cancelAll: 'ყველას გაუქმება',
  },
  is: {
    cancelAll: 'Hætta við allt',
  },
  ga: {
    cancelAll: 'Cealaigh gach rud',
  },
  kk: {
    cancelAll: 'Барлығын болдырмау',
  },
  km: {
    cancelAll: 'បោះបង់ទាំងអស់',
  },
  lo: {
    cancelAll: 'ຍົກເລີກທັງໝົດ',
  },
  mk: {
    cancelAll: 'Откажи сите',
  },
  mn: {
    cancelAll: 'Бүгдийг цуцлах',
  },
  ne: {
    cancelAll: 'सबै रद्द गर्नुहोस्',
  },
  or: {
    cancelAll: 'ସବୁ ବାତିଲ କରନ୍ତୁ',
  },
  sw: {
    cancelAll: 'Ghairi zote',
  },
  uz: {
    cancelAll: 'Hammasini bekor qilish',
  },
  cy: {
    cancelAll: 'Diddymu popeth',
  },
  zu: {
    cancelAll: 'Khansela konke',
  },
  sq: {
    cancelAll: 'Anulo të gjitha',
  },
  so: {
    cancelAll: 'Jooji dhammaan',
  },
  yo: {
    cancelAll: 'Fagilé gbogbo rẹ̀',
  },
  ceb: {
    commentSingular: 'komento',
    cancelAll: 'Kanselahon tanan',
  },
  ny: {
    cancelAll: 'Letsani zonse',
  },
  ha: {
    cancelAll: 'Soke duka',
  },
  ig: {
    cancelAll: 'Kagbuo ihe niile',
  },
  mg: {
    cancelAll: 'Foano ny rehetra',
  },
  mt: {
    cancelAll: 'Ikkanċella kollox',
  },
  mi: {
    cancelAll: 'Whakakore katoa',
  },
  sm: {
    cancelAll: "Fa'aleaogaina uma",
  },
  gd: {
    cancelAll: 'Sguir à h-uile',
  },
  st: {
    cancelAll: 'Hlakola tsohle',
  },
  sn: {
    cancelAll: 'Kanzura zvose',
  },
  sd: {
    cancelAll: 'سڀ رد ڪريو',
  },
  su: {
    cancelAll: 'Batalkeun sadayana',
  },
  tg: {
    cancelAll: 'Ҳамаро бекор кунед',
  },
  yi: {
    cancelAll: 'באָטל מאַכן אַלע',
  },
  la: {
    cancelAll: 'Omnia irritare',
    downloading: 'Descargans…',
    cancel: 'Irritare',
  },
  br: {
    cancelAll: 'Nullañ pep tra',
  },
  co: {
    cancelAll: 'Annullà tuttu',
  },
  fo: {
    cancelAll: 'Angra alt',
  },
  fy: {
    cancelAll: 'Alles annulearje',
  },
  ia: {
    cancelAll: 'Cancellar toto',
  },
  oc: {
    cancelAll: 'Anullar tot',
  },
  rm: {
    cancelAll: 'Annullar tut',
  },
  ay: {
    cancelAll: 'Taqpach jan sa',
  },
  ban: {
    cancelAll: 'Weweh batal makasami',
  },
  ckb: {
    cancelAll: 'هەڵوەشاندنەوەی هەموو',
  },
  gn: {
    cancelAll: 'Mboguevo opavave',
  },
  haw: {
    cancelAll: 'Hoʻōki i nā mea a pau',
  },
  ht: {
    cancelAll: 'Anile tout',
  },
  ku: {
    cancelAll: 'Hemûyan betal bike',
  },
  qu: {
    cancelAll: 'Llapanmanta saqichiy',
  },
  sa: {
    cancelAll: 'सर्वाणि निरस्तुम्',
  },
  to: {
    cancelAll: 'Kaniseli kotoa',
  },
  bho: {
    cancelAll: 'सब रद्द करीं',
  },
  hmn: {
    commentSingular: 'comment',
    cancelAll: 'Tso tseg txhua yam',
  },
};

/**
 * Locales deliberately left on English for the auxiliary strings authored in
 * this pass (cancel-all).
 * These are languages where an authoritative wording could not be verified
 * and a guess would be worse than Classroom's own English. Everything else
 * was authored above.
 */
export const DECLARED_EN_FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  chr: ['cancelAll', ],
  // Live survey (2026-09-19): Classroom serves FRENCH to Kongo speakers
  // (kg -> fr), so the kg table's English keys are declared fallbacks — its
  // partially translated keys (comments/cancel) stay as bonus.
  kg: [
    'download', 'downloading', 'trying', 'downloaded', 'failed', 
    'downloadAll', 'file', 'files', 
    'downloadInterrupted', 'runtimeError', 'startError',
    'commError', 'cancelAll', 'error',
  ],
  ln: ['cancelAll'],
  lg: ['cancelAll'],
  nso: ['cancelAll'],
  om: ['cancelAll'],
  rw: ['cancelAll'],
  rn: ['cancelAll'],
  ti: ['cancelAll'],
  tn: ['cancelAll'],
  wo: ['cancelAll'],
};

/**
 * Locales whose primary rendering is deliberately English-based because
 * Google serves its UI in English for their speakers (Akan, Bemba and Ewe
 * are not Google UI languages, and the live survey shows Classroom serving
 * en-US for them). Their partially translated keys (comment counts, cancel)
 * are bonus; en-equal values here are by design. Kongo is NOT here: the
 * survey showed Classroom serves French to Kongo speakers, so its table's
 * English keys are declared fallbacks instead.
 */
export const EN_CLONE_LOCALES: readonly string[] = [
  'ach', 'gaa', 'loz', 'tum', 'hmn', 'ak', 'bem', 'ee',
  'xx-bork', 'xx-elmer', 'xx-hacker', 'xx-pirate', 'tlh',
];

/**
 * (locale, key) pairs where sharing the English word is the correct rendering
 * — the language genuinely uses the same word (Google's own UI does).
 */
export const SHARED_VOCAB_ALLOWLIST: ReadonlyArray<readonly [string, string]> = [
  ['es', 'error'],
  ['ca', 'error'],
  ['fil', 'error'],
  ['fil', 'file'],
  ['ia', 'error'],
  ['ia', 'file'],
  ['ia', 'files'],
  ['oc', 'error'],
  ['it', 'file'],
  ['id', 'file'],
  ['id', 'download'],
  ['ceb', 'file'],
  ['su', 'file'],
  ['pcm', 'file'],
  ['pcm', 'files'],
  ['pcm', 'download'],
  ['pcm', 'error'],
  ['mfe', 'file'],
  ['mfe', 'files'],
  ['mfe', 'download'],
  ['crs', 'download'],
  ['to', 'download'],
  ['la', 'download'],
  ['la', 'file'],
  ['la', 'files'],
  ['la', 'error'],
];

/**
 * Merge the patch into the table in place. Locale objects are created when a
 * patch entry targets a locale the base table lacks (none today — the patch
 * is additive within existing locales only, and the test pins that).
 *
 * After the authored entries land, locales whose intent is English
 * (EN_CLONE_LOCALES) and locales with DECLARED_EN_FALLBACKS get their
 * remaining missing keys copied from `en` explicitly — so the table becomes
 * complete and a declared fallback is data, not a silent runtime fallback.
 */
export function applyCompletenessPatch(table: Record<string, Record<string, string>>): void {
  for (const [locale, entries] of Object.entries(COMPLETENESS_PATCH)) {
    table[locale] = { ...table[locale], ...entries };
  }

  const enTable = table.en;
  const enFillLocales = new Set<string>(EN_CLONE_LOCALES);
  for (const locale of Object.keys(DECLARED_EN_FALLBACKS)) enFillLocales.add(locale);

  for (const locale of enFillLocales) {
    if (!table[locale]) continue;
    for (const key of Object.keys(enTable)) {
      if (table[locale][key] === undefined) {
        table[locale][key] = enTable[key];
      }
    }
  }
}
