'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { OWNER, boot, fs, os, path } = require('./helpers');
const { unifiedDiff } = require('../modules/upgradeCentre');

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-')); const w = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  w('app/index.js', "module.exports = () => 'v1';\n"); w('app/util.js', 'exports.x = 1;\n'); w('README.md', '# demo\n'); w('package.json', '{"name":"demo","version":"1.0.0"}'); w('.env', 'SECRET=very-secret\n'); w('data/users.json', '{"a":1}'); w('server/auth.js', '// guard\n'); w('tests/a.test.js', '// test\n'); return root;
}
const J = (v) => ({ ok: true, status: 200, json: async () => v, text: async () => JSON.stringify(v) });
async function setup(extra = {}) {
  const root = project(); const queue = []; const prs = []; let npmOk = true;
  const aiFetch = async () => J({ choices: [{ message: { content: queue.shift() || '{}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  const runner = async (cmd, args) => (cmd === process.execPath ? (() => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; })() : { code: npmOk ? 0 : 1, out: npmOk ? 'tests ok' : 'tests failed' });
  const github = { async openPullRequest(x) { prs.push(x); return { url: 'https://github.com/o/r/pull/7', number: 7 }; } };
  const s = await boot({ aiFetch, projectRoot: root, runner, github, env: extra.env }); const BOSS = await s.signup(OWNER, 'Boss'); const ownerId = s.app.platform.byEmail(OWNER).id;
  const api = (m, p, b) => s.call(m, `/api/v2/admin${p}`, b, BOSS); const reply = (o) => queue.push(typeof o === 'string' ? o : JSON.stringify(o));
  return { s, root, api, reply, prs, ownerId, BOSS, setNpm: (v) => { npmOk = v; }, read: (rel) => fs.readFileSync(path.join(root, rel), 'utf8') };
}
async function fullFlow(t, change, { approve = true } = {}) {
  const up = (await t.api('POST', '/upgrades', { request: 'Make the app return v2 instead of v1 everywhere.' })).json; t.reply({ summary: 'change version', files: [{ path: 'app/index.js', reason: 'holds the version' }], features: ['version'], risks: ['none'], tests: ['npm test'] });
  assert.equal((await t.api('POST', `/upgrades/${up.id}/analyse`, {})).status, 200); assert.equal((await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['app/index.js'] })).status, 200);
  t.reply({ summary: 'v2', changes: [change] }); const dv = await t.api('POST', `/upgrades/${up.id}/develop`, {}); if (dv.status !== 200) return { up, dv }; const tt = await t.api('POST', `/upgrades/${up.id}/test`, {});
  if (approve) await t.api('POST', `/upgrades/${up.id}/approve`, {}); return { up, dv, tt };
}

test('file manager: browse, preview, permissions, secrets are invisible and cannot be unlocked', async () => {
  const t = await setup(); try {
    const root = (await t.api('GET', '/files')).json.entries.map((e) => e.name); assert.ok(root.includes('app') && root.includes('server') && root.includes('README.md')); assert.ok(!root.includes('.env') && !root.includes('data'), 'secrets and data are hidden');
    assert.equal((await t.api('GET', '/files/read?path=.env')).status, 403); assert.equal((await t.api('GET', '/files/read?path=data/users.json')).status, 403); assert.equal((await t.api('GET', '/files/read?path=../etc/passwd')).status, 400); assert.equal((await t.api('GET', '/files?path=data')).status, 403);
    const r = (await t.api('GET', '/files/read?path=server/auth.js')).json; assert.equal(r.perm, 'protected', 'security files are protected by default'); assert.equal((await t.api('GET', '/files/read?path=app/index.js')).json.perm, 'readonly');
    assert.equal((await t.api('POST', '/files/permission', { path: '.env', perm: 'editable' })).status, 403); assert.equal((await t.api('POST', '/files/permission', { path: 'data/x', perm: 'editable' })).status, 403); assert.equal((await t.api('POST', '/files/permission', { path: 'app', perm: 'wide-open' })).status, 400);
    assert.equal((await t.api('POST', '/files/permission', { path: 'app', perm: 'editable' })).status, 200); assert.equal((await t.api('GET', '/files?path=app')).json.entries.find((e) => e.name === 'index.js').perm, 'editable');
    assert.equal(Buffer.from((await t.api('GET', '/files/download?path=README.md')).json.base64, 'base64').toString(), '# demo\n');
    assert.match(unifiedDiff('a\nb\nc\n', 'a\nB\nc\n'), /-b\n\+B/);
  } finally { t.s.close(); }
});

test('only the owner reaches the upgrade centre', async () => {
  const t = await setup(); try {
    const U = await t.s.signup('u@example.com'); const A = await t.s.signup('a@example.com'); await t.api('POST', `/users/${t.s.app.platform.byEmail('a@example.com').id}/role`, { role: 'admin' });
    for (const [m, p, b] of [['GET', '/upgrades'], ['POST', '/upgrades', { request: 'x'.repeat(20) }], ['GET', '/files'], ['POST', '/files/permission', { path: 'app', perm: 'editable' }], ['POST', '/upgrades/up_x/approve', {}], ['POST', '/upgrades/up_x/deploy', {}], ['POST', '/versions/1/rollback', {}]]) { assert.equal((await t.s.call(m, `/api/v2/admin${p}`, b, U)).status, 403, `user ${p}`); assert.equal((await t.s.call(m, `/api/v2/admin${p}`, b, A)).status, 403, `admin ${p}`); assert.equal((await t.s.call(m, `/api/v2/admin${p}`, b)).status, 401, `anon ${p}`); }
  } finally { t.s.close(); }
});

test('upgrade workflow: analyse → scope → develop in staging → test → review → approve → deploy (pull request) → rollback', async () => {
  const t = await setup(); try {
    assert.equal((await t.api('POST', '/upgrades', { request: 'short' })).status, 400); const up = (await t.api('POST', '/upgrades', { request: 'Make the app return v2 instead of v1 everywhere.' })).json;
    t.reply({ summary: 'bump', files: [{ path: 'app/index.js', reason: 'version' }, { path: '.env', reason: 'secrets' }, { path: 'ghost.js', reason: 'x' }], features: ['version'], risks: ['low'], tests: ['npm test'] }); const an = (await t.api('POST', `/upgrades/${up.id}/analyse`, {})).json; assert.deepEqual(an.plan.files.map((f) => f.path), ['app/index.js'], 'secret and non-existent files are dropped from the plan'); assert.equal(an.status, 'planned');
    assert.equal((await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['.env'] })).status, 403); const sc = (await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['app/index.js'] })).json; assert.deepEqual(sc.blocked, ['app/index.js'], 'read-only files cannot be changed');
    assert.equal((await t.api('POST', `/upgrades/${up.id}/develop`, {})).status, 400, 'nothing editable yet'); await t.api('POST', '/files/permission', { path: 'app', perm: 'editable' }); await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['app/index.js'] });
    t.reply({ summary: 'v2', changes: [{ path: 'app/index.js', action: 'modify', content: "module.exports = () => 'v2';\n" }] }); const dv = (await t.api('POST', `/upgrades/${up.id}/develop`, {})).json; assert.equal(dv.status, 'developed'); assert.equal(t.read('app/index.js'), "module.exports = () => 'v1';\n", 'production is untouched');
    const stage = path.join(t.root, 'upgrades', up.id, 'work'); assert.equal(fs.readFileSync(path.join(stage, 'app/index.js'), 'utf8'), "module.exports = () => 'v2';\n"); assert.ok(!fs.existsSync(path.join(stage, '.env')) && !fs.existsSync(path.join(stage, 'data')), 'the working copy never contains secrets or data');
    assert.equal((await t.api('POST', `/upgrades/${up.id}/approve`, {})).status, 400, 'cannot approve before testing'); const ts = (await t.api('POST', `/upgrades/${up.id}/test`, {})).json; assert.equal(ts.tests.passed, true); assert.equal(ts.tests.syntax[0].ok, true);
    const rv = (await t.api('GET', `/upgrades/${up.id}/review`)).json; assert.equal(rv.files[0].action, 'modify'); assert.match(rv.files[0].diff, /-module\.exports = \(\) => 'v1';/); assert.match(rv.files[0].diff, /\+module\.exports = \(\) => 'v2';/);
    assert.equal((await t.api('POST', `/upgrades/${up.id}/deploy`, {})).status, 400, 'cannot deploy before approval'); const ap = (await t.api('POST', `/upgrades/${up.id}/approve`, {})).json; assert.equal(ap.approvedBy, t.ownerId);
    const dp = await t.api('POST', `/upgrades/${up.id}/deploy`, { mode: 'github-pr' }); assert.equal(dp.status, 200); assert.equal(dp.json.version.prUrl, 'https://github.com/o/r/pull/7'); assert.equal(t.prs[0].files[0].path, 'app/index.js'); assert.equal(t.read('app/index.js'), "module.exports = () => 'v1';\n", 'a pull request never edits the live server');
    assert.equal((await t.api('POST', `/upgrades/${up.id}/deploy`, { mode: 'local' })).status, 400, 'a deployed upgrade cannot be deployed twice');
    const rb = await t.api('POST', '/versions/1/rollback', {}); assert.equal(rb.status, 200); assert.equal(t.prs[1].files[0].content, "module.exports = () => 'v1';\n", 'rollback = a revert pull request with the original content'); assert.equal((await t.api('POST', '/versions/1/rollback', {})).status, 400);
    const audit = (await t.api('GET', '/audit')).json.audit.map((a) => a.action); for (const a of ['upgrade.create', 'upgrade.analyse', 'upgrade.scope', 'upgrade.develop', 'upgrade.test', 'upgrade.approve', 'upgrade.deploy', 'upgrade.rollback']) assert.ok(audit.includes(a), a);
  } finally { t.s.close(); }
});

