/** 雲端備份：只要求 drive.file 權限、檔案存取與覆蓋前確認。Google 全部是假的，不連網。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const saved = new Map();
let responses = [], calls = [], tokenReply, tokenOptions;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const DRIVE = 'https://www.googleapis.com/auth/drive.file';
const sandbox = {
  Blob, File, Response, URLSearchParams, Promise, Error, JSON, Number, Date, String, encodeURIComponent,
  localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
  fetch: async (url, init = {}) => { calls.push({ url: String(url), ...init }); const next = responses.shift(); if (!next) throw new Error('offline'); return next; },
  google: { accounts: { oauth2: { initTokenClient: (options) => ({ requestAccessToken() { tokenOptions = options; tokenReply(options); } }) } } },
};
sandbox.globalThis = sandbox;
const load = (path, modules = {}) => {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { ...sandbox, globalThis: sandbox, exports, require: (name) => modules[name] });
  return exports;
};
const errors = load('src/i18n/errorCodes.ts');
const account = load('src/cloud/account.ts', { '../i18n/errorCodes': errors, './config': { GOOGLE_CLIENT_ID: 'CLIENT' } });
const drive = load('src/cloud/drive.ts', { '../i18n/errorCodes': errors, '../backup': { MAX_ZIP_BYTES: 100 }, './account': account });
const reset = (...next) => { responses = next; calls = []; };
const grant = (scope = DRIVE) => (options) => options.callback({ access_token: 'TOKEN', expires_in: 3600, scope });
const me = { id: '1', email: 'me@example.com' };
const about = (user) => json({ user: { permissionId: user.id, emailAddress: user.email } });

// ── 連結 ──
tokenReply = grant(''); reset();
await assert.rejects(account.connect(), /cloudScopeMissing/);
assert.equal(calls.length, 0, '沒有授權硬碟時不繼續');
tokenReply = (options) => options.error_callback({ type: 'popup_closed' });
await assert.rejects(account.connect(), /cloudCancelled/);
tokenReply = (options) => options.error_callback({ type: 'popup_failed_to_open' });
await assert.rejects(account.connect(), /cloudPopupBlocked/);

tokenReply = grant(); reset(json({}, 403));
await assert.rejects(account.connect(), /cloudLoginFailed/);
assert.equal(account.readAccount(), null, '失敗不算連結');
assert.equal(account.accessToken(), null);

reset(about(me));
assert.equal((await account.connect()).email, me.email);
assert.equal(tokenOptions.scope, DRIVE, '只要求 drive.file');
assert.equal(tokenOptions.include_granted_scopes, false);
assert.deepEqual(calls.map((c) => new URL(c.url).origin), ['https://www.googleapis.com'], '帳號不送到其他地方');
assert.deepEqual(JSON.parse(saved.get('promptary_cloud_account')), me, '帳號只記在裝置');
assert.equal([...saved.values()].some((value) => value.includes('TOKEN')), false, '通行證不寫入儲存空間');
reset(); await account.connect(); assert.equal(calls.length, 0, '通行證有效時不重新登入');

account.dropToken(); reset(about({ id: '2', email: 'other@example.com' }));
await assert.rejects(account.connect(), /cloudWrongAccount/);
assert.equal(account.accessToken(), null);
assert.equal(tokenOptions.login_hint, me.email);
reset(about(me)); assert.equal((await account.connect()).id, me.id);

// ── 雲端硬碟 ──
const target = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=1';
const file = { id: 'F', modifiedTime: '2026-12-27T01:00:00Z', size: '3', appProperties: { collections: '2' } };
const zip = new Blob(['zip']);
reset(json({ files: [] })); assert.equal(await drive.findBackup(), null);
assert.match(new URL(calls[0].url).searchParams.get('q'), /value='promptary'/);
reset(json({}, 200, { location: target }), json(file), json({}, 200, { location: target }), json(file));
await drive.uploadBackup(null, zip, 2); await drive.uploadBackup(file, zip, 2);
assert.deepEqual(calls.map((c) => c.method), ['POST', 'PUT', 'PATCH', 'PUT'], '第一次新增，之後更新同一個檔案');
assert.match(calls[2].url, /files\/F\?/);
assert.equal(calls[1].headers.Authorization, 'Bearer TOKEN');
reset(json({}, 200, { location: 'https://evil.example/' }));
await assert.rejects(drive.uploadBackup(null, zip, 2), /cloudFailed/);
assert.equal(calls.length, 1, '上傳位置不是 Google 就不送出內容');
reset(new Response('zip')); assert.equal(await (await drive.downloadBackup(file)).text(), 'zip');
reset(); await assert.rejects(drive.downloadBackup({ ...file, size: '101' }), /importZipTooLarge/); assert.equal(calls.length, 0);
reset(json({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, 403)); await assert.rejects(drive.findBackup(), /cloudQuota/);
reset(); await assert.rejects(drive.findBackup(), /cloudOffline/);

// ── 覆蓋前確認 ──
assert.equal(drive.needsConfirm(null, 0), false);
assert.equal(drive.needsConfirm(file, 5), true, '新裝置沒有紀錄，要先問');
drive.rememberVersion(file);
assert.equal(drive.needsConfirm(file, 2), false);
assert.equal(drive.needsConfirm(file, 1), true, '雲端收藏比較多，要先問');
assert.equal(drive.needsConfirm({ ...file, modifiedTime: 'later' }, 5), true, '另一台裝置更新過，要先問');

reset(json({}, 401)); await assert.rejects(drive.findBackup(), /cloudExpired/);
assert.equal(account.accessToken(), null, '過期的通行證要丟掉');
account.disconnect(); assert.equal(account.readAccount(), null);

// ── 上線提示只顯示一次 ──
const hint = load('src/cloud/hint.ts');
assert.equal(hint.hasSeenCloudHint(), false);
hint.markCloudHintSeen();
assert.equal(hint.hasSeenCloudHint(), true);

// ── 部署的 CSP 要放行用到的 Google 網址 ──
const csp = readFileSync('public/_headers', 'utf8');
for (const [directive, source] of [['script-src', 'https://accounts.google.com/gsi/client'], ['connect-src', 'https://www.googleapis.com']]) {
  assert.ok(csp.match(new RegExp(`${directive} ([^;]*)`))[1].split(' ').includes(source), `${directive} ${source}`);
}
console.log('PASS: cloud backup requests only drive.file access and records no account remotely, backups stay in one Drive file, and overwrites are confirmed');
