// 노션 연동 — 저장한 그림을 노션 데이터베이스('NAI Folio 그림 보관함')에 폴더 · 캐릭터 · 모델별로 정리해서 올림
// studio.js(직접 올리기) 와 background.js(저장할 때 자동으로 올리기) 가 같이 씀
// · 토큰은 chrome.storage.local 'notion' 에만 두고 api.notion.com 에만 보냄 (백업 파일에는 안 들어감)
// · 같은 그림은 파일 내용(SHA-256)으로 알아봐서 두 번 올리지 않음. 폴더만 옮겼으면 노션의 폴더 칸만 고침
import { convertBlob, blobKind, firstTag, modelName } from './shared.js';

const API = 'https://api.notion.com/v1';
const VER = '2026-03-11';
export const NOTION_ORIGIN = 'https://api.notion.com/*';
export const NOTION_TITLE = 'NAI Folio 그림 보관함';
const MB = 1024 * 1024;

/* ---------- 설정 ---------- */
// { token, workspace, db, ds, url, props:{키:속성id}, limit, auto, format, err }
export async function getNotion() { return (await chrome.storage.local.get('notion')).notion || {}; }
export async function patchNotion(p) {
  const n = Object.assign(await getNotion(), p);
  await chrome.storage.local.set({ notion: n });
  return n;
}
export const notionReady = (n) => !!(n && n.token && n.ds);

/* ---------- 올린 그림 기억 (IndexedDB — 스튜디오와 백그라운드가 같이 씀) ---------- */
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('nai-notion', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('pages'); r.result.createObjectStore('seen'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    });
  }
  return dbp;
}
const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dget = async (st, k) => rq((await db()).transaction(st).objectStore(st).get(k));
const dset = async (st, k, v) => rq((await db()).transaction(st, 'readwrite').objectStore(st).put(v, k));
// 이 보관함에 이미 올린 파일들 (경로|수정시각|크기)
export async function seenSet(ds) {
  const keys = await rq((await db()).transaction('seen').objectStore('seen').getAllKeys());
  return new Set(keys.filter((k) => k.startsWith(ds + '|')).map((k) => k.slice(ds.length + 1)));
}