test('AI output is untrusted: out-of-scope, protected, traversal and oversized changes are refused and nothing is applied', async () => {
  const t = await setup(); try {
    await t.api('POST', '/files/permission', { path: 'app', perm: 'editable' }); await t.api('POST', '/files/permission', { path: 'server', perm: 'editable' });
    const tries = [[{ path: '.env', action: 'modify', content: 'SECRET=stolen' }, 403], [{ path: 'app/util.js', action: 'modify', content: 'x' }, 403], [{ path: 'server/auth.js', action: 'modify', content: '// owned' }, 403], [{ path: '../../etc/passwd', action: 'create', content: 'x' }, 400], [{ path: 'app/index.js', action: 'rm -rf', content: 'x' }, 502], [{ path: 'app/index.js', action: 'modify', content: 'x'.repeat(100001) }, 502], [{ path: 'app/new.js', action: 'modify', content: 'x' }, 403]];
    for (const [change, status] of tries) { const { up, dv } = await fullFlow(t, change, { approve: false }); assert.equal(dv.status, status, JSON.stringify(change).slice(0, 80)); assert.equal(t.read('app/index.js'), "module.exports = () => 'v1';\n"); assert.equal(t.read('.env'), 'SECRET=very-secret\n'); assert.equal(t.read('server/auth.js'), '// guard\n'); }
    const up = (await t.api('POST', '/upgrades', { request: 'Do something with many files please.' })).json; t.reply({ summary: 's', files: [{ path: 'app/index.js', reason: 'r' }] }); await t.api('POST', `/upgrades/${up.id}/analyse`, {}); await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['app'] }); t.reply({ summary: 'x', changes: Array.from({ length: 21 }, (_, i) => ({ path: `app/f${i}.js`, action: 'create', content: '1' })) }); assert.equal((await t.api('POST', `/upgrades/${up.id}/develop`, {})).status, 502, 'too many changes'); t.reply('I am sorry, I cannot do that.'); assert.equal((await t.api('POST', `/upgrades/${up.id}/develop`, {})).status, 502, 'a non-JSON answer is handled');
  } finally { t.s.close(); }
});

