// Which jobs release something, for each way to start a release. Nothing is started:
// this reads the workflow files and evaluates their `if` expressions.
//   node --test tools/release-conditions.test.mjs     (prints the table)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const load = (file) => {
  const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
  const chunks = text.slice(text.indexOf('\njobs:\n') + 7).split(/^ {2}(?=[\w-]+:$)/m).slice(1);
  return chunks.map((chunk) => {
    const name = chunk.slice(0, chunk.indexOf(':'));
    const key = (id) => chunk.match(new RegExp(`^ {4}${id}:(.*(?:\\n {6}.*)*)`, 'm'))?.[1].trim();
    return {
      name,
      if: key('if')?.replace(/^>-\s*/, ''),
      needs: (key('needs') ?? '').match(/[\w-]+/g) ?? [],
      environment: key('environment'),
      uses: key('uses')?.split('/').pop(),
      with: Object.fromEntries([...(key('with') ?? '').matchAll(/^\s*(\w+): (.+)$/gm)].map((m) => [m[1], m[2]])),
      guards: [...chunk.matchAll(/- name: (?:Release hold|Production branch only[^\n]*)\n +if: (.+)/g)].map((m) => m[1]),
    };
  });
};

/** GitHub expressions as used in these files are valid JavaScript after three changes. */
const evaluate = (expression, ctx) => {
  const source = expression
    .replace(/^\$\{\{\s*|\s*\}\}$/g, '')
    .replace(/always\(\)/g, 'true')
    .replace(/!=|==/g, '$&=')
    .replace(/needs\.([\w-]+)/g, 'needs["$1"]');
  return new Function('vars', 'inputs', 'needs', 'github', `return (${source});`)(
    ctx.vars, ctx.inputs, ctx.needs, ctx.github,
  );
};
const value = (text, ctx) => (text.startsWith('${{') ? evaluate(text, ctx) : JSON.parse(text));

const PUBLISHES = ['deploy', 'publish-firefox-listed', 'publish-edge', 'publish-chrome', 'post-publish-verify'];
const GATES = ['strict-tests', 'full-e2e', 'qa-replay', 'integration-gate', 'version-preflight', 'release-summary'];

/** Run one workflow. `log` gets the jobs that released something and the approvals asked for. */
function run(file, ctx, log) {
  const results = {};
  const outputs = { 'version-preflight': { publish_cws: 'true', publish_edge: 'true', publish_amo: 'true' } };
  for (const job of load(file)) {
    const needs = Object.fromEntries(job.needs.map((id) => [id, { result: results[id], outputs: outputs[id] }]));
    const local = { ...ctx, needs };
    const ready = job.needs.every((id) => results[id] === 'success');
    const wanted = job.if
      ? (job.if.includes('always()') || ready) && evaluate(job.if, local)
      : ready;
    // The gates are taken as green; the mutation gate runs only on pull requests.
    if (GATES.includes(job.name)) results[job.name] = 'success';
    else if (job.name === 'mutation-gate' || !wanted) results[job.name] = 'skipped';
    else {
      const environment = job.environment && (job.environment.startsWith('${{') ? evaluate(job.environment, local) : job.environment);
      if (environment === 'production') log.asked.add(`${file}:${job.name}`);
      if (environment === 'production' && !ctx.approve) results[job.name] = 'blocked';
      else if (job.guards.some((guard) => evaluate(guard, local))) results[job.name] = 'failure';
      else if (job.uses) {
        const inputs = Object.fromEntries(Object.entries(job.with).map(([k, v]) => [k, k === 'ref' ? v : value(v, local)]));
        const inner = run(job.uses, { ...ctx, inputs }, log);
        results[job.name] = Object.values(inner).some((r) => r === 'failure' || r === 'blocked') ? 'failure' : 'success';
      } else {
        results[job.name] = 'success';
        if (PUBLISHES.includes(job.name) && ctx.inputs.dry_run !== true) log.released.push(`${file}:${job.name}`);
      }
    }
  }
  return results;
}

const manual = { dry_run: false };
const stores = { ref: 'production', publish_cws: true, publish_edge: true, publish_amo: true, skip_gate: false, dry_run: false };
const WAYS = [
  ['push to production', 'production.yml', 'push', {}],
  ['pipeline by hand', 'production.yml', 'workflow_dispatch', { dry_run: false }],
  ['pipeline rehearsal', 'production.yml', 'workflow_dispatch', { dry_run: true }],
  ['stores by hand', 'extension-stores.yml', 'workflow_dispatch', stores],
  ['worker by hand', 'deploy-cloudflare-worker.yml', 'workflow_dispatch', manual],
  ['website by hand', 'website-deploy.yml', 'workflow_dispatch', manual],
];
const HOLDS = [['false', 'off'], ['true', 'on'], ['', 'empty or unset']];
const COUNT = { 'production.yml': 6, 'extension-stores.yml': 3, 'deploy-cloudflare-worker.yml': 1, 'website-deploy.yml': 1 };

