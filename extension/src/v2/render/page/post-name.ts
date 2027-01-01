// filepath: extension/src/v2/render/page/post-name.ts
/** The post and the topic around a button, for a name pattern such as {class}/{topic}/{filename}. */
import { POST_ROOT_SELECTOR, postIdOf } from '../../../detect/structure/post-root';
import { classOf, knownPosts } from './class-data';
import { TOPIC_ATTR, topicNameOf } from './class-reader';
import { toggleOf } from './post-marks';

export function postAround(el: Element): { post?: string; topic?: string } {
  const root = el.closest(POST_ROOT_SELECTOR);
  if (!root) return {};
  const where = classOf(location.pathname);
  const known = where ? knownPosts(where).find(({ id }) => id === postIdOf(root)) : undefined;
  const label = root.tagName === 'LI' ? toggleOf(root)?.getAttribute('aria-label')?.trim() : '';
  const heading = root.querySelector('h1, h2, h3, [role="heading"]');
  const topic = root.closest(`[role="region"][${TOPIC_ATTR}]`)?.firstElementChild;
  return {
    post: label || known?.title || (heading ? topicNameOf(heading) : '') || undefined,
    topic: (topic ? topicNameOf(topic) : known?.topic) || undefined,
  };
}