test('tests gate approval: broken code, failing suite and risky patterns are caught', async () => {
  const t = await setup(); try {
    await t.api('POST', '/files/permission', { path: 'app', perm: 'editable' });
    const bad = await fullFlow(t, { path: 'app/index.js', action: 'modify', content: 'module.exports = ( => ;' }, { approve: false }); assert.equal(bad.tt.json.tests.passed, false); assert.equal(bad.tt.json.tests.syntax[0].ok, false); const ap = await t.api('POST', `/upgrades/${bad.up.id}/approve`, {}); assert.equal(ap.status, 409); assert.equal((await t.api('POST', `/upgrades/${bad.up.id}/approve`, { acceptFailingTests: true })).status, 200, 'only the owner can knowingly accept');
    const risky = await fullFlow(t, { path: 'app/index.js', action: 'modify', content: "const cp = require('child_process'); module.exports = () => eval('1');\n" }, { approve: false }); const w = risky.tt.json.tests.scan.map((x) => x.warning); assert.ok(w.includes('uses eval()') && w.includes('uses child_process'));
    t.setNpm(false); const fail = await fullFlow(t, { path: 'app/index.js', action: 'modify', content: "module.exports = () => 'v3';\n" }, { approve: false }); assert.equal(fail.tt.json.tests.regression.ok, false); assert.equal((await t.api('POST', `/upgrades/${fail.up.id}/approve`, {})).status, 409); t.setNpm(true);
  } finally { t.s.close(); }
});

