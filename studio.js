import * as X from './shared.js';
import * as N from './notion.js';
import * as G from './drive.js';
import { splitPrompt, squash } from './split.js';

const { icon, esc, fmtBytes, fmtTime } = X;
const TRASH = '_휴지통';
const CONV_DIR = '_변환';

// 자체 팝업 (브라우저 기본 confirm 대신) — panel.js 와 같은 모양
const DLG_CSS = `:host{all:initial}
.ov{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(10,8,12,.5);font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;animation:fd .12s ease-out}
@keyframes fd{from{opacity:0}}
.bx{width:min(380px,calc(100vw - 32px));background:#211d24;color:#f3eee6;border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.5);padding:18px 18px 14px;animation:pp .16s cubic-bezier(.2,.8,.2,1)}
@keyframes pp{from{opacity:0;transform:translateY(6px) scale(.98)}}
.ms{font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere}
input{all:unset;box-sizing:border-box;display:block;width:100%;margin-top:12px;padding:9px 11px;border-radius:9px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.14);font-size:14px;color:#f3eee6;transition:border-color .14s}
input:focus{border-color:rgba(245,243,194,.55)}
.ft{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
button{all:unset;cursor:pointer;padding:7px 16px;border-radius:9px;font-size:13.5px;font-weight:700}
.no{background:rgba(255,255,255,.08)}.no:hover{background:rgba(255,255,255,.13)}
.ok{background:#e9c46a;color:#211d24}.ok:hover{filter:brightness(1.07)}
.ok.danger{background:#e76f6f;color:#fff}
button:focus-visible{outline:2px solid #fff;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.ov,.bx{animation:none}}`;
function uiDialog(kind, message, def, opt) {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.id = 'nf-dialog';
    const sr = host.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(DLG_CSS);
    sr.adoptedStyleSheets = [sh];
    const danger = kind === 'confirm' && /지울까요|삭제|덮어쓸까요|비울까요/.test(message);
    sr.innerHTML = `<div class="ov"><div class="bx" role="dialog" aria-modal="true"><div class="ms">${esc(message)}</div>${kind === 'prompt' ? `<input type="text" spellcheck="false" value="${esc(def == null ? '' : def)}">` : ''}<div class="ft"><button type="button" class="no">취소</button><button type="button" class="ok${danger ? ' danger' : ''}">${esc((opt && opt.ok) || (danger ? (/덮어쓸까요/.test(message) ? '덮어쓰기' : '지우기') : '확인'))}</button></div></div></div>`;
    const prevFocus = document.activeElement;
    document.documentElement.appendChild(host);
    const inp = sr.querySelector('input');
    const done = (v) => {
      if (!host.isConnected) return;
      host.remove();
      try { if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true }); } catch (e) { /* noop */ }
      resolve(v);
    };
    const ok = () => done(kind === 'prompt' ? inp.value : true);
    const no = () => done(kind === 'prompt' ? null : false);
    sr.querySelector('.ok').addEventListener('click', ok);
    sr.querySelector('.no').addEventListener('click', no);
    sr.querySelector('.ov').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) no(); });
    ['keydown', 'keyup', 'keypress'].forEach((t) => host.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t !== 'keydown' || e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); no(); }
      else if (e.key === 'Enter') { e.preventDefault(); ok(); }
    }));
    setTimeout(() => { if (inp) { inp.focus(); inp.select(); } else sr.querySelector('.ok').focus(); }, 30);
  });
}
const uiPrompt = (message, def) => uiDialog('prompt', message, def);
const uiConfirm = (message) => uiDialog('confirm', message);

const $ = (s, el = document) => el.querySelector(s);

/* ------------------------------------------------------------------ *
 * 상태
 * ------------------------------------------------------------------ */
let S = await X.getSettings();
const init = await chrome.storage.local.get(['history', 'dict', 'snippets', 'trCache', 'stats', 'imgFavs']);
let hist = init.history || [];
let favs = init.imgFavs || {}; // 그림 즐겨찾기 (이름|크기)
let dict = init.dict || {};
let snippets = init.snippets || {};
let trCacheN = Object.keys(init.trCache || {}).length;
let stats = init.stats || { day: '', count: 0 };

let GD = await G.getDrive(); // 구글 드라이브 { on, email, root, err }
const NT = { cfg: await N.getNotion(), run: false, stop: false, busy: false, done: 0, total: 0, token: '', page: '', msg: '', needPage: false, what: '', err: '' };
const F = { root: await X.getRoot(), perm: 'none' };
if (F.root) {
  try { F.perm = await X.permState(F.root, false); } catch (e) { F.perm = 'prompt'; }
  chrome.storage.local.set({ folderName: F.root.name, folderPerm: F.perm === 'granted' ? 'granted' : 'prompt' });
}

const VIEWS = {
  library: { icon: 'images', label: '라이브러리', title: '라이브러리', desc: '연결한 폴더의 이미지와 생성 정보를 한눈에' },
  convert: { icon: 'shield', label: '변환', title: '메타데이터 제거 변환', desc: '이미지를 새로 그려서 저장해서 EXIF · GPS · PNG 안 프롬프트 · 색 프로필이 전부 빠져요. 평탄화를 켜면 NovelAI 가 투명도 채널에 숨기는 정보까지 지워져요. 모든 처리는 이 컴퓨터 안에서만 해요.' },
  translate: { icon: 'languages', label: '번역기', title: '번역기', desc: '한글로 쓰면 NovelAI 태그로 바꿔요. 쉼표 단위로 나눠서 번역하고, 한글이 없으면 영→한 풀이를 보여줘요. NovelAI 프롬프트 칸에선 한글을 드래그하고 Alt+Q (칸 전체는 Alt+Shift+Q). 조각 옆 별을 누르면 사전에 저장돼요.' },
  snippets: { icon: 'at', label: '치환', title: '치환어', desc: '프롬프트에 %이름 만 쓰면 생성할 때 저장한 내용으로 바뀌어요' },
  history: { icon: 'history', label: '기록', title: '기록', desc: '생성할 때 쓴 프롬프트와 번역이 자동으로 쌓여요' },
  dict: { icon: 'book', label: '사전', title: '번역 사전', desc: '번역기 전용 단어장 — 이 한글은 항상 이 태그로 번역돼요' },
  notion: { icon: 'upload', label: '노션', title: '노션', desc: '고른 그림 · 캐릭터 · 청크를 복사하기 쉬운 노션 페이지로 꾸며요' },
  settings: { icon: 'sliders', label: '설정', title: '설정', desc: '저장 폴더 · 파일 이름 · 변환 · 번역' },
};
let view = viewFromHash();
function viewFromHash() {
  const h = location.hash.slice(1);
  return h in VIEWS ? h : 'library';
}

/* ------------------------------------------------------------------ *
 * 공용 UI 도우미
 * ------------------------------------------------------------------ */
function toast(msg, type = 'info', ms = 2600) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = icon(type === 'ok' ? 'check' : type === 'err' ? 'alert' : 'info') + `<span>${esc(msg)}</span>`;
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
}
function copyText(text, label) {
  navigator.clipboard.writeText(text || '').then(() => toast(label || '복사했어요', 'ok', 1400), () => toast('복사하지 못했어요', 'err'));
}
async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  try { await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false }); }
  catch (e) {
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const tip = (t) => `<span class="info" tabindex="0" data-tip="${esc(t)}">${icon('info')}</span>`;
const sw = (attr, on) => `<label class="sw"><input type="checkbox" ${attr} ${on ? 'checked' : ''}><span></span></label>`;
function mount(html) {
  const v = $('#view');
  const w = document.createElement('div');
  w.innerHTML = html;
  v.replaceChildren(w);
  return w;
}
const modals = [];
function modal({ title, body, actions, onAction, onMount }) {
  const bg = document.createElement('div');
  bg.className = 'mbg';
  bg.innerHTML = `<div class="modal"><div class="mh">${esc(title)}</div><div class="mb">${body}</div>
    <div class="mf">${actions.map((a) => `<button class="btn ${a.cls || ''}" data-ma="${a.act}">${a.label}</button>`).join('')}</div></div>`;
  document.body.appendChild(bg);
  const m = { el: bg, busy: false, close() { bg.remove(); modals.splice(modals.indexOf(m), 1); } };
  modals.push(m);
  bg.addEventListener('click', async (e) => {
    if (e.target === bg && !m.busy) return m.close();
    const b = e.target.closest('[data-ma]');
    if (!b || m.busy) return;
    if (b.dataset.ma === 'close') return m.close();
    await onAction(b.dataset.ma, m);
  });
  if (onMount) onMount(m);
  return m;
}
async function savePatch(p) {
  Object.assign(S, p);
  S = await X.patchSettings(p);
}

/* ------------------------------------------------------------------ *
 * 뼈대 (사이드 내비 + 상단)
 * ------------------------------------------------------------------ */
function renderShell() {
  $('#app').innerHTML = `<div class="app">
    <aside class="nav">
      <div class="brand"><div class="logo">${icon('sparkle', true)}</div><div class="grow"><b>NAI Folio</b><small>작업 노트 · v${chrome.runtime.getManifest().version}</small></div><button class="ib" id="themeBtn"></button></div>
      ${Object.entries(VIEWS).map(([k, v]) => `<button class="navi" data-v="${k}" title="${v.label}">${icon(v.icon)}<span>${v.label}</span><span class="n" data-n="${k}"></span></button>`).join('')}
      <div class="spacer"></div>
      <div id="side"></div>
    </aside>
    <main class="main"><header class="top" id="top"></header><section class="view" id="view"></section></main>
  </div>`;
  $('.nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b) go(b.dataset.v);
  });
  $('#themeBtn').addEventListener('click', async () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    await savePatch({ theme: dark ? 'light' : 'dark' });
    X.applyTheme(S.theme, S.colors);
    syncThemeBtn();
    if (view === 'settings') render();
  });
  syncThemeBtn();
  $('#side').addEventListener('click', async (e) => {
    if (e.target.closest('[data-auto]')) return;
    const c = e.target.closest('[data-side]');
    if (!c) return;
    if (c.dataset.side === 'folder') {
      if (!F.root) connectFolder();
      else if (F.perm !== 'granted') regrant();
      else go('library');
    }
  });
  $('#side').addEventListener('change', async (e) => {
    if (e.target.matches('[data-auto]')) {
      await savePatch({ autoSave: e.target.checked });
      toast(S.autoSave ? '자동 저장을 켰어요' : '자동 저장을 껐어요', S.autoSave ? 'ok' : 'info');
    }
  });
}
function syncThemeBtn() {
  const b = $('#themeBtn');
  if (!b) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  b.innerHTML = icon(dark ? 'sun' : 'moon');
  b.title = dark ? '밝은 노트로' : '밤 노트로';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (S.theme === 'auto') { X.applyTheme(S.theme, S.colors); syncThemeBtn(); }
});

function renderSide() {
  const today = stats.day === X.today() ? stats.count : 0;
  const st = !F.root ? ['', '눌러서 폴더 연결'] : L.fail === 'gone' ? ['warn', '폴더를 찾을 수 없어요'] : F.perm === 'granted' ? ['ok', '연결됨'] : ['warn', '권한 필요 · 눌러서 허용'];
  $('#side').innerHTML = `
    <div class="side-card" data-side="folder" style="cursor:pointer" title="${F.root ? esc(F.root.name) : '폴더 연결'}">
      <div class="h">${icon('folder')} 저장 폴더</div>
      <div class="v">${F.root ? esc(F.root.name) : '연결 안 됨'}</div>
      <div class="s"><span class="dotst ${st[0]}"></span>${st[1]}</div>
    </div>
    <div class="side-card">
      <div class="h">${icon('download')} 자동 저장 <span class="grow"></span>${sw('data-auto', S.autoSave)}</div>
      <div class="s">오늘 <b style="color:var(--fg)">${today}</b>장 저장 · ${{ drive: '드라이브만', both: '드라이브에도' }[S.saveDest] ? { drive: '드라이브만', both: '드라이브에도' }[S.saveDest] + ' · ' : ''}${S.saveMode === 'convert' ? '메타 제거 ' + ({ jpeg: 'JPG', webp: 'WebP' }[S.convFormat] || 'PNG') : '원본 PNG'}</div>
    </div>`;
  const n = (k, v) => { const el = $(`[data-n="${k}"]`); if (el) el.textContent = v || ''; };
  n('library', L.loaded ? L.files.filter((r) => !inTrash(r)).length.toLocaleString() : '');
  n('history', hist.length || '');
  n('notion', NT.run ? `${NT.done}/${NT.total}` : '');
  n('dict', Object.keys(dict).length || '');
  n('snippets', Object.keys(snippets).length || '');
}
function renderTop(actions = '') {
  const v = VIEWS[view];
  $('#top').innerHTML = `<div class="grow"><h1>${v.title}${v.desc ? tip(v.desc) : ''}</h1></div>${actions}`;
}
function go(v) {
  if (location.hash.slice(1) !== v) location.hash = v;
  else render();
}
window.addEventListener('hashchange', () => { view = viewFromHash(); render(); });

function render() {
  document.querySelectorAll('.navi').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
  renderSide();
  $('#view').scrollTop = 0;
  ({ library: viewLibrary, convert: viewConvert, translate: viewTranslate, snippets: viewSnippets, history: viewHistory, dict: viewDict, notion: viewNotion, settings: viewSettings }[view])();
}

/* ------------------------------------------------------------------ *
 * 폴더 연결
 * ------------------------------------------------------------------ */
async function connectFolder() {
  try {
    const h = await window.showDirectoryPicker({ id: 'nai-studio', mode: 'readwrite', startIn: 'downloads' });
    let same = false;
    try { same = !!F.root && await F.root.isSameEntry(h); } catch (e) { /* 예전 폴더가 없어짐 */ }
    await X.idbSet('kv', 'root', h);
    F.root = h;
    F.perm = 'granted';
    // folderId: 이름이 같은 폴더('새 폴더' → 다른 곳의 '새 폴더')로 바꿔도 다른 화면이 알아차리게 연결할 때마다 새로
    F.id = X.uid();
    await chrome.storage.local.set(Object.assign({ folderName: h.name, folderPerm: 'granted', folderId: F.id },
      same ? {} : { savedHashes: [], charLibSyncedAt: 0 })); // 새 폴더엔 아직 아무것도 없음 → '이미 저장함' · '마지막으로 맞춘 때' 도 처음부터
    resetLibrary();
    if (!same) Object.assign(L, { dir: '*', day: null, q: '' }); // 예전 폴더에서 보던 자리
    toast(`${h.name} 폴더를 연결했어요. 이제 생성하면 여기로 저장돼요`, 'ok', 3500);
    go('library');
    render();
  } catch (e) {
    if (e.name !== 'AbortError') toast('폴더를 연결하지 못했어요: ' + e.message, 'err');
  }
}
async function regrant() {
  try {
    F.perm = await X.permState(F.root, true);
  } catch (e) {
    F.perm = 'prompt';
    toast('폴더를 찾을 수 없어요. 옮겨졌거나 지워졌다면 다시 연결해 주세요', 'err', 4000);
  }
  await chrome.storage.local.set({ folderPerm: F.perm === 'granted' ? 'granted' : 'prompt' });
  if (F.perm === 'granted') { toast('권한을 다시 허용했어요', 'ok'); resetLibrary(); }
  render();
}
async function disconnectFolder() {
  if (!await uiConfirm('폴더 연결을 끊을까요? 폴더 안 파일은 그대로 남아요.')) return;
  await X.idbDel('kv', 'root');
  F.id = '';
  await chrome.storage.local.set({ folderName: '', folderPerm: 'none', folderId: '' });
  F.root = null;
  F.perm = 'none';
  resetLibrary();
  render();
}

/* ------------------------------------------------------------------ *
 * 라이브러리
 * ------------------------------------------------------------------ */
let savedScope = 'day';
try { savedScope = localStorage.getItem('nai-lib-scope') || 'day'; } catch (e) { /* 없음 */ }
const L = { scope: savedScope, day: null, days: [], loaded: false, loading: false, files: [], dirs: [], q: '', dir: '*', sort: 'new', limit: 150, sel: new Set(), anchor: -1, list: [], idx: { done: 0, total: 0 }, thumbs: new Map() };
const statQ = X.makeQueue(24), metaQ = X.makeQueue(3), thumbQ = X.makeQueue(4);
let indexGen = 0, tileIO = null, sentIO = null;

const inTrash = (r) => r.dirPath === TRASH || r.dirPath.startsWith(TRASH + '/');
const mkey = (r) => `${r.path}|${r.mtime}|${r.size}`;
const metaKey = (r) => 'm2|' + mkey(r); // 1.7.4: EXIF · 숨은 정보까지 읽도록 바뀌어서 다시 색인
function resetLibrary() {
  indexGen++;
  L.loaded = false; L.fail = ''; L.files = []; L.dirs = []; L.sel.clear(); L.list = [];
  L.thumbs.forEach((u) => URL.revokeObjectURL(u));
  L.thumbs.clear();
}

async function loadLibrary() {
  if (L.loading) return;
  L.loading = true;
  const root = F.root;
  try {
    const { files, dirs } = await X.listImages(root, {
      onProgress: (n) => { const el = $('#lprog'); if (el) el.textContent = n.toLocaleString(); },
    });
    const [metaIdx, pngIdx] = await Promise.all([X.idbAll('meta'), X.idbAll('pngmeta')]);
    await Promise.all(files.map((r) => statQ(async () => {
      const f = await r.handle.getFile();
      r.size = f.size;
      r.mtime = f.lastModified;
    })));
    for (const r of files) {
      const k = metaKey(r);
      // 우선순위: 저장할 때 기억한 정보 → 색인 캐시 → (나중에 색인) 정보 파일 · PNG 안 정보
      r.meta = metaIdx.has(r.path) ? metaIdx.get(r.path)
        : pngIdx.has(k) && (pngIdx.get(k) || !r.side) ? pngIdx.get(k)
        : undefined;
    }
    if (F.root === root) {
      L.files = files;
      L.dirs = dirs;
      L.loaded = true;
    }
  } catch (e) {
    if (F.root !== root) { /* 읽는 사이 폴더가 바뀜 → 아래에서 새 폴더로 다시 */ } else
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') {
      F.perm = 'prompt';
      chrome.storage.local.set({ folderPerm: 'prompt' });
    } else {
      L.fail = e.name === 'NotFoundError' ? 'gone' : e.message || String(e); // 다시 그려도 무한히 다시 읽지 않게
      if (L.fail === 'gone') chrome.storage.local.set({ folderPerm: 'gone' });
    }
  }
  L.loading = false;
  if (F.root !== root) { if (F.root && F.perm === 'granted') return loadLibrary(); render(); return; }
  if (view === 'library') render();
  renderSide();
  if (L.loaded) indexMeta();
}

async function indexMeta() {
  const gen = ++indexGen;
  const todo = L.files.filter((r) => r.meta === undefined);
  L.idx = { done: 0, total: todo.length };
  updateIndexing();
  let last = Date.now();
  await Promise.all(todo.map((r) => metaQ(async () => {
    if (gen !== indexGen || r.meta !== undefined) { L.idx.done++; return; }
    try { r.meta = (await X.readSidecar(r.side)) || (await X.readImageMeta(await r.handle.getFile())); } catch (e) { r.meta = null; }
    X.idbSet('pngmeta', metaKey(r), r.meta).catch(() => {});
    L.idx.done++;
    if (Date.now() - last > 800) {
      last = Date.now();
      updateIndexing();
      if (L.q && view === 'library') refreshGrid();
    }
  })));
  if (gen !== indexGen) return;
  updateIndexing();
  if (L.q && view === 'library') refreshGrid();
}
function updateIndexing() {
  const el = $('#idx');
  if (!el) return;
  const { done, total } = L.idx;
  el.innerHTML = total && done < total ? `<span class="spin"></span> 프롬프트 색인 중 ${done.toLocaleString()} / ${total.toLocaleString()}` : '';
}

