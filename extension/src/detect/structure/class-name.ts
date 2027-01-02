/**
 * The name of a class, from its link in the top bar or in the menu. It holds the
 * name and the section, and is the same on each page. The title of the browser
 * tab is not: it says "Classwork for" on Classwork, and the name of the post on
 * the page of a post.
 */
export function classNameIn(doc: Document, id: string): string {
  for (const link of doc.querySelectorAll(`nav a[href$="/c/${CSS.escape(id)}"]`)) {
    const words = [...link.querySelectorAll('span')].filter((el) => el.childElementCount === 0).map((el) => el.textContent.trim()).filter(Boolean);
    if (words.length > 0) return words.join(' ');
  }
  return '';
}
