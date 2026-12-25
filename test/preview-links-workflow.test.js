const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'update-preview-links.yml'), 'utf8');
const lines = workflow.split('\n');
const start = lines.findIndex((line) => /^\s*script: \|\s*$/.test(line));
const indent = lines[start + 1].match(/^\s*/)[0].length;
const script = lines.slice(start + 1).map((line) => line.slice(indent)).join('\n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('github', 'context', 'core', script);

const PREVIEW = 'https://deploy-preview-1--epping-forest.netlify.app';
const START = '<!-- preview-links:start -->';
const END = '<!-- preview-links:end -->';
const block = (body) => body.slice(body.indexOf(START), body.indexOf(END) + END.length);

function harness({ statuses, statusesByRef, name = 'The Plough', payload, latestBody, latestHeadSha, headShas, latestState, associated = [], eventName = 'pull_request', livePr }) {
  const updates = [];
  const statusRefs = [];
  let getCalls = 0;
  const index = { entries: [{ key: 'pubs', slug: 'the-plough', id: 'osm-1', name }] };
  const github = {
    rest: {
      repos: {
        listPullRequestsAssociatedWithCommit: async () => ({ data: associated }),
        listCommitStatusesForRef: async ({ ref }) => { statusRefs.push(ref); return { data: statusesByRef ? statusesByRef[ref] || [] : statuses }; },
        getContent: async () => ({ data: { content: Buffer.from(JSON.stringify(index)).toString('base64') } }),
      },
      pulls: {
        get: async () => {
          if (livePr) return { data: livePr };
          const call = getCalls++;
          const sha = headShas ? headShas[Math.min(call, headShas.length - 1)] : (latestHeadSha || payload.pull_request.head.sha);
          return { data: { ...payload.pull_request, state: latestState || payload.pull_request.state, head: { sha }, body: latestBody === undefined ? payload.pull_request.body : latestBody } };
        },
        listFiles: async () => ({ data: [] }), update: async (args) => { updates.push(args); return {}; } },
    },
    paginate: async () => [],
  };
  const context = { repo: { owner: 'o', repo: 'r' }, eventName, payload };
  const core = { warning() {}, notice() {}, info() {} };
  return { github, context, core, updates, statusRefs };
}
const success = [
  { context: 'deploy/netlify', state: 'pending', target_url: 'https://pending.example/' },
  { context: 'deploy/netlify', state: 'success', target_url: `${PREVIEW}/` },
];
const prPayload = (body) => ({ pull_request: { number: 7, state: 'open', head: { sha: 'abc' }, body } });
const mangled = `Intro text\n\n${START}\n\`\`\`&lt;img src="x"&gt;\`\`\`\n${END}\n\nTail text\n`;

test('editing a PR body repairs a mangled preview-links block', async () => {
  const h = harness({ statuses: success, payload: prPayload(mangled) });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].pull_number, 7);
  const next = h.updates[0].body;
  assert.ok(next.includes(`<img src="${PREVIEW}/data/icons/home.png"`));
  assert.ok(!block(next).includes('`'));
  assert.ok(!block(next).includes('&lt;'));
  assert.equal(next.slice(0, next.indexOf(START)), mangled.slice(0, mangled.indexOf(START)));
  assert.equal(next.slice(next.indexOf(END) + END.length), mangled.slice(mangled.indexOf(END) + END.length));
});

test('a body whose preview-links block is current is left alone', async () => {
  const first = harness({ statuses: success, payload: prPayload(mangled) });
  await run(first.github, first.context, first.core);
  const h = harness({ statuses: success, payload: prPayload(first.updates[0].body) });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 0);
});

test('a PR edit without a successful Netlify deploy does not write the body', async () => {
  const h = harness({ statuses: [{ context: 'deploy/netlify', state: 'pending', target_url: 'https://x.example/' }, { context: 'ci', state: 'success', target_url: 'https://y.example/' }], payload: prPayload(mangled) });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 0);
});

