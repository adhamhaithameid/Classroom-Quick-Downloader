import { dev } from '$app/env';
import { error } from '@sveltejs/kit';

/* Email template preview: a local design tool only. Production answers
   404 so the page never reaches the public internet. */
export const prerender = false;

export function load(): void {
  if (!dev) error(404, 'Not found');
}