test('local deploy is opt-in; rollback only restores that upgrade\'s files and never touches data', async () => {
  const off = await setup(); try { await off.api('POST', '/files/permission', { path: 'app', perm: 'editable' }); const f = await fullFlow(off, { path: 'app/index.js', action: 'modify', content: "module.exports = () => 'v2';\n" }); assert.equal((await off.api('POST', `/upgrades/${f.up.id}/deploy`, { mode: 'local' })).status, 403, 'local deploy is off by default'); } finally { off.s.close(); }
  const t = await setup({ env: { ALLOW_LOCAL_DEPLOY: 'true' } }); try {
    await t.api('POST', '/files/permission', { path: 'app', perm: 'editable' }); const data0 = t.read('data/users.json'); const f = await fullFlow(t, { path: 'app/index.js', action: 'modify', content: "module.exports = () => 'v2';\n" });
    const dp = await t.api('POST', `/upgrades/${f.up.id}/deploy`, { mode: 'local' }); assert.equal(dp.status, 200); assert.equal(dp.json.version.restartNeeded, true); assert.equal(t.read('app/index.js'), "module.exports = () => 'v2';\n"); assert.equal(t.read('data/users.json'), data0);
    fs.appendFileSync(path.join(t.root, 'app/index.js'), '// hand edit after the upgrade\n'); const clash = await t.api('POST', '/versions/1/rollback', {}); assert.equal(clash.status, 409, 'a later hand edit is not silently overwritten'); assert.match(clash.json.error, /app\/index\.js/);
    const forced = await t.api('POST', '/versions/1/rollback', { force: true }); assert.equal(forced.status, 200); assert.equal(t.read('app/index.js'), "module.exports = () => 'v1';\n"); assert.equal(t.read('data/users.json'), data0, 'customer data is never part of a rollback'); assert.equal(t.read('.env'), 'SECRET=very-secret\n');
    const hist = (await t.api('GET', '/upgrades')).json.versions; assert.equal(hist.length, 2); assert.equal((await t.api('POST', '/files/compare', { path: 'app/index.js', a: 'version:1', b: 'current' })).status, 200); assert.equal((await t.api('POST', '/files/compare', { path: '.env', a: 'current', b: 'current' })).status, 403);
    // create + delete + upload
    const up = (await t.api('POST', '/upgrades', { request: 'Add a helper file and remove the old util please.' })).json; t.reply({ summary: 's', files: [{ path: 'app/util.js', reason: 'r' }] }); await t.api('POST', `/upgrades/${up.id}/analyse`, {}); await t.api('POST', `/upgrades/${up.id}/scope`, { paths: ['app'] }); t.reply({ summary: 'x', changes: [{ path: 'app/helper.js', action: 'create', content: 'exports.h = 1;\n' }, { path: 'app/util.js', action: 'delete' }] }); assert.equal((await t.api('POST', `/upgrades/${up.id}/develop`, {})).status, 200);
    assert.equal((await t.api('POST', `/upgrades/${up.id}/upload`, { path: '.env', base64: Buffer.from('x').toString('base64') })).status, 403); assert.equal((await t.api('POST', `/upgrades/${up.id}/upload`, { path: 'app/extra.js', base64: Buffer.from('exports.e = 2;\n').toString('base64') })).status, 200);
    await t.api('POST', `/upgrades/${up.id}/test`, {}); await t.api('POST', `/upgrades/${up.id}/approve`, {}); await t.api('POST', `/upgrades/${up.id}/deploy`, { mode: 'local' }); assert.ok(fs.existsSync(path.join(t.root, 'app/helper.js')) && fs.existsSync(path.join(t.root, 'app/extra.js')) && !fs.existsSync(path.join(t.root, 'app/util.js')));
    await t.api('POST', '/versions/3/rollback', {}); assert.ok(!fs.existsSync(path.join(t.root, 'app/helper.js')) && fs.existsSync(path.join(t.root, 'app/util.js')), 'created files are removed and deleted files come back');
  } finally { t.s.close(); }
});
