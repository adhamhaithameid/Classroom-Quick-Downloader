// filepath: entrypoints/content/translations/button-words.ts
/**
 * The words for the three download buttons and for a retry. A language that is
 * not here uses its own "Download all" on the post and the classroom button
 * (src/v2/render/ui-text.ts scopeLabel), so no English appears by accident.
 */

type ButtonWords = [downloadPost: string, downloadClass: string, tryAgain: string];

const WORDS: Record<string, ButtonWords> = {
  en: ['Download post', 'Download all classroom', 'Try again'],
  ar: ['تنزيل المنشور', 'تنزيل الصف', 'إعادة المحاولة'],
  ja: ['投稿をダウンロード', 'クラスをダウンロード', '再試行'],
  es: ['Descargar publicación', 'Descargar clase', 'Reintentar'],
  hi: ['पोस्ट डाउनलोड करें', 'कक्षा डाउनलोड करें', 'फिर कोशिश करें'],
  pt: ['Baixar postagem', 'Baixar turma', 'Tentar de novo'],
  'pt-pt': ['Transferir publicação', 'Transferir turma', 'Tentar novamente'],
  'zh-cn': ['下载帖子', '下载课程', '重试'],
  'zh-tw': ['下載貼文', '下載課程', '重試'],
  fr: ['Télécharger le post', 'Télécharger le cours', 'Réessayer'],
  de: ['Beitrag herunterladen', 'Kurs herunterladen', 'Erneut versuchen'],
  it: ['Scarica post', 'Scarica corso', 'Riprova'],
  ru: ['Скачать запись', 'Скачать курс', 'Повторить'],
  ko: ['게시물 다운로드', '수업 다운로드', '다시 시도'],
  tr: ['Gönderiyi indir', 'Sınıfı indir', 'Tekrar dene'],
  vi: ['Tải bài đăng', 'Tải lớp học', 'Thử lại'],
  id: ['Download postingan', 'Download kelas', 'Coba lagi'],
  th: ['ดาวน์โหลดโพสต์', 'ดาวน์โหลดชั้นเรียน', 'ลองอีกครั้ง'],
  pl: ['Pobierz post', 'Pobierz zajęcia', 'Spróbuj ponownie'],
  nl: ['Post downloaden', 'Les downloaden', 'Opnieuw proberen'],
  bn: ['পোস্ট ডাউনলোড করুন', 'ক্লাস ডাউনলোড করুন', 'আবার চেষ্টা করুন'],
  fa: ['بارگیری پست', 'بارگیری کلاس', 'تلاش دوباره'],
  ur: ['پوسٹ ڈاؤن لوڈ کریں', 'کلاس ڈاؤن لوڈ کریں', 'دوبارہ کوشش کریں'],
  uk: ['Завантажити допис', 'Завантажити курс', 'Повторити'],
  el: ['Λήψη ανάρτησης', 'Λήψη τάξης', 'Δοκιμάστε ξανά'],
  cs: ['Stáhnout příspěvek', 'Stáhnout kurz', 'Zkusit znovu'],
  ro: ['Descarcă postarea', 'Descarcă cursul', 'Încearcă din nou'],
  hu: ['Bejegyzés letöltése', 'Kurzus letöltése', 'Újra'],
  sv: ['Ladda ned inlägget', 'Ladda ned kursen', 'Försök igen'],
  da: ['Download opslag', 'Download kursus', 'Prøv igen'],
  fi: ['Lataa julkaisu', 'Lataa kurssi', 'Yritä uudelleen'],
  no: ['Last ned innlegget', 'Last ned kurset', 'Prøv igjen'],
  he: ['הורדת הפוסט', 'הורדת הכיתה', 'ניסיון נוסף'],
  ms: ['Muat turun siaran', 'Muat turun kelas', 'Cuba lagi'],
  sr: ['Преузми објаву', 'Преузми курс', 'Пробај поново'],
  sk: ['Stiahnuť príspevok', 'Stiahnuť kurz', 'Skúsiť znova'],
  bg: ['Изтегляне на публикацията', 'Изтегляне на курса', 'Нов опит'],
  hr: ['Preuzmi objavu', 'Preuzmi predmet', 'Pokušaj ponovno'],
  sl: ['Prenesi objavo', 'Prenesi predmet', 'Poskusi znova'],
  ca: ['Baixa la publicació', 'Baixa el curs', 'Torna-ho a provar'],
};

/** Add the words to the table. Called once, by i18n.ts. */
export function applyButtonWords(table: Record<string, Record<string, string>>): void {
  for (const [locale, [downloadPost, downloadClass, tryAgain]] of Object.entries(WORDS)) {
    table[locale] = { ...table[locale], downloadPost, downloadClass, tryAgain };
  }
}
