// 구글 드라이브에 저장 (background: 올리기 · studio: 연결)
// · 권한은 drive.file 하나 — 이 확장이 만든 파일만 보고 고칠 수 있음 (드라이브의 다른 파일은 못 봄)
// · 로그인은 크롬이 맡음(chrome.identity). 비밀번호 · 토큰을 따로 저장하지 않음
// · manifest.json 의 oauth2.client_id 가 있어야 켜짐 (구글 클라우드에서 이 확장 아이디로 만든 '클라이언트 ID')
import { computeTarget, convertBlob, convOpts, outKind, saveConvert, sidecarJSON, sidecarTXT, baseName } from './shared.js';

export const DRIVE_ORIGIN = 'https://www.googleapis.com/*';
export const DRIVE_ROOT = 'NAI Folio';
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
export const driveReady = () => { const o = chrome.runtime.getManifest().oauth2; return !!(o && o.client_id && chrome.identity); };
export const getDrive = async () => (await chrome.storage.local.get('drive')).drive || {};
export async function patchDrive(p) { const d = Object.assign(await getDrive(), p); await chrome.storage.local.set({ drive: d }); return d; }

export class DriveError extends Error { constructor(msg, code, status) { super(msg); this.code = code; this.status = status; } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function token(interactive) {
  try {
    const r = await chrome.identity.getAuthToken({ interactive: !!interactive });
    const t = r && (r.token || r);
    if (t) return t;
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/bad client id|invalid.*client/i.test(m)) throw new DriveError(`이 확장의 ID(${chrome.runtime.id})가 구글 클라이언트에 적은 항목 ID 와 달라요`, 'client');
    if (interactive) throw new DriveError(/not approve|denied|cancell?ed/i.test(m) ? '구글 로그인이 취소됐거나 막혔어요. 테스트 사용자에 이 계정을 추가했는지 확인해 주세요' : /turned off|not signed in/i.test(m) ? '크롬에 구글 계정으로 로그인한 뒤 다시 눌러 주세요' : '구글에 로그인하지 못했어요: ' + m, 'auth');
  }
  throw new DriveError('구글 로그인이 풀렸어요. 스튜디오 설정에서 다시 연결해 주세요', 'auth');
}
async function call(method, url, { body, headers, raw } = {}) {
  for (let i = 0; ; i++) {
    const t = await token();
    let r;
    try {
      r = await fetch(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + t }, headers || (body && typeof body === 'string' ? { 'Content-Type': 'application/json' } : {})), body, credentials: 'omit', signal: AbortSignal.timeout(120000) });
    } catch (e) {
      if (i < 3) { await wait(800 * 2 ** i); continue; }
      throw new DriveError('구글 드라이브에 연결하지 못했어요. 인터넷 연결을 확인해 주세요', 'network');
    }
    if (r.ok) return raw ? r : r.status === 204 ? {} : r.json();
    const j = await r.json().catch(() => ({})), er = j.error || {}, why = ((er.errors || [])[0] || {}).reason || er.status || '';
    if (r.status === 401 && i < 1) { await chrome.identity.removeCachedAuthToken({ token: t }).catch(() => {}); continue; }
    if ((r.status === 429 || r.status >= 500 || /rateLimitExceeded/i.test(why)) && i < 4) { await wait((Number(r.headers.get('Retry-After')) || 2 ** i) * 1000); continue; }
    if (r.status === 401) throw new DriveError('구글 로그인이 풀렸어요. 스튜디오 설정에서 다시 연결해 주세요', 'auth', 401);
    if (/storageQuotaExceeded/i.test(why)) throw new DriveError('구글 드라이브 용량이 꽉 찼어요', 'full', r.status);
    if (r.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(why + JSON.stringify(er.details || ''))) throw new DriveError('구글 클라우드에서 Google Drive API 를 켜야 해요', 'api', 403);
    throw new DriveError(`구글 드라이브가 거절했어요 (${r.status}${er.message ? ' · ' + er.message : ''})`, why, r.status);
  }
}

/* ---------- 연결 ---------- */
export async function connectDrive() {
  await token(true);
  const a = await call('GET', API + '/about?fields=user(emailAddress),storageQuota(limit,usage)');
  const id = await dirId('');
  const q = a.storageQuota || {};
  return patchDrive({ on: true, email: (a.user && a.user.emailAddress) || '', limit: +q.limit || 0, usage: +q.usage || 0, root: id, err: '' });
}
export async function disconnectDrive() {
  try {
    const t = await token();
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(t) }).catch(() => {});
    await chrome.identity.removeCachedAuthToken({ token: t });
  } catch (e) { /* 이미 풀림 */ }
  dirs.clear();
  await chrome.storage.local.remove('drive');
}

