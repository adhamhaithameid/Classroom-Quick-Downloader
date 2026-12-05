import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter({
				pages: 'build',
				assets: 'build',
				fallback: '404.html',
				precompress: false,
				strict: true
			}),
			// kit 3 narrows base to '' | `/${string}`; PUBLIC_BASE_PATH is
			// operator-provided and must start with a slash when set.
			paths: {
				base: (process.env.PUBLIC_BASE_PATH || '') as '' | `/${string}`
			},
			prerender: {
				handleHttpError: 'warn',
				handleMissingId: 'warn',
				handleUnseenRoutes: 'warn'
			}
			// NOTE: the es/it locale pages keep the static <html lang="en"> — this
			// kit version's inline Config has no transformPageChunk (and kit 3
			// rejects svelte.config.js outright). Language signaling for those
			// pages is carried by hreflang + og:locale + schema inLanguage, and
			// Google determines page language from visible content, not the lang
			// attribute. Revisit if kit restores per-chunk transforms.
		})
	],
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts'],
		testTimeout: 60000,
		hookTimeout: 60000
	}
});