function computeList() {
  const terms = L.q.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const arr = L.files.filter((r) => {
    if (L.dir === '*') { if (inTrash(r)) return false; }
    else if (L.dir === TRASH) { if (!inTrash(r)) return false; }
    else if (!(r.dirPath === L.dir || r.dirPath.startsWith(L.dir + '/'))) return false;
    if (L.fav && !favs[X.favKey(r)]) return false;
    if (!terms.length) return true;
    const m = r.meta || {};
    const hay = `${r.name} ${m.prompt || ''} ${(m.chars || []).join(' ')} ${m.neg || ''} ${m.seed != null ? 'seed:' + m.seed : ''}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  // 폴더로 나눠져 있으면 다 보여 줄 필요 없이 하루치만 (검색할 땐 전부)
  const follow = !L.day || L.day === L.days[0]; // 가장 최근 날을 보고 있었으면 새 날짜가 생겨도 따라감
  L.days = [];
  let out = arr;
  const cur = L.dir === '*' ? '' : L.dir;
  const hasSub = L.dir !== TRASH && arr.some((r) => r.dirPath !== cur);
  if (!terms.length && !L.fav && hasSub && L.scope !== 'all') { // 즐겨찾기만 볼 땐 날짜로 안 나눔
    const byDay = new Map();
    for (const r of arr) { const k = dayKey(r.mtime); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(r); }
    L.days = [...byDay.keys()].sort().reverse();
    if (follow || !L.days.includes(L.day)) L.day = L.days[0];
    out = byDay.get(L.day) || [];
  }
  const by = {
    new: (a, b) => b.mtime - a.mtime,
    old: (a, b) => a.mtime - b.mtime,
    name: (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }),
    size: (a, b) => b.size - a.size,
  }[L.sort];
  return out.sort(by);
}
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${X.pad(d.getMonth() + 1)}-${X.pad(d.getDate())}`; };
function dayNavHTML() {
  const box = $('#dayNav');
  if (!box) return;
  const showSeg = L.days.length || L.scope === 'all';
  const cur = L.dir === '*' ? '' : L.dir;
  const canDay = !L.q.trim() && L.dir !== TRASH && L.files.some((r) => (cur ? r.dirPath.startsWith(cur + '/') : r.dirPath !== '') && !inTrash(r));
  if (!canDay && !showSeg) { box.innerHTML = ''; return; }
  const i = L.days.indexOf(L.day);
  const label = L.day === X.today() ? '오늘' : L.day === dayKey(Date.now() - 864e5) ? '어제' : '';
  box.innerHTML = `${L.days.length ? `<span class="daynav"><button class="ib" data-day="1" ${i >= L.days.length - 1 ? 'disabled' : ''} title="이전 날">${icon('left')}</button>
      <b>${esc(L.day)}</b>${label ? `<small>${label}</small>` : ''}
      <button class="ib" data-day="-1" ${i <= 0 ? 'disabled' : ''} title="다음 날">${icon('right')}</button></span>` : ''}
    ${canDay ? `<span class="seg sm"><button data-scope="day" class="${L.scope !== 'all' ? 'on' : ''}">하루씩</button><button data-scope="all" class="${L.scope === 'all' ? 'on' : ''}">전체</button></span>` : ''}`;
}

function viewLibrary() {
  if (!F.root) return viewOnboard();
  if (F.perm !== 'granted') return viewRegrant();
  renderTop(`<div class="row">
      <span class="cnt" title="썸네일 크기">${icon('grid').replace('<svg', '<svg style="width:15px;height:15px;display:inline"')}</span>
      <input type="range" min="140" max="360" value="${S.tile}" id="tileSize" style="--p:${((S.tile - 140) / 220) * 100}%;width:120px">
      <button class="btn sm" id="reload" title="폴더 다시 읽기">${icon('refresh')} 새로고침</button>
    </div>`);
  document.documentElement.style.setProperty('--tile', S.tile + 'px');
  $('#tileSize').addEventListener('input', (e) => {
    const v = +e.target.value;
    S.tile = v;
    e.target.style.setProperty('--p', ((v - 140) / 220) * 100 + '%');
    document.documentElement.style.setProperty('--tile', v + 'px');
    clearTimeout(viewLibrary.t);
    viewLibrary.t = setTimeout(() => savePatch({ tile: v }), 400);
  });
  $('#reload').addEventListener('click', () => { resetLibrary(); render(); });

  if (!L.loaded && L.fail) {
    const gone = L.fail === 'gone';
    const w0 = mount(`<div class="onboard"><div class="big">${icon(gone ? 'folderOpen' : 'alert')}</div>
      <h2>${gone ? `${esc(F.root.name)} 폴더를 찾을 수 없어요` : '폴더를 읽지 못했어요'}</h2>
      <p>${gone ? '폴더가 지워졌거나 이름 · 위치가 바뀌었어요.' : esc(L.fail)}</p>
      <div class="row" style="justify-content:center"><button class="btn pri lg" id="reconnect">${icon('folder')} 폴더 다시 연결</button><button class="btn lg" id="retry">다시 읽기</button></div></div>`);
    $('#reconnect', w0).addEventListener('click', connectFolder);
    $('#retry', w0).addEventListener('click', () => { L.fail = ''; render(); });
    return;
  }
  if (!L.loaded) {
    mount(`<div class="empty"><div class="spin" style="width:30px;height:30px;margin:0 auto 16px;border-width:3px"></div>
      ${esc(F.root.name)} 읽는 중… <b id="lprog">0</b>장</div>`);
    loadLibrary();
    return;
  }
  if (!L.files.length) {
    mount(`<div class="empty">${icon('images')}<b style="color:var(--fg);font-size:14px;font-weight:600">${esc(F.root.name)} 폴더가 비어 있어요</b><br>
      <span style="font-size:12.5px">${S.autoSave ? '생성하면 여기에 나타나요' : '자동 저장이 꺼져 있어요'}</span></div>`);
    return;
  }
  const w = mount(`
    <div class="libbar">
      <div class="row">
        <div class="search">${icon('search')}<input class="in" id="q" placeholder="프롬프트 · 파일 이름 검색 — 쉼표로 여러 개 (예: blonde, smile)" value="${esc(L.q)}"></div>
        <select class="sel" id="sort">
          ${[['new', '최신순'], ['old', '오래된순'], ['name', '이름순'], ['size', '큰 파일순']].map(([k, l]) => `<option value="${k}" ${L.sort === k ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      <div class="crumbs" id="crumbs"></div>
    </div>
    <div class="folders" id="dirs"></div>
    <div class="row" style="margin:0 0 12px"><span id="dayNav" class="row" style="gap:8px"></span><span class="cnt" id="lcount"></span><span class="indexing" id="idx"></span><span class="grow"></span>
      <button class="btn sm ${L.fav ? 'pri' : ''}" id="favOnly" title="별을 누른 그림만 보기">${icon('star', L.fav)} 즐겨찾기만</button>
      <button class="btn sm ${L.pickMode ? 'pri' : ''}" id="selMode" title="눌러서 여러 장 고르기 → 변환 · 이동 · ZIP">${icon('check')} ${L.pickMode ? '선택 끝' : '선택'}</button>
      <button class="btn sm ghost" id="selAll">전체 선택</button></div>
    <div class="gridx" id="grid"></div>
    <div class="sentinel" id="sent"></div>
    <div id="selbarBox"></div>`);
  renderDirs();
  refreshGrid();
  updateIndexing();

  const q = $('#q', w);
  q.addEventListener('input', () => {
    L.q = q.value;
    clearTimeout(q.t);
    q.t = setTimeout(() => { L.limit = 150; refreshGrid(); }, 140);
  });
  $('#sort', w).addEventListener('change', (e) => { L.sort = e.target.value; refreshGrid(); });
  $('#favOnly', w).addEventListener('click', (e) => {
    L.fav = !L.fav;
    L.sel.clear();
    const b = e.currentTarget;
    b.classList.toggle('pri', L.fav);
    b.innerHTML = `${icon('star', L.fav)} 즐겨찾기만`;
    refreshGrid();
  });
  $('#selMode', w).addEventListener('click', (e) => {
    L.pickMode = !L.pickMode;
    if (!L.pickMode) L.sel.clear();
    const b = e.currentTarget;
    b.classList.toggle('pri', L.pickMode);
    b.innerHTML = `${icon('check')} ${L.pickMode ? '선택 끝' : '선택'}`;
    refreshGrid(true);
  });
  $('#selAll', w).addEventListener('click', () => {
    if (L.sel.size === L.list.length) L.sel.clear();
    else L.list.forEach((r) => L.sel.add(r.path));
    refreshGrid(true);
  });
  const onDirClick = (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b) return;
    L.dir = b.dataset.dir;
    L.day = null;
    L.sel.clear();
    L.limit = 150;
    renderDirs();
    refreshGrid();
    $('#view').scrollTop = 0;
  };
  $('.libbar', w).addEventListener('click', onDirClick);
  $('#dayNav', w).addEventListener('click', (e) => {
    const d = e.target.closest('[data-day]'), s = e.target.closest('[data-scope]');
    if (d) { const i = L.days.indexOf(L.day) + +d.dataset.day; if (L.days[i]) L.day = L.days[i]; }
    else if (s) { L.scope = s.dataset.scope; try { localStorage.setItem('nai-lib-scope', L.scope); } catch (err) { /* 없음 */ } }
    else return;
    L.sel.clear();
    refreshGrid();
  });
  $('#dirs', w).addEventListener('click', onDirClick);
  const grid = $('#grid', w);
  grid.addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const i = +t.dataset.i;
    if (e.target.closest('[data-star]')) { setFav([L.list[i]], !favs[X.favKey(L.list[i])]); return; }
    if (e.target.closest('[data-ck]') || e.ctrlKey || e.metaKey || L.sel.size || L.pickMode) {
      if (e.shiftKey && L.anchor >= 0) selectRange(L.anchor, i);
      else toggleSel(i);
      return;
    }
    if (e.shiftKey) { toggleSel(i); return; }
    openLightbox(i);
  });
  grid.addEventListener('mouseover', (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const p = t.querySelector('.ov .p');
    const r = L.list[+t.dataset.i];
    if (p && !p.textContent && r && r.meta && r.meta.prompt) p.textContent = r.meta.prompt;
  });
  if (sentIO) sentIO.disconnect();
  sentIO = new IntersectionObserver((ents) => {
    if (!ents.some((e) => e.isIntersecting) || L.limit >= L.list.length) return;
    const from = L.limit;
    L.limit += 150;
    const g = $('#grid');
    g.insertAdjacentHTML('beforeend', L.list.slice(from, L.limit).map((r, k) => tileHTML(r, from + k)).join(''));
    [...g.children].slice(from).forEach((el) => tileIO.observe(el));
  }, { root: $('#view'), rootMargin: '900px' });
  sentIO.observe($('#sent', w));
}

// 폴더 탐색: 위쪽은 지금 위치(빵가루), 아래는 지금 폴더 바로 안의 폴더들
function renderDirs() {
  const box = $('#dirs'), cr = $('#crumbs');
  if (!box || !cr) return;
  const count = (d) => L.files.filter((r) => r.dirPath === d || r.dirPath.startsWith(d + '/')).length;
  const cur = L.dir === '*' ? '' : L.dir;
  const segs = cur ? cur.split('/') : [];
  cr.innerHTML = [`<button data-dir="*" class="${cur ? '' : 'cur'}">${icon('images').replace('<svg', '<svg style="display:inline;width:14px;height:14px;vertical-align:-2px;margin-right:4px"')}${esc(F.root.name)}</button>`]
    .concat(segs.map((s, i) => {
      const p = segs.slice(0, i + 1).join('/');
      return `<span class="sl">›</span><button data-dir="${esc(p)}" class="${i === segs.length - 1 ? 'cur' : ''}">${esc(p === TRASH ? '휴지통' : s)}</button>`;
    })).join('');
  // 중간 폴더도 빠짐없이 (a/b/c 가 있으면 a, a/b 도)
  const all = new Set();
  for (const d of [...L.dirs, ...L.files.map((r) => r.dirPath)]) {
    const parts = String(d || '').split('/').filter(Boolean);
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')));
  }
  const parentOf = (d) => (d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '');
  const kids = [...all].filter((d) => parentOf(d) === cur && d !== TRASH).map((d) => [d, count(d)]).filter(([, c]) => c > 0);
  // 날짜·숫자 폴더는 최신이 앞으로, 이름 폴더는 가나다순
  kids.sort((a, b) => {
    const an = a[0].split('/').pop(), bn = b[0].split('/').pop();
    return /^\d/.test(an) && /^\d/.test(bn) ? bn.localeCompare(an, 'ko', { numeric: true }) : an.localeCompare(bn, 'ko', { numeric: true });
  });
  const trashN = cur ? 0 : L.files.filter(inTrash).length;
  // 폴더 카드: 노란 폴더 사이로 최근 사진 3장이 삐죽
  const newest = (pred) => L.files.filter(pred).sort((a, b) => b.mtime - a.mtime).slice(0, 3);
  const under = (d) => (r) => r.dirPath === d || r.dirPath.startsWith(d + '/');
  const cards = kids.map(([d, c]) => ({ d, c, name: d.split('/').pop(), pics: newest(under(d)) }));
  if (trashN) cards.push({ d: TRASH, c: trashN, name: '휴지통', pics: newest(inTrash), trash: true });
  box.innerHTML = cards.length ? `<div class="fh">${icon('folder')} 폴더</div><div class="fgrid">${cards.map((k, i) => `
    <button class="fcard${k.trash ? ' trash' : ''}" data-dir="${esc(k.d)}" title="${esc(k.d === TRASH ? '휴지통' : k.d)}">
      <span class="fold"><span class="back"></span>${k.pics.map((r, j) => `<img class="ph p${j}" data-fi="${i}-${j}" alt="">`).join('')}<span class="front">${k.trash ? icon('trash') : ''}</span></span>
      <b>${esc(k.name)}</b><small>${k.c.toLocaleString()}장</small></button>`).join('')}</div>` : '';
  box.hidden = !cards.length;
  cards.forEach((k, i) => k.pics.forEach((r, j) => loadThumb(r).then((u) => {
    const im = box.querySelector(`[data-fi="${i}-${j}"]`);
    if (u && im) { im.onload = () => im.classList.add('ld'); im.src = u; }
  })));
}

function tileHTML(r, i) {
  const m = r.meta;
  const ext = r.name.split('.').pop().toUpperCase();
  return `<div class="tile${L.sel.has(r.path) ? ' picked' : ''}${r.fresh ? ' fresh' : ''}" data-i="${i}">
    <img alt="" draggable="false" decoding="async">
    <button class="ck" data-ck title="선택 (Ctrl+클릭 · Shift+클릭 범위)">${icon('check')}</button>
    <button class="star${favs[X.favKey(r)] ? ' on' : ''}" data-star title="즐겨찾기">${icon('star', !!favs[X.favKey(r)])}</button>
    <div class="bdg">${r.fresh ? '<span class="new">NEW</span>' : ''}${ext !== 'PNG' ? `<span>${ext}</span>` : ''}</div>
    <div class="ov"><div class="p">${esc((m && m.prompt) || '')}</div><div class="m" title="${esc(r.path)}">${fmtTime(r.mtime)} · ${fmtBytes(r.size)}</div></div>
  </div>`;
}

// 별 누르기. 목록을 통째로 다시 그리지 않고 별만 바꿈 (즐겨찾기만 보는 중이면 목록도)
async function setFav(recs, on) {
  recs = recs.filter(Boolean);
  const keys = recs.map(X.favKey);
  keys.forEach((k) => { if (on) favs[k] = favs[k] || Date.now(); else delete favs[k]; });
  paintFavs();
  const r = await chrome.runtime.sendMessage({ type: 'imgFav', keys, on }).catch(() => null);
  if (!r || !r.ok) { toast('즐겨찾기를 저장하지 못했어요', 'err'); return; }
  toast(on ? `${recs.length > 1 ? recs.length + '장을 ' : ''}즐겨찾기에 넣었어요` : `${recs.length > 1 ? recs.length + '장을 ' : ''}즐겨찾기에서 뺐어요`, 'ok', 1300);
}
function paintFavs() {
  if (view !== 'library') return;
  document.querySelectorAll('#grid .tile').forEach((t) => {
    const r = L.list[+t.dataset.i], b = t.querySelector('[data-star]');
    if (!r || !b) return;
    const on = !!favs[X.favKey(r)];
    if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.innerHTML = icon('star', on); }
  });
  const lb = $('.lb [data-lb="fav"]');
  if (lb && LB.cur) { const on = !!favs[X.favKey(LB.cur.r)]; lb.classList.toggle('on', on); lb.innerHTML = icon('star', on); }
  if (L.fav && !$('#overlay .lb')) refreshGrid(true); // 크게 보는 중엔 순서가 밀리지 않게 닫을 때 다시 그림
}

function refreshGrid(keepLimit) {
  const grid = $('#grid');
  if (!grid) return;
  const prevScroll = $('#view').scrollTop;
  L.list = computeList();
  if (!keepLimit) L.limit = Math.max(150, Math.min(L.limit, 150));
  const total = L.list.reduce((a, r) => a + r.size, 0);
  $('#lcount').textContent = `${L.list.length.toLocaleString()}장 · ${fmtBytes(total)}`;
  dayNavHTML();
  grid.classList.toggle('selecting', L.sel.size > 0 || !!L.pickMode);
  grid.innerHTML = L.list.length
    ? L.list.slice(0, L.limit).map((r, i) => tileHTML(r, i)).join('')
    : `<div class="empty" style="grid-column:1/-1">${icon('search')}${L.q ? '검색 결과가 없어요' + (L.idx.done < L.idx.total ? ' — 아직 색인 중이라 조금 뒤에 더 나올 수 있어요' : '') : L.fav ? '아직 즐겨찾기한 그림이 없어요 · 그림 위 별을 눌러 보세요' : '이 폴더엔 이미지가 없어요'}</div>`;
  if (tileIO) tileIO.disconnect();
  tileIO = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      tileIO.unobserve(e.target);
      const r = L.list[+e.target.dataset.i];
      if (!r) continue;
      loadThumb(r).then((url) => {
        const img = e.target.querySelector('img');
        if (!url || !img) return;
        img.onload = () => img.classList.add('ld');
        img.src = url;
      });
    }
  }, { root: $('#view'), rootMargin: '700px' });
  grid.querySelectorAll('.tile').forEach((t) => tileIO.observe(t));
  if (keepLimit) $('#view').scrollTop = prevScroll;
  renderSelbar();
}

function loadThumb(r) {
  const k = mkey(r);
  if (L.thumbs.has(k)) return Promise.resolve(L.thumbs.get(k));
  return thumbQ(async () => {
    if (L.thumbs.has(k)) return L.thumbs.get(k);
    let b = await X.idbGet('thumbs', k).catch(() => null);
    if (!b) {
      b = await X.makeThumb(await r.handle.getFile(), 420);
      X.idbSet('thumbs', k, b).catch(() => {});
    }
    const url = URL.createObjectURL(b);
    L.thumbs.set(k, url);
    return url;
  }).catch(() => null);
}

function toggleSel(i) {
  const r = L.list[i];
  if (!r) return;
  if (L.sel.has(r.path)) L.sel.delete(r.path); else L.sel.add(r.path);
  L.anchor = i;
  const t = $(`.tile[data-i="${i}"]`);
  if (t) t.classList.toggle('picked', L.sel.has(r.path));
  $('#grid').classList.toggle('selecting', L.sel.size > 0 || !!L.pickMode);
  renderSelbar();
}
function selectRange(a, b) {
  const [s, e] = a < b ? [a, b] : [b, a];
  for (let i = s; i <= e; i++) {
    const r = L.list[i];
    if (!r) continue;
    L.sel.add(r.path);
    const t = $(`.tile[data-i="${i}"]`);
    if (t) t.classList.add('picked');
  }
  L.anchor = b;
  $('#grid').classList.toggle('selecting', true);
  renderSelbar();
}
const selected = () => L.list.filter((r) => L.sel.has(r.path));
function exitPick() {
  L.sel.clear();
  L.pickMode = false;
  const b = $('#selMode');
  if (b) { b.classList.remove('pri'); b.innerHTML = `${icon('check')} 선택`; }
  refreshGrid(true);
}

function renderSelbar() {
  const box = $('#selbarBox');
  if (!box) return;
  const n = L.sel.size;
  if (!n) { box.innerHTML = ''; return; }
  const trashMode = L.dir === TRASH || L.dir.startsWith(TRASH + '/');
  box.innerHTML = `<div class="selbar"><b>${n}장 선택</b>
    ${trashMode
      ? `<button class="btn sm" data-sa="restore">${icon('undo')} 복원</button><button class="btn sm danger" data-sa="purge">${icon('trash')} 영구 삭제</button>`
      : `${n === 1 ? `<button class="btn sm" data-sa="copy">${icon('copy')} 프롬프트</button><button class="btn sm" data-sa="rename">${icon('pencil')} 이름</button>` : ''}
         <button class="btn sm" data-sa="fav">${icon('star')} ${selected().every((x) => favs[X.favKey(x)]) ? '별 빼기' : '즐겨찾기'}</button>
         <button class="btn sm pri" data-sa="convert">${icon('shield')} 메타 제거 변환</button>
         <button class="btn sm" data-sa="move">${icon('move')} 이동</button>
         <button class="btn sm" data-sa="notion" title="고른 그림을 노션 갤러리에 올리기">${icon('upload')} 노션</button>
         <button class="btn sm" data-sa="zip">${icon('zip')} ZIP</button>
         <button class="btn sm" data-sa="side" title="이미지 옆에 생성 정보 .txt / .json 만들기">${icon('file')} 정보 파일</button>
         <button class="btn sm danger" data-sa="trash">${icon('trash')} 휴지통</button>`}
    <button class="ib" data-sa="clear" title="선택 해제 (Esc)">${icon('x')}</button></div>`;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-sa]');
    if (!b) return;
    const recs = selected();
    const a = b.dataset.sa;
    if (a === 'clear') exitPick();
    else if (a === 'rename') { const i = L.list.indexOf(recs[0]); if (i >= 0) { LB.renameNext = true; openLightbox(i); } }
    else if (a === 'copy') copyText((recs[0].meta && recs[0].meta.prompt) || '', '프롬프트를 복사했어요');
    else if (a === 'fav') { setFav(recs, !recs.every((x) => favs[X.favKey(x)])); renderSelbar(); }
    else if (a === 'convert') openConvertModal(recs);
    else if (a === 'move') openMoveModal(recs);
    else if (a === 'zip') zipRecs(recs);
    else if (a === 'notion') notionPics(recs);
    else if (a === 'side') makeSidecarsBulk(recs);
    else if (a === 'trash') trashRecs(recs);
    else if (a === 'restore') restoreRecs(recs);
    else if (a === 'purge') purgeRecs(recs);
  };
}

// 이미지를 옮길 때 같은 이름의 .txt / .json 도 같이
async function moveRec(r, dest, wantName) {
  const res = await X.moveFile(F.root, r, dest, wantName);
  res.side = null;
  if (r.side) {
    const dir = await X.getDir(F.root, dest);
    res.side = {};
    for (const [ext, s] of Object.entries(r.side)) {
      try {
        const mv = await X.moveFile(F.root, { name: s.name, handle: s.handle, dir: r.dir }, dest, `${X.baseName(res.name)}.${ext}`);
        res.side[ext] = { name: mv.name, handle: await dir.getFileHandle(mv.name) };
      } catch (e) { console.warn('정보 파일 이동 실패', e); }
    }
  }
  const fk = X.favKey(r), fk2 = X.favKey({ name: res.name, size: r.size });
  if (fk !== fk2 && favs[fk]) { favs[fk2] = favs[fk]; delete favs[fk]; chrome.runtime.sendMessage({ type: 'imgFav', rename: [[fk, fk2]] }).catch(() => {}); } // 이름이 바뀌어도 별은 따라감
  const m = await X.idbGet('meta', r.path).catch(() => null);
  if (m) { await X.idbSet('meta', res.path, m); await X.idbDel('meta', r.path); }
  return res;
}
const sideFmt = () => (S.sidecar && S.sidecar !== 'none' ? S.sidecar : 'both');
async function metaOf(r) {
  if (r.meta === undefined) {
    r.meta = (await X.readSidecar(r.side)) || (await X.readImageMeta(await r.handle.getFile()).catch(() => null));
  }
  return r.meta;
}
// 정보 파일이 없는 이미지에 만들어 줌 (PNG 안 정보 · 저장 때 기억한 정보에서)
async function makeSidecarsFor(r) {
  const m = await metaOf(r);
  if (!m || !(m.prompt || m.neg)) return false;
  const done = await X.writeSidecars(r.dir, r.name, m, r.mtime, sideFmt());
  r.side = r.side || {};
  for (const ext of done) {
    const name = `${X.baseName(r.name)}.${ext}`;
    r.side[ext] = { name, handle: await r.dir.getFileHandle(name) };
  }
  return done.length > 0;
}
async function makeSidecarsBulk(recs) {
  let made = 0, none = 0;
  const { fail } = await batch(recs, '정보 파일 만드는 중', async (r) => { if (await makeSidecarsFor(r)) made++; else none++; });
  toast(`${made}장에 정보 파일을 만들었어요${none ? ` · ${none}장은 생성 정보가 없어서 건너뜀` : ''}${fail ? ` · ${fail}장 실패` : ''}`, fail ? 'err' : 'ok', 4000);
}
async function batch(recs, label, fn) {
  const m = modal({ title: label, body: `<div class="prog"><i></i></div><div class="cnt" id="bp">0 / ${recs.length}</div>`, actions: [], onAction() {} });
  m.busy = true;
  let ok = 0, fail = 0;
  for (const r of recs) {
    try { await fn(r); ok++; } catch (e) { fail++; console.warn(e); }
    $('.prog i', m.el).style.width = ((ok + fail) / recs.length) * 100 + '%';
    $('#bp', m.el).textContent = `${ok + fail} / ${recs.length}`;
  }
  m.close();
  L.sel.clear();
  resetLibrary();
  render();
  return { ok, fail };
}
async function trashRecs(recs) {
  const { ok, fail } = await batch(recs, '휴지통으로 옮기는 중', (r) => moveRec(r, r.dirPath ? `${TRASH}/${r.dirPath}` : TRASH));
  toast(`${ok}장을 휴지통(${TRASH} 폴더)으로 옮겼어요${fail ? ` · ${fail}장 실패` : ''}`, fail ? 'err' : 'ok');
}
async function restoreRecs(recs) {
  const { ok, fail } = await batch(recs, '복원하는 중', (r) => moveRec(r, r.dirPath === TRASH ? '' : r.dirPath.slice(TRASH.length + 1)));
  toast(`${ok}장을 원래 폴더로 복원했어요${fail ? ` · ${fail}장 실패` : ''}`, fail ? 'err' : 'ok');
}
async function purgeRecs(recs) {
  if (!await uiConfirm(`${recs.length}장을 영구 삭제할까요? 되돌릴 수 없어요.`)) return;
  const { ok, fail } = await batch(recs, '영구 삭제하는 중', async (r) => {
    await r.dir.removeEntry(r.name);
    if (r.side) for (const s of Object.values(r.side)) await r.dir.removeEntry(s.name).catch(() => {});
    X.idbDel('meta', r.path).catch(() => {});
    if (favs[X.favKey(r)]) chrome.runtime.sendMessage({ type: 'imgFav', keys: [X.favKey(r)], on: false }).catch(() => {});
  });
  toast(`${ok}장을 영구 삭제했어요${fail ? ` · ${fail}장 실패` : ''}`, fail ? 'err' : 'ok');
}
async function zipRecs(recs) {
  toast(`${recs.length}장 ZIP 만드는 중…`, 'info', 1500);
  const used = new Set();
  const files = [];
  for (const r of recs) {
    let n = r.name, k = 2;
    while (used.has(n)) n = r.name.replace(/(\.[^.]+)$/, `_${k++}$1`);
    used.add(n);
    files.push({ name: n, blob: await r.handle.getFile() });
  }
  await downloadBlob(await X.makeZip(files), `NAI_${X.stamp()}.zip`);
  toast('ZIP 다운로드를 시작했어요', 'ok');
}

function openMoveModal(recs) {
  const dirs = L.dirs.filter((d) => d !== TRASH && !d.startsWith(TRASH + '/'));
  modal({
    title: `${recs.length}장을 다른 폴더로 이동`,
    body: `<div style="max-height:280px;overflow:auto;margin-bottom:10px">
        <label class="radio"><input type="radio" name="md" value="" checked><div><div class="rt">${esc(F.root.name)} (맨 위)</div></div></label>
        ${dirs.map((d) => `<label class="radio"><input type="radio" name="md" value="${esc(d)}"><div><div class="rt">${esc(d)}</div></div></label>`).join('')}
      </div>
      <label class="radio"><input type="radio" name="md" value="__new"><div class="grow"><div class="rt">새 폴더</div>
        <input class="in" id="newDir" placeholder="예: 즐겨찾기/캐릭터A" style="margin-top:6px;height:36px"></div></label>`,
    actions: [{ label: '취소', act: 'close' }, { label: '이동', cls: 'pri', act: 'go' }],
    onMount(m) { $('#newDir', m.el).addEventListener('focus', () => { $('input[value="__new"]', m.el).checked = true; }); },
    async onAction(act, m) {
      if (act !== 'go') return;
      let dest = $('input[name="md"]:checked', m.el).value;
      if (dest === '__new') {
        dest = X.sanitizePath($('#newDir', m.el).value);
        if (!dest) { toast('새 폴더 이름을 적어 주세요', 'info'); return; }
      }
      m.close();
      const { ok, fail } = await batch(recs, '옮기는 중', (r) => moveRec(r, dest));
      toast(`${ok}장을 ${dest || '맨 위 폴더'}(으)로 옮겼어요${fail ? ` · ${fail}장 실패` : ''}`, fail ? 'err' : 'ok');
    },
  });
}

function colorsHTML() {
  const t = X.effectiveTheme(S.theme);
  const c = Object.assign({}, X.COLOR_DEFAULTS[t], (S.colors && S.colors[t]) || {});
  const cur = (S.colors && S.colors.preset) || (S.colors && (S.colors.light || S.colors.dark) ? '' : 'default');
  const dots = (p) => { const v = Object.assign({}, X.COLOR_DEFAULTS[t], p[t]); return ['acc', 'base', 'char', 'neg'].map((k) => `<i style="background:${v[k]}"></i>`).join(''); };
  return `<div class="opt"><div class="t"><div class="a">색 ${tip(`묶음을 고르거나, 아래 동그라미로 직접 바꿔요. 직접 바꾼 색은 지금 보이는 ${t === 'dark' ? '밤' : '밝은'} 노트에만 적용돼요`)}</div></div></div>
    <div class="cpre">${X.COLOR_PRESETS.map((p) => `<button class="${cur === p.id ? 'on' : ''}" data-cpre="${p.id}"><span class="dots">${dots(p)}</span>${p.name}</button>`).join('')}${cur ? '' : '<button class="on" disabled><span class="dots"><i style="background:conic-gradient(#c8327f,#a07e00,#0080b8,#c8327f)"></i></span>내 색</button>'}</div>
    <div class="colors">${X.COLOR_KEYS.map(([k, l]) => `<label class="colk"><input type="color" data-col="${k}" value="${c[k]}"><span style="color:${c[k]}">${l}</span></label>`).join('')}</div>`;
}

/* ---------- 변환 옵션 UI (모달 · 변환 화면 공용) ---------- */
function convOptsHTML(o) {
  const qOn = o.format !== 'png';
  return `
    <div class="opt"><div class="t"><div class="a">형식 ${tip(`어떤 형식이든 EXIF · 메타데이터는 전부 빠져요. 원래 형식은 PNG 는 PNG 로, JPG 는 JPG 로`)}</div></div>
      <div class="seg">${['original', 'jpeg', 'png', 'webp'].map((k) => `<button data-fmt="${k}" class="${o.format === k ? 'on' : ''}">${k === 'original' ? '원래대로' : X.FMT_LABEL[k]}</button>`).join('')}</div></div>
    <div class="opt" data-qrow style="${qOn ? '' : 'opacity:.4;pointer-events:none'}"><div class="t"><div class="a">품질 ${tip(`98 이면 눈으로 차이가 거의 없어요. 낮출수록 용량이 줄어요`)}</div></div>
      <input type="range" min="50" max="100" value="${o.quality}" data-o="quality" style="--p:${((o.quality - 50) / 50) * 100}%"><span class="val">${o.quality}</span></div>
    <div class="opt"><div class="t"><div class="a">크기</div></div>
      <select class="sel" data-o="scale">${[100, 75, 50, 25].map((v) => `<option value="${v}" ${o.scale === v ? 'selected' : ''}>${v}%</option>`).join('')}</select></div>
    <div class="opt"><div class="t"><div class="a">숨은 정보 지우기 ${tip(`NovelAI 가 픽셀 속(알파채널 최하위 비트)에 숨기는 생성 정보까지 지워요. 눈으로는 차이가 없어요 (권장)`)}</div></div>
      ${sw('data-o="scrub"', o.scrub)}</div>
    <div class="opt" data-bgrow ${o.format === 'jpeg' ? '' : 'hidden'}><div class="t"><div class="a">JPG 배경 ${tip(`투명한 부분을 채울 색`)}</div></div>
      <input type="color" value="${esc(o.bg)}" data-o="bg" title="배경색"></div>`;
}
function bindConvOpts(el, o, onChange) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]');
    if (!b) return;
    o.format = b.dataset.fmt;
    el.querySelectorAll('[data-fmt]').forEach((x) => x.classList.toggle('on', x === b));
    const q = el.querySelector('[data-qrow]');
    q.style.cssText = o.format === 'png' ? 'opacity:.4;pointer-events:none' : '';
    el.querySelector('[data-bgrow]').hidden = o.format !== 'jpeg';
    if (onChange) onChange();
  });
  el.addEventListener('input', (e) => {
    const k = e.target.dataset.o;
    if (k !== 'quality') return;
    o.quality = +e.target.value;
    e.target.style.setProperty('--p', ((o.quality - 50) / 50) * 100 + '%');
    e.target.nextElementSibling.textContent = o.quality;
    if (onChange) onChange();
  });
  el.addEventListener('change', (e) => {
    const k = e.target.dataset.o;
    if (k === 'scale') o.scale = +e.target.value;
    else if (k === 'bg') o.bg = e.target.value;
    else if (k === 'scrub') o.scrub = e.target.checked;
    else return;
    if (onChange) onChange();
  });
}
const optsToSettings = (o) => ({ convFormat: o.format, convQuality: o.quality, convScale: o.scale, convBg: o.bg, convScrub: o.scrub });

async function convertMany(items, o, dest, onProg) {
  const outs = [], used = new Set();
  const sub = `${CONV_DIR}/${X.today()}`;
  let done = 0, fail = 0, inB = 0, outB = 0;
  for (const it of items) {
    try {
      const src = await it.getBlob();
      inB += src.size;
      const b = await X.convertBlob(src, o);
      outB += b.size;
      const ext = X.EXT[X.blobKind(b)];
      const base = X.sanitizeDir(it.outBase || X.baseName(it.name)) || 'image';
      if (dest === 'folder') {
        const wr = await X.writeFile(F.root, sub, `${base}.${ext}`, b);
        // 메타를 지운 사본도 내 폴더 안에선 생성 정보 파일을 옆에 남겨 둠 (ZIP · 다운로드엔 안 넣음)
        if (S.sidecar !== 'none') {
          let meta = it.meta;
          if (meta === undefined) meta = (await X.readSidecar(it.side)) || (await X.readImageMeta(src).catch(() => null));
          if (meta) await X.writeSidecars(wr.dir, wr.name, meta, Date.now(), S.sidecar).catch(() => {});
        }
      } else {
        let n = `${base}.${ext}`, k = 2;
        while (used.has(n)) n = `${base}_${k++}.${ext}`;
        used.add(n);
        outs.push({ name: n, blob: b });
      }
      it.status = 'done';
      it.outSize = b.size;
    } catch (e) {
      fail++;
      it.status = 'err';
      it.err = e.message;
    }
    done++;
    if (onProg) onProg(done, items.length, it);
  }
  if (outs.length) {
    if (dest === 'zip' && outs.length > 1) await downloadBlob(await X.makeZip(outs), `NAI_변환_${X.stamp()}.zip`);
    else for (const f of outs) { await downloadBlob(f.blob, f.name); await X.sleep(200); }
  }
  return { ok: done - fail, fail, inB, outB, sub };
}
const destRadios = (cur, folderOk) => `
  ${folderOk ? `<label class="radio"><input type="radio" name="dest" value="folder" ${cur === 'folder' ? 'checked' : ''}><div><div class="rt">내 폴더에 저장</div><div class="rd">${esc(F.root.name)}/${CONV_DIR}/${X.today()}${S.sidecar !== 'none' ? ' · 생성 정보 파일도 옆에 남겨요' : ''}</div></div></label>` : ''}
  <label class="radio"><input type="radio" name="dest" value="zip" ${cur === 'zip' ? 'checked' : ''}><div><div class="rt">ZIP 하나로 다운로드</div><div class="rd">여러 장을 한 파일로</div></div></label>
  <label class="radio"><input type="radio" name="dest" value="files" ${cur === 'files' ? 'checked' : ''}><div><div class="rt">한 장씩 다운로드</div></div></label>`;

function openConvertModal(recs) {
  const o = X.convOpts(S);
  modal({
    title: `${recs.length}장 메타데이터 제거 변환`,
    body: `<div id="co">${convOptsHTML(o)}</div><div class="lbl" style="margin-top:14px">저장할 곳</div>${destRadios('folder', true)}
      <div id="cp" hidden><div class="prog"><i></i></div><div class="cnt" id="cpt"></div></div>`,
    actions: [{ label: '취소', act: 'close' }, { label: `${icon('shield')} 변환 시작`, cls: 'pri', act: 'go' }],
    onMount(m) { bindConvOpts($('#co', m.el), o); },
    async onAction(act, m) {
      if (act !== 'go') return;
      savePatch(optsToSettings(o));
      const dest = $('input[name="dest"]:checked', m.el).value;
      m.busy = true;
      m.el.querySelectorAll('[data-ma]').forEach((b) => (b.disabled = true));
      $('#cp', m.el).hidden = false;
      const items = recs.map((r) => ({ name: r.name, meta: r.meta, side: r.side, getBlob: () => r.handle.getFile() }));
      const res = await convertMany(items, o, dest, (d, t) => {
        $('#cp .prog i', m.el).style.width = (d / t) * 100 + '%';
        $('#cpt', m.el).textContent = `${d} / ${t}`;
      });
      m.close();
      const pct = res.inB ? Math.round((1 - res.outB / res.inB) * 100) : 0;
      toast(`${res.ok}장 변환 완료 · ${fmtBytes(res.inB)} → ${fmtBytes(res.outB)}${pct > 0 ? ` (-${pct}%)` : ''}${dest === 'folder' ? ` · ${res.sub}` : ''}${res.fail ? ` · ${res.fail}장 실패` : ''}`, res.fail ? 'err' : 'ok', 4000);
      if (dest === 'folder') { L.sel.clear(); resetLibrary(); render(); }
    },
  });
}

/* ---------- 생성 정보 보기 (novelai.net/inspect 처럼: 기본 정보 + 간단히 / 원본 설정) ---------- */
const VIA = { png: 'PNG 글자 정보', exif: 'EXIF', stealth: '숨은 정보 (알파채널)', sidecar: '정보 파일', capture: '저장할 때 기록' };
let metaTab = 'simple';
try { metaTab = localStorage.getItem('nai-meta-tab') || 'simple'; } catch (e) { /* 없음 */ }
function metaBodyHTML(m) {
  if (!m || !(m.prompt || m.neg)) return `<div class="empty" style="padding:40px 10px">${icon('info')}생성 정보가 없어요 ${tip('메타데이터가 지워졌거나 다른 프로그램에서 만든 이미지예요. PNG 글자 정보 · EXIF · 알파채널 숨은 정보까지 다 찾아봤어요')}</div>`;
  const param = (k, v) => (v != null && v !== '' ? `<div><small>${k}</small><span>${esc(v)}</span></div>` : '');
  const hrow = (k, v) => (v ? `<div><small>${k}</small><span>${v}</span></div>` : '');
  const blk = (cls, label, key, text) => `<div class="blk ${cls}"><div class="bh">${label}<span class="grow"></span><button class="btn sm ghost" data-copy="${key}" title="복사">${icon('copy')}</button></div><div class="bt">${esc(text || '—')}</div></div>`;
  const kind = [X.REQ_TYPE[m.reqType] || '', ...(m.extras || [])].filter(Boolean).join(' · ');
  const raw = m.params ? JSON.stringify(m.params, null, 2) : '';
  const simple = `
    ${blk('base', '프롬프트', 'prompt', m.prompt)}
    ${(m.chars || []).map((c, k) => blk('char', `캐릭터 ${k + 1}`, 'char' + k, c) + ((m.charNegs || [])[k] ? blk('neg sub', `캐릭터 ${k + 1} 네거티브`, 'cneg' + k, m.charNegs[k]) : '')).join('')}
    ${m.neg ? blk('neg', '네거티브', 'neg', m.neg) : ''}
    <div class="params">${param('크기', m.w && m.h ? `${m.w}×${m.h}` : '')}${param('시드', m.seed)}${param('스텝', m.steps)}
      ${param('샘플러', [m.sampler, m.schedule ? `(${m.schedule})` : '', m.smea ? `[${m.smea}]` : ''].filter(Boolean).join(' '))}
      ${param('가이던스', m.scale)}${param('가이던스 리스케일', m.rescale)}${param('네거티브 강도', m.ucScale)}
      ${param('강도 (img2img)', m.strength)}${param('노이즈 (img2img)', m.noise)}</div>`;
  return `<div class="insp">${hrow('모델', esc(m.modelName || m.model || ''))}${hrow('방식', esc(kind))}${hrow('읽은 곳', esc(VIA[m.via] || VIA[m.source] || ''))}${m.genTime ? hrow('생성 시간', esc(Number(m.genTime).toFixed(1)) + '초') : ''}</div>
    ${raw ? `<div class="mtabs"><button data-mtab="simple" class="${metaTab === 'simple' ? 'on' : ''}">간단히</button><button data-mtab="raw" class="${metaTab === 'raw' ? 'on' : ''}">원본 설정</button></div>` : ''}
    <div data-mpane="simple" ${raw && metaTab === 'raw' ? 'hidden' : ''}>${simple}</div>
    ${raw ? `<div data-mpane="raw" ${metaTab === 'raw' ? '' : 'hidden'}><div class="rawbox"><button class="btn sm ghost" data-copy="raw">${icon('copy')} 복사</button><pre>${esc(raw)}</pre></div></div>` : ''}`;
}
// 복사 · 탭 바꾸기 — 처리했으면 true
function metaBodyClick(e, m) {
  const t = e.target.closest('[data-mtab]');
  if (t) {
    metaTab = t.dataset.mtab;
    try { localStorage.setItem('nai-meta-tab', metaTab); } catch (err) { /* 없음 */ }
    const box = t.closest('.mtabs').parentElement;
    box.querySelectorAll('[data-mtab]').forEach((x) => x.classList.toggle('on', x === t));
    box.querySelectorAll('[data-mpane]').forEach((p) => { p.hidden = p.dataset.mpane !== metaTab; });
    return true;
  }
  const c = e.target.closest('[data-copy]');
  if (!c) return false;
  const k = c.dataset.copy;
  const text = k === 'prompt' ? m.prompt : k === 'neg' ? m.neg : k === 'raw' ? JSON.stringify(m.params, null, 2)
    : k.startsWith('cneg') ? (m.charNegs || [])[+k.slice(4)] : (m.chars || [])[+k.slice(4)];
  copyText(text || '');
  return true;
}

/* ---------- 라이트박스 ---------- */
const LB = { i: -1, open: false, tok: 0, cache: new Map(), cur: null };
function openLightbox(i) {
  LB.i = i;
  LB.open = true;
  renderLB();
}
function closeLB() {
  LB.open = false;
  LB.tok++;
  $('#overlay').innerHTML = '';
  LB.cache.forEach((c) => c.then((e) => e && URL.revokeObjectURL(e.url)));
  LB.cache.clear();
  LB.cur = null;
  if (L.fav && view === 'library') refreshGrid(true); // 크게 보는 동안 뺀 별 반영
}
// 사진 한 장 준비: 파일 → 미리 그려 둔(decode) 이미지 + 생성 정보. 앞뒤 사진은 미리 준비해 둬서 넘길 때 안 깜빡임
function lbEntry(r) {
  const k = mkey(r);
  if (!LB.cache.has(k)) {
    LB.cache.set(k, (async () => {
      const f = await r.handle.getFile();
      const url = URL.createObjectURL(f);
      const im = new Image();
      im.src = url;
      // 탭이 안 보일 땐 decode 가 끝나지 않을 수 있어서 너무 오래 기다리진 않음
      await Promise.race([im.decode().catch(() => {}), X.sleep(700)]);
      // 파일 안 정보는 NovelAI inspect 와 같은 방식으로 직접 읽음 (PNG 글자 → EXIF → 숨은 정보)
      const fm = await X.readImageMeta(f).catch(() => null);
      return { url, w: im.naturalWidth, h: im.naturalHeight, fm };
    })().catch(() => null));
  }
  return LB.cache.get(k);
}
function lbTrim() {
  const keep = new Set([LB.i - 1, LB.i, LB.i + 1].map((i) => L.list[i]).filter(Boolean).map(mkey));
  for (const [k, p] of LB.cache) if (!keep.has(k)) { LB.cache.delete(k); p.then((e) => e && URL.revokeObjectURL(e.url)); }
}
async function renderLB() {
  const tok = ++LB.tok;
  const r = L.list[LB.i];
  if (!r) return closeLB();
  const [ent] = await Promise.all([lbEntry(r), metaOf(r).catch(() => null)]);
  if (tok !== LB.tok) return; // 그 사이에 또 넘겼으면 이건 버림
  if (!ent) { toast('파일을 열 수 없어요 (옮겨졌거나 지워졌어요)', 'err'); return closeLB(); }
  const m = ent.fm || r.meta || {};
  const has = !!(m.prompt || m.neg);
  const trashMode = inTrash(r);
  LB.cur = { r, m };
  let lb = $('#overlay .lb');
  if (!lb) {
    $('#overlay').innerHTML = `<div class="lb"><div class="stage" data-close><img alt="" id="lbimg"><span id="lbnav"></span></div><aside class="lbside"></aside></div>`;
    lb = $('#overlay .lb');
    lb.onclick = lbClick;
  }
  $('#lbimg').src = ent.url;
  $('#lbnav').innerHTML = `${LB.i > 0 ? `<button class="navb l" data-nav="-1" title="이전 (←)">${icon('left')}</button>` : ''}
      ${LB.i < L.list.length - 1 ? `<button class="navb r" data-nav="1" title="다음 (→)">${icon('right')}</button>` : ''}`;
  lb.querySelector('.lbside').innerHTML = `
      <div class="ih"><div class="grow"><button class="nm rn" data-lb="rename" title="이름 바꾸기 (F2)">${esc(r.name)}${icon('pencil')}</button>
        <div class="sub">${esc(r.dirPath || '/')} · ${fmtTime(r.mtime)} · ${fmtBytes(r.size)} · <span id="lbdim">${ent.w ? `${ent.w}×${ent.h}` : ''}</span></div></div>
        <button class="ib${favs[X.favKey(r)] ? ' on' : ''}" data-lb="fav" title="즐겨찾기 (F)">${icon('star', !!favs[X.favKey(r)])}</button>
        <button class="ib" data-lb="close" title="닫기 (Esc)">${icon('x')}</button></div>
      <div class="ib2">
        ${r.side
          ? `<div class="sidebadge ok">${icon('file')}<span>정보 파일 있음 · ${Object.values(r.side).map((s) => esc(s.name.split('.').pop().toUpperCase())).join(' · ')}</span>${m.source === 'sidecar' ? '<small>이 파일에서 읽음</small>' : ''}</div>`
          : has ? `<div class="sidebadge">${icon('file')}<span>정보 파일 없음</span><button class="btn sm" data-lb="mkside">만들기</button></div>` : ''}
        ${metaBodyHTML(m)}
      </div>
      <div class="ia">
        ${has ? `<button class="btn sm" data-lb="copyAll">${icon('copy')} 전체 정보 복사</button>` : '<span></span>'}
        <button class="btn sm" data-lb="clean">${icon('shield')} 메타 제거 사본</button>
        ${trashMode ? `<button class="btn sm" data-lb="restore">${icon('undo')} 복원</button>` : `<button class="btn sm" data-lb="select">${icon('check')} ${L.sel.has(r.path) ? '선택 해제' : '선택'}</button>`}
        ${trashMode ? `<button class="btn sm danger" data-lb="purge">${icon('trash')} 영구 삭제</button>` : `<button class="btn sm danger" data-lb="trash">${icon('trash')} 휴지통 <kbd>Del</kbd></button>`}
      </div>`;
  // 앞뒤 사진 미리 준비 · 멀어진 건 정리
  lbTrim();
  [L.list[LB.i + 1], L.list[LB.i - 1]].forEach((x) => x && lbEntry(x));
  if (LB.renameNext) { LB.renameNext = false; startRename(r); }
}
async function lbClick(e) {
  if (!LB.cur) return;
  const { r, m } = LB.cur;
  if (e.target.matches('[data-close]')) return closeLB();
  const nav = e.target.closest('[data-nav]');
  if (nav) { LB.i += +nav.dataset.nav; return renderLB(); }
  if (metaBodyClick(e, m)) return;
  const b = e.target.closest('[data-lb]');
  if (!b) return;
  const a = b.dataset.lb;
  if (a === 'close') closeLB();
  else if (a === 'fav') setFav([r], !favs[X.favKey(r)]);
  else if (a === 'rename') startRename(r);
  else if (a === 'copyAll') {
    const parts = [m.prompt];
    (m.chars || []).forEach((c2, k) => parts.push(`[캐릭터 ${k + 1}] ${c2}`));
    if (m.neg) parts.push(`[네거티브] ${m.neg}`);
    const ps = [['시드', m.seed], ['스텝', m.steps], ['가이던스', m.scale], ['샘플러', m.sampler]].filter(([, v]) => v != null && v !== '').map(([k2, v]) => `${k2} ${v}`).join(' · ');
    if (ps) parts.push(ps);
    copyText(parts.join('\n\n'), '전체 정보를 복사했어요');
  } else if (a === 'clean') { closeLB(); openConvertModal([r]); }
  else if (a === 'mkside') {
    try {
      if (await makeSidecarsFor(r)) toast('이미지 옆에 정보 파일을 만들었어요', 'ok');
      else toast('생성 정보가 없어서 만들 수 없어요', 'info');
    } catch (err) { toast('만들지 못했어요: ' + err.message, 'err'); }
    renderLB();
  }
  else if (a === 'select') { toggleSelByPath(r.path); renderLB(); }
  else if (a === 'trash') lbTrash(r);
  else if (a === 'restore') { closeLB(); restoreRecs([r]); }
  else if (a === 'purge') { closeLB(); purgeRecs([r]); }
}
// 이름 바꾸기 — 확장자는 그대로, 같은 이름의 .txt / .json 도 같이
function startRename(r) {
  const nm = $('.lb .rn');
  if (!nm || $('.lb .rnin')) return;
  const ext = (r.name.match(/\.[^.]+$/) || [''])[0];
  nm.outerHTML = `<div class="rnbox"><input class="in rnin" value="${esc(X.baseName(r.name))}" spellcheck="false"><span class="rnext">${esc(ext)}</span></div>`;
  const inp = $('.lb .rnin');
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const base = X.sanitizeDir(inp.value);
    if (!save || !base || base + ext === r.name) return renderLB();
    try {
      const oldPath = r.path, wasSel = L.sel.has(oldPath);
      const res = await moveRec(r, r.dirPath, base + ext);
      const dir = await X.getDir(F.root, r.dirPath);
      Object.assign(r, { dir, handle: await dir.getFileHandle(res.name), name: res.name, path: res.path, side: res.side });
      if (wasSel) { L.sel.delete(oldPath); L.sel.add(r.path); }
      toast(`이름을 바꿨어요 · ${res.name}`, 'ok', 1600);
      refreshGrid(true);
      LB.i = Math.max(0, L.list.indexOf(r));
    } catch (e) { toast('이름을 바꾸지 못했어요: ' + e.message, 'err'); }
    renderLB();
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
}
function toggleSelByPath(p) {
  if (L.sel.has(p)) L.sel.delete(p); else L.sel.add(p);
  const i = L.list.findIndex((r) => r.path === p);
  const t = $(`.tile[data-i="${i}"]`);
  if (t) t.classList.toggle('picked', L.sel.has(p));
  const g = $('#grid');
  if (g) g.classList.toggle('selecting', L.sel.size > 0 || !!L.pickMode);
  renderSelbar();
}
async function lbTrash(r) {
  try {
    const dest = r.dirPath ? `${TRASH}/${r.dirPath}` : TRASH;
    const res = await moveRec(r, dest);
    toast(`휴지통으로 옮겼어요 · ${r.name}`, 'ok', 1600);
    // 휴지통 쪽 기록으로 바꾸고 다음 사진으로
    L.sel.delete(r.path);
    try {
      const dir = await X.getDir(F.root, dest);
      Object.assign(r, { dir, handle: await dir.getFileHandle(res.name), name: res.name, path: res.path, dirPath: dest, side: res.side });
      if (!L.dirs.includes(dest)) L.dirs.push(dest);
    } catch (e) { L.files = L.files.filter((x) => x !== r); }
    const i = LB.i;
    L.list = computeList();
    refreshGrid(true);
    if (!L.list.length) return closeLB();
    LB.i = Math.min(i, L.list.length - 1);
    renderLB();
    renderDirs();
    renderSide();
  } catch (e) { toast('옮기지 못했어요: ' + e.message, 'err'); }
}

/* ---------- 온보딩 · 권한 ---------- */
function viewOnboard() {
  renderTop();
  const w = mount(`<div class="onboard">
    <div class="big">${icon('folderOpen')}</div>
    <h2>생성한 그림이 내 폴더로 바로 들어가요</h2>
    <p>생성할 때마다 이 폴더에 자동 저장돼요.</p>
    <button class="btn pri lg" id="connect">${icon('folder')} 폴더 연결하기</button>
    <div class="tip" style="margin-top:22px">권한 창에선 <b>방문할 때마다 허용</b>을 골라 주세요. ${tip('다운로드 폴더 안에 NovelAI 폴더를 만들어 연결하면, 권한이 잠깐 꺼져도 같은 곳에 저장돼요.')}</div>
    <div class="feats">
      <div class="feat"><div class="fi">${icon('download')}</div><b>자동 저장 ${tip('생성 즉시 날짜별 폴더로. 원본 PNG 또는 메타 제거본으로.')}</b></div>
      <div class="feat"><div class="fi">${icon('search')}</div><b>프롬프트로 찾기 ${tip('그림에 쓴 프롬프트를 읽어서 태그로 검색해요.')}</b></div>
      <div class="feat"><div class="fi">${icon('shield')}</div><b>메타 제거 변환 ${tip('여러 장을 골라 JPG · PNG · WebP 로 한 번에.')}</b></div>
    </div></div>`);
  $('#connect', w).addEventListener('click', connectFolder);
}
function viewRegrant() {
  renderTop();
  const w = mount(`<div class="onboard">
    <div class="big">${icon('lock')}</div>
    <h2>폴더 권한을 다시 허용해 주세요</h2>
    <p>브라우저를 다시 켜면 한 번 더 물어봐요. ${tip('허용 창에서 방문할 때마다 허용을 고르면 다음부턴 안 물어봐요.')}</p>
    <div class="row" style="justify-content:center">
      <button class="btn pri lg" id="grant">${icon('folder')} ${esc(F.root.name)} 허용하기</button>
      <button class="btn lg" id="other">다른 폴더 연결</button>
    </div></div>`);
  $('#grant', w).addEventListener('click', regrant);
  $('#other', w).addEventListener('click', connectFolder);
}

/* ------------------------------------------------------------------ *
 * 변환 화면
 * ------------------------------------------------------------------ */
const C = { items: [], busy: false, dest: null };
function addConvFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!/^image\//.test(f.type)) continue;
    C.items.push({ id: X.uid(), name: f.name || 'image.png', blob: f, url: URL.createObjectURL(f), status: 'wait' });
    n++;
  }
  if (n) toast(`${n}장 추가했어요`, 'ok', 1200);
  else toast('이미지 파일만 넣을 수 있어요', 'err');
  if (view === 'convert') viewConvert();
}
function viewConvert() {
  renderTop();
  const folderOk = !!F.root && F.perm === 'granted';
  if (!C.dest || (C.dest === 'folder' && !folderOk)) C.dest = folderOk ? 'folder' : 'zip';
  const o = X.convOpts(S);
  const total = C.items.reduce((a, it) => a + it.blob.size, 0);
  const w = mount(`<div class="two">
    <div class="col">
      <div class="drop" id="drop">${icon('upload')}<div class="t1">이미지를 끌어다 놓거나 클릭해서 고르기</div>
        <div class="t2">여러 장 한 번에 · <kbd>Ctrl</kbd>+<kbd>V</kbd> 붙여넣기</div>
        <input type="file" accept="image/*" multiple hidden id="file"></div>
      ${folderOk ? `<button class="btn" id="pickLib" ${C.busy ? 'disabled' : ''}>${icon('images')} 라이브러리에서 고르기</button>` : ''}
      ${C.items.length ? `<div class="row"><span class="cnt">${C.items.length}장 · ${fmtBytes(total)} ${tip('이름 칸을 눌러 저장할 파일 이름을 바꿀 수 있어요')}</span><span class="grow"></span>
          <button class="btn sm ghost" id="clr" ${C.busy ? 'disabled' : ''}>${icon('trash')} 목록 비우기</button></div>
        <div class="queue" id="queue">${C.items.map(qRow).join('')}</div>` : ''}
    </div>
    <div class="col">
      <div class="card"><h3>변환 설정 ${tip(`모든 처리는 이 컴퓨터 안에서만 이뤄져요`)}</h3><div id="co">${convOptsHTML(o)}</div></div>
      <div class="card"><h3>저장할 곳</h3>${destRadios(C.dest, folderOk)}</div>
      <button class="btn pri lg" id="run" ${C.items.length && !C.busy ? '' : 'disabled'}>${C.busy ? '<span class="spin"></span> 변환 중…' : `${icon('shield')} ${C.items.length ? C.items.length + '장 ' : ''}메타데이터 지우고 저장`}</button>
    </div></div>`);
  bindConvOpts($('#co', w), o, () => {
    savePatch(optsToSettings(o));
    C.items.forEach((it) => { const e = $(`.qi[data-id="${it.id}"] .ext`, w); if (e) e.textContent = '.' + X.EXT[X.outKind(o.format, X.blobKind(it.blob))]; });
  });
  const file = $('#file', w), drop = $('#drop', w);
  drop.addEventListener('click', (e) => { if (e.target !== file) file.click(); });
  file.addEventListener('change', () => { if (file.files.length) addConvFiles(file.files); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) addConvFiles(e.dataTransfer.files); });
  w.addEventListener('change', (e) => { if (e.target.name === 'dest') C.dest = e.target.value; });
  const clr = $('#clr', w);
  if (clr) clr.addEventListener('click', () => { C.items.forEach((it) => URL.revokeObjectURL(it.url)); C.items = []; viewConvert(); });
  const pick = $('#pickLib', w);
  if (pick) pick.addEventListener('click', openLibPicker);
  const q = $('#queue', w);
  if (q) q.addEventListener('input', (e) => {
    const it = e.target.dataset.nm && C.items.find((x) => x.id === e.target.dataset.nm);
    if (it) it.outBase = e.target.value;
  });
  if (q) q.addEventListener('click', (e) => {
    const ins = e.target.closest('[data-insp]');
    if (ins) { const it = C.items.find((x) => x.id === ins.dataset.insp); if (it) openInspect(it.blob, it.name); return; }
    const b = e.target.closest('[data-rm]');
    if (!b || C.busy) return;
    const it = C.items.find((x) => x.id === b.dataset.rm);
    if (it) URL.revokeObjectURL(it.url);
    C.items = C.items.filter((x) => x !== it);
    viewConvert();
  });
  $('#run', w).addEventListener('click', async () => {
    if (C.busy || !C.items.length) return;
    C.busy = true;
    viewConvert();
    const todo = C.items.map((it) => Object.assign(it, { getBlob: async () => it.blob, status: 'run' }));
    const res = await convertMany(todo, X.convOpts(S), C.dest, (d, t, it) => {
      const row = $(`.qi[data-id="${it.id}"]`);
      if (row) row.outerHTML = qRow(it);
    });
    C.busy = false;
    const pct = res.inB ? Math.round((1 - res.outB / res.inB) * 100) : 0;
    toast(`${res.ok}장 변환 완료 · ${fmtBytes(res.inB)} → ${fmtBytes(res.outB)}${pct > 0 ? ` (-${pct}%)` : ''}${res.fail ? ` · ${res.fail}장 실패` : ''}`, res.fail ? 'err' : 'ok', 4000);
    if (C.dest === 'folder') resetLibrary();
    if (view === 'convert') viewConvert();
  });
}
function qRow(it) {
  let st = fmtBytes(it.blob.size);
  if (it.status === 'run') st += ' · 대기 중';
  else if (it.status === 'done') {
    const pct = Math.round((1 - it.outSize / it.blob.size) * 100);
    st = `${fmtBytes(it.blob.size)} → <span class="ok">${fmtBytes(it.outSize)}</span> ${pct > 0 ? `(-${pct}%)` : `(+${-pct}%)`} · 메타 제거됨`;
  } else if (it.status === 'err') st = `<span class="err">실패: ${esc(it.err)}</span>`;
  const ext = '.' + X.EXT[X.outKind(S.convFormat, X.blobKind(it.blob))];
  const nameEl = it.status === 'wait'
    ? `<input data-nm="${it.id}" value="${esc(it.outBase != null ? it.outBase : X.baseName(it.name))}" spellcheck="false" title="저장할 이름 (원본: ${esc(it.name)})"><span class="ext">${ext}</span>`
    : esc((it.outBase || X.baseName(it.name)) + ext);
  return `<div class="qi" data-id="${it.id}"><img src="${it.url}" alt="" data-insp="${it.id}" title="생성 정보 보기" style="cursor:zoom-in"><div class="nm"><div class="a">${nameEl}</div><div class="b">${st}</div></div>
    ${it.status === 'done' ? `<span class="ib ok">${icon('check')}</span>` : `<button class="ib del" data-rm="${it.id}" title="빼기">${icon('x')}</button>`}</div>`;
}
// 아무 이미지나 생성 정보 보기 (NovelAI inspect 처럼)
async function openInspect(blob, name) {
  const m = await X.readImageMeta(blob).catch(() => null);
  const url = URL.createObjectURL(blob);
  modal({
    title: name || '생성 정보',
    body: `<div class="inspm"><img src="${url}" alt=""><div class="inspb">${metaBodyHTML(m)}</div></div>`,
    actions: [{ label: '닫기', act: 'close' }],
    onMount(md) {
      md.el.classList.add('wide');
      md.el.addEventListener('click', (ev) => metaBodyClick(ev, m || {}));
      const close = md.close;
      md.close = () => { URL.revokeObjectURL(url); close(); };
    },
    onAction() {},
  });
}
// 변환 화면 — 내 폴더 사진을 골라서 목록에 넣기
async function openLibPicker() {
  if (!L.loaded) {
    toast('폴더 읽는 중…', 'info', 1200);
    if (!L.loading) await loadLibrary();
    while (L.loading) await X.sleep(150);
    if (!L.loaded) return;
  }
  const P = { q: '', picked: new Set(), limit: 120 };
  const pool = () => {
    const terms = P.q.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
    return L.files.filter((r) => !inTrash(r) && terms.every((t) => `${r.path} ${(r.meta && r.meta.prompt) || ''}`.toLowerCase().includes(t))).sort((a, b) => b.mtime - a.mtime);
  };
  const draw = (m) => {
    const list = pool();
    const g = $('#pkg', m.el);
    g.innerHTML = list.slice(0, P.limit).map((r) => `<button class="pk${P.picked.has(r.path) ? ' on' : ''}" data-p="${esc(r.path)}" title="${esc(r.path)}"><img alt=""><span class="ck">${icon('check')}</span></button>`).join('')
      + (list.length > P.limit ? `<button class="btn sm ghost" data-more style="grid-column:1/-1">더 보기 (${list.length - P.limit})</button>` : '')
      || `<div class="empty" style="grid-column:1/-1">${icon('search')}없어요</div>`;
    const gen = (draw.gen = (draw.gen || 0) + 1);
    g.querySelectorAll('.pk').forEach((el) => {
      const r = L.files.find((x) => x.path === el.dataset.p);
      if (r) loadThumb(r).then((u) => {
        const im = el.querySelector('img');
        if (gen !== draw.gen || !u || !im) return;
        im.onload = () => im.classList.add('ld');
        im.src = u;
      });
    });
    $('#pkn', m.el).textContent = P.picked.size ? `${P.picked.size}장 고름` : '';
    const go = m.el.querySelector('[data-ma="add"]');
    if (go) go.disabled = !P.picked.size;
  };
  modal({
    title: '라이브러리에서 고르기',
    body: `<div class="row" style="margin-bottom:10px"><div class="search grow">${icon('search')}<input class="in" id="pkq" placeholder="프롬프트 · 폴더 · 파일 이름"></div><span class="cnt" id="pkn"></span></div>
      <div class="pkgrid" id="pkg"></div>`,
    actions: [{ label: '취소', act: 'close' }, { label: `${icon('plus')} 추가`, cls: 'pri', act: 'add' }],
    onMount(m) {
      m.el.classList.add('wide');
      draw(m);
      const qi = $('#pkq', m.el);
      qi.focus();
      qi.addEventListener('input', () => { P.q = qi.value; P.limit = 120; clearTimeout(qi.t); qi.t = setTimeout(() => draw(m), 140); });
      $('#pkg', m.el).addEventListener('click', (e) => {
        if (e.target.closest('[data-more]')) { P.limit += 120; return draw(m); }
        const b = e.target.closest('.pk');
        if (!b) return;
        const p = b.dataset.p;
        if (P.picked.has(p)) P.picked.delete(p); else P.picked.add(p);
        b.classList.toggle('on', P.picked.has(p));
        $('#pkn', m.el).textContent = P.picked.size ? `${P.picked.size}장 고름` : '';
        m.el.querySelector('[data-ma="add"]').disabled = !P.picked.size;
      });
    },
    async onAction(act, m) {
      if (act !== 'add') return;
      const recs = L.files.filter((r) => P.picked.has(r.path));
      let n = 0;
      for (const r of recs) {
        try {
          const f = await r.handle.getFile();
          C.items.push({ id: X.uid(), name: r.name, blob: f, url: URL.createObjectURL(f), status: 'wait', meta: r.meta, side: r.side });
          n++;
        } catch (e) { /* 옮겨진 파일 */ }
      }
      m.close();
      toast(`${n}장 추가했어요`, 'ok', 1200);
      if (view === 'convert') viewConvert();
    },
  });
}
document.addEventListener('paste', (e) => {
  if (view !== 'convert' || !e.clipboardData) return;
  const files = [...e.clipboardData.files].filter((f) => /^image\//.test(f.type));
  if (files.length) { e.preventDefault(); addConvFiles(files); }
});

/* ------------------------------------------------------------------ *
 * 번역기
 * ------------------------------------------------------------------ */
const T = { input: '', result: null, busy: false };
function viewTranslate() {
  renderTop();
  const w = mount(`<div class="two">
    <div class="card">
      <div class="lbl">한글 입력 </div>
      <textarea class="ta" id="tin" style="min-height:220px" placeholder="한글로 적어 보세요. 쉼표(,)로 나누면 태그별로 번역돼요.&#10;&#10;예) 1girl, 금발, 파란 눈, 1.2::미소::, 교복, 벚꽃 아래">${esc(T.input)}</textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn pri" id="tgo" ${T.busy ? 'disabled' : ''}>${T.busy ? '<span class="spin"></span>' : icon('languages')} 번역 <kbd>Ctrl+Enter</kbd></button>
        <label class="row" style="gap:8px;font-size:13px;color:var(--mut);font-weight:600;cursor:pointer">${sw('id="ttag"', S.tagMode)} 태그 모드</label>
        <span class="grow"></span><button class="ib" id="tclr" title="지우기">${icon('x')}</button>
      </div>
    </div>
    <div class="col" id="tout"></div></div>`);
  renderTrOut();
  const ta = $('#tin', w);
  ta.addEventListener('input', () => (T.input = ta.value));
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doTranslate(); } });
  $('#tgo', w).addEventListener('click', doTranslate);
  $('#ttag', w).addEventListener('change', (e) => savePatch({ tagMode: e.target.checked }));
  $('#tclr', w).addEventListener('click', () => { T.input = ''; T.result = null; viewTranslate(); $('#tin').focus(); });
  $('#tout', w).addEventListener('input', (e) => {
    const j = e.target.dataset.job;
    if (j != null && T.result) {
      T.result.jobs[+j].dst = e.target.value;
      X.rebuildOutput(T.result);
      $('#tres').value = T.result.output;
    }
    if (e.target.id === 'tres' && T.result) T.result.output = e.target.value;
  });
  $('#tout', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ta]');
    if (!b || !T.result) return;
    if (b.dataset.ta === 'copy') copyText(T.result.output);
    else if (b.dataset.ta === 'send') sendToNai(T.result.output);
    else if (b.dataset.ta === 'star') {
      const j = T.result.jobs[+b.dataset.i];
      if (!j || !j.dst.trim()) return;
      const { dict: cur = {} } = await chrome.storage.local.get('dict');
      if (cur[j.src] === j.dst.trim()) { delete cur[j.src]; j.kind = 'mt'; toast(`사전에서 뺐어요 · ${j.src}`, 'info'); }
      else { cur[j.src] = j.dst.trim(); j.kind = 'dict'; toast(`사전에 저장 · ${j.src} → ${j.dst.trim()}`, 'ok'); }
      dict = cur;
      await chrome.storage.local.set({ dict: cur });
      renderTrOut();
    }
  });
}
function renderTrOut() {
  const box = $('#tout');
  if (!box) return;
  const r = T.result;
  if (!r) {
    box.innerHTML = `<div class="card empty" style="padding:70px 20px">${icon('languages')}번역 결과가 여기에 나와요</div>`;
    return;
  }
  const kl = { dict: '사전', cache: '기억', mt: '번역기' };
  box.innerHTML = `
    <div class="card"><div class="lbl">${r.dir === 'en2ko' ? '한국어 풀이' : '결과 프롬프트'}<span class="grow"></span>${r.jobs.length ? `<span class="cnt">${r.jobs.length}개 조각</span>` : ''}</div>
      <textarea class="ta mono" id="tres" style="min-height:120px" spellcheck="false">${esc(r.output)}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-ta="copy">${icon('copy')} 복사</button>
        ${r.dir === 'ko2en' ? `<button class="btn pri sm" data-ta="send">${icon('plus')} NovelAI 칸에 추가 ${tip('열려 있는 NovelAI 탭으로 가서, 마지막으로 클릭한 프롬프트 칸 끝에 넣어요')}</button>` : ''}</div></div>
    ${r.jobs.length ? `<div class="card"><div class="lbl">조각별로 다듬기 ${tip('고치면 위 결과에 바로 반영돼요')}<span class="grow"></span></div><div class="chips">
      ${r.jobs.map((j, i) => `<div class="chip"><span class="src" title="${esc(j.src)}">${esc(j.src)}</span><span class="arr">${icon('arrow')}</span>
        <input data-job="${i}" value="${esc(j.dst)}" spellcheck="false"><span class="k ${j.kind}">${kl[j.kind] || ''}</span>
        <button class="ib ${dict[j.src] ? 'on' : ''}" data-ta="star" data-i="${i}" title="${dict[j.src] ? '사전에서 빼기' : '사전에 저장'}">${icon('star', !!dict[j.src])}</button></div>`).join('')}
    </div></div>` : ''}`;
}
// 번역 결과를 열려 있는 NovelAI 탭의 프롬프트 칸에 넣음 (그 탭으로 이동)
// 기록 고치기는 백그라운드에서 한 줄로 처리 (새 생성 기록과 겹쳐 덮이지 않게)
const histOp = (op) => chrome.runtime.sendMessage(Object.assign({ type: 'histOp' }, op)).catch((e) => ({ ok: false, error: e.message }));
async function sendToNai(text) {
  const matches = chrome.runtime.getManifest().content_scripts[0].matches;
  const tabs = (await chrome.tabs.query({ url: matches })).filter((t) => /\/image/.test(t.url || ''));
  if (!tabs.length) { toast('열려 있는 NovelAI 이미지 탭이 없어요', 'info'); return; }
  const tab = tabs.find((t) => t.active) || tabs[0];
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  await X.sleep(250);
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'insertPrompt', text, mode: 'append' });
  } catch (e) {
    toast('NovelAI 탭과 연결이 안 돼요. 그 탭을 새로고침해 주세요', 'err');
  }
}
async function doTranslate() {
  const text = T.input.trim();
  if (!text || T.busy) return;
  T.busy = true;
  viewTranslate();
  const res = await chrome.runtime.sendMessage({ type: 'translate', text }).catch((e) => ({ ok: false, error: e.message }));
  T.busy = false;
  if (res && res.ok) T.result = res.r;
  else toast('번역 실패: ' + ((res && res.error) || '알 수 없음'), 'err');
  if (view === 'translate') viewTranslate();
}

/* ------------------------------------------------------------------ *
 * 치환어 (%이름 — 앞 기호는 설정값)
 * ------------------------------------------------------------------ */
const SN = { q: '', sel: null, name: '', text: '', test: '' };
const TG = () => S.snipTrigger || '%';
function viewSnippets() {
  VIEWS.snippets.desc = `프롬프트에 ${TG()}이름 만 쓰면 생성할 때 저장한 내용으로 바뀌어요. 프롬프트 칸에서 ${TG()} 를 치면 목록이 떠요 — Enter 로 넣고 Shift+Enter 면 펼쳐서 넣어요. 칸에서 미리 펼쳐 보려면 Alt+E. 기록과 정보 파일엔 펼쳐진 프롬프트가 남아요.`;
  renderTop(`<div class="row" style="gap:14px">
      <div class="row" style="gap:8px"><span class="cnt">앞 기호</span><div class="seg" id="sntg">${X.SNIP_TRIGGERS.map((c) => `<button data-tg="${esc(c)}" class="${TG() === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div></div>
      <label class="row" style="gap:8px;font-size:13px;color:var(--mut);font-weight:600;cursor:pointer">${sw('id="snx"', S.snipExpand)} 생성할 때 펼치기</label></div>`);
  $('#snx').addEventListener('change', (e) => savePatch({ snipExpand: e.target.checked }));
  $('#sntg').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tg]');
    if (!b || b.dataset.tg === TG()) return;
    // 치환어 안에 적어 둔 다른 치환어(%화풍 → #화풍)도 같이 바꿈
    const old = TG(), nt = b.dataset.tg;
    const cur = (await chrome.storage.local.get('snippets')).snippets || {};
    let changed = false;
    for (const k of Object.keys(cur)) {
      cur[k] = String(cur[k]).replace(X.snipRegex(old), (all, n) => {
        let m = n;
        while (!(m in cur) && /[.\-]$/.test(m)) m = m.slice(0, -1);
        if (!(m in cur)) return all;
        changed = true;
        return nt + n;
      });
    }
    await savePatch({ snipTrigger: nt });
    if (changed) { snippets = cur; await chrome.storage.local.set({ snippets: cur }); }
    if (SN.sel != null) SN.text = snippets[SN.sel] || SN.text;
    toast(`이제 ${nt}이름 으로 써요 · 저장한 치환어는 그대로예요`, 'ok');
    viewSnippets();
  });
  const w = mount(`<div class="two">
    <div class="col">
      <div class="row"><div class="search grow">${icon('search')}<input class="in" id="snq" placeholder="치환어 검색" value="${esc(SN.q)}"></div>
        <button class="btn pri" id="snnew">${icon('plus')} 새 치환어</button></div>
      <div class="col" id="snlist" style="gap:8px"></div>
    </div>
    <div class="col">
      <div class="card" id="sned"></div>
      <div class="card"><h3>미리보기</h3>
        <textarea class="ta mono" id="sntest" style="min-height:80px" placeholder="예) ${esc(TG())}미오, smile, ${esc(TG())}배경_벚꽃">${esc(SN.test)}</textarea>
        <div class="tip mono" id="snout" style="margin-top:10px;white-space:pre-wrap;word-break:break-word"></div></div>
    </div></div>`);
  renderSnList();
  renderSnEditor();
  renderSnTest();
  $('#snq', w).addEventListener('input', (e) => { SN.q = e.target.value; renderSnList(); });
  $('#snnew', w).addEventListener('click', () => { SN.sel = null; SN.name = SN.text = ''; renderSnList(); renderSnEditor(); $('#snname').focus(); });
  $('#sntest', w).addEventListener('input', (e) => { SN.test = e.target.value; renderSnTest(); });
  $('#snlist', w).addEventListener('click', (e) => {
    const it = e.target.closest('[data-sn]');
    if (!it) return;
    if (e.target.closest('[data-copy]')) { copyText(TG() + it.dataset.sn); return; }
    SN.sel = it.dataset.sn;
    SN.name = SN.sel;
    SN.text = snippets[SN.sel] || '';
    renderSnList();
    renderSnEditor();
  });
}
function renderSnList() {
  const box = $('#snlist');
  if (!box) return;
  const q = SN.q.trim().toLowerCase();
  const list = Object.keys(snippets).filter((n) => !q || n.toLowerCase().includes(q) || String(snippets[n]).toLowerCase().includes(q)).sort();
  box.innerHTML = list.length
    ? list.map((n) => `<div class="hi" data-sn="${esc(n)}" style="cursor:pointer;${SN.sel === n ? 'border-color:var(--acc);box-shadow:2px 2px 0 var(--acc-line)' : ''}">
        <div class="hi-top"><span class="k gen" style="font-size:12px">${esc(TG() + n)}</span><span class="grow"></span><button class="ib" data-copy title="${esc(TG() + n)} 복사">${icon('copy')}</button></div>
        <div class="txt" style="-webkit-line-clamp:2">${esc(snippets[n])}</div></div>`).join('')
    : `<div class="empty">${icon('at')}${Object.keys(snippets).length ? '검색 결과가 없어요' : '아직 치환어가 없어요.<br>캐릭터 외형 · 화풍 · 자주 쓰는 네거티브를 짧은 이름으로 저장해 보세요.'}</div>`;
}
function renderSnEditor() {
  const box = $('#sned');
  if (!box) return;
  const editing = SN.sel != null;
  box.innerHTML = `<h3>${editing ? `${esc(TG() + SN.sel)} 고치기` : '새 치환어'} ${tip(`이름엔 한글 · 영문 · 숫자 · _ - . 를 쓸 수 있어요`)}</h3>
    <div class="row" style="flex-wrap:nowrap;margin-bottom:10px"><span style="color:var(--acc);font-weight:800;font-size:18px;padding:0 2px 0 4px">${esc(TG())}</span>
      <input class="in" id="snname" placeholder="이름 (예: 미오)" value="${esc(SN.name)}"></div>
    <textarea class="ta mono" id="sntext" style="min-height:160px" placeholder="펼쳐질 내용&#10;예) 1girl, silver hair, long hair, red eyes, gothic dress, ${esc(TG())}화풍_수채화">${esc(SN.text)}</textarea>
    <div class="row" style="margin-top:12px"><button class="btn pri" id="snsave">${icon('check')} 저장</button>
      ${editing ? `<button class="btn danger" id="sndel">${icon('trash')} 삭제</button>` : ''}</div>`;
  $('#snname').addEventListener('input', (e) => (SN.name = e.target.value));
  $('#sntext').addEventListener('input', (e) => (SN.text = e.target.value));
  $('#snsave').addEventListener('click', async () => {
    const name = X.cleanSnipName(SN.name);
    if (!name || !SN.text.trim()) { toast('이름과 내용을 둘 다 적어 주세요', 'info'); return; }
    const cur = (await chrome.storage.local.get('snippets')).snippets || {};
    if (name !== SN.sel && cur[name] != null && !await uiConfirm(`${TG()}${name} 이(가) 이미 있어요. 덮어쓸까요?`)) return;
    if (SN.sel != null && SN.sel !== name) delete cur[SN.sel];
    cur[name] = SN.text.trim();
    snippets = cur;
    await chrome.storage.local.set({ snippets: cur });
    SN.sel = name;
    SN.name = name;
    toast(`${TG()}${name} 저장했어요`, 'ok');
    renderSnList();
    renderSnEditor();
    renderSnTest();
  });
  const del = $('#sndel');
  if (del) del.addEventListener('click', async () => {
    if (!await uiConfirm(`${TG()}${SN.sel} 을(를) 지울까요?`)) return;
    const cur = (await chrome.storage.local.get('snippets')).snippets || {};
    delete cur[SN.sel];
    snippets = cur;
    await chrome.storage.local.set({ snippets: cur });
    SN.sel = null;
    SN.name = SN.text = '';
    renderSnList();
    renderSnEditor();
    renderSnTest();
  });
}
function renderSnTest() {
  const box = $('#snout');
  if (!box) return;
  if (!SN.test.trim()) { box.textContent = '여기에 펼쳐진 결과가 나와요'; return; }
  const used = new Set();
  const out = X.expandSnippets(SN.test, snippets, used, TG());
  box.innerHTML = esc(out) + (used.size ? `<div style="margin-top:8px;font-family:inherit;color:var(--ok)">${[...used].map((n) => esc(TG() + n)).join(' ')} 펼침</div>` : '<div style="margin-top:8px;color:var(--dim)">펼칠 치환어가 없어요</div>');
}

/* ------------------------------------------------------------------ *
 * 기록
 * ------------------------------------------------------------------ */
const H = { q: '', filter: 'all', limit: 60 };
function viewHistory() {
  renderTop(hist.length ? `<button class="btn sm danger" id="hclear">${icon('trash')} 즐겨찾기 빼고 비우기</button>` : '');
  const hc = $('#hclear');
  if (hc) hc.addEventListener('click', async () => {
    if (!await uiConfirm('즐겨찾기를 제외한 기록을 모두 지울까요?')) return;
    hist = hist.filter((h) => h.fav);
    await histOp({ op: 'clearKeepFav' });
    viewHistory();
  });
  const seg = [['all', '전체'], ['gen', '생성'], ['tr', '번역'], ['fav', '즐겨찾기']];
  const w = mount(`
    <div class="row" style="margin-bottom:14px">
      <div class="search grow" style="max-width:520px">${icon('search')}<input class="in" id="hq" placeholder="프롬프트 · 번역 검색" value="${esc(H.q)}"></div>
      <div class="seg" id="hseg">${seg.map(([k, l]) => `<button data-f="${k}" class="${H.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="cnt" id="hc"></span>
    </div>
    <div id="hlist"></div>`);
  renderHistList();
  $('#hq', w).addEventListener('input', (e) => { H.q = e.target.value; H.limit = 60; renderHistList(); });
  $('#hseg', w).addEventListener('click', (e) => {
    const f = e.target.closest('[data-f]');
    if (!f) return;
    H.filter = f.dataset.f;
    w.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === f));
    renderHistList();
  });
  $('#hlist', w).addEventListener('click', async (e) => {
    const t = e.target.closest('.txt');
    if (t && !e.target.closest('[data-h]')) { t.classList.toggle('open'); return; }
    const b = e.target.closest('[data-h]');
    if (!b) return;
    if (b.dataset.h === 'more') { H.limit += 60; renderHistList(); return; }
    const h = hist.find((x) => x.id === b.closest('[data-id]').dataset.id);
    if (!h) return;
    const a = b.dataset.h;
    if (a === 'fav') { h.fav = !h.fav; await histOp({ op: 'fav', id: h.id, fav: h.fav }); }
    else if (a === 'del') { hist = hist.filter((x) => x !== h); await histOp({ op: 'del', id: h.id }); }
    else if (a === 'copy') copyText(h.type === 'gen' ? h.prompt : h.dst);
    else if (a === 'neg') copyText(h.neg || '');
    else if (a === 'sec') {
      const k = b.dataset.sec;
      copyText(k === 'base' ? h.prompt : k === 'neg' ? h.neg || '' : (h.chars || [])[+k.slice(1)] || '');
    }
    else if (a === 'all') {
      const parts = [h.prompt];
      (h.chars || []).forEach((c, i) => parts.push(`[캐릭터 ${i + 1}] ${c}`));
      if (h.neg) parts.push(`[네거티브] ${h.neg}`);
      if (h.seed != null) parts.push(`[시드] ${h.seed}`);
      copyText(parts.join('\n\n'));
    } else if (a === 'search') { L.q = (h.prompt || '').split(',').slice(0, 3).join(','); go('library'); }
    else if (a === 'retr') { T.input = h.src; T.result = null; go('translate'); }
  });
}
function renderHistList() {
  const box = $('#hlist');
  if (!box) return;
  const q = H.q.trim().toLowerCase();
  const list = hist.filter((h) => {
    if (H.filter === 'gen' && h.type !== 'gen') return false;
    if (H.filter === 'tr' && h.type !== 'tr') return false;
    if (H.filter === 'fav' && !h.fav) return false;
    return !q || [h.prompt, h.neg, h.src, h.dst, (h.chars || []).join(' ')].some((s) => s && String(s).toLowerCase().includes(q));
  });
  $('#hc').textContent = `${list.length}개`;
  if (!list.length) {
    box.innerHTML = `<div class="empty">${icon('history')}${hist.length ? '검색 결과가 없어요' : '아직 기록이 없어요.<br>NovelAI 에서 생성하거나 번역하면 자동으로 쌓여요.'}</div>`;
    return;
  }
  box.innerHTML = `<div class="hl">${list.slice(0, H.limit).map((h) => {
    const meta = h.type === 'gen' ? [h.w && h.h ? `${h.w}×${h.h}` : '', h.seed != null ? `seed ${h.seed}` : '', h.count > 1 ? `${h.count}번 생성` : '', (h.snips || []).map((n) => TG() + n).join(' ')].filter(Boolean).join(' · ') : '';
    const sec = (key, label, text, cls) => `<div class="sect ${cls}"><div class="sh"><span>${label}</span><button class="ib" data-h="sec" data-sec="${key}" title="${label} 복사">${icon('copy')}</button></div><div class="txt${cls === 'base' ? '' : ' sm'}">${esc(text)}</div></div>`;
    const body = h.type === 'gen'
      ? sec('base', '베이스', h.prompt, 'base') + (h.chars || []).map((c, i) => sec('c' + i, `캐릭터 ${i + 1}`, c, 'char')).join('') + (h.neg ? sec('neg', '네거티브', h.neg, 'neg') : '')
      : `<div class="txt sm" style="margin:0 0 5px">${esc(h.src)}</div><div class="txt">${esc(h.dst)}</div>`;
    return `<div class="hi ${h.fav ? 'fav' : ''}" data-id="${h.id}">
      <div class="hi-top"><span class="k ${h.type}">${h.type === 'gen' ? '생성' : '번역'}</span><span class="time">${fmtTime(h.t)}</span><span class="meta grow">${esc(meta)}</span>
        <button class="ib ${h.fav ? 'on' : ''}" data-h="fav" title="즐겨찾기">${icon('star', h.fav)}</button><button class="ib del" data-h="del" title="삭제">${icon('trash')}</button></div>
      ${body}
      <div class="hi-act">${h.type === 'gen' ? '' : `<button class="btn sm" data-h="copy">${icon('copy')} 복사</button>`}
        ${h.type === 'gen' ? `<button class="btn sm" data-h="all">${icon('copy')} 전체 복사</button>
          ${F.root ? `<button class="btn sm" data-h="search">${icon('images')} 이 프롬프트 그림 찾기</button>` : ''}`
        : `<button class="btn sm" data-h="retr">${icon('languages')} 다시 번역</button>`}</div></div>`;
  }).join('')}</div>${list.length > H.limit ? `<div class="row" style="justify-content:center;margin-top:16px"><button class="btn" data-h="more">더 보기 (${list.length - H.limit})</button></div>` : ''}`;
}

/* ------------------------------------------------------------------ *
 * 사전
 * ------------------------------------------------------------------ */
const D = { q: '' };
function viewDict() {
  renderTop();
  const w = mount(`<div class="two">
    <div class="col">
      <div class="card"><h3>단어 추가 ${tip(`번역할 때 사전 → 기억 → 번역기 순서로 찾아요`)}</h3>
        <div class="row" style="flex-wrap:nowrap"><input class="in" id="dko" placeholder="한글 (예: 고양이귀)"><input class="in" id="den" placeholder="태그 (예: cat ears)">
          <button class="btn pri" id="dadd">${icon('plus')} 추가</button></div></div>
      <div class="search">${icon('search')}<input class="in" id="dq" placeholder="사전 검색" value="${esc(D.q)}"></div>
      <div class="chips" id="dlist"></div>
    </div>
    <div class="col">
      <div class="card"><h3>한 번에 여러 개 넣기 ${tip(`한 줄에 하나씩 한글 = 태그 형식으로 적어 주세요`)}</h3>
        <textarea class="ta mono" id="dbulk" placeholder="금발 = blonde hair&#10;고양이귀 = cat ears&#10;교복 = school uniform"></textarea>
        <div class="row" style="margin-top:10px"><button class="btn" id="dbulkgo">${icon('upload')} 모두 추가</button></div></div>
      <div class="card"><h3>번역 기억 ${tip(`번역기로 한 번 번역한 단어는 기억해 뒀다가 바로 꺼내 써요`)}</h3>
        <div class="row"><span class="cnt">지금 <b style="color:var(--fg)">${trCacheN.toLocaleString()}</b>개 기억 중</span><span class="grow"></span><button class="btn sm" id="dcache">${icon('trash')} 기억 비우기</button></div></div>
    </div></div>`);
  renderDictList();
  const add = async (pairs) => {
    const { dict: cur = {} } = await chrome.storage.local.get('dict');
    pairs.forEach(([k, v]) => (cur[k] = v));
    dict = cur;
    await chrome.storage.local.set({ dict: cur });
    renderDictList();
  };
  const addOne = async () => {
    const ko = $('#dko').value.trim(), en = $('#den').value.trim();
    if (!ko || !en) { toast('한글과 태그를 둘 다 적어 주세요', 'info'); return; }
    await add([[ko, en]]);
    $('#dko').value = $('#den').value = '';
    $('#dko').focus();
    toast(`사전에 추가 · ${ko} → ${en}`, 'ok');
  };
  $('#dadd', w).addEventListener('click', addOne);
  [$('#dko', w), $('#den', w)].forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); addOne(); }
  }));
  $('#dq', w).addEventListener('input', (e) => { D.q = e.target.value; renderDictList(); });
  $('#dbulkgo', w).addEventListener('click', async () => {
    const pairs = $('#dbulk').value.split('\n').map((l) => l.split(/\s*(?:=|\t|→|->)\s*/)).filter((p) => p.length >= 2 && p[0].trim() && p[1].trim()).map((p) => [p[0].trim(), p.slice(1).join(' ').trim()]);
    if (!pairs.length) { toast('"한글 = 태그" 형식의 줄을 못 찾았어요', 'info'); return; }
    await add(pairs);
    $('#dbulk').value = '';
    toast(`${pairs.length}개를 사전에 넣었어요`, 'ok');
  });
  $('#dcache', w).addEventListener('click', async () => {
    if (!await uiConfirm('번역 기억을 비울까요? 사전은 그대로 남아요.')) return;
    await chrome.storage.local.set({ trCache: {} });
    trCacheN = 0;
    viewDict();
  });
  $('#dlist', w).addEventListener('change', async (e) => {
    const k = e.target.dataset.edit;
    if (k == null || !e.target.value.trim()) return;
    await add([[k, e.target.value.trim()]]);
    toast('수정했어요', 'ok', 1000);
  });
  $('#dlist', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const { dict: cur = {} } = await chrome.storage.local.get('dict');
    delete cur[b.dataset.del];
    dict = cur;
    await chrome.storage.local.set({ dict: cur });
    renderDictList();
  });
}
function renderDictList() {
  const box = $('#dlist');
  if (!box) return;
  const q = D.q.trim().toLowerCase();
  const entries = Object.entries(dict).filter(([k, v]) => !q || k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q)).reverse();
  box.innerHTML = entries.length
    ? entries.map(([k, v]) => `<div class="chip"><span class="src" title="${esc(k)}">${esc(k)}</span><span class="arr">${icon('arrow')}</span>
        <input data-edit="${esc(k)}" value="${esc(v)}" spellcheck="false"><button class="ib del" data-del="${esc(k)}" title="삭제">${icon('trash')}</button></div>`).join('')
    : `<div class="empty" style="padding:40px 10px">${icon('book')}${Object.keys(dict).length ? '검색 결과가 없어요' : '사전이 비어 있어요'}</div>`;
}

/* ------------------------------------------------------------------ *
 * 설정
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * 노션 꾸미기 — 고른 그림 · 캐릭터 도감 · 청크 모음 (자동으로 올리지 않음)
 * ------------------------------------------------------------------ */
async function notionConnect(token, page) {
  // 권한 물어보기는 버튼을 누른 바로 그때만 할 수 있어서 맨 먼저
  const ok = await chrome.permissions.request({ origins: [N.NOTION_ORIGIN] }).catch(() => false);
  if (!ok) { toast('노션에 접속하는 걸 허용해야 연결할 수 있어요', 'info', 3500); return; }
  NT.busy = true; NT.msg = ''; viewNotion();
  try {
    const r = await N.connectNotion({ token, page });
    NT.cfg = r.n; NT.token = ''; NT.page = ''; NT.needPage = false;
    toast(r.made ? '노션에 NAI Folio 노트를 만들었어요' : '전에 만든 노트에 이어서 연결했어요', 'ok', 4000);
  } catch (e) { NT.msg = e.message; NT.needPage = e.code === 'needpage' || e.code === 'nopage' || NT.needPage; }
  NT.busy = false;
  if (view === 'notion') viewNotion();
}
// 청크 칩 ⟦이름⟧ 을 실제 내용으로 펼침 (복사해서 바로 쓸 수 있게)
function chunkExpander(snap) {
  const map = new Map((snap || []).filter((x) => !x.isCategory && x.label).map((x) => [x.label, x.expansion || '']));
  const go = (t, d) => String(t || '').replace(/⟦([^⟦⟧]+)⟧/g, (a, l) => (map.has(l) && d < 5 ? go(map.get(l), d + 1) : l));
  return (t) => go(t, 0).trim();
}
async function notionChars() {
  const { charLib, chunkSnap } = await chrome.storage.local.get(['charLib', 'chunkSnap']);
  const open = chunkExpander(chunkSnap), lib = charLib || {};
  const chars = (lib.chars || []).map((c) => ({ id: c.id, folder: c.folder || '', name: c.name || '이름 없음', gender: c.gender, color: c.color, src: open(c.src != null ? c.src : c.text), uc: open(c.ucSrc != null ? c.ucSrc : c.ucText) })).filter((c) => c.src || c.uc);
  const folders = (lib.folders || []).map((f) => ({ id: f.id, name: f.name, color: f.color }));
  const ids = new Set(folders.map((f) => f.id));
  const loose = { id: '', name: folders.length ? '폴더 없음' : '내 캐릭터', color: lib.unColor };
  return { chars, folders: [...folders, loose].map((f) => ({ ...f, chars: chars.filter((c) => (ids.has(c.folder) ? c.folder : '') === f.id) })).filter((f) => f.chars.length) };
}
async function notionChunks() {
  const { chunkSnap = [], chunkSubs } = await chrome.storage.local.get(['chunkSnap', 'chunkSubs']);
  const open = chunkExpander(chunkSnap), items = chunkSnap.filter((x) => !x.isCategory), subs = (chunkSubs && chunkSubs.subs) || [], at = (chunkSubs && chunkSubs.at) || {};
  const conv = (x) => ({ label: x.label, text: open(x.expansion), color: x.color });
  const cats = chunkSnap.filter((x) => x.isCategory).map((c) => {
    const ord = new Map((c.childOrder || []).map((id, i) => [id, i]));
    const own = items.filter((x) => x.cat === c.id).sort((a, b) => (ord.has(a.id) ? ord.get(a.id) : 1e6) - (ord.has(b.id) ? ord.get(b.id) : 1e6));
    const subOf = (x) => { const s = subs.find((y) => y.id === at[x.id] && y.cat === c.id); return s ? s.id : ''; };
    const tree = (parent, d) => subs.filter((y) => y.cat === c.id && (y.parent || '') === parent && d < 8).map((y) => ({ id: y.id, name: y.name, items: own.filter((x) => subOf(x) === y.id).map(conv), subs: tree(y.id, d + 1) }));
    return { id: c.id, name: c.label, color: c.color, n: own.length, items: own.filter((x) => !subOf(x)).map(conv), subs: tree('', 0) };
  });
  const ids = new Set(cats.map((c) => c.id)), rest = items.filter((x) => !ids.has(x.cat));
  if (rest.length) cats.push({ id: '_', name: '분류 없음', color: '', n: rest.length, items: rest.map(conv), subs: [] });
  return cats.filter((c) => c.n);
}
const notionCan = () => {
  if (NT.run) { toast('지금 하는 일이 끝나면 다시 눌러 주세요', 'info'); return false; }
  if (N.notionReady(NT.cfg)) return true;
  go('notion'); toast('먼저 노션을 연결해 주세요', 'info');
  return false;
};
// 하는 동안 진행 표시 · 멈추기 · 결과 알림
async function notionJob(what, total, fn, done) {
  NT.man = null;
  Object.assign(NT, { run: true, stop: false, done: 0, total, what, err: '' });
  go('notion');
  try {
    const r = await fn({ onProgress: () => { NT.done++; notionProg(); }, stopped: () => NT.stop });
    const [msg, bad] = done(r);
    NT.err = bad || '';
    toast(msg, bad ? 'err' : 'ok', 5000);
  } catch (e) {
    console.warn('[NAI Folio] 노션', e.message);
    NT.err = e.message;
    toast('노션: ' + e.message, 'err', 6000);
  }
  NT.run = false;
  NT.cfg = await N.getNotion();
  renderSide();
  if (view === 'notion') viewNotion();
}
function notionProg() {
  const b = $('#ntProg');
  if (b) { b.querySelector('i').style.width = Math.min(100, (NT.done / NT.total) * 100) + '%'; $('#ntCnt').textContent = `${NT.done} / ${NT.total}`; }
  const el = $('[data-n="notion"]');
  if (el) el.textContent = NT.run ? `${NT.done}/${NT.total}` : '';
}
// 고른 그림 → 메뉴(갤러리)의 카드
async function notionPics(recs) {
  if (!notionCan() || !recs.length) return;
  if (recs.some((r) => r.meta === undefined)) { toast('그림 정보를 읽는 중이에요…', 'info', 1500); for (const r of recs) await metaOf(r).catch(() => null); }
  const risk = recs.filter((r) => N.risky(r.meta));
  const notes = (NT.cfg.notes || []).filter((x) => x.ds);
  const dirs = [...new Set(recs.map((r) => r.dirPath.split('/').filter((p) => p && !/^\d{4}([-._]?\d{1,2}){0,2}$|^\d{1,2}$/.test(p)).join(' · ')))];
  const def = (dirs.length === 1 && dirs[0]) || `메뉴 ${notes.length + 1}`;
  const cards = N.groupPics(recs).length, to = notes.some((x) => x.id === NT.toMenu) ? NT.toMenu : '';
  NT.toMenu = '';
  let ico = N.MENU_ICONS[notes.length % N.MENU_ICONS.length];
  const opts = Object.assign({}, N.PIC_OPTS, NT.cfg.picOpts);
  // 그림체 나누기 — 청크 이름을 쓰고, 눌러서 고친 경계는 같은 그림체로 시작하는 다른 그림에도 · 다음에도 씀
  const { chunkSnap = [] } = await chrome.storage.local.get('chunkSnap');
  const open = chunkExpander(chunkSnap), chunks = chunkSnap.filter((x) => !x.isCategory && x.expansion).map((x) => ({ label: x.label, text: open(x.expansion) }));
  const cuts = new Map(), known = (NT.cfg.styles || []).slice();
  const cutOf = (p) => ({ chunks, known, cut: cuts.has(p) ? cuts.get(p) : null });
  const prompts = [...new Set(recs.map((r) => r.meta && r.meta.prompt).filter(Boolean))];
  let pi = 0;
  const seg = (k, list) => `<div class="seg" data-o="${k}">${list.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(opts[k]) === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const row = (a, b, c) => `<div class="opt"><div class="t"><div class="a">${a}</div>${b ? `<div class="b">${b}</div>` : ''}</div>${c}</div>`;
  modal({
    title: `그림 ${recs.length}장을 노션에`,
    body: `${notes.length ? `<div style="max-height:220px;overflow:auto;margin-bottom:4px">${notes.map((x) => `<label class="radio"><input type="radio" name="nt" value="${esc(x.id)}" ${x.id === to ? 'checked' : ''}><div><div class="rt">${esc(x.icon || '')} ${esc(x.name)}</div><div class="rd">이 메뉴에 이어서</div></div></label>`).join('')}</div>` : ''}
      <label class="radio"><input type="radio" name="nt" value="" ${to ? '' : 'checked'}><div class="grow"><div class="rt">새 메뉴</div><input class="in" id="ntName" value="${esc(def)}" maxlength="80" style="margin-top:6px">
        <div class="ntico">${N.MENU_ICONS.map((x) => `<button type="button" data-i="${x}" class="${x === ico ? 'on' : ''}">${x}</button>`).join('')}</div></div></label>
      <p class="cnt" style="margin:8px 0 0">카드 ${cards}장이 돼요${cards < recs.length ? ' (프롬프트가 같은 그림은 한 카드로)' : ''}. 노션은 노골적인 성적 · 폭력 그림을 올리는 걸 금지해요.</p>
      <div class="ntopts">
        ${row('그림체 (작태조합 · 퀄리티)', '', seg('style', [['split', '따로 칸으로'], ['drop', '빼기'], ['keep', '안 나누기']]))}
        ${row('네거티브', '', seg('neg', [['fold', '접어서 넣기'], ['drop', '빼기']]))}
        ${row('캐릭터 프롬프트', '', seg('chars', [['true', '넣기'], ['false', '빼기']]))}
        ${row('시드 · 스텝 같은 생성 정보', '', seg('info', [['true', '넣기'], ['false', '빼기']]))}
        <div class="cnt" id="ntHide" hidden>빼기를 고르면 그림 파일 안에 숨어 있는 프롬프트와 파일 이름도 같이 지워서 올려요.</div>
        ${prompts.length ? '<div id="ntSplit"></div>' : ''}
      </div>
      ${risk.length ? `<label class="ntrisk"><input type="checkbox" id="ntRisk" checked><span>프롬프트에 노골적인 낱말이 있는 <b>${risk.length}장</b>은 빼고 올리기</span></label>` : ''}`,
    actions: [{ label: '취소', act: 'close' }, { label: `${icon('upload')} 올리기`, cls: 'pri', act: 'go' }],
    onMount(m) {
      m.el.classList.add('wide');
      const pickNew = () => { $('input[name="nt"][value=""]', m.el).checked = true; };
      const box = $('#ntSplit', m.el);
      const draw = () => {
        $('#ntHide', m.el).hidden = !N.hides(opts);
        if (!box) return;
        box.hidden = opts.style === 'keep';
        const p = prompts[pi], s = splitPrompt(p, cutOf(p));
        const y = box.querySelector('.ntsp') ? box.querySelector('.ntsp').scrollTop : 0;
        box.innerHTML = `<div class="row" style="margin:10px 0 6px"><span class="cnt">색칠된 곳이 그림체예요${s.name && opts.style !== 'drop' ? ` (${esc(s.name)})` : ''}. 틀리면 그림체의 <b>마지막 낱말</b>을 눌러 고치세요</span><span class="grow"></span>
            ${cuts.has(p) ? '<button type="button" class="btn sm ghost" data-sp="auto">자동으로</button>' : ''}<button type="button" class="btn sm ghost" data-sp="none">그림체 없음</button>
            ${prompts.length > 1 ? `<button type="button" class="ib" data-sp="-1" title="이전">${icon('left')}</button><span class="cnt">${pi + 1} / ${prompts.length}</span><button type="button" class="ib" data-sp="1" title="다음">${icon('right')}</button>` : ''}</div>
          <div class="ntsp ${opts.style === 'drop' ? 'drop' : ''}">${s.units.map((u, i) => `<span data-u="${i}" class="${s.mark[i] ? 'st' : ''}">${esc(u)}</span>`).join('')}</div>`;
        box.querySelector('.ntsp').scrollTop = y;
      };
      const setCut = (c) => {
        const p = prompts[pi];
        cuts.set(p, c);
        // 같은 그림체로 시작하는 다른 프롬프트도 같이
        const st = squash(splitPrompt(p, { cut: c }).units.slice(0, c).join(''));
        if (st.length > 20) { const i = known.indexOf(st); if (i >= 0) known.splice(i, 1); known.unshift(st); known.length = Math.min(known.length, 30); }
        draw();
      };
      m.el.addEventListener('click', (e) => {
        const o = e.target.closest('[data-o] [data-v]'), u = e.target.closest('[data-u]'), b = e.target.closest('[data-sp]');
        if (o) { const k = o.closest('[data-o]').dataset.o, v = o.dataset.v; opts[k] = v === 'true' ? true : v === 'false' ? false : v; o.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === o)); draw(); }
        else if (u) setCut(+u.dataset.u + 1);
        else if (b) { const a = b.dataset.sp; if (a === 'auto') { cuts.delete(prompts[pi]); draw(); } else if (a === 'none') { cuts.set(prompts[pi], 0); draw(); } else { pi = (pi + +a + prompts.length) % prompts.length; draw(); } }
      });
      draw();
      $('#ntName', m.el).addEventListener('focus', pickNew);
      $('.ntico', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (!b) return; e.preventDefault(); ico = b.dataset.i; pickNew(); m.el.querySelectorAll('.ntico button').forEach((x) => x.classList.toggle('on', x === b)); });
    },
    async onAction(act, m) {
      const id = $('input[name="nt"]:checked', m.el).value, name = $('#ntName', m.el).value.trim();
      if (!id && !name) { toast('메뉴 이름을 적어 주세요', 'info'); return; }
      const no = $('#ntRisk', m.el), use = no && no.checked ? recs.filter((r) => !risk.includes(r)) : recs;
      if (!use.length) { toast('올릴 그림이 남지 않았어요', 'info'); return; }
      m.close();
      exitPick();
      await N.patchNotion({ picOpts: opts, styles: known });
      const { chars } = await notionChars();
      const list = use.slice().sort((a, b) => a.mtime - b.mtime);
      await notionJob('메뉴', list.length, (o) => N.addPictures({ note: id ? { id } : { name, icon: ico }, chars, opts, cutOf, recs: list.map((r) => ({ path: r.path, name: r.name, meta: r.meta, file: () => r.handle.getFile() })), ...o }), (r) => [`노션: ${[r.ok && `${r.ok}장을 카드 ${r.cards}장으로 올림`, r.dup && `${r.dup}장은 이미 있음`, r.fail && `${r.fail}장 실패`].filter(Boolean).join(' · ') || '올린 그림이 없어요'}`, r.fail ? r.why : r.tabs && r.tabs.length ? `그림은 다 올라갔는데 탭 ${r.tabs.join(', ')} 은 못 만들었어요. 노션에서 직접 더할 수 있어요` : '']);
    },
  });
}
// 캐릭터마다 어울리는 최근 그림 찾기 (그 캐릭터만 나온 그림 먼저)
async function portraits(chars) {
  const out = new Map();
  if (!F.root || F.perm !== 'granted') return out;
  if (!L.loaded) await loadLibrary();
  const who = N.charMatcher(chars), two = new Map();
  for (const r of L.files.filter((x) => !inTrash(x)).sort((a, b) => b.mtime - a.mtime).slice(0, 1500)) {
    if (out.size >= chars.length) break;
    const m = await metaOf(r).catch(() => null), cs = (m && m.chars) || [];
    cs.forEach((t) => { const c = who(t); if (c) { const to = cs.length === 1 ? out : two; if (!to.has(c.id)) to.set(c.id, r); } });
  }
  two.forEach((r, k) => { if (!out.has(k)) out.set(k, r); });
  return out;
}
async function notionBook() {
  if (!notionCan()) return;
  const { folders, chars } = await notionChars();
  if (!chars.length) { toast('캐릭터 목록이 비어 있어요. NovelAI 페이지의 캐릭터 탭에서 먼저 만들어 주세요', 'info', 4000); return; }
  const pick = NT.cfg.bookPick || {};
  const on = (c) => !(pick.off || []).includes(c.id), pics = new Set(pick.pics || []);
  const m = modal({
    title: '캐릭터 도감에 넣을 캐릭터',
    body: `<div class="row" style="margin-bottom:8px"><button class="btn sm" data-b="all">모두 고르기</button><button class="btn sm" data-b="none">모두 빼기</button><span class="grow"></span><button class="btn sm" data-b="pics" disabled>대표 그림 찾는 중…</button></div>
      <div class="ntpick">${folders.map((f) => `<div class="nf"><b>${esc(f.name)}</b>${f.chars.map((c) => `<label><input type="checkbox" data-c="${esc(c.id)}" ${on(c) ? 'checked' : ''}><span class="nm">${esc(c.name)}</span><button type="button" class="pic" data-p="${esc(c.id)}" hidden title="누르면 대표 그림을 넣거나 빼요"></button></label>`).join('')}</div>`).join('')}</div>
      <label class="row" style="margin:10px 0 0;font-size:13.5px;cursor:pointer"><input type="checkbox" id="ntBookNeg" ${pick.noNeg ? '' : 'checked'}> 네거티브도 넣기</label>
      <p class="cnt" style="margin:8px 0 0">그림은 자동으로 고른 거라 눌러서 켠 것만 올라가요.</p>`,
    actions: [{ label: '취소', act: 'close' }, { label: `${icon('upload')} ${NT.cfg.book ? '새로 고치기' : '도감 만들기'}`, cls: 'pri', act: 'go' }],
    async onAction(act, md) {
      const sel = new Set([...md.el.querySelectorAll('[data-c]:checked')].map((x) => x.dataset.c));
      if (!sel.size) { toast('넣을 캐릭터를 골라 주세요', 'info'); return; }
      const noNeg = !$('#ntBookNeg', md.el).checked;
      md.close();
      const use = found || new Map();
      await N.patchNotion({ bookPick: { off: chars.filter((c) => !sel.has(c.id)).map((c) => c.id), pics: [...pics], noNeg } });
      const list = folders.map((f) => ({ ...f, chars: f.chars.filter((c) => sel.has(c.id)).map((c) => { const r = pics.has(c.id) && use.get(c.id); return { ...c, uc: noNeg ? '' : c.uc, clean: noNeg, pic: r ? { key: N.recKey(r), name: r.name, file: () => r.handle.getFile() } : null }; }) })).filter((f) => f.chars.length);
      await notionJob('캐릭터 도감', list.reduce((a, f) => a + 1 + f.chars.length, 0), (o) => N.syncCharacters(list, { ...o, pretty: NT.cfg.pretty }), (r) => [`노션 도감: ${r.made ? `${r.made}칸 새로 씀` : '바뀐 게 없어요'}${r.gone ? ` · ${r.gone}칸 뺌` : ''}`]);
    },
  });
  let found = null;
  const draw = (id) => { const b = m.el.querySelector(`[data-p="${CSS.escape(id)}"]`); if (b) b.classList.toggle('on', pics.has(id)); };
  m.el.addEventListener('click', (e) => {
    const p = e.target.closest('[data-p]'), b = e.target.closest('[data-b]');
    if (p) { e.preventDefault(); if (pics.has(p.dataset.p)) pics.delete(p.dataset.p); else pics.add(p.dataset.p); draw(p.dataset.p); }
    else if (b && b.dataset.b === 'pics') { const all = [...found.keys()], add = !all.every((k) => pics.has(k)); all.forEach((k) => { if (add) pics.add(k); else pics.delete(k); draw(k); }); }
    else if (b) m.el.querySelectorAll('[data-c]').forEach((x) => { x.checked = b.dataset.b === 'all'; });
  });
  found = await portraits(chars).catch(() => new Map());
  const pb = m.el.querySelector('[data-b="pics"]');
  if (!pb || !m.el.isConnected) return;
  pb.textContent = found.size ? '대표 그림 모두 켜기 · 끄기' : '맞는 그림을 못 찾았어요';
  pb.disabled = !found.size;
  found.forEach((r, id) => loadThumb(r).then((u) => { const b = m.el.querySelector(`[data-p="${CSS.escape(id)}"]`); if (b && u) { b.style.backgroundImage = `url(${u})`; b.hidden = false; draw(id); } }));
}
async function notionChunkBook() {
  if (!notionCan()) return;
  const cats = await notionChunks();
  if (!cats.length) { toast('청크를 아직 못 읽었어요. NovelAI 이미지 페이지를 한 번 새로고침한 뒤 다시 눌러 주세요', 'info', 5000); return; }
  const off = NT.cfg.chunkOff || [];
  modal({
    title: '청크 모음에 넣을 분류',
    body: `<div class="ntpick"><div class="nf">${cats.map((c) => `<label><input type="checkbox" data-c="${esc(c.id)}" ${off.includes(c.id) ? '' : 'checked'}><span class="nm">${esc(c.name)}</span><span class="cnt">${c.n}개</span></label>`).join('')}</div></div>`,
    actions: [{ label: '취소', act: 'close' }, { label: `${icon('upload')} ${NT.cfg.chunk ? '새로 고치기' : '청크 모음 만들기'}`, cls: 'pri', act: 'go' }],
    async onAction(act, m) {
      const sel = new Set([...m.el.querySelectorAll('[data-c]:checked')].map((x) => x.dataset.c));
      if (!sel.size) { toast('넣을 분류를 골라 주세요', 'info'); return; }
      m.close();
      await N.patchNotion({ chunkOff: cats.filter((c) => !sel.has(c.id)).map((c) => c.id) });
      const list = cats.filter((c) => sel.has(c.id));
      await notionJob('청크 모음', list.length, (o) => N.syncChunks(list, { ...o, pretty: NT.cfg.pretty }), (r) => [`노션 청크: ${r.made ? `분류 ${r.made}개 새로 씀` : '바뀐 게 없어요'}${r.gone ? ` · ${r.gone}개 뺌` : ''}`]);
    },
  });
}
// 메뉴 관리 화면: 카드 목록 → 고치기 · 지우기 · 번호 정리
async function notionManage(id) {
  if (NT.run) { toast('지금 하는 일이 끝나면 다시 눌러 주세요', 'info'); return; }
  NT.man = { id, loading: true, sel: new Set() };
  viewNotion();
  try { Object.assign(NT.man, await N.openMenu(id), { loading: false }); } catch (e) { NT.man = null; NT.err = e.message; NT.cfg = await N.getNotion(); }
  if (view === 'notion') viewNotion();
}
function viewNotionMenu() {
  const M = NT.man;
  if (M.loading) { mount(`<div class="empty"><div class="spin" style="width:30px;height:30px;margin:0 auto 16px;border-width:3px"></div>노션에서 카드를 읽는 중…</div>`); return; }
  const m = M.menu, sel = M.sel;
  const chips = (c) => Object.entries(c.props).flatMap(([k, v]) => (Array.isArray(v) ? v : v ? [v] : [])).slice(0, 6).map((x) => `<span>${esc(x)}</span>`).join('');
  const w = mount(`<div class="row" style="margin-bottom:12px"><button class="btn sm ghost" data-m="back">${icon('left')} 노션</button><h2 class="ntmh">${esc(m.icon)} ${esc(m.name)}</h2><span class="cnt">카드 ${M.cards.length}장</span><span class="grow"></span>
      <button class="btn sm" data-m="add">${icon('images')} 그림 더하기</button><button class="btn sm" data-m="ren">${icon('pencil')} 이름 · 아이콘</button><button class="btn sm" data-m="num" title="지운 자리가 빈 번호를 001 부터 다시 매겨요">번호 정리</button>
      <a class="btn sm" href="${esc(m.url)}" target="_blank" rel="noopener">${icon('external')} 노션</a><button class="btn sm danger" data-m="trash">${icon('trash')} 메뉴 지우기</button></div>
    ${M.cards.length ? `<div class="row" style="margin-bottom:8px"><label class="row" style="gap:7px;cursor:pointer"><input type="checkbox" data-m="all" ${sel.size === M.cards.length ? 'checked' : ''}> 모두 고르기</label><span class="grow"></span><button class="btn sm danger" data-m="del" ${sel.size ? '' : 'disabled'}>${icon('trash')} 고른 카드 지우기${sel.size ? ` (${sel.size})` : ''}</button></div>
    <div class="ntcards">${M.cards.map((c) => `<div class="ntc${sel.has(c.id) ? ' on' : ''}" data-c="${esc(c.id)}"><label class="ck2"><input type="checkbox" data-ck2 ${sel.has(c.id) ? 'checked' : ''} aria-label="고르기"></label><button class="ph" data-m="edit" title="고치기">${esc(c.icon || '🖼️')}</button><div class="tx"><b>${esc(c.title || '제목 없음')}</b><div class="cp">${chips(c)}</div></div><button class="ib" data-m="edit" title="고치기">${icon('pencil')}</button></div>`).join('')}</div>`
      : '<div class="empty">카드가 없어요. 그림 더하기를 눌러 주세요</div>'}`);
  // 작은 그림: 이 컴퓨터에서 올린 건 바로, 아니면 노션에서 하나씩
  (async () => {
    let far = 0;
    for (const c of M.cards) {
      if (NT.man !== M || !w.isConnected) return;
      if (!c.th) {
        const b = await N.cardThumb(c.id);
        if (b) c.th = URL.createObjectURL(b);
        else if (far++ < 40 && !NT.run) c.th = (await N.loadCard(c.id).catch(() => ({}))).img || '';
      }
      const el = w.querySelector(`[data-c="${CSS.escape(c.id)}"] .ph`);
      if (c.th && el) { el.style.backgroundImage = `url("${c.th.replace(/"/g, '%22')}")`; el.textContent = ''; }
    }
  })();
  const again = () => notionManage(m.id);
  w.onclick = async (e) => {
    const b = e.target.closest('[data-m]'), ck = e.target.closest('[data-ck2]');
    if (ck) { const id = ck.closest('[data-c]').dataset.c; if (ck.checked) sel.add(id); else sel.delete(id); viewNotion(); return; }
    if (!b) return;
    const a = b.dataset.m;
    if (a === 'back') { NT.man = null; viewNotion(); }
    else if (a === 'all') { if (b.checked) M.cards.forEach((c) => sel.add(c.id)); else sel.clear(); viewNotion(); }
    else if (a === 'add') { NT.toMenu = m.id; L.pickMode = true; go('library'); toast(`그림을 고르고 아래 막대의 노션을 누르면 '${m.name}'에 들어가요`, 'info', 4000); }
    else if (a === 'edit') notionEdit(M, M.cards.find((c) => c.id === b.closest('[data-c]').dataset.c), again);
    else if (a === 'ren') notionRename(m, again);
    else if (a === 'num') await notionJob('번호 정리', M.cards.length, (o) => N.renumber(M.cards, o), (r) => [r ? `번호 ${r}개를 다시 매겼어요` : '번호가 이미 차례대로예요']).then(again);
    else if (a === 'del') {
      if (!await uiConfirm(`카드 ${sel.size}장을 지울까요?\n노션 휴지통으로 가서 노션에서 되살릴 수 있어요. 내 폴더의 그림은 그대로예요.`)) return;
      await notionJob('카드 지우기', sel.size, (o) => N.trashCards([...sel], o), (r) => [`카드 ${r}장을 노션 휴지통으로 보냈어요`]);
      again();
    } else if (a === 'trash') {
      if (!await uiConfirm(`'${m.name}' 메뉴와 카드 ${M.cards.length}장을 모두 지울까요?\n노션 휴지통으로 가서 노션에서 되살릴 수 있어요. 내 폴더의 그림은 그대로예요.`)) return;
      NT.man = null;
      await notionJob('메뉴 지우기', 1, () => N.trashMenu(m.id), () => ['메뉴를 노션 휴지통으로 보냈어요']);
    }
  };
}
function notionRename(m, done) {
  let ico = m.icon;
  modal({
    title: '메뉴 이름 · 아이콘',
    body: `<input class="in" id="nmName" value="${esc(m.name)}" maxlength="80"><div class="ntico">${[...new Set([m.icon, ...N.MENU_ICONS])].map((x) => `<button type="button" data-i="${esc(x)}" class="${x === ico ? 'on' : ''}">${esc(x)}</button>`).join('')}</div>`,
    actions: [{ label: '취소', act: 'close' }, { label: '저장', cls: 'pri', act: 'go' }],
    onMount(md) { $('.ntico', md.el).addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (!b) return; ico = b.dataset.i; md.el.querySelectorAll('.ntico button').forEach((x) => x.classList.toggle('on', x === b)); }); },
    async onAction(act, md) {
      const name = $('#nmName', md.el).value.trim();
      if (!name) { toast('이름을 적어 주세요', 'info'); return; }
      md.close();
      await notionJob('메뉴 이름', 1, () => N.saveMenu(m.id, { name, icon: ico }), () => ['메뉴를 고쳤어요']);
      done();
    },
  });
}
async function notionEdit(M, c, done) {
  let secs = null;
  const val = (k) => c.props[k];
  const m = modal({
    title: `${c.title || '카드'} 고치기`,
    body: `<div class="nted"><label class="lbl" for="neT">제목</label><input class="in" id="neT" value="${esc(c.title)}" maxlength="150">
        <div class="ntgrid">${M.have.map((p) => `<div><label class="lbl">${esc(p.k)}</label>${p.type === 'select' && p.k !== '그림체'
          ? `<select class="sel" data-p="${esc(p.k)}"><option value="">없음</option>${[...new Set([...p.options, val(p.k)].filter(Boolean))].map((x) => `<option ${x === val(p.k) ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`
          : `<input class="in" data-p="${esc(p.k)}" ${p.type === 'multi_select' ? 'data-multi placeholder="쉼표로 여러 개"' : ''} value="${esc(p.type === 'multi_select' ? (val(p.k) || []).join(', ') : val(p.k) || '')}">`}</div>`).join('')}</div>
        <div id="neS"><div class="cnt" style="padding:14px 0">노션에서 내용을 읽는 중…</div></div>
        <button type="button" class="btn sm" id="neAdd" style="margin-top:10px" disabled>${icon('plus')} 칸 더하기</button><span class="cnt" style="margin-left:10px">칸을 비우고 저장하면 그 칸이 지워져요</span></div>`,
    actions: [{ label: `${icon('trash')} 카드 지우기`, cls: 'danger', act: 'del' }, { label: '취소', act: 'close' }, { label: '저장', cls: 'pri', act: 'go' }],
    onMount(md) {
      md.el.classList.add('wide');
      $('#neAdd', md.el).addEventListener('click', () => {
        $('#neS', md.el).insertAdjacentHTML('beforeend', '<div class="nea"><input class="in" data-al placeholder="칸 이름 (예: 메모, 다른 그림체)" style="margin:10px 0 6px"><textarea class="ta mono" data-at rows="3" placeholder="내용"></textarea></div>');
        $('#neS', md.el).lastElementChild.querySelector('input').focus();
      });
    },
    async onAction(act, md) {
      if (act === 'del') {
        if (!await uiConfirm(`'${c.title}' 카드를 지울까요?\n노션 휴지통으로 가서 노션에서 되살릴 수 있어요.`)) return;
        md.close();
        await notionJob('카드 지우기', 1, (o) => N.trashCards([c.id], o), () => ['카드를 노션 휴지통으로 보냈어요']);
        done();
        return;
      }
      if (!secs) { toast('내용을 다 읽은 뒤에 저장할 수 있어요', 'info'); return; }
      const q = (s) => [...md.el.querySelectorAll(s)];
      const next = {
        title: $('#neT', md.el).value.trim(),
        props: Object.fromEntries(q('[data-p]').map((x) => [x.dataset.p, x.hasAttribute('data-multi') ? x.value.split(',').map((y) => y.trim()).filter(Boolean) : x.value.trim()])),
        texts: Object.fromEntries(q('[data-s]').map((x) => [x.dataset.s, x.value])),
        adds: q('.nea').map((x) => ({ label: x.querySelector('[data-al]').value, text: x.querySelector('[data-at]').value })),
      };
      // 저장이 실패하면 쓰던 내용을 잃지 않게, 끝난 뒤에 닫음
      md.busy = true;
      const b = md.el.querySelector('[data-ma="go"]');
      b.disabled = true; b.innerHTML = '<span class="spin"></span> 저장 중…';
      try { await N.saveCard(c, secs, next); md.close(); toast('노션 카드를 고쳤어요', 'ok'); done(); } catch (e) { toast('노션: ' + e.message, 'err', 6000); md.busy = false; b.disabled = false; b.textContent = '저장'; }
    },
  });
  try {
    secs = (await N.loadCard(c.id)).sections;
    if (!m.el.isConnected) return;
    $('#neS', m.el).innerHTML = secs.map((s) => `<label class="lbl" style="margin-top:10px">${esc(s.label)}</label><textarea class="ta mono" data-s="${esc(s.id)}" rows="${Math.min(12, Math.max(2, s.text.split('\n').length + 1))}">${esc(s.text)}</textarea>`).join('') || '<div class="cnt" style="padding:10px 0">복사 칸이 없는 카드예요</div>';
    $('#neAdd', m.el).disabled = false;
  } catch (e) { if (m.el.isConnected) $('#neS', m.el).innerHTML = `<div class="nterr">${icon('alert')}<span>${esc(e.message)}</span></div>`; }
}
function viewNotion() {
  renderTop();
  const n = NT.cfg;
  if (N.notionReady(n) && NT.man && !NT.run) return viewNotionMenu();
  if (!N.notionReady(n)) {
    if (!NT.token && n.token) NT.token = n.token; // 1.11.0 에서 표로 연결해 둔 경우 — 토큰은 그대로 씀
    const w = mount(`<div class="onboard">
      <div class="big">${icon('book')}</div>
      <h2>그림과 프롬프트를 노션에 예쁘게</h2>
      <p>고른 그림과 캐릭터, 청크를 복사하기 쉬운 노션 페이지로 꾸며 줘요. 누를 때만 올라가요.</p>
      ${n.ds ? '<div class="tip" style="margin:0 0 18px">정리 방식이 표에서 페이지로 바뀌었어요. 아래 단추를 한 번 더 눌러 주세요. 전에 만든 표는 노션에 그대로 있어요.</div>' : ''}
      <ol class="ntsteps">
        <li><a href="https://www.notion.so/developers/tokens" target="_blank" rel="noopener">노션 토큰 페이지</a>를 열고 <b>New token</b> 을 눌러요.</li>
        <li>이름을 적고 <b>Notion API</b> 를 고른 뒤 <b>Create token</b> 을 눌러 복사해요.</li>
        <li>아래에 붙여넣고 연결해요.</li>
      </ol>
      <label class="lbl" for="ntTok">노션 토큰 ${tip('이 토큰은 이 브라우저에만 저장되고 노션에만 보내요. 백업 파일에도 들어가지 않아요. 비밀번호처럼 다뤄 주세요')}</label>
      <input class="in mono" id="ntTok" type="password" autocomplete="off" spellcheck="false" placeholder="ntn_…" value="${esc(NT.token)}" ${NT.busy ? 'disabled' : ''}>
      <label class="lbl" for="ntPage" style="margin-top:12px">넣을 노션 페이지 링크 (${NT.needPage ? '이 토큰은 꼭 필요해요' : '비워 두면 개인 페이지에 만들어요'})</label>
      <input class="in" id="ntPage" autocomplete="off" spellcheck="false" placeholder="https://www.notion.so/…" value="${esc(NT.page)}" ${NT.busy ? 'disabled' : ''}>
      ${NT.msg ? `<div class="nterr">${icon('alert')}<span>${esc(NT.msg)}</span></div>` : ''}
      <button class="btn pri lg" id="ntGo" style="margin-top:16px" ${NT.busy ? 'disabled' : ''}>${NT.busy ? '<span class="spin"></span> 노트 만드는 중…' : `${icon('upload')} 노션 연결하기`}</button></div>`);
    const tok = $('#ntTok', w), pg = $('#ntPage', w), run = () => { NT.token = tok.value; NT.page = pg.value; notionConnect(tok.value, pg.value); };
    $('#ntGo', w).addEventListener('click', run);
    [tok, pg].forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) run(); }));
    return;
  }
  const link = (u, t) => `<a class="btn sm" href="${esc(u)}" target="_blank" rel="noopener">${icon('external')} ${t || '열기'}</a>`;
  const dis = NT.run ? 'disabled' : '';
  const w = mount(`${NT.run ? `<div class="card" style="margin-bottom:14px"><h3>${esc(NT.what)} 꾸미는 중</h3><div class="prog" id="ntProg"><i style="width:${(NT.done / NT.total) * 100}%"></i></div><div class="row"><span class="cnt" id="ntCnt">${NT.done} / ${NT.total}</span><span class="cnt">이 탭은 열어 두세요</span><span class="grow"></span><button class="btn sm" id="ntStop">멈추기</button></div></div>` : ''}
    ${NT.err && !NT.run ? `<div class="nterr" style="margin:0 0 14px">${icon('alert')}<span>${esc(NT.err)}</span></div>` : ''}
    <div class="two"><div class="col">
      <div class="card"><h3>메뉴판</h3>
        <div class="cd">메뉴마다 갤러리 · 인원수 · 해상도 · 캐릭터 · 그림체 · 주의필요 · 표 탭이 생겨요. 카드를 열면 큰 그림과 프롬프트 복사 칸이 나와요.</div>
        ${(n.notes || []).map((x) => `<div class="opt"><div class="t"><div class="a">${esc(x.icon || '📄')} ${esc(x.name)}</div>${x.ds ? '' : '<div class="b">예전 방식으로 만든 노트</div>'}</div>${x.ds ? `<button class="btn sm" data-man="${esc(x.id)}" ${dis}>${icon('pencil')} 관리</button>` : ''}${link(x.url)}</div>`).join('')}
        <button class="btn pri" id="ntPick" style="margin-top:10px" ${dis}>${icon('images')} 라이브러리에서 그림 고르기</button></div>
      <div class="card"><h3>캐릭터 도감</h3>
        <div class="cd">캐릭터 목록을 폴더별로, 대표 그림과 복사 칸을 나란히 놓아요.</div>
        <div class="row"><button class="btn pri" id="ntBook" ${dis}>${icon(n.book ? 'refresh' : 'upload')} ${n.book ? '새로 고치기' : '만들기'}</button>${n.book ? link(n.book.url) + `<button class="ib" data-delp="book" title="도감 페이지 지우기" ${dis}>${icon('trash')}</button>` : ''}${n.book && n.book.at ? `<span class="cnt">${fmtTime(n.book.at)}</span>` : ''}</div></div>
      <div class="card"><h3>청크 모음</h3>
        <div class="cd">청크를 분류와 하위 폴더 그대로 접었다 펴는 칸으로 정리해요.</div>
        <div class="row"><button class="btn pri" id="ntChunk" ${dis}>${icon(n.chunk ? 'refresh' : 'upload')} ${n.chunk ? '새로 고치기' : '만들기'}</button>${n.chunk ? link(n.chunk.url) + `<button class="ib" data-delp="chunk" title="청크 페이지 지우기" ${dis}>${icon('trash')}</button>` : ''}${n.chunk && n.chunk.at ? `<span class="cnt">${fmtTime(n.chunk.at)}</span>` : ''}</div></div>
    </div><div class="col">
      <div class="card"><h3>연결</h3>
        <div class="opt"><div class="t"><div class="a">${esc(N.NOTE_TITLE)}</div><div class="b"><span class="dotst ok"></span>${esc(n.workspace || '노션')}</div></div>${link(n.url, '노션에서 열기')}<button class="btn sm ghost" id="ntOff" ${dis}>끊기</button></div></div>
      <div class="card"><h3>꾸미는 방법</h3>
        <div class="opt" style="display:block"><div class="t"><div class="a">색</div><div class="b">표지와 아이콘, 안내 칸 색이 같이 바뀌어요</div></div>
          <div class="ntheme" id="ntTheme">${Object.entries(N.THEMES).map(([k, t]) => `<button data-t="${k}" class="${(n.theme || 'berry') === k ? 'on' : ''}" ${dis}><i style="background:${t.color}">${t.icon}</i>${t.name}</button>`).join('')}</div></div>
        <div class="opt"><div class="t"><div class="a">카드 제목</div></div><div class="seg" id="ntTitle">${[['num', '번호 (001)'], ['name', '이름']].map(([k, l]) => `<button data-k2="${k}" class="${(n.title || 'num') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="opt"><div class="t"><div class="a">긴 프롬프트 줄바꿈</div><div class="b">쉼표 뒤에서 줄을 바꿔 한눈에 보여요. 복사하면 줄바꿈도 같이 들어가요</div></div>${sw('id="ntPretty"', n.pretty !== false)}</div>
        <div class="opt"><div class="t"><div class="a">그림 형식 ${tip(`노션 무료는 모두 합쳐 512MB 까지라 가벼운 WebP 를 추천해요. 한 장 한도(${Math.floor((n.limit || 5242880) / 1048576)}MB)보다 큰 그림은 원본을 골라도 WebP 로 바꿔요`)}</div></div>
          <div class="seg" id="ntFmt">${[['webp', '가벼운 WebP'], ['original', '원본']].map(([k, l]) => `<button data-f="${k}" class="${(n.format || 'webp') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="opt"><div class="t"><div class="a">노션에서 더 꾸며도 돼요</div><div class="b">새로 고쳐도 직접 넣은 글과 그림은 남아요. 확장이 만든 칸을 고쳤다면, 그 캐릭터나 분류가 바뀔 때 새것으로 바뀌어요</div></div></div>
      </div></div></div>`);
  const on = (id, ev, fn) => { const el = $(id, w); if (el) el.addEventListener(ev, fn); };
  on('#ntStop', 'click', (e) => { NT.stop = true; e.target.disabled = true; e.target.textContent = '멈추는 중…'; });
  on('#ntPick', 'click', () => { L.pickMode = true; go('library'); toast('그림을 고르고 아래 막대의 노션을 눌러 주세요', 'info', 4000); });
  w.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-man]'), d = e.target.closest('[data-delp]');
    if (b) notionManage(b.dataset.man);
    if (d) {
      const nm = d.dataset.delp === 'book' ? '캐릭터 도감' : '청크 모음';
      if (await uiConfirm(`${nm} 페이지를 지울까요?\n노션 휴지통으로 가서 노션에서 되살릴 수 있어요. 확장 안의 목록은 그대로예요.`)) notionJob(nm, 1, () => N.trashPage(d.dataset.delp), () => [`${nm} 페이지를 노션 휴지통으로 보냈어요`]);
    }
  });
  on('#ntBook', 'click', notionBook);
  on('#ntChunk', 'click', notionChunkBook);
  on('#ntPretty', 'change', (e) => N.patchNotion({ pretty: e.target.checked }));
  on('#ntTitle', 'click', (e) => { const b = e.target.closest('[data-k2]'); if (b) N.patchNotion({ title: b.dataset.k2 }); });
  on('#ntTheme', 'click', (e) => { const b = e.target.closest('[data-t]'); if (b && !NT.run) notionJob('색', 1, async () => N.applyTheme(b.dataset.t), () => ['노션 색을 바꿨어요']); });
  on('#ntFmt', 'click', (e) => { const b = e.target.closest('[data-f]'); if (b) N.patchNotion({ format: b.dataset.f }); });
  on('#ntOff', 'click', async () => {
    if (!await uiConfirm('노션 연결을 끊을까요?\n노션에 만든 페이지는 그대로 남고, 이 브라우저에 저장한 토큰은 지워져요.')) return;
    NT.cfg = {}; NT.err = '';
    await chrome.storage.local.remove('notion');
    chrome.permissions.remove({ origins: [N.NOTION_ORIGIN] }).catch(() => {});
    viewNotion();
  });
}

// 드라이브 연결 (버튼을 누른 바로 그때 권한을 물어봄)
async function driveConnect() {
  const ok = await chrome.permissions.request({ origins: [G.DRIVE_ORIGIN] }).catch(() => false);
  if (!ok) { toast('구글 드라이브에 접속하는 걸 허용해야 연결할 수 있어요', 'info', 3500); return false; }
  try { GD = await G.connectDrive(); toast('구글 드라이브를 연결했어요', 'ok'); return true; } catch (e) { toast(e.message, 'err', 6000); return false; }
}

function viewSettings() {
  renderTop();
  const sample = { t: Date.now(), meta: { seed: 1234567890, prompt: '1girl, blonde hair', model: 'nai-diffusion-4-5-full', snips: ['미오'] }, n: 1, w: 832, h: 1216, hash: 'a1b2c3d4e5' };
  // 저장 위치를 폴더 나무로 보여줌
  const preview = () => {
    const { subdir, name } = X.computeTarget(sample, S, S.saveMode === 'convert' ? X.outKind(S.convFormat, 'png') : 'png');
    const exts = { none: [], txt: ['txt'], json: ['json'], both: ['txt', 'json'] }[S.sidecar] || [];
    const parts = subdir ? subdir.split('/') : [];
    const ind = (n) => '&nbsp;&nbsp;&nbsp;'.repeat(n);
    const lines = [`${icon('folder')}<b>${esc(F.root ? F.root.name : '다운로드/' + S.dlFolder)}</b>`];
    parts.forEach((p, i) => lines.push(`${ind(i)}└ ${icon('folder')}<b>${esc(p)}</b>`));
    lines.push(`${ind(parts.length)}└ <span style="color:var(--acc)">${esc(name)}</span>`);
    exts.forEach((e) => lines.push(`${ind(parts.length)}&nbsp;&nbsp;&nbsp;${esc(X.baseName(name))}.${e}`));
    return `<div class="tree">${lines.map((l) => `<div>${l}</div>`).join('')}</div>`;
  };
  // 폴더 규칙 ↔ 1단·2단·3단 칸
  const PART_VALUES = X.DIR_PARTS.map(([v]) => v).filter(Boolean);
  const segs = String(S.subdirTpl || '').split('/').filter(Boolean);
  const slots = segs.length > 3 ? null : [0, 1, 2].map((i) => {
    const s = segs[i];
    if (!s) return { v: '', text: '' };
    return PART_VALUES.includes(s) ? { v: s, text: '' } : { v: 'custom', text: s };
  });
  const PRESETS = [['날짜별', '{date}'], ['캐릭터 › 날짜', '{char}/{date}'], ['작업 › 날짜', '{project}/{date}'], ['연도 › 월 › 일', '{year}/{month}/{day}'], ['작업 › 연-월 › 일', '{project}/{ym}/{day}'], ['캐릭터 › 방향 › 날짜', '{char}/{orient}/{date}']];
  const slotHTML = (s, i) => `<div class="slot"><div class="cnt">${i + 1}단</div>
      <select class="sel" data-slot="${i}">${X.DIR_PARTS.map(([v, l]) => `<option value="${v}" ${s.v === v ? 'selected' : ''}>${l}</option>`).join('')}<option value="custom" ${s.v === 'custom' ? 'selected' : ''}>직접 입력…</option></select>
      <input class="in" data-slot-text="${i}" placeholder="폴더 이름" value="${esc(s.text)}" ${s.v === 'custom' ? '' : 'hidden'}></div>`;
  const o = X.convOpts(S);
  const w = mount(`<div class="two">
    <div class="col">
      <div class="card"><h3>저장 폴더 ${tip(`생성된 이미지가 들어갈 곳이에요`)}</h3>
        <div class="opt"><div class="t"><div class="a">${F.root ? esc(F.root.name) : '연결 안 됨'}</div>
          <div class="b"><span class="dotst ${!F.root ? '' : F.perm === 'granted' ? 'ok' : 'warn'}"></span>${!F.root ? '연결하지 않으면 다운로드 폴더에 저장돼요' : F.perm === 'granted' ? '연결됨' : '권한이 필요해요'}</div></div>
          ${F.root && F.perm !== 'granted' ? `<button class="btn sm pri" data-s="grant">허용</button>` : ''}
          <button class="btn sm" data-s="connect">${F.root ? '변경' : '연결'}</button>
          ${F.root ? `<button class="btn sm ghost" data-s="disconnect">끊기</button>` : ''}</div>
        ${G.driveReady() ? `<div class="opt"><div class="t"><div class="a">구글 드라이브</div><div class="b">${GD.on ? `<span class="dotst ${GD.err ? 'warn' : 'ok'}"></span>${esc(GD.err || GD.email || '연결됨')}${GD.limit && !GD.err ? ` · ${fmtBytes(GD.usage)} / ${fmtBytes(GD.limit)} 사용` : ''}` : '연결하면 드라이브의 NAI Folio 폴더에 저장할 수 있어요'}</div></div>
            ${GD.on && GD.root ? `<a class="btn sm" href="https://drive.google.com/drive/folders/${esc(GD.root)}" target="_blank" rel="noopener">${icon('external')} 열기</a>` : ''}
            <button class="btn sm ${GD.on && !GD.err ? 'ghost' : 'pri'}" data-s="${GD.on && !GD.err ? 'driveOff' : 'driveOn'}">${GD.on && !GD.err ? '끊기' : GD.on ? '다시 연결' : '연결'}</button></div>
          <div class="opt"><div class="t"><div class="a">저장하는 곳 ${tip('드라이브에 못 올렸을 땐 그림을 잃지 않게 내 폴더나 다운로드 폴더에 대신 저장해요. 드라이브에만 저장한 그림은 라이브러리엔 안 보여요')}</div></div>
            <div class="seg" id="dest">${[['folder', '내 폴더'], ['drive', '드라이브만'], ['both', '둘 다']].map(([k, l]) => `<button data-ds="${k}" class="${S.saveDest === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
        <div class="opt"><div class="t"><div class="a">권한 없을 때 저장할 다운로드 폴더 ${tip(`권한이 꺼져 있을 때 다운로드/${esc(S.dlFolder)} 에 대신 저장해요`)}</div></div>
          <input class="in" data-k="dlFolder" value="${esc(S.dlFolder)}" style="width:150px;height:34px"></div>
      </div>
      <div class="card"><h3>자동 저장 ${tip(`NovelAI 에서 생성하면 바로 저장돼요`)}</h3>
        <div class="opt"><div class="t"><div class="a">자동 저장</div></div>${sw('data-k="autoSave"', S.autoSave)}</div>
        <div class="opt"><div class="t"><div class="a">저장 방식 ${tip(`메타 제거는 오른쪽 변환 기본값을 따라요`)}</div></div>
          <div class="seg" id="smode"><button data-sm="original" class="${S.saveMode === 'original' ? 'on' : ''}">원본 PNG</button><button data-sm="convert" class="${S.saveMode === 'convert' ? 'on' : ''}">메타 제거</button></div></div>
        <div class="opt"><div class="t"><div class="a">PNG 최종본만 잡기 ${tip(`생성 중 미리보기는 저장하지 않아요`)}</div></div>${sw('data-k="pngOnly"', S.pngOnly)}</div>
        <div class="opt" style="display:block"><div class="t"><div class="a">파일 이름 규칙</div><div class="b"><code>{date} {ymd} {time} {seed} {n} {prompt} {model} {w} {h} {hash}</code></div></div>
          <input class="in mono" data-k="filenameTpl" value="${esc(S.filenameTpl)}" style="margin-top:8px"></div>
      </div>
      <div class="card"><h3>폴더 나누기 ${tip(`최대 3단까지 나눠서 저장해요. 1단이 가장 큰 폴더예요.`)}</h3>
        <div class="row" id="presets" style="margin-bottom:12px">${PRESETS.map(([l, v]) => `<button class="btn sm ${S.subdirTpl === v ? 'pri' : ''}" data-preset="${esc(v)}">${l}</button>`).join('')}<button class="btn sm ghost" data-preset="">나누지 않기</button></div>
        ${slots ? `<div class="dirb" id="dirb">${slots.map(slotHTML).join('<div class="sep">›</div>')}</div>`
          : `<div class="tip">3단보다 깊은 규칙이에요. 아래 직접 쓰기에서 고쳐 주세요.</div>`}
        <div class="opt" style="margin-top:6px"><div class="t"><div class="a">지금 작업 이름 ${tip(`＂작업 이름＂ 칸에 들어가요 · NovelAI 패널의 최근 탭에서도 바꿀 수 있어요`)}</div></div>
          <input class="in" data-k="project" value="${esc(S.project || '')}" placeholder="미분류" style="width:170px;height:32px"></div>
        <div class="lbl" style="margin:10px 0 6px">이렇게 저장돼요</div>
        <div id="pv">${preview()}</div>
        <details style="margin-top:12px"><summary class="cnt" style="cursor:pointer">직접 쓰기 (고급)</summary>
          <input class="in mono" data-k="subdirTpl" value="${esc(S.subdirTpl)}" style="margin-top:8px">
          <div class="cnt" style="margin-top:4px">${X.DIR_PARTS.filter(([v]) => v).map(([v, l]) => `<code>${v}</code> ${l}`).join(' · ')}</div></details>
      </div>
      <div class="card"><h3>생성 정보 파일 ${tip(`PNG 안 정보는 메타 제거·편집·업로드하면 사라질 수 있어요. 이미지 옆에 같은 이름의 텍스트 파일로도 남겨 둬요.`)}</h3>
        <div class="opt"><div class="t"><div class="a">이미지 옆에 저장 ${tip(`TXT 는 눈으로 읽기 좋고, JSON 은 생성 설정 전체가 들어가요`)}</div></div>
          <div class="seg" id="sidefmt">${[['none', '끄기'], ['txt', 'TXT'], ['json', 'JSON'], ['both', '둘 다']].map(([k, l]) => `<button data-sf="${k}" class="${S.sidecar === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="opt"><div class="t"><div class="a">기록 · 사전 · 청크 폴더 · 설정도 폴더에 백업 ${tip(`바뀔 때마다 _백업/기록_사전_백업.json 에 저장 · 설정의 ＂백업 불러오기＂로 되살릴 수 있어요`)}</div></div>${sw('data-k="folderBackup"', S.folderBackup)}</div>
        <div class="row" style="margin-top:8px">
          <button class="btn sm" data-s="sideAll" ${F.root && F.perm === 'granted' ? '' : 'disabled'}>${icon('file')} 정보 파일 없는 사진에 모두 만들기</button>
          <button class="btn sm" data-s="exportMeta" ${F.root && F.perm === 'granted' ? '' : 'disabled'}>${icon('download')} 전체 생성 정보 한 파일로</button>
        </div>
      </div>
    </div>
    <div class="col">
      <div class="card"><h3>변환 기본값 ${tip(`자동 저장(메타 제거)과 변환 화면에서 써요`)}</h3><div id="co">${convOptsHTML(o)}</div></div>
      <div class="card"><h3>화면</h3>
        <div class="opt"><div class="t"><div class="a">노트 색 ${tip(`자동은 윈도우 · 브라우저의 밝게/어둡게 설정을 따라가요`)}</div></div>
          <div class="seg" id="thseg">${[['auto', '자동'], ['light', '밝은 노트'], ['dark', '밤 노트']].map(([k, l]) => `<button data-th="${k}" class="${S.theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div id="colors">${colorsHTML()}</div>
        <div class="opt"><div class="t"><div class="a">NovelAI 왼쪽 줄 스크롤 줄이기 ${tip(`큰 칸을 줄이고, Reference Images · Image Settings 는 머리를 눌러 접고 펴요. 왼쪽 줄 오른쪽 가장자리를 끌면 폭이 바뀌어요 (두 번 누르면 원래 폭)`)}</div></div>${sw('data-k="compactUI"', S.compactUI !== false)}</div></div>
      <div class="card"><h3>번역</h3>
        <div class="opt"><div class="t"><div class="a">태그 모드 ${tip(`쉼표 단위로 나눠서 번역하고 태그 모양으로 다듬어요`)}</div></div>${sw('data-k="tagMode"', S.tagMode)}</div>
        <div class="opt"><div class="t"><div class="a">소문자로</div></div>${sw('data-k="lowercase"', S.lowercase)}</div>
        <div class="opt"><div class="t"><div class="a">관사 빼기 ${tip(`a / an / the 로 시작하면 지워요`)}</div></div>${sw('data-k="stripArticles"', S.stripArticles)}</div></div>
      <div class="card"><h3>기록 · 백업 ${tip('기록 · 사전 · 치환어 · 캐릭터 · 청크 폴더 · 설정이 모두 들어가요. 노션과 드라이브 로그인 정보는 안전하게 빼고 저장해서 다시 연결해야 해요')}</h3>
        <div class="opt"><div class="t"><div class="a">기록 최대 개수 ${tip(`즐겨찾기는 개수와 상관없이 남아요`)}</div></div>
          <select class="sel" data-k="historyMax">${[100, 300, 500, 1000, 3000].map((v) => `<option value="${v}" ${S.historyMax === v ? 'selected' : ''}>${v}개</option>`).join('')}</select></div>
        <div class="row" style="margin-top:8px"><button class="btn sm" data-s="export">${icon('download')} 백업 내보내기</button><button class="btn sm" data-s="import">${icon('upload')} 백업 불러오기</button>
          <input type="file" accept=".json,application/json" hidden id="imp"><span class="grow"></span><button class="btn sm danger" data-s="wipe">${icon('trash')} 초기화</button></div></div>
      <div class="card"><h3>단축키</h3><div class="cd" style="margin:0;line-height:2">
        <kbd>Alt</kbd>+<kbd>N</kbd> NovelAI 페이지 패널 열기 · 닫기<br><kbd>Alt</kbd>+<kbd>Q</kbd> 선택한 한글을 그 자리에서 번역<br>
        <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> 프롬프트 칸 전체 번역<br><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> 스튜디오 열기 (chrome://extensions/shortcuts 에서 변경)<br>
        라이브러리: <kbd>/</kbd> 검색 · <kbd>Ctrl</kbd>/<kbd>Shift</kbd>+클릭 선택 · 보기 창에서 <kbd>←</kbd><kbd>→</kbd> <kbd>Del</kbd> <kbd>Esc</kbd></div></div>
    </div></div>`);
  bindConvOpts($('#co', w), o, () => { savePatch(optsToSettings(o)); $('#pv').innerHTML = preview(); });
  // 1단·2단·3단 칸 → 폴더 규칙
  const slotsToTpl = () => [0, 1, 2].map((i) => {
    const v = w.querySelector(`[data-slot="${i}"]`).value;
    return v === 'custom' ? X.sanitizeDir(w.querySelector(`[data-slot-text="${i}"]`).value) : v;
  }).filter(Boolean).join('/');
  const rerender = () => { const y = $('#view').scrollTop; viewSettings(); $('#view').scrollTop = y; };
  let slotTimer = 0;
  const applySlots = (later) => {
    S.subdirTpl = slotsToTpl();
    $('#pv').innerHTML = preview();
    const raw = w.querySelector('[data-k="subdirTpl"]');
    if (raw) raw.value = S.subdirTpl;
    clearTimeout(slotTimer);
    slotTimer = setTimeout(() => savePatch({ subdirTpl: S.subdirTpl }), later ? 500 : 0);
  };
  w.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-preset]');
    if (!p) return;
    await savePatch({ subdirTpl: p.dataset.preset });
    toast(p.dataset.preset ? `폴더 나누기: ${p.textContent.trim()}` : '폴더를 나누지 않고 맨 위에 저장해요', 'ok', 1500);
    rerender();
  });
  w.addEventListener('change', async (e) => {
    if (e.target.dataset.slot != null) {
      const t = w.querySelector(`[data-slot-text="${e.target.dataset.slot}"]`);
      t.hidden = e.target.value !== 'custom';
      if (!t.hidden) t.focus();
      applySlots(false);
      return;
    }
    const k = e.target.dataset.k;
    if (!k) return;
    let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'historyMax') v = +v;
    if (k === 'filenameTpl' && !String(v).trim()) v = X.DEFAULTS.filenameTpl;
    if (k === 'dlFolder') v = X.sanitizePath(v) || 'NovelAI';
    if (k === 'subdirTpl') v = X.sanitizePath(v);
    if (k === 'project') v = String(v).trim();
    await savePatch({ [k]: v });
    if (k === 'subdirTpl') { rerender(); return; }
    $('#pv').innerHTML = preview();
    renderSide();
  });
  w.addEventListener('input', (e) => {
    if (e.target.dataset.slotText != null) { applySlots(true); return; }
    const k = e.target.dataset.k;
    if (k === 'subdirTpl' || k === 'filenameTpl' || k === 'project') { S[k] = e.target.value; $('#pv').innerHTML = preview(); }
  });
  $('#thseg', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-th]');
    if (!b) return;
    await savePatch({ theme: b.dataset.th });
    X.applyTheme(S.theme, S.colors);
    syncThemeBtn();
    $('#thseg').querySelectorAll('[data-th]').forEach((x) => x.classList.toggle('on', x === b));
    $('#colors').innerHTML = colorsHTML();
  });
  // 색 꾸미기 — 지금 보이는 노트(밝은/밤)의 색만 바꿈
  const colorBox = $('#colors', w);
  let colorTimer = 0;
  colorBox.addEventListener('input', (e) => {
    const k = e.target.dataset.col;
    if (!k) return;
    const t = X.effectiveTheme(S.theme);
    const cols = JSON.parse(JSON.stringify(S.colors || {}));
    cols[t] = Object.assign({}, cols[t], { [k]: e.target.value });
    const wasPreset = 'preset' in cols;
    delete cols.preset; // 직접 바꾸면 '내 색'
    S.colors = cols;
    X.applyTheme(S.theme, S.colors);
    e.target.nextElementSibling.style.color = e.target.value;
    if (wasPreset || colorBox.querySelector('.cpre .on[data-cpre]')) {
      colorBox.querySelectorAll('.cpre .on').forEach((x) => x.classList.remove('on'));
      if (!colorBox.querySelector('.cpre [disabled]')) colorBox.querySelector('.cpre').insertAdjacentHTML('beforeend', '<button class="on" disabled><span class="dots"><i style="background:conic-gradient(#c8327f,#a07e00,#0080b8,#c8327f)"></i></span>내 색</button>');
    }
    clearTimeout(colorTimer);
    colorTimer = setTimeout(() => savePatch({ colors: S.colors }), 300);
  });
  colorBox.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cpre]');
    if (!b) return;
    const p = X.COLOR_PRESETS.find((x) => x.id === b.dataset.cpre);
    const cols = p.id === 'default' ? {} : { light: Object.assign({}, p.light), dark: Object.assign({}, p.dark), preset: p.id };
    await savePatch({ colors: cols });
    X.applyTheme(S.theme, S.colors);
    colorBox.innerHTML = colorsHTML();
  });
  $('#sidefmt', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sf]');
    if (!b) return;
    await savePatch({ sidecar: b.dataset.sf });
    $('#sidefmt').querySelectorAll('[data-sf]').forEach((x) => x.classList.toggle('on', x === b));
    $('#pv').innerHTML = preview();
  });
  if ($('#dest', w)) $('#dest', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ds]');
    if (!b) return;
    if (b.dataset.ds !== 'folder' && !GD.on && !await driveConnect()) return;
    await savePatch({ saveDest: b.dataset.ds });
    toast({ folder: '내 폴더에 저장해요', drive: '구글 드라이브에만 저장해요', both: '내 폴더와 드라이브에 같이 저장해요' }[b.dataset.ds], 'ok');
    rerender();
    renderSide();
  });
  $('#smode', w).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sm]');
    if (!b) return;
    await savePatch({ saveMode: b.dataset.sm });
    $('#smode').querySelectorAll('[data-sm]').forEach((x) => x.classList.toggle('on', x === b));
    $('#pv').innerHTML = preview();
    renderSide();
  });
  const imp = $('#imp', w);
  imp.addEventListener('change', async () => {
    const f = imp.files[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j || typeof j !== 'object' || !X.BACKUP_KEYS.some((k) => j[k])) throw new Error('format');
      const useSet = j.settings && await uiConfirm('설정도 백업에 있던 대로 바꿀까요?\n취소를 누르면 설정은 지금 그대로 두고 나머지만 불러와요.');
      const r = await histOp({ op: 'merge', items: j.history || [] });
      if (!r || !r.ok) throw new Error((r && r.error) || 'history');
      const add = X.mergeBackup(await chrome.storage.local.get(X.BACKUP_KEYS), j);
      if (useSet) add.settings = Object.assign({}, X.DEFAULTS, j.settings, j.settings.saveDest && j.settings.saveDest !== 'folder' && !GD.on ? { saveDest: 'folder' } : {}); // 드라이브는 다시 연결해야 함
      await chrome.storage.local.set(add);
      if (useSet) { S = await X.getSettings(); render(); }
      toast(`불러왔어요 · 기록 ${(j.history || []).length}개 · 사전 ${Object.keys(j.dict || {}).length}개 · 치환어 ${Object.keys(j.snippets || {}).length}개 · 캐릭터 ${((j.charLib || {}).chars || []).length}명 · 청크 폴더 ${((j.chunkSubs || {}).subs || []).length}개`, 'ok');
    } catch (err) { toast('백업 파일을 읽지 못했어요', 'err'); }
    imp.value = '';
  });
  w.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    const a = b.dataset.s;
    if (a === 'grant') regrant();
    else if (a === 'connect') connectFolder();
    else if (a === 'driveOn') { if (await driveConnect()) rerender(); }
    else if (a === 'driveOff') {
      if (!await uiConfirm('구글 드라이브 연결을 끊을까요?\n올린 그림은 드라이브에 그대로 있고, 다음부터는 내 폴더에 저장돼요.')) return;
      await G.disconnectDrive();
      GD = {};
      await savePatch({ saveDest: 'folder' });
      chrome.permissions.remove({ origins: [G.DRIVE_ORIGIN] }).catch(() => {});
      rerender();
      renderSide();
    }
    else if (a === 'sideAll' || a === 'exportMeta') {
      if (!L.loaded) { toast('폴더를 읽는 중이에요…', 'info', 1500); await loadLibrary(); }
      if (!L.loaded) return;
      const recs = L.files.filter((r) => !inTrash(r));
      if (a === 'sideAll') {
        const todo = recs.filter((r) => !r.side);
        if (!todo.length) { toast('모든 사진에 이미 정보 파일이 있어요', 'ok'); return; }
        if (!await uiConfirm(`정보 파일이 없는 사진 ${todo.length}장에 .txt / .json 을 만들까요?`)) return;
        await makeSidecarsBulk(todo);
        if (view !== 'settings') go('settings');
      } else {
        toast(`${recs.length}장의 생성 정보를 모으는 중…`, 'info', 2000);
        const out = [];
        for (const r of recs) {
          const m = await metaOf(r).catch(() => null);
          if (!m || !(m.prompt || m.neg)) continue;
          out.push({ path: r.path, savedAt: new Date(r.mtime).toISOString(), prompt: m.prompt || '', characters: m.chars || [], negative: m.neg || '', seed: m.seed, steps: m.steps, scale: m.scale, sampler: m.sampler, width: m.w, height: m.h, model: m.model || undefined, request: m.raw });
        }
        const data = JSON.stringify({ app: 'NAI Folio', format: 1, folder: F.root.name, exportedAt: new Date().toISOString(), count: out.length, images: out }, null, 2);
        await downloadBlob(new Blob([data], { type: 'application/json' }), `NAI_생성정보_전체_${X.stamp()}.json`);
        toast(`${out.length}장의 생성 정보를 한 파일로 저장했어요`, 'ok');
      }
    }
    else if (a === 'disconnect') disconnectFolder();
    else if (a === 'export') {
      const data = JSON.stringify(Object.assign({ app: 'nai-studio', v: 2, at: new Date().toISOString() }, await chrome.storage.local.get(X.BACKUP_KEYS)), null, 2);
      downloadBlob(new Blob([data], { type: 'application/json' }), `nai-studio-backup_${X.stamp()}.json`);
    } else if (a === 'import') imp.click();
    else if (a === 'wipe') {
      if (!await uiConfirm('기록 · 사전 · 번역 기억 · 설정을 모두 지울까요? (폴더 연결과 폴더 안 파일은 그대로예요)')) return;
      await histOp({ op: 'clear' });
      await chrome.storage.local.set({ dict: {}, trCache: {}, savedHashes: [], settings: Object.assign({}, X.DEFAULTS) });
      S = await X.getSettings();
      trCacheN = 0;
      toast('초기화했어요', 'ok');
      render();
    }
  });
}

/* ------------------------------------------------------------------ *
 * 실시간 반영
 * ------------------------------------------------------------------ */
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.settings) { S = Object.assign({}, X.DEFAULTS, ch.settings.newValue || {}); X.applyTheme(S.theme, S.colors); syncThemeBtn(); }
  if (ch.history) { hist = ch.history.newValue || []; if (view === 'history') renderHistList(); }
  if (ch.imgFavs) { favs = ch.imgFavs.newValue || {}; paintFavs(); }
  if (ch.dict) { dict = ch.dict.newValue || {}; if (view === 'dict') renderDictList(); }
  if (ch.snippets) { snippets = ch.snippets.newValue || {}; if (view === 'snippets') { renderSnList(); renderSnTest(); } }
  if (ch.trCache) trCacheN = Object.keys(ch.trCache.newValue || {}).length;
  if (ch.drive) GD = ch.drive.newValue || {};
  if (ch.notion) { NT.cfg = ch.notion.newValue || {}; if (view === 'notion' && !NT.busy && !NT.run) viewNotion(); }
  if (ch.stats) stats = ch.stats.newValue || stats;
  // 다른 스튜디오 탭에서 폴더를 바꿈 → 여기도 그 폴더로
  if (ch.folderId && (ch.folderId.newValue || '') !== (F.id || '')) {
    F.id = ch.folderId.newValue || '';
    X.getRoot().then(async (h) => {
      F.root = h;
      F.perm = h ? await X.permState(h, false).catch(() => 'prompt') : 'none';
      resetLibrary();
      Object.assign(L, { dir: '*', day: null, q: '' });
      render();
    });
  }
  if (ch.folderPerm && F.root && ch.folderPerm.newValue === 'prompt' && F.perm === 'granted') {
    // 다른 곳에서 권한 문제를 발견 → 다시 확인
    X.permState(F.root, false).then((s) => { if (s !== F.perm) { F.perm = s; render(); } }).catch(() => {});
  }
  renderSide();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target === 'offscreen') return false;
  if (msg.type === 'saved') addSavedFile(msg);
  return false;
});
async function addSavedFile(msg) {
  if (msg.via !== 'folder' || !F.root || !L.loaded) return;
  const idx = msg.path.lastIndexOf('/');
  const dirPath = idx >= 0 ? msg.path.slice(0, idx) : '';
  const name = msg.path.slice(idx + 1);
  try {
    const dir = await X.getDir(F.root, dirPath);
    const handle = await dir.getFileHandle(name);
    const f = await handle.getFile();
    let side = null;
    for (const ext of msg.side || []) {
      try { const n = `${X.baseName(name)}.${ext}`; (side = side || {})[ext] = { name: n, handle: await dir.getFileHandle(n) }; } catch (e) { /* noop */ }
    }
    const r = { name, dirPath, path: msg.path, handle, dir, side, size: f.size, mtime: f.lastModified, meta: msg.meta ? Object.assign({ source: 'capture' }, msg.meta) : undefined, fresh: true };
    L.files.unshift(r);
    if (dirPath && !L.dirs.includes(dirPath)) { L.dirs.push(dirPath); L.dirs.sort(); }
    setTimeout(() => { r.fresh = false; }, 6000);
    // 빈 폴더 화면이었다면 목록 화면을 처음부터 그려야 함
    if (view === 'library' && !LB.open) { if ($('#grid')) { renderDirs(); refreshGrid(true); } else render(); }
    renderSide();
  } catch (e) { /* 다음 새로고침 때 잡힘 */ }
}

/* ------------------------------------------------------------------ *
 * 키보드
 * ------------------------------------------------------------------ */
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
  if (modals.length) {
    if (e.key === 'Escape' && !modals[modals.length - 1].busy) modals[modals.length - 1].close();
    return;
  }
  if (LB.open) {
    if (typing) return;
    if (e.key === 'F2') { e.preventDefault(); const r = L.list[LB.i]; if (r && !inTrash(r)) startRename(r); }
    else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) { const r = L.list[LB.i]; if (r) setFav([r], !favs[X.favKey(r)]); }
    else if (e.key === 'Escape') closeLB();
    else if (e.key === 'ArrowLeft' && LB.i > 0) { LB.i--; renderLB(); }
    else if (e.key === 'ArrowRight' && LB.i < L.list.length - 1) { LB.i++; renderLB(); }
    else if (e.key === 'Delete') {
      const r = L.list[LB.i];
      if (r && !inTrash(r)) lbTrash(r);
    }
    return;
  }
  if (view === 'library' && !typing) {
    if (e.key === '/') { e.preventDefault(); const q = $('#q'); if (q) q.focus(); }
    else if (e.key === 'Escape' && (L.sel.size || L.pickMode)) exitPick();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && L.list.length) { e.preventDefault(); L.list.forEach((r) => L.sel.add(r.path)); refreshGrid(true); }
  }
});

/* ------------------------------------------------------------------ *
 * ⓘ 툴팁 (포스트잇)
 * ------------------------------------------------------------------ */
const tipBox = document.createElement('div');
tipBox.className = 'tipbox';
tipBox.hidden = true;
document.body.appendChild(tipBox);
function showTip(el) {
  tipBox.textContent = el.dataset.tip;
  tipBox.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tipBox.offsetWidth, h = tipBox.offsetHeight;
  const x = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8));
  let y = r.top - h - 8;
  if (y < 8) y = r.bottom + 8;
  tipBox.style.left = x + 'px';
  tipBox.style.top = y + 'px';
}
document.addEventListener('mouseover', (e) => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t) showTip(t); else tipBox.hidden = true; });
document.addEventListener('focusin', (e) => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t) showTip(t); });
document.addEventListener('focusout', () => { tipBox.hidden = true; });
document.addEventListener('scroll', () => { tipBox.hidden = true; }, true);

/* ------------------------------------------------------------------ *
 * 시작
 * ------------------------------------------------------------------ */
document.documentElement.style.setProperty('--tile', S.tile + 'px');
X.applyTheme(S.theme, S.colors);
renderShell();
render();