test('business names containing replacement patterns appear literally', async () => {
  const h = harness({ statuses: success, name: "Tom $& Jerry $1 $'", payload: prPayload(mangled) });
  await run(h.github, h.context, h.core);
  assert.ok(block(h.updates[0].body).includes("<sub>Tom $& Jerry $1 $'</sub>"));
});

test('a queued run keeps hand edits made after its event by reading the latest PR body', async () => {
  const note = 'Hand-added note from a later edit';
  const latest = `Intro text\n\n${note}\n\n${START}\n\`\`\`&lt;img src="x"&gt;\`\`\`\n${END}\n\nTail text\n`;
  const h = harness({ statuses: success, payload: prPayload('Intro text\n'), latestBody: latest });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 1);
  const next = h.updates[0].body;
  assert.ok(next.includes(note));
  assert.ok(next.includes(`<img src="${PREVIEW}/data/icons/home.png"`));
  assert.ok(!block(next).includes('&lt;'));
});

test('a queued run uses the deploy preview of the latest head, not the head in its event', async () => {
  const NEW_PREVIEW = 'https://deploy-preview-2--epping-forest.netlify.app';
  const statusesByRef = {
    old: [{ context: 'deploy/netlify', state: 'success', target_url: 'https://old-deploy.example/' }],
    new: [{ context: 'deploy/netlify', state: 'success', target_url: `${NEW_PREVIEW}/` }],
  };
  const payload = prPayload(mangled);
  payload.pull_request.head.sha = 'old';
  const h = harness({ statusesByRef, payload, latestHeadSha: 'new' });
  await run(h.github, h.context, h.core);
  assert.deepEqual(h.statusRefs, ['new']);
  assert.equal(h.updates.length, 1);
  assert.ok(block(h.updates[0].body).includes(`<img src="${NEW_PREVIEW}/data/icons/home.png"`));
  assert.ok(!h.updates[0].body.includes('old-deploy.example'));
});

test('a run does not write when the PR head moves while it is working', async () => {
  const payload = prPayload(mangled);
  payload.pull_request.head.sha = 'old';
  const h = harness({ statuses: success, payload, headShas: ['old', 'new'] });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 0);
});

test('a run does not write to a PR that was closed while it was working', async () => {
  const h = harness({ statuses: success, payload: prPayload(mangled), latestState: 'closed' });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 0);
});

const statusPayload = (sha) => ({ sha, target_url: `${PREVIEW}/` });
const openPr = (sha) => ({ number: 7, state: 'open', head: { sha }, body: mangled });

test('a Netlify status event writes the preview from its target_url into the PR for that commit', async () => {
  const h = harness({ eventName: 'status', payload: statusPayload('abc'), associated: [openPr('abc')], livePr: openPr('abc') });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].pull_number, 7);
  assert.ok(block(h.updates[0].body).includes(`<img src="${PREVIEW}/data/icons/home.png"`));
});

test('a Netlify status event for a stale commit does not write the PR', async () => {
  const h = harness({ eventName: 'status', payload: statusPayload('old'), associated: [openPr('old')], livePr: openPr('new') });
  await run(h.github, h.context, h.core);
  assert.equal(h.updates.length, 0);
});

test('the generated links include the fake-tree test link with nuke=true', async () => {
  const h = harness({ statuses: success, payload: prPayload(mangled) });
  await run(h.github, h.context, h.core);
  const next = h.updates[0].body;
  assert.ok(next.includes(`<a href="${PREVIEW}/settings?fakeTree=1&nuke=true">/settings?fakeTree=1</a>`));
});

// GitHub refuses to start a `pull_request_target` run in a public repository (startup_failure).
test('no workflow waits on a trigger GitHub will not run', () => {
  const workflows = path.join(__dirname, '..', '.github', 'workflows');
  for (const file of fs.readdirSync(workflows)) {
    assert.doesNotMatch(fs.readFileSync(path.join(workflows, file), 'utf8'), /^\s*pull_request_target\s*:/m, file);
  }
});