// A start by hand from another branch releases nothing, unless the emergency box is set.
const REFUSED = new Set();
for (const [way, file] of [['pipeline by hand', 'production.yml'], ['worker by hand', 'deploy-cloudflare-worker.yml'], ['website by hand', 'website-deploy.yml']]) {
  REFUSED.add(`${way} from main`);
  WAYS.push([`${way} from main`, file, 'workflow_dispatch', manual, 'refs/heads/main']);
}
for (const [way, file] of [['worker by hand', 'deploy-cloudflare-worker.yml'], ['website by hand', 'website-deploy.yml']]) {
  WAYS.push([`${way} from main, emergency box`, file, 'workflow_dispatch', { ...manual, allow_non_production: true }, 'refs/heads/main']);
}

const rows = [];
for (const [way, file, event, inputs, ref = 'refs/heads/production'] of WAYS) {
  for (const [hold, holdName] of HOLDS) {
    for (const approve of [true, false]) {
      const log = { asked: new Set(), released: [] };
      run(file, { vars: { RELEASE_HOLD: hold }, inputs, github: { event_name: event, ref, event: { inputs } }, approve }, log);
      rows.push({ way, file, dry: inputs.dry_run === true, hold: holdName, approve, asked: log.asked.size, released: log.released });
    }
  }
}

test('something is released only with the hold off and an approval', () => {
  console.table(rows.map(({ way, hold, approve, asked, released }) => ({ way, hold, approve, asked, released: released.length })));
  for (const row of rows) {
    const expected = row.hold === 'off' && row.approve && !row.dry && !REFUSED.has(row.way) ? COUNT[row.file] : 0;
    assert.equal(row.released.length, expected, `${row.way}, hold ${row.hold}, approve ${row.approve}: ${row.released}`);
  }
});

test('a release asks for one approval, a manual start still asks', () => {
  for (const row of rows.filter((r) => r.approve && r.hold === 'off' && !REFUSED.has(r.way))) {
    const jobs = row.file === 'extension-stores.yml' ? 3 : 1; // three store jobs share one approval window
    assert.equal(row.asked, jobs, row.way);
  }
});

/** The shell script of one step, as GitHub would run it. */
function script(file, step) {
  const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
  const from = text.indexOf(`- name: ${step}\n`);
  const lines = text.slice(text.indexOf('        run: |\n', from)).split('\n').slice(1);
  const end = lines.findIndex((line) => line.trim() && !line.startsWith(' '.repeat(10)));
  return lines.slice(0, end < 0 ? lines.length : end).map((line) => line.slice(10)).join('\n');
}

/** Run a step with fake programs in PATH. */
function step(file, name, fakes, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cqd-step-'));
  for (const [program, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, program), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, program), 0o755);
  }
  return spawnSync('bash', ['-eo', 'pipefail', '-c', script(file, name)], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: join(dir, 'out'), ...env },
  });
}

test('the worker job is red when the worker did not deploy', () => {
  const pnpm = 'echo "A request failed [code: 10023]"; exit 1';
  for (const env of [
    { CLOUDFLARE_API_TOKEN: 'a', PUBLIC_SITE_URL: 'https://x.example' },
    { CLOUDFLARE_WORKER_API_TOKEN: 'b', CLOUDFLARE_API_TOKEN: 'a', PUBLIC_SITE_URL: 'https://x.example' },
  ]) {
    const result = step('deploy-cloudflare-worker.yml', 'Deploy worker', { pnpm }, env);
    assert.notEqual(result.status, 0, result.stdout);
  }
});

/** `curl` that answers the three Chrome Web Store calls. */
const store = (uploadHttp, uploadBody) => ({
  unzip: `echo '{"version":"9.9.9"}'`,
  curl: `case "$*" in
  *oauth2*) echo '{"access_token":"t"}' ;;
  */upload/*) printf '%s' '${uploadBody}' > /tmp/cws-upload-res.json; printf ${uploadHttp} ;;
  *) echo '{"status":["OK"]}' > /tmp/cws-pub-res.json; printf 200 ;;
esac`,
});

for (const [name, http, body, red] of [
  ['takes the upload', 200, '{"uploadState":"SUCCESS"}', false],
  ['answers 200 with a failed upload', 200, '{"uploadState":"FAILURE"}', true],
  ['still reviews another version', 403, '{"error":"ITEM_NOT_UPDATABLE"}', true],
]) {
  test(`Chrome ${name}: the job is ${red ? 'red' : 'green'}`, () => {
    const result = step('extension-stores.yml', 'Upload + publish via Chrome Web Store API', store(http, body), {
      CWS_CLIENT_ID_S: 'a', CWS_CLIENT_SECRET_S: 'b', CWS_REFRESH_TOKEN_S: 'c',
    });
    assert.equal(result.status !== 0, red, result.stdout + result.stderr);
    if (http === 403) assert.match(result.stdout, /did NOT take 9\.9\.9/);
  });
}