/* ---------- 폴더 ---------- */
const dirs = new Map(); // 경로 → { id, t }
let dirLock = Promise.resolve();
const dirId = (path) => { const r = dirLock.then(() => findDir(path)); dirLock = r.catch(() => {}); return r; }; // 같은 폴더를 두 개 만들지 않게 한 줄로
async function findDir(path) {
  const parts = [DRIVE_ROOT, ...String(path || '').split('/').filter(Boolean)];
  let parent = 'root', key = '';
  for (const name of parts) {
    key += '/' + name;
    const c = dirs.get(key);
    if (c && Date.now() - c.t < 600000) { parent = c.id; continue; } // 10분마다 다시 확인 (드라이브에서 지웠을 수 있음)
    const q = `name='${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and '${parent}' in parents and mimeType='${FOLDER}' and trashed=false`;
    const r = await call('GET', `${API}/files?q=${encodeURIComponent(q)}&fields=files(id)&orderBy=createdTime&pageSize=1&spaces=drive`);
    const id = r.files && r.files[0] ? r.files[0].id : (await call('POST', API + '/files?fields=id', { body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })).id;
    dirs.set(key, { id, t: Date.now() });
    parent = id;
  }
  return parent;
}

/* ---------- 올리기 ---------- */
let ids = [];
async function putFile(parent, name, blob, desc) {
  // 아이디를 먼저 받아 두면, 끊겨서 다시 보내도 같은 파일이 두 개 생기지 않음 (이미 있으면 409)
  if (!ids.length) ids = (await call('GET', API + '/files/generateIds?count=20&space=drive&type=files')).ids || [];
  const id = ids.pop();
  const meta = JSON.stringify(Object.assign({ name, parents: [parent] }, id ? { id } : {}, desc ? { description: desc } : {}));
  const f = '&fields=id,webViewLink';
  try {
    if (blob.size <= 5 * 1024 * 1024) {
      const b = 'naifolio' + Math.random().toString(36).slice(2);
      const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${blob.type}\r\n\r\n`, blob, `\r\n--${b}--`]);
      return await call('POST', UP + '?uploadType=multipart' + f, { body, headers: { 'Content-Type': 'multipart/related; boundary=' + b } });
    }
    const r = await call('POST', UP + '?uploadType=resumable' + f, { body: meta, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type }, raw: true });
    const to = r.headers.get('Location');
    if (!to || !to.startsWith('https://www.googleapis.com/')) throw new DriveError('구글 드라이브가 올릴 주소를 주지 않았어요', 'location');
    return await call('PUT', to, { body: blob, headers: { 'Content-Type': blob.type } });
  } catch (e) { if (e.status === 409 && id) return { id }; throw e; }
}
// background 의 저장과 같은 규칙(폴더 나누기 · 파일 이름 · 메타 제거 · 정보 파일)
export async function driveSave(msg, S) {
  let blob = await (await fetch(msg.dataUrl)).blob(), kind = msg.kind || 'png';
  if (saveConvert(msg, S)) { blob = await convertBlob(blob, convOpts(S)); kind = outKind(S.convFormat, kind); }
  const { subdir, name } = computeTarget(msg, S, kind);
  const go = async () => {
    const parent = await dirId(subdir);
    const f = await putFile(parent, name, blob);
    const m = msg.meta, side = [];
    if (m && (m.prompt || m.neg) && S.sidecar && S.sidecar !== 'none') {
      const base = baseName(name);
      if (S.sidecar === 'json' || S.sidecar === 'both') side.push([base + '.json', sidecarJSON(m, name, msg.t), 'application/json']);
      if (S.sidecar === 'txt' || S.sidecar === 'both') side.push([base + '.txt', sidecarTXT(m, name, msg.t), 'text/plain']);
      for (const [n, t, ty] of side) await putFile(parent, n, new Blob([t], { type: ty })).catch((e) => console.warn('[NAI Folio] 정보 파일', e.message));
    }
    return f;
  };
  let f;
  try { f = await go(); } catch (e) {
    if (e.status !== 404) throw e;
    dirs.clear(); // 기억해 둔 폴더가 지워짐 → 다시 찾거나 만들어서 한 번 더
    f = await go();
  }
  return { ok: true, via: 'drive', path: (subdir ? subdir + '/' : '') + name, link: f.webViewLink || '' };
}
