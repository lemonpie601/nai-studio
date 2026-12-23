import { EXT, getSettings, translatePrompt, computeTarget, convertBlob, convOpts, outKind, saveConvert, blobToDataURL, today, uid, sidecarJSON, sidecarTXT, baseName, idbGet, idbSet, idbDel } from './shared.js';
import { getNotion, patchNotion, notionReady, openStore, uploadOne, recKey } from './notion.js';

/* ------------------------------------------------------------------ *
 * 직렬 처리 (기록 동시 수정 방지)
 * ------------------------------------------------------------------ */
let lock = Promise.resolve();
const RECENT = 'recent:', RECENT_INDEX = 'recent:index', RECENT_MAX = 10;
const serial = (fn) => (lock = lock.then(fn, fn));

/* ------------------------------------------------------------------ *
 * offscreen 문서 — 폴더 핸들로 실제 파일을 쓰는 곳
 * ------------------------------------------------------------------ */
let creating = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({ url: 'offscreen.html', reasons: ['BLOBS'], justification: '생성된 이미지를 사용자가 연결한 폴더에 저장합니다.' })
      .catch((e) => { if (!/single offscreen/i.test(String(e))) throw e; })
      .finally(() => { creating = null; });
  }
  await creating;
}
async function toOffscreen(msg) {
  await ensureOffscreen();
  for (let i = 0; i < 3; i++) {
    try {
      const r = await chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
      if (r) return r;
    } catch (e) { /* 아직 로드 중 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, reason: 'offscreen' };
}

/* ------------------------------------------------------------------ *
 * 배지 · 통계
 * ------------------------------------------------------------------ */
async function bumpStats() {
  const { stats } = await chrome.storage.local.get('stats');
  const d = today();
  const s = stats && stats.day === d ? stats : { day: d, count: 0 };
  s.count++;
  await chrome.storage.local.set({ stats: s });
}
async function updateBadge() {
  const { stats, folderPerm, settings } = await chrome.storage.local.get(['stats', 'folderPerm', 'settings']);
  const S = Object.assign({ autoSave: true }, settings || {});
  if ((folderPerm === 'prompt' || folderPerm === 'gone') && S.autoSave) {
    await chrome.action.setBadgeBackgroundColor({ color: '#fb7185' });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setTitle({ title: folderPerm === 'gone' ? 'NAI Folio — 연결한 폴더를 찾을 수 없어요 (스튜디오에서 다시 연결)' : 'NAI Folio — 폴더 권한을 다시 허용해 주세요 (아이콘 클릭)' });
    return;
  }
  const n = stats && stats.day === today() ? stats.count : 0;
  await chrome.action.setBadgeBackgroundColor({ color: '#b9a6ff' });
  await chrome.action.setBadgeText({ text: S.autoSave && n ? String(n > 999 ? '999+' : n) : '' });
  await chrome.action.setTitle({ title: `NAI Folio — 자동 저장 ${S.autoSave ? 'ON' : 'OFF'} · 오늘 ${n}장` });
}
// 기록 · 사전이 바뀌면 잠깐 모았다가 폴더 _백업 에도 저장
let backupTimer = null;
function scheduleBackup() {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(async () => {
    const S = await getSettings();
    if (!S.folderBackup) return;
    const { history = [], dict = {}, snippets = {}, folderName } = await chrome.storage.local.get(['history', 'dict', 'snippets', 'folderName']);
    if (!folderName) return;
    await toOffscreen({ type: 'backup', history, dict, snippets });
  }, 3000);
}
/* 캐릭터 목록(charLib)을 연결한 폴더의 _백업/캐릭터_목록.json 에도 저장 (브라우저 저장은 그대로)
 * · 브라우저에서 바뀌면 잠깐 모았다가 파일에 씀
 * · NovelAI 페이지를 열 때 · 폴더를 새로 연결했을 때 파일을 읽어서, 파일이 더 최근이면 그걸로 바꿈 (다른 컴퓨터 · 브라우저와 맞추기) */
let charTimer = null, charImporting = '';
function scheduleCharWrite() {
  clearTimeout(charTimer);
  charTimer = setTimeout(async () => {
    const { charLib, charLibAt, folderName } = await chrome.storage.local.get(['charLib', 'charLibAt', 'folderName']);
    if (!folderName || !charLib) return;
    const at = charLibAt || Date.now();
    const r = await toOffscreen({ type: 'charlib', op: 'write', data: charLib, at });
    if (r && r.ok) await chrome.storage.local.set({ charLibSyncedAt: at }); // 마지막으로 파일과 맞춘 때 (실패하면 안 바꿈)
  }, 1500);
}
function mergeCharLib(local, file) {
  const out = Object.assign({}, file);
  const byId = (arr) => new Map((arr || []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const fo = byId(file.folders);
  (local.folders || []).forEach((x) => { if (x && x.id && !fo.has(x.id)) fo.set(x.id, x); });
  out.folders = [...fo.values()];
  const ch = byId(file.chars);
  (local.chars || []).forEach((x) => { if (!x || !x.id) return; const y = ch.get(x.id); if (!y || (+x.t || 0) > (+y.t || 0)) ch.set(x.id, x); });
  out.chars = [...ch.values()];
  return out;
}
let charSyncing = null;
function syncCharFromFile() {
  if (charSyncing) return charSyncing;
  charSyncing = (async () => {
    const { charLib, charLibAt, charLibSyncedAt, folderName } = await chrome.storage.local.get(['charLib', 'charLibAt', 'charLibSyncedAt', 'folderName']);
    if (!folderName) return { ok: false, reason: 'nofolder' };
    const r = await toOffscreen({ type: 'charlib', op: 'read' });
    if (!r || !r.ok) return r || { ok: false };
    if (r.broken) return { ok: false, reason: 'broken' }; // 망가진(동기화 중 · 손으로 고친) 파일은 덮어쓰지 않음
    const again = await chrome.storage.local.get('charLibAt');
    if ((+again.charLibAt || 0) !== (+charLibAt || 0)) return { ok: false, reason: 'busy' }; // 읽는 사이 이 브라우저에서 바뀜 → 다음에
    const f = r.file;
    if (!f || !f.charLib) { if (charLib) scheduleCharWrite(); return { ok: true, action: 'wrote' }; } // 파일이 없으면 지금 것으로 만듦
    const fileAt = +f.savedAt || 0, localAt = +charLibAt || 0, synced = +charLibSyncedAt || 0;
    const differ = JSON.stringify(f.charLib) !== JSON.stringify(charLib || null);
    // 마지막으로 맞춘 뒤 양쪽 다 바뀜(다른 컴퓨터에서도 고치고, 여기서도 파일에 못 쓴 채 고침) → 시간만 보고 한쪽을 버리지 않고 합침
    if (differ && synced && fileAt > synced && localAt > synced && charLib) {
      const next = mergeCharLib(charLib, f.charLib);
      charImporting = JSON.stringify(next);
      await chrome.storage.local.set({ charLib: next, charLibAt: Date.now() });
      scheduleCharWrite();
      return { ok: true, action: 'merged' };
    }
    if (fileAt > localAt && differ) {
      // 이 브라우저에서 한 번도 파일과 맞춘 적 없고 캐릭터가 이미 있으면 → 덮어쓰지 않고 합침 (같은 캐릭터는 더 최근 것)
      // (폴더를 새로 연결한 직후도 마찬가지 — 연결하면 charLibSyncedAt 이 0 이 됨)
      const next = (!localAt || !synced) && charLib && (charLib.chars || []).length ? mergeCharLib(charLib, f.charLib) : f.charLib;
      const at = Math.max(fileAt, Date.now() * (next === f.charLib ? 0 : 1));
      charImporting = JSON.stringify(next);
      await chrome.storage.local.set({ charLib: next, charLibAt: at, charLibSyncedAt: fileAt });
      if (next !== f.charLib) scheduleCharWrite();
      return { ok: true, action: next === f.charLib ? 'imported' : 'merged' };
    }
    if (localAt > fileAt) scheduleCharWrite();
    else if (!differ && synced !== fileAt) await chrome.storage.local.set({ charLibSyncedAt: fileAt });
    return { ok: true, action: 'same' };
  })().finally(() => { charSyncing = null; });
  return charSyncing;
}
chrome.storage.onChanged.addListener((ch) => {
  if (ch.charLib) {
    const nv = JSON.stringify(ch.charLib.newValue || null);
    if (charImporting && nv === charImporting) charImporting = ''; // 파일에서 불러온 것 → 다시 쓰지 않음
    else { chrome.storage.local.set({ charLibAt: Date.now() }); scheduleCharWrite(); }
  }
  if ((ch.folderId && ch.folderId.newValue) || (ch.folderName && ch.folderName.newValue)) { syncCharFromFile().catch(() => {}); scheduleBackup(); }
});
chrome.storage.onChanged.addListener((ch) => {
  if (ch.stats || ch.folderPerm || ch.settings) updateBadge();
  if (ch.history || ch.dict || ch.snippets) scheduleBackup();
});

/* ------------------------------------------------------------------ *
 * 기록
 * ------------------------------------------------------------------ */
function prune(history, max) {
  let rest = 0;
  return history.filter((h) => h.fav || ++rest <= max);
}
function addGenHistory(fullMeta) {
  const meta = Object.assign({}, fullMeta);
  delete meta.raw; // 요청 전체는 정보 파일에만 — 기록은 가볍게
  return serial(async () => {
    const S = await getSettings();
    let { history = [] } = await chrome.storage.local.get('history');
    const same = (h) => h.type === 'gen' && h.prompt === meta.prompt && h.neg === meta.neg && JSON.stringify(h.chars || []) === JSON.stringify(meta.chars || []);
    const last = history.find((h) => h.type === 'gen');
    if (last && same(last)) Object.assign(last, meta, { t: Date.now(), count: (last.count || 1) + 1 });
    else history.unshift(Object.assign({ id: uid(), type: 'gen', t: Date.now(), fav: false, count: 1 }, meta));
    history.sort((a, b) => (b.t || 0) - (a.t || 0));
    history = prune(history, S.historyMax);
    await chrome.storage.local.set({ history });
  });
}
function addTrHistory(src, dst) {
  return serial(async () => {
    const S = await getSettings();
    let { history = [] } = await chrome.storage.local.get('history');
    const last = history.find((h) => h.type === 'tr');
    if (last && last.src === src) Object.assign(last, { dst, t: Date.now() });
    else history.unshift({ id: uid(), type: 'tr', t: Date.now(), fav: false, src, dst });
    history.sort((a, b) => (b.t || 0) - (a.t || 0));
    history = prune(history, S.historyMax);
    await chrome.storage.local.set({ history });
  });
}

/* ------------------------------------------------------------------ *
 * 저장 — 폴더가 되면 폴더, 안 되면 다운로드 폴더
 * ------------------------------------------------------------------ */
async function fallbackDownload(msg, S) {
  let dataUrl = msg.dataUrl, kind = msg.kind || 'png';
  if (saveConvert(msg, S)) {
    const blob = await (await fetch(msg.dataUrl)).blob();
    dataUrl = await blobToDataURL(await convertBlob(blob, convOpts(S)));
    kind = outKind(S.convFormat, kind);
  }
  const { subdir, name } = computeTarget(msg, S, kind);
  const filename = [S.dlFolder, subdir, name].map((p) => String(p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
  await chrome.downloads.download({ url: dataUrl, filename, conflictAction: 'uniquify', saveAs: false });
  // 다운로드 폴더로 저장할 때도 정보 파일을 같이
  const m = msg.meta;
  if (m && (m.prompt || m.neg) && S.sidecar && S.sidecar !== 'none') {
    const base = baseName(filename);
    const txtUrl = (s, mime) => `data:${mime};charset=utf-8,` + encodeURIComponent(s);
    if (S.sidecar === 'json' || S.sidecar === 'both') await chrome.downloads.download({ url: txtUrl(sidecarJSON(m, name, msg.t), 'application/json'), filename: base + '.json', conflictAction: 'uniquify', saveAs: false });
    if (S.sidecar === 'txt' || S.sidecar === 'both') await chrome.downloads.download({ url: txtUrl(sidecarTXT(m, name, msg.t), 'text/plain'), filename: base + '.txt', conflictAction: 'uniquify', saveAs: false });
  }
  return { ok: true, via: 'download', path: filename };
}

const savingHashes = new Set(); // 저장 중인 그림 (자동 저장과 수동 저장이 겹쳐 두 번 써지는 것 방지)
async function saveImage(msg) {
  if (msg.hash && !msg.force) {
    if (savingHashes.has(msg.hash)) return { ok: true, dup: true };
    savingHashes.add(msg.hash);
  }
  try { return await saveImageInner(msg); } finally { if (msg.hash) savingHashes.delete(msg.hash); }
}
async function saveImageInner(msg) {
  const S = await getSettings();
  const { savedHashes = [] } = await chrome.storage.local.get('savedHashes');
  if (msg.hash && !msg.force && savedHashes.includes(msg.hash)) return { ok: true, dup: true };

  let res = await toOffscreen({ type: 'write', dataUrl: msg.dataUrl, kind: msg.kind, meta: msg.meta, t: msg.t, n: msg.n, w: msg.w, h: msg.h, hash: msg.hash, subdir: msg.subdir, name: msg.name, mode: msg.mode, settings: S });
  const reason = res && res.reason;
  if (res && res.ok) await chrome.storage.local.set({ folderPerm: 'granted' });
  else {
    if (reason === 'perm') await chrome.storage.local.set({ folderPerm: 'prompt' });
    else if (reason === 'rootgone') await chrome.storage.local.set({ folderPerm: 'gone' });
    res = await fallbackDownload(msg, S);
    res.fallbackReason = reason;
  }
  if (res.ok) {
    // 여러 장이 한꺼번에 저장되면 읽고-쓰기가 겹쳐 목록 · 오늘 수가 덮이므로 한 줄로 세워서
    await serial(async () => {
      if (msg.hash) {
        const { savedHashes: cur = [] } = await chrome.storage.local.get('savedHashes');
        if (!cur.includes(msg.hash)) cur.push(msg.hash);
        await chrome.storage.local.set({ savedHashes: cur.slice(-3000) });
      }
      await bumpStats();
    });
    notionAuto(res, msg);
    chrome.runtime.sendMessage({ type: 'saved', via: res.via, path: res.path, side: res.side || [], meta: msg.meta || null, t: msg.t || Date.now() }).catch(() => {});
  }
  return res;
}

/* 노션에 자동으로 올리기 (노션 화면에서 켰을 때만) — 저장이 끝난 뒤 뒤에서 하나씩.
 * 실패하거나 브라우저를 닫아서 못 올린 그림은 스튜디오 노션 화면의 '지금 맞추기'가 마저 올림 */
let notionQ = Promise.resolve(), notionN = 0, notionBeat = 0;
function notionAuto(res, msg) {
  notionN++;
  // 서비스 워커가 올리는 도중에 잠들지 않게
  if (!notionBeat) notionBeat = setInterval(() => chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError), 20000);
  notionQ = notionQ.then(async () => {
    const n0 = await getNotion();
    if (!n0.auto || !notionReady(n0)) return;
    try {
      const n = await openStore();
      let rec;
      if (res.via === 'folder') {
        const f = await toOffscreen({ type: 'readfile', path: res.path });
        if (!f || !f.ok) throw new Error('저장한 그림을 다시 읽지 못했어요');
        rec = { blob: await (await fetch(f.data)).blob(), name: f.name, dirPath: f.dirPath, key: recKey({ path: res.path, mtime: f.mtime, size: f.size }) };
      } else {
        const S = await getSettings();
        const parts = String(res.path || '').split('/');
        const name = parts.pop() || 'image.png';
        const top = String(S.dlFolder || '').split('/').filter(Boolean).length;
        rec = { blob: await (await fetch(msg.dataUrl)).blob(), name, dirPath: parts.slice(top).join('/') };
      }
      await uploadOne(n, Object.assign(rec, { meta: msg.meta, t: msg.t, w: msg.w, h: msg.h }));
      if (n0.err) await patchNotion({ err: '' });
    } catch (e) { await patchNotion({ err: String((e && e.message) || e) }); }
  }).catch(() => {}).finally(() => { if (!--notionN) { clearInterval(notionBeat); notionBeat = 0; } });
}

async function openStudio(hash) {
  const url = chrome.runtime.getURL('studio.html');
  const tabs = await chrome.tabs.query({ url: url + '*' });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true, ...(hash ? { url: url + '#' + hash } : {}) });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: url + (hash ? '#' + hash : '') });
  }
}

/* ------------------------------------------------------------------ *
 * 메시지
 * ------------------------------------------------------------------ */
const handlers = {
  async translate(msg) {
    const S = await getSettings();
    const { dict = {}, trCache = {} } = await chrome.storage.local.get(['dict', 'trCache']);
    const before = Object.keys(trCache).length;
    const r = await translatePrompt(msg.text, S, dict, trCache);
    const keys = Object.keys(trCache);
    if (keys.length !== before) {
      if (keys.length > 4000) keys.slice(0, keys.length - 4000).forEach((k) => delete trCache[k]);
      await chrome.storage.local.set({ trCache });
    }
    if (r.dir === 'ko2en' && msg.record !== false) await addTrHistory(msg.text, r.output);
    return { ok: true, r };
  },
  async gen(msg) {
    if (msg.meta && msg.meta.prompt) await addGenHistory(msg.meta);
    return { ok: true };
  },
  async trHistory(msg) {
    await addTrHistory(msg.src, msg.dst);
    return { ok: true };
  },
  // 최근 생성 그림 (폴더 저장과 별개) — 새로고침해도 패널 '사진' 칸에 다시 띄우려고 확장 프로그램 안에만 10장 보관
  recentPut: (msg) => serial(async () => {
    const it = msg.item;
    if (!it || !it.id || !it.dataUrl) return { ok: false, error: 'bad item' };
    const ids = ((await idbGet('kv', RECENT_INDEX).catch(() => null)) || []).filter((x) => x !== it.id);
    await idbSet('kv', RECENT + it.id, it);
    ids.unshift(it.id);
    for (const old of ids.splice(RECENT_MAX)) await idbDel('kv', RECENT + old).catch(() => {});
    await idbSet('kv', RECENT_INDEX, ids);
    return { ok: true };
  }),
  recentUpdate: (msg) => serial(async () => {
    const cur = await idbGet('kv', RECENT + msg.id).catch(() => null);
    if (!cur) return { ok: false };
    await idbSet('kv', RECENT + msg.id, Object.assign(cur, msg.patch || {}));
    return { ok: true };
  }),
  async recentList() {
    const ids = (await idbGet('kv', RECENT_INDEX).catch(() => null)) || [];
    const items = [];
    for (const id of ids) { const it = await idbGet('kv', RECENT + id).catch(() => null); if (it) items.push(it); }
    return { ok: true, items };
  },
  // 패널 · 스튜디오의 기록 고치기도 여기서 한 줄로 (새 생성 기록이 들어오는 중에 덮어써서 사라지지 않게)
  histOp: (msg) => serial(async () => {
    let { history = [] } = await chrome.storage.local.get('history');
    const id = msg.id;
    if (msg.op === 'fav') history = history.map((h) => (h.id === id ? Object.assign({}, h, { fav: msg.fav == null ? !h.fav : !!msg.fav }) : h));
    else if (msg.op === 'del') history = history.filter((h) => h.id !== id);
    else if (msg.op === 'clearKeepFav') history = history.filter((h) => h.fav);
    else if (msg.op === 'clear') history = [];
    else if (msg.op === 'merge') {
      const ids = new Set(history.map((h) => h.id));
      let added = 0;
      for (const h of msg.items || []) if (h && h.id && !ids.has(h.id)) { history.push(h); ids.add(h.id); added++; }
      history.sort((a, b) => (b.t || 0) - (a.t || 0));
      await chrome.storage.local.set({ history });
      return { ok: true, added };
    } else return { ok: false, error: 'unknown op' };
    await chrome.storage.local.set({ history });
    return { ok: true };
  }),
  save: saveImage,
  // 패널의 "내 폴더" 사진 보기 — 폴더는 offscreen 문서만 읽을 수 있어서 거기로 전달
  async lib(msg) {
    return toOffscreen({ type: 'lib', op: msg.op, dir: msg.dir, q: msg.q, offset: msg.offset, limit: msg.limit, path: msg.path, fresh: msg.fresh, day: msg.day, scope: msg.scope });
  },
  // 골라서 저장 — 기본 폴더 · 이름 · 고를 수 있는 폴더 목록 (skipDirs 면 디스크 대기 없이 즉시 응답)
  async saveTarget(msg) {
    const S = await getSettings();
    const kind = saveConvert(msg, S) ? outKind(S.convFormat, msg.kind || 'png') : msg.kind || 'png';
    const { subdir, name } = computeTarget({ t: msg.t, meta: msg.meta, n: msg.n, w: msg.w, h: msg.h, hash: msg.hash }, S, kind);
    const { folderName } = await chrome.storage.local.get('folderName');
    let dirs = [];
    if (folderName && !msg.skipDirs) { const r = await toOffscreen({ type: 'lib', op: 'dirs', fresh: !!msg.fresh }); if (r && r.ok) dirs = r.dirs; }
    return { ok: true, subdir, name: name.replace(/\.[^.]+$/, ''), ext: EXT[kind], dirs, folder: folderName || '', dlFolder: S.dlFolder };
  },
  async download(msg) {
    await chrome.downloads.download({ url: msg.dataUrl, filename: msg.filename, conflictAction: 'uniquify', saveAs: !!msg.saveAs });
    return { ok: true };
  },
  async openStudio(msg) {
    await openStudio(msg.hash);
    return { ok: true };
  },
  async charLibSync() {
    return syncCharFromFile();
  },
  async status() {
    const { stats, folderPerm, folderName } = await chrome.storage.local.get(['stats', 'folderPerm', 'folderName']);
    return { ok: true, folderName: folderName || '', folderPerm: folderPerm || 'none', today: stats && stats.day === today() ? stats.count : 0 };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || msg.target === 'offscreen') return false;
  const h = handlers[msg.type];
  if (!h) return false;
  Promise.resolve()
    .then(() => h(msg, sender))
    .then(send, (e) => send({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'open-studio') openStudio();
});

chrome.runtime.onInstalled.addListener((d) => {
  updateBadge();
  if (d.reason === 'install') openStudio('welcome');
});
chrome.runtime.onStartup.addListener(updateBadge);

// 확장 프로그램이 다시 켜지면(업데이트 · ↻ · 크롬이 알아서 다시 띄움) 이미 열려 있던 NovelAI 탭의 패널은 연결이 끊김
// → 그 탭들에 패널을 다시 붙여서 새로고침 없이 계속 쓰게 함. (서비스 워커가 잠깐 잤다 깬 건 session 기록으로 구분)
(async () => {
  try {
    const { panelsAttached } = await chrome.storage.session.get('panelsAttached');
    if (panelsAttached) return;
    await chrome.storage.session.set({ panelsAttached: true });
    const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches });
    for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/panel.js'] }).catch(() => {});
  } catch (e) { /* 붙이지 못하면 패널의 새로고침 안내로 */ }
})();

// 설정 한 번만 고치기 — '업데이트로 넘어온 그 순간'에만 (예전엔 서비스 워커가 깨어날 때마다 검사해서,
// 표시가 없는 설정이면 사용자가 켜 둔 '왼쪽 줄 스크롤 줄이기'를 다시 꺼 버렸음)
// · 1.6.9 보다 예전에서 올라옴: 이미지마다 만드는 정보 파일 끔
const verLtBg = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  if (reason !== 'update' || !previousVersion) return;
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings) return;
  let ch = false;
  if (verLtBg(previousVersion, '1.6.9') && !settings._sidecarOff) { settings.sidecar = 'none'; settings._sidecarOff = true; ch = true; }
  // 왼쪽 줄 스크롤 줄이기: 켜 둔 사람은 업데이트해도 그대로 켜 둠 (예전 '한 번 끄기' 이관은 없앰)
  if (ch) await chrome.storage.local.set({ settings });
});