/* ---------- 노션 API ---------- */
export class NotionError extends Error {
  constructor(msg, code, status) { super(msg); this.code = code; this.status = status; }
}
function explain(status, code, message) {
  if (status === 401) return '노션 토큰이 맞지 않아요. 다시 만들어서 붙여넣어 주세요';
  if (status === 403) return '이 토큰으로는 할 수 없는 일이에요. 토큰의 권한(내용 읽기 · 넣기 · 고치기)을 확인해 주세요';
  if (status === 404) return '노션에서 찾을 수 없어요. 지워졌거나 이 토큰에 연결되지 않은 페이지예요';
  if (status === 429 || status === 529) return '노션이 바빠요. 잠시 뒤에 다시 해 주세요';
  if (status >= 500) return '노션 서버에 문제가 있어요. 잠시 뒤에 다시 해 주세요';
  return '노션이 거절했어요: ' + (message || code || status);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 요청 사이 간격 (무료 요금제는 1분에 180번까지)
let slot = 0;
async function pace() {
  const now = Date.now(), at = Math.max(now, slot);
  slot = at + 350;
  if (at > now) await wait(at - now);
}
// safe: 서버 오류 때 다시 보내도 같은 게 두 개 생길 걱정이 없는 요청
async function api(token, method, path, { body, form, safe } = {}) {
  const again = safe || method === 'GET';
  for (let i = 0; ; i++) {
    await pace();
    let r;
    try {
      r = await fetch(API + path, {
        method,
        headers: Object.assign({ Authorization: 'Bearer ' + token, 'Notion-Version': VER }, form ? {} : body ? { 'Content-Type': 'application/json' } : {}),
        body: form ? form() : body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(120000),
        credentials: 'omit',
      });
    } catch (e) {
      if (again && i < 3) { await wait(1000 * 2 ** i); continue; }
      throw new NotionError('노션에 연결하지 못했어요. 인터넷 연결을 확인해 주세요', 'network', 0);
    }
    if (r.ok) return r.json();
    const j = await r.json().catch(() => ({}));
    if ((r.status === 429 || r.status === 529) && i < 6) {
      const sec = Number(r.headers.get('Retry-After')) || (j.additional_data && Number(j.additional_data.retry_after)) || 2 ** i;
      if (sec <= 90) { slot = Math.max(slot, Date.now() + sec * 1000); continue; }
    }
    if (r.status >= 500 && again && i < 3) { await wait(1000 * 2 ** i); continue; }
    throw new NotionError(explain(r.status, j.code, j.message), j.code || '', r.status);
  }
}

/* ---------- 보관함 (데이터베이스) ---------- */
// [키, 노션에 보이는 이름, 종류]
const PROPS = [
  ['name', '이름', 'title'], ['img', '그림', 'files'], ['folder', '폴더', 'select'], ['chars', '캐릭터', 'multi_select'],
  ['fav', '즐겨찾기', 'checkbox'], ['made', '만든 날', 'date'], ['model', '모델', 'select'], ['orient', '방향', 'select'],
  ['size', '크기', 'rich_text'], ['seed', '시드', 'number'], ['steps', '스텝', 'number'], ['cfg', '가이던스', 'number'],
  ['sampler', '샘플러', 'select'], ['path', '파일 위치', 'rich_text'], ['nid', 'NAI ID', 'rich_text'],
];
const plain = (rt) => (rt || []).map((t) => t.plain_text || (t.text && t.text.content) || '').join('');
const text = (s) => { const out = []; for (let i = 0, v = String(s || ''); i < v.length && out.length < 100; i += 2000) out.push({ type: 'text', text: { content: v.slice(i, i + 2000) } }); return out; };

export function pageIdFrom(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const p = s.match(/[?&]p=([0-9a-f]{32})/i);
  const m = p ? [p[1]] : s.split(/[?#]/)[0].replace(/-/g, '').match(/[0-9a-f]{32}$/i);
  if (!m) throw new NotionError('노션 페이지 링크가 아니에요. 페이지 오른쪽 위 공유 → 링크 복사로 가져와 주세요', 'badlink');
  return m[0].toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
const mapProps = (properties, prev) => {
  const list = Object.entries(properties || {}).map(([name, p]) => ({ name, id: p.id, type: p.type }));
  const out = {};
  for (const [k, name, type] of PROPS) {
    // 노션에서 칸 이름을 바꿔도 되게 id 로 찾고, 처음이면 이름으로
    const hit = (prev && prev[k] && list.find((x) => x.id === prev[k] && x.type === type)) || list.find((x) => x.name === name && x.type === type);
    if (hit) out[k] = hit.id;
  }
  const t = list.find((x) => x.type === 'title');
  if (t) out.name = t.id;
  return out;
};

async function findExisting(token) {
  const r = await api(token, 'POST', '/search', { safe: true, body: { query: NOTION_TITLE, filter: { property: 'object', value: 'data_source' }, page_size: 50 } });
  return (r.results || []).find((x) => x.object === 'data_source' && !x.in_trash && !x.archived && plain(x.title) === NOTION_TITLE && x.properties && x.properties['NAI ID']) || null;
}
async function makeViews(token, dbId, ds, props) {
  const cover = { type: 'property', property_id: props.img };
  const show = (...ks) => Object.entries(props).map(([k, id]) => ({ property_id: id, visible: ks.includes(k) }));
  const sorts = [{ property: props.made, direction: 'descending' }];
  const base = { database_id: dbId, data_source_id: ds, sorts };
  const group = (k, type) => ({ type, property_id: props[k], sort: { type: 'ascending' }, hide_empty_groups: true });
  const board = (name, k, type) => ({ ...base, name, type: 'board', configuration: { type: 'board', group_by: group(k, type), cover, cover_size: 'medium', cover_aspect: 'contain', properties: show('name', 'made') } });
  const gallery = (name, x) => ({ ...base, name, type: 'gallery', configuration: { type: 'gallery', cover, cover_size: 'medium', cover_aspect: 'contain', properties: show('name', 'folder', 'chars') }, ...x });
  const failed = [];
  // 갤러리를 맨 앞에 (처음 열면 그림부터 보이게)
  for (const v of [gallery('전체 그림', { position: { type: 'start' } }), board('폴더별', 'folder', 'select'), board('캐릭터별', 'chars', 'multi_select'), gallery('즐겨찾기', { filter: { property: props.fav, checkbox: { equals: true } } })]) {
    try { await api(token, 'POST', '/views', { body: v }); } catch (e) { failed.push(v.name); console.warn('[NAI Folio] 노션 보기', v.name, e.message); }
  }
  return failed;
}
// 예전에 만든 보관함이면 이미 올린 그림 목록을 되살림 (다른 컴퓨터 · 다시 설치한 뒤에도 두 번 안 올라가게)
async function rebuildIndex(token, ds, props) {
  if (!props.nid) return 0;
  let cur, n = 0;
  do {
    const r = await api(token, 'POST', `/data_sources/${ds}/query`, { safe: true, body: Object.assign({ page_size: 100 }, cur ? { start_cursor: cur } : {}) });
    for (const pg of r.results || []) {
      const val = (id) => plain((Object.values(pg.properties || {}).find((p) => p.id === id) || {}).rich_text);
      const sha = val(props.nid);
      if (sha) { await dset('pages', `${ds}|${sha}`, { id: pg.id, dir: val(props.path).split('/').slice(0, -1).join('/') }); n++; }
    }
    cur = r.has_more ? r.next_cursor : null;
  } while (cur);
  return n;
}
export async function connectNotion({ token, page }) {
  token = String(token || '').trim();
  if (!token) throw new NotionError('노션 토큰을 붙여넣어 주세요', 'notoken');
  const parentId = pageIdFrom(page);
  const me = await api(token, 'GET', '/users/me');
  const bot = me.bot || {};
  const limit = (bot.workspace_limits && bot.workspace_limits.max_file_upload_size_in_bytes) || 5 * MB;
  const old = await findExisting(token);
  let dbId, ds, url, props, failed = [], known = 0;
  if (old) {
    ds = old.id;
    dbId = (old.parent && old.parent.database_id) || '';
    const d = dbId ? await api(token, 'GET', '/databases/' + dbId) : {};
    url = d.url || old.url || '';
    props = mapProps(old.properties);
    known = await rebuildIndex(token, ds, props);
  } else {
    let d;
    try {
      d = await api(token, 'POST', '/databases', { body: {
        parent: parentId ? { type: 'page_id', page_id: parentId } : { type: 'workspace', workspace: true },
        title: text(NOTION_TITLE), icon: { type: 'emoji', emoji: '🎨' },
        initial_data_source: { properties: Object.fromEntries(PROPS.map(([, name, type]) => [name, { type, [type]: type === 'number' ? { format: 'number' } : {} }])) },
      } });
    } catch (e) {
      if (!parentId && e.status === 400) throw new NotionError('이 토큰은 넣을 페이지를 정해 줘야 해요. 노션 페이지 링크를 같이 적어 주세요', 'needpage', 400);
      if (parentId && e.status === 404) throw new NotionError('그 페이지를 찾을 수 없어요. 내부 연결 토큰이면 페이지의 ••• → 연결에서 이 연결을 먼저 추가해 주세요', 'nopage', 404);
      throw e;
    }
    dbId = d.id; url = d.url || '';
    ds = d.data_sources[0].id;
    props = mapProps((await api(token, 'GET', '/data_sources/' + ds)).properties);
    failed = await makeViews(token, dbId, ds, props);
  }
  const cur = await getNotion();
  const n = { token, workspace: bot.workspace_name || '', db: dbId, ds, url, props, limit, auto: !!cur.auto, format: cur.format || 'original', err: '' };
  await chrome.storage.local.set({ notion: n });
  return { n, made: !old, known, failed };
}
// 올리기 전에: 보관함이 그대로 있는지, 칸이 바뀌지 않았는지
export async function openStore() {
  const n = await getNotion();
  if (!notionReady(n)) throw new NotionError('노션이 연결되지 않았어요', 'off');
  const d = await api(n.token, 'GET', '/data_sources/' + n.ds);
  if (d.in_trash || d.archived) throw new NotionError('노션 보관함이 휴지통에 있어요. 노션에서 되살리거나 새로 만들어 주세요', 'trashed');
  const props = mapProps(d.properties, n.props);
  if (JSON.stringify(props) !== JSON.stringify(n.props)) await patchNotion({ props });
  const { charLib } = await chrome.storage.local.get('charLib');
  return Object.assign(n, { props, who: charMatcher(charLib) });
}

/* ---------- 정리 규칙 ---------- */
const DATEISH = /^(\d{4}([-._]?\d{1,2}){0,2}|\d{1,2})([년월일]|$)/;
const opt = (s) => String(s || '').replace(/,/g, '·').replace(/\s+/g, ' ').trim().slice(0, 100); // 노션 선택지엔 쉼표를 못 씀
// 폴더 칸: 날짜뿐인 폴더는 빼고 (만든 날 칸이 따로 있어서) '작업 / 캐릭터' 처럼
export const folderLabel = (dir) => opt(String(dir || '').split('/').filter((p) => p && !DATEISH.test(p)).join(' / ')) || '분류 없음';
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// 캐릭터 목록에 있는 내용과 같은 캐릭터 프롬프트면 그 이름을 씀
function charMatcher(lib) {
  const list = ((lib && lib.chars) || []).map((c) => [norm(String(c.src || '').replace(/⟦[^⟧]*⟧/g, '')), c.name]).filter(([k, n]) => k.length >= 8 && n);
  return (txt) => { const k = norm(txt); const hit = list.find(([x]) => x === k) || list.find(([x]) => x.length >= 24 && k.includes(x)); return hit ? hit[1] : ''; };
}
function describe(n, rec) {
  const m = rec.meta || {};
  const names = [...new Set([...(m.chars || []).map(n.who || (() => '')), ...(m.snips || [])].map(opt).filter(Boolean))].slice(0, 20);
  const w = +(rec.w || m.w) || 0, h = +(rec.h || m.h) || 0;
  const tags = String(m.prompt || '').split(/[,\n|]/).map(firstTag).filter(Boolean).slice(0, 3).join(', ');
  const num = (v) => (v != null && v !== '' && Number.isFinite(+v) ? +v : null);
  const file = rec.name.replace(/\.[^.]+$/, '');
  return { m, names, w, h, title: ((names.join(' · ') || tags || file)).slice(0, 120), num, model: opt(m.modelName || (m.model ? modelName(m.model) || m.model : '')) };
}
const isoLocal = (t) => { const d = new Date(t), p = (x) => String(x).padStart(2, '0'), z = -d.getTimezoneOffset(); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${z < 0 ? '-' : '+'}${p(Math.floor(Math.abs(z) / 60))}:${p(Math.abs(z) % 60)}`; };
const only = (n, o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => n.props[k] && v !== undefined).map(([k, v]) => [n.props[k], v])); // 노션에서 지운 칸은 건너뜀
const placeProps = (rec) => ({ folder: { select: { name: folderLabel(rec.dirPath) } }, path: { rich_text: text((rec.dirPath ? rec.dirPath + '/' : '') + rec.name) } });
function pageBody(n, rec, sha, upId) {
  const d = describe(n, rec), m = d.m;
  const sel = (v) => (v ? { select: { name: opt(v) } } : undefined);
  const nu = (v) => (d.num(v) == null ? undefined : { number: d.num(v) });
  const code = (s) => ({ type: 'code', code: { language: 'plain text', rich_text: text(s) } }); // 노션에서 복사 버튼이 붙음
  const h3 = (s) => ({ type: 'heading_3', heading_3: { rich_text: text(s) } });
  const kids = [{ type: 'image', image: { type: 'file_upload', file_upload: { id: upId } } }];
  if (m.prompt) kids.push(h3('프롬프트'), code(m.prompt));
  (m.chars || []).forEach((c, i) => {
    const nm = n.who ? n.who(c) : '';
    if (c) kids.push(h3(`캐릭터 ${i + 1}${nm ? ' · ' + nm : ''}`), code(c));
    if ((m.charNegs || [])[i]) kids.push(h3(`캐릭터 ${i + 1} 네거티브`), code(m.charNegs[i]));
  });
  if (m.neg) kids.push(h3('네거티브'), code(m.neg));
  return {
    parent: { type: 'data_source_id', data_source_id: n.ds },
    properties: only(n, {
      name: { title: text(d.title) },
      img: { files: [{ type: 'file_upload', file_upload: { id: upId }, name: rec.name.slice(0, 100) }] },
      ...placeProps(rec),
      chars: d.names.length ? { multi_select: d.names.map((x) => ({ name: x })) } : undefined,
      made: { date: { start: isoLocal(rec.t || Date.now()) } },
      model: sel(d.model), orient: sel(d.w && d.h ? (d.w > d.h ? '가로' : d.w < d.h ? '세로' : '정사각') : ''),
      size: d.w && d.h ? { rich_text: text(`${d.w}×${d.h}`) } : undefined,
      seed: nu(m.seed), steps: nu(m.steps), cfg: nu(m.scale), sampler: sel(m.sampler),
      nid: { rich_text: text(sha) },
    }),
    children: kids.slice(0, 100),
  };
}

/* ---------- 한 장 올리기 ---------- */
export const recKey = (r) => `${r.path}|${r.mtime}|${r.size}`;
// n: openStore() 결과 · rec: { blob, name, dirPath, meta, t, w, h, key } → 'new' | 'moved' | 'same'
export async function uploadOne(n, rec) {
  const buf = await rec.blob.arrayBuffer();
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  // 자동 올리기와 직접 올리기가 같은 그림을 동시에 만나도 한 번만
  return navigator.locks.request('nai-notion-' + sha, async () => {
    const pk = `${n.ds}|${sha}`, seen = async (v) => { if (rec.key) await dset('seen', `${n.ds}|${rec.key}`, 1); return v; };
    const had = await dget('pages', pk);
    if (had) {
      if ((had.dir || '') === (rec.dirPath || '')) return seen('same');
      try { await api(n.token, 'PATCH', '/pages/' + had.id, { safe: true, body: { properties: only(n, placeProps(rec)) } }); } catch (e) {
        if (e.status !== 404 && e.status !== 400) throw e; // 노션에서 지운 그림 → 다시 올리지 않고 그대로 둠
      }
      await dset('pages', pk, { id: had.id, dir: rec.dirPath || '' });
      return seen('moved');
    }
    const max = Math.min(n.limit || 5 * MB, 20 * MB);
    let blob = new Blob([buf], { type: rec.blob.type || 'image/png' }), name = rec.name;
    if (blobKind(blob) !== 'webp' && (n.format === 'webp' || blob.size > max)) {
      blob = await convertBlob(blob, { format: 'webp', quality: 92, scale: 100, scrub: false });
      name = name.replace(/\.[^.]+$/, '') + '.webp';
    }
    if (blob.size > max) throw new NotionError(`파일이 노션 한도(${Math.floor(max / MB)}MB)보다 커요`, 'toobig');
    const up = await api(n.token, 'POST', '/file_uploads', { safe: true, body: { mode: 'single_part', filename: name, content_type: blob.type } });
    await api(n.token, 'POST', `/file_uploads/${up.id}/send`, { safe: true, form: () => { const f = new FormData(); f.append('file', blob, name); return f; } });
    let pg;
    try { pg = await api(n.token, 'POST', '/pages', { body: pageBody(n, rec, sha, up.id) }); } catch (e) {
      // 끊기거나 서버 오류면 이미 만들어졌을 수도 있음 → 찾아보고 없을 때만 실패로 (다음에 다시 올림)
      if (e.status && e.status < 500) throw e;
      if (n.props.nid) {
        await wait(1500);
        const q = await api(n.token, 'POST', `/data_sources/${n.ds}/query`, { safe: true, body: { filter: { property: n.props.nid, rich_text: { equals: sha } }, page_size: 1 } });
        pg = (q.results || [])[0];
      }
      if (!pg) throw e;
    }
    await dset('pages', pk, { id: pg.id, dir: rec.dirPath || '' });
    return seen('new');
  });
}
