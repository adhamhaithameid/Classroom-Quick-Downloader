// filepath: extension/src/ui/languages.ts
/** The languages with a file in public/popup-words. English is in the bundle. */
export const LANGUAGES: readonly string[] = `en
af am ar as ay az ban bg bho bn br bs ca ceb ckb co crs cs cy da de el eo es et eu fa fi fil fo fr fy ga gd gl gn gu ha haw he hi hr ht hu hy ia id ig
is it ja jw ka kg kk km kn ko kri ku la lg ln lo lt lua lv mfe mg mi mk ml mn mr ms mt my ne nl nn no nso ny nyn oc om or pa pcm pl pt-pt pt qu rm rn
ro ru rw sa sd si sk sl sm sn so sq sr-latn sr st su sv sw ta te tg th ti tn to tr uk ur uz vi wo yi yo yue zh-cn zh-tw zu`.split(/\s/);

const nameIn = (reader: string, tag: string): string | undefined => {
  try {
    return new Intl.DisplayNames([reader], { type: 'language', fallback: 'none' }).of(tag);
  } catch {
    return undefined;
  }
};

/** The name that its own readers know, such as "العربية". */
export const languageName = (tag: string): string => {
  const name = nameIn(tag, tag) ?? nameIn('en', tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
};
