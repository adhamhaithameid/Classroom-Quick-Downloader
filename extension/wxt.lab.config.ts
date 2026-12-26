import { mergeConfig } from 'vite';
import base from './wxt.config';

/**
 * LAB BUILD: the shipped code, not minified and with its console logs, so the
 * live engine lab (tests/e2e/live/lab) can name every function that ran.
 * Output: extension/.output/lab-<browser>. Never zip or publish it.
 */
const STORE_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA5N8uRaL+2dyZf3EdX0YVQ3eZYszzWUa2iMI7ir3AGk0UC5X+oo3rPgcrbVrrKs1xMI35jLb/ktok+k4P22D5T/1xRBK/uGqJZPtxCC0DkfyATQjxqPlyCqYT+8WH1z+8yLJL+rN680qeKV1OfT/4eYe2w+Vt3+EH4SU+y+tQIv55xKvN7dSVonFDlb5TbWGmDeZ/jLOFaVdAHtnkGCwa+JYMhvloNRv8A/Ivktdc3MSV+bICuVsZr3n6jgfg2fOvOlJlk9stLYs/g9raoTvW+rnhQgPmTlKHfOUAmY84CjRs0+XNp51s4/NF1YQfV3LCW05glNlf+ywakL6T/oVSUQIDAQAB';

const manifest = base.manifest as Record<string, unknown>;

export default {
  ...base,
  // The PUBLIC key of the store package gives the lab build the store id. Google
  // accepts the sign-in of "Download all classroom" only from that id.
  manifest: ({ browser }: { browser: string }) => (browser === 'chrome' ? { ...manifest, key: STORE_PUBLIC_KEY } : manifest),
  outDirTemplate: 'lab-{{browser}}',
  vite: async (env: Parameters<NonNullable<typeof base.vite>>[0]) =>
    mergeConfig(await base.vite!(env), { build: { minify: false } }),
};
