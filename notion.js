// 노션 연동 — 고른 그림 · 캐릭터 · 청크를 노션에 '보기 좋고 복사하기 쉬운 페이지'로 꾸며서 올림 (표가 아니라 페이지)
//   NAI Folio 노트
//   ├ 그림 노트(여러 개): 제목 → [그림 | 프롬프트 복사 칸] → 접힌 네거티브. 프롬프트가 같은 그림은 한 묶음으로
//   ├ 캐릭터 도감: 폴더 → [대표 그림 | 이름 · 복사 칸]
//   └ 청크 모음: 분류 · 하위 폴더 그대로 접었다 펴기
// · 자동으로 올리는 일은 없음. 스튜디오에서 고르고 누를 때만
// · 토큰은 chrome.storage.local 'notion' 에만 두고 api.notion.com 에만 보냄 (백업 파일에는 안 들어감)
import { convertBlob, blobKind, firstTag, modelName } from './shared.js';

const API = 'https://api.notion.com/v1';
const VER = '2026-03-11';
export const NOTION_ORIGIN = 'https://api.notion.com/*';
export const NOTE_TITLE = 'NAI Folio 노트', CHAR_TITLE = '캐릭터 도감', CHUNK_TITLE = '청크 모음';
const MB = 1024 * 1024;

/* ---------- 설정 ---------- */
// { token, workspace, root, url, limit, format, pretty, notes:[{id,name,url}], book:{id,url,at,idx}, chunk:{…} }
export async function getNotion() { return (await chrome.storage.local.get('notion')).notion || {}; }
export async function patchNotion(p) {
  const n = Object.assign(await getNotion(), p);
  await chrome.storage.local.set({ notion: n });
  return n;
}
export const notionReady = (n) => !!(n && n.token && n.root);

/* ---------- 노트에 넣은 그림 기억 (IndexedDB) : '페이지|그림 해시' ---------- */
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
const dget = async (k) => rq((await db()).transaction('pages').objectStore('pages').get(k));
const dset = async (k, v) => rq((await db()).transaction('pages', 'readwrite').objectStore('pages').put(v, k));

/* ---------- 노션 API ---------- */
export class NotionError extends Error {
  constructor(msg, code, status) { super(msg); this.code = code; this.status = status; }
}
function explain(status, code, message, extra) {
  if (extra && extra.block_limit) return '노션 무료 작업공간의 블록 한도를 다 썼어요. 노션에서 요금제를 올리거나 다른 작업공간을 써야 해요';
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
    throw new NotionError(explain(r.status, j.code, j.message, j.additional_data), j.code || '', r.status);
  }
}

/* ---------- 블록 만들기 ---------- */
const plain = (rt) => (rt || []).map((t) => t.plain_text || (t.text && t.text.content) || '').join('');
const text = (s, ann) => { const out = []; for (let i = 0, v = String(s || ''); i < v.length && out.length < 100; i += 2000) out.push(Object.assign({ type: 'text', text: { content: v.slice(i, i + 2000) } }, ann ? { annotations: ann } : {})); return out; };
const B = (type, o) => ({ type, [type]: o });
const para = (s, ann) => B('paragraph', { rich_text: text(s, ann) });
const label = (s, color) => para(s, { bold: true, color: color || 'gray' });
const divider = () => B('divider', {});
const columns = (...cols) => B('column_list', { children: cols.map(([ratio, children]) => B('column', Object.assign({ children }, ratio ? { width_ratio: ratio } : {}))) });
const image = (id) => B('image', { type: 'file_upload', file_upload: { id } });
const emoji = (e) => ({ type: 'emoji', emoji: e });
const callout = (s, icon, color, children) => B('callout', Object.assign({ rich_text: Array.isArray(s) ? s : text(s), icon: emoji(icon), color }, children ? { children } : {}));

// 노션 복사 칸은 긴 줄을 옆으로 밀어야 보여서, 쉼표 뒤에서 줄을 바꿔 줌 (낱말 · 순서는 그대로)
export function prettyPrompt(s, width = 46) {
  return String(s || '').split('\n').map((line) => {
    let out = '', len = 0;
    for (const p of line.split(/(?<=,)\s*/)) {
      if (!p) continue;
      if (len && len + 1 + p.length > width) { out += '\n'; len = 0; } else if (len) { out += ' '; len++; }
      out += p; len += p.length;
    }
    return out;
  }).join('\n').trim();
}
// 색 → 노션 색 이름
export function notionColor(hex) {
  const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
  if (!m) return 'gray';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.12) return 'gray';
  const h = 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
  if (h < 14 || h >= 345) return 'red';
  if (h < 42) return mx < 0.6 ? 'brown' : 'orange';
  if (h < 68) return 'yellow';
  if (h < 170) return 'green';
  if (h < 250) return 'blue';
  if (h < 292) return 'purple';
  return 'pink';
}
const bg = (hex) => notionColor(hex) + '_background';
const maker = (n) => (s, wide) => B('code', { language: 'plain text', rich_text: text(n.pretty === false ? s : prettyPrompt(s, wide ? 78 : 44)) });

const append = (n, parent, children, after) => api(n.token, 'PATCH', `/blocks/${parent}/children`, { body: Object.assign({ children }, after ? { position: after === 'start' ? { type: 'start' } : { type: 'after_block', after_block: { id: after } } } : {}) });
const dropBlock = (n, id) => api(n.token, 'DELETE', '/blocks/' + id, { safe: true }).catch((e) => { if (e.status !== 404 && e.status !== 400) throw e; });
async function kidsOf(token, id) {
  const out = [];
  let cur;
  do {
    const r = await api(token, 'GET', `/blocks/${id}/children?page_size=100${cur ? '&start_cursor=' + cur : ''}`);
    out.push(...(r.results || []));
    cur = r.has_more ? r.next_cursor : null;
  } while (cur);
  return out;
}

/* ---------- 연결 ---------- */
export function pageIdFrom(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const p = s.match(/[?&]p=([0-9a-f]{32})/i);
  const m = p ? [p[1]] : s.split(/[?#]/)[0].replace(/-/g, '').match(/[0-9a-f]{32}$/i);
  if (!m) throw new NotionError('노션 페이지 링크가 아니에요. 페이지 오른쪽 위 공유 → 링크 복사로 가져와 주세요', 'badlink');
  return m[0].toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
const pageUrl = (id) => 'https://www.notion.so/' + String(id).replace(/-/g, '');
const titleOf = (pg) => plain((Object.values(pg.properties || {}).find((p) => p.type === 'title') || {}).title);
const makePage = (token, parent, title, icon, children, cover) => api(token, 'POST', '/pages', { body: Object.assign({ parent, icon: emoji(icon), properties: { title: { title: text(title) } }, children }, cover ? { cover: { type: 'file_upload', file_upload: { id: cover } } } : {}) });

export async function connectNotion({ token, page }) {
  token = String(token || '').trim();
  if (!token) throw new NotionError('노션 토큰을 붙여넣어 주세요', 'notoken');
  const parentId = pageIdFrom(page);
  const me = await api(token, 'GET', '/users/me');
  const bot = me.bot || {};
  const limit = (bot.workspace_limits && bot.workspace_limits.max_file_upload_size_in_bytes) || 5 * MB;
  // 전에 만든 노트가 있으면 이어서 씀
  const r = await api(token, 'POST', '/search', { safe: true, body: { query: NOTE_TITLE, filter: { property: 'object', value: 'page' }, page_size: 50 } });
  const old = (r.results || []).find((x) => x.object === 'page' && !x.in_trash && !x.archived && titleOf(x) === NOTE_TITLE);
  let root = old;
  const n = { token, workspace: bot.workspace_name || '', limit, format: 'webp', pretty: true, notes: [], book: null, chunk: null };
  if (old) {
    for (const b of await kidsOf(token, old.id)) {
      if (b.type !== 'child_page' || b.in_trash || b.archived) continue;
      const o = { id: b.id, name: b.child_page.title, url: pageUrl(b.id) };
      if (o.name === CHAR_TITLE && !n.book) n.book = { ...o, idx: null };
      else if (o.name === CHUNK_TITLE && !n.chunk) n.chunk = { ...o, idx: null };
      else n.notes.push(o);
    }
  } else {
    try {
      root = await makePage(token, parentId ? { type: 'page_id', page_id: parentId } : { type: 'workspace', workspace: true }, NOTE_TITLE, '📒', [
        callout([...text('NovelAI 작업 노트예요. ', { bold: true }), ...text('회색 칸에 마우스를 올리면 오른쪽 위에 복사 버튼이 나와요. 그대로 NovelAI 에 붙여넣으면 돼요.')], '✨', 'yellow_background'),
        divider(),
      ]);
    } catch (e) {
      if (!parentId && e.status === 400) throw new NotionError('이 토큰은 넣을 페이지를 정해 줘야 해요. 노션 페이지 링크를 같이 적어 주세요', 'needpage', 400);
      if (parentId && e.status === 404) throw new NotionError('그 페이지를 찾을 수 없어요. 내부 연결 토큰이면 페이지의 ••• → 연결에서 이 연결을 먼저 추가해 주세요', 'nopage', 404);
      throw e;
    }
  }
  Object.assign(n, { root: root.id, url: root.url || pageUrl(root.id) });
  await chrome.storage.local.set({ notion: n });
  return { n, made: !old };
}
// 페이지가 살아 있는지 (지웠으면 false)
async function pageAlive(n, id) {
  try { const p = await api(n.token, 'GET', '/pages/' + id); return !p.in_trash && !p.archived; } catch (e) { if (e.status === 404) return false; throw e; }
}
async function needRoot(n) {
  if (!notionReady(n)) throw new NotionError('노션이 연결되지 않았어요', 'off');
  if (!await pageAlive(n, n.root)) throw new NotionError('노션에서 NAI Folio 노트를 찾을 수 없어요. 노션 휴지통에서 되살리거나, 연결을 끊고 다시 연결해 주세요', 'gone', 404);
}
const child = (n) => ({ type: 'page_id', page_id: n.root });

/* ---------- 그림 올리기 ---------- */
async function upload(n, blob0, name) {
  const max = Math.min(n.limit || 5 * MB, 20 * MB);
  let blob = blob0;
  if (blobKind(blob) !== 'webp' && (n.format !== 'original' || blob.size > max)) {
    blob = await convertBlob(blob, { format: 'webp', quality: 90, scale: 100, scrub: false });
    name = name.replace(/\.[^.]+$/, '') + '.webp';
  }
  if (blob.size > max) throw new NotionError(`파일이 노션 한도(${Math.floor(max / MB)}MB)보다 커요`, 'toobig');
  const up = await api(n.token, 'POST', '/file_uploads', { safe: true, body: { mode: 'single_part', filename: name, content_type: blob.type } });
  await api(n.token, 'POST', `/file_uploads/${up.id}/send`, { safe: true, form: () => { const f = new FormData(); f.append('file', blob, name); return f; } });
  return up.id;
}
const shaOf = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
const fatal = (e) => e.status === 401 || e.status === 403 || e.code === 'network' || e.code === 'gone' || /storage|quota/i.test(e.message);

export const recKey = (r) => `${r.path}|${r.mtime}|${r.size}`;

/* ---------- 그림 노트 ---------- */
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// 캐릭터 목록에 있는 내용과 같은 캐릭터 프롬프트면 그 이름을 씀. chars: [{ name, src(청크를 펼친 글) }]
export function charMatcher(chars) {
  const list = (chars || []).map((c) => [norm(c.src), c]).filter(([k, c]) => k.length >= 8 && c.name);
  return (txt) => { const k = norm(txt); const hit = list.find(([x]) => x === k) || list.find(([x]) => x.length >= 24 && k.includes(x)); return hit ? hit[1] : null; };
}
// 프롬프트가 같은 그림끼리 묶음 (시드만 다른 것)
export function groupPics(recs) {
  const map = new Map();
  for (const r of recs) {
    const m = r.meta || {};
    const k = m.prompt || (m.chars || []).length ? JSON.stringify([m.prompt, m.chars || [], m.neg || '', m.charNegs || []]) : 'x' + r.path;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.values()];
}
function picBlocks(n, group, ups, who) {
  const code = maker(n), m = group[0].meta || {}, multi = ups.length > 1;
  const names = [...new Set((m.chars || []).map((c) => (who(c) || {}).name).filter(Boolean))];
  const tags = String(m.prompt || '').split(/[,\n|]/).map(firstTag).filter(Boolean).slice(0, 3).join(', ');
  const title = (names.join(' · ') || tags || group[0].name.replace(/\.[^.]+$/, '')).slice(0, 100);
  const facts = [
    m.w && m.h ? `${m.w}×${m.h}` : '', m.modelName || (m.model ? modelName(m.model) || m.model : ''), m.steps ? `${m.steps}스텝` : '', m.scale != null && m.scale !== '' ? `가이던스 ${m.scale}` : '', m.sampler || '',
    group.some((r) => r.meta && r.meta.seed != null) ? '시드 ' + group.map((r) => r.meta && r.meta.seed).filter((x) => x != null).join(', ') : '',
  ].filter(Boolean).join('  ·  ');
  const body = [];
  if (m.prompt) body.push(label('프롬프트', 'blue'), code(m.prompt, multi));
  (m.chars || []).forEach((c, i) => { const w = who(c); if (c) body.push(label(`캐릭터 ${i + 1}${w ? ' · ' + w.name : ''}`, 'orange'), code(c, multi)); });
  if (facts) body.push(para(facts, { color: 'gray' }));
  if (!body.length) body.push(para('생성 정보가 없는 그림이에요', { color: 'gray' }));
  const out = [B('heading_2', { rich_text: text(title) })];
  if (!multi) out.push(columns([0.4, [image(ups[0])]], [0.6, body]));
  else {
    const c = Math.min(3, ups.length), cols = Array.from({ length: c }, () => []);
    ups.forEach((id, i) => cols[i % c].push(image(id)));
    out.push(columns(...cols.map((x) => [0, x])), ...body);
  }
  const neg = [];
  if (m.neg) neg.push(code(m.neg, true));
  (m.charNegs || []).forEach((c, i) => { if (c) neg.push(label(`캐릭터 ${i + 1}`), code(c, true)); });
  if (neg.length) out.push(B('toggle', { rich_text: text('네거티브', { color: 'gray' }), children: neg }));
  out.push(divider());
  return out;
}
// note: { id } 있는 노트에 이어서 | { name } 새 노트. recs: [{ path, name, meta, file() }]
export async function addPictures({ note, recs, chars, onProgress, stopped }) {
  let n = await getNotion();
  await needRoot(n);
  const st = { ok: 0, dup: 0, fail: 0, why: '', note: null }, who = charMatcher(chars);
  let pg = note.id ? (n.notes || []).find((x) => x.id === note.id) : null;
  if (pg && !await pageAlive(n, pg.id)) {
    await patchNotion({ notes: n.notes.filter((x) => x.id !== pg.id) });
    throw new NotionError('그 노트는 노션에서 지워졌어요. 다른 노트를 골라 주세요', 'notegone');
  }
  for (const group of groupPics(recs)) {
    if (stopped()) break;
    const res = await Promise.all(group.map(async (r) => {
      try {
        const f = await r.file(), sha = await shaOf(f);
        if (pg && await dget(`${pg.id}|${sha}`)) { st.dup++; return null; }
        return { sha, r, id: await upload(n, f, r.name) };
      } catch (e) { st.fail++; st.why = e.message; if (fatal(e)) st.halt = true; return null; } finally { onProgress(); }
    }));
    const got = res.filter(Boolean);
    if (got.length) {
      try {
        const blocks = picBlocks(n, got.map((x) => x.r), got.map((x) => x.id), who);
        if (!pg) {
          const p = await makePage(n.token, child(n), note.name, '🖼️', [B('table_of_contents', { color: 'gray' }), divider()], got[0].id); // 첫 그림을 표지로
          pg = { id: p.id, name: note.name, url: p.url || pageUrl(p.id) };
          n = await patchNotion({ notes: [...((await getNotion()).notes || []), pg] });
        }
        await append(n, pg.id, blocks);
        for (const x of got) await dset(`${pg.id}|${x.sha}`, 1);
        st.ok += got.length;
      } catch (e) { st.fail += got.length; st.why = e.message; if (fatal(e)) st.halt = true; }
    }
    if (st.halt) break;
  }
  st.note = pg;
  return st;
}

/* ---------- 도감 · 청크: 바뀐 것만 고침 ----------
 * entries: [{ key, hash, build: async () => block, fill?: async (id) => {} }] — 하나가 페이지 맨 위 단계의 블록 하나
 * idx: { key: { id, h } } — 노션에서 손으로 꾸민 다른 부분은 건드리지 않음 */
async function syncPage(field, title, icon, intro, entries, { onProgress, stopped }) {
  const n = await getNotion();
  await needRoot(n);
  let cur = n[field];
  if (cur && !await pageAlive(n, cur.id)) cur = null;
  if (!cur) {
    const p = await makePage(n.token, child(n), title, icon, [intro]);
    cur = { id: p.id, url: p.url || pageUrl(p.id), idx: {} };
  } else if (!cur.idx) { // 다른 컴퓨터에서 만든 것 → 무엇이 어디 있는지 몰라서 비우고 새로
    for (const b of await kidsOf(n.token, cur.id)) await dropBlock(n, b.id);
    await append(n, cur.id, [intro]);
    cur.idx = {};
  }
  const save = () => patchNotion({ [field]: cur });
  await save();
  const st = { made: 0, same: 0, gone: 0, url: cur.url };
  const live = new Set((await kidsOf(n.token, cur.id)).map((b) => b.id));
  const keys = new Set(entries.map((e) => e.key));
  for (const k of Object.keys(cur.idx)) if (!keys.has(k)) { await dropBlock(n, cur.idx[k].id); delete cur.idx[k]; st.gone++; }
  let prev = '';
  for (const e of entries) {
    if (stopped()) break;
    const had = cur.idx[e.key];
    if (had && had.h === e.hash && live.has(had.id)) { prev = had.id; st.same++; onProgress(); continue; }
    const block = await e.build(n);
    const r = await append(n, cur.id, [block], prev || undefined);
    const id = r.results[0].id;
    if (e.fill) await e.fill(n, id);
    if (had) await dropBlock(n, had.id); // 새것을 넣은 뒤에 옛것을 지움 (도중에 끊겨도 사라지지 않게)
    cur.idx[e.key] = { id, h: e.hash };
    prev = id;
    st.made++;
    await save();
    onProgress();
  }
  cur.at = Date.now();
  await save();
  return st;
}

// folders: [{ id, name, color, chars: [{ id, name, gender, color, src, uc, pic: { key, name, file() } | null }] }]
export function syncCharacters(folders, opt) {
  const entries = [];
  for (const f of folders) {
    entries.push({ key: 'f:' + f.id, hash: JSON.stringify([f.name, f.color]), build: async () => B('heading_2', { rich_text: text(f.name), color: bg(f.color) }) });
    for (const c of f.chars) {
      entries.push({
        key: 'c:' + c.id, hash: JSON.stringify([c.name, c.gender, c.color, c.src, c.uc, c.pic && c.pic.key, opt.pretty]),
        async build(n) {
          const code = maker(n), wide = !c.pic;
          const body = [code(c.src || ' ', wide)];
          if (c.uc) body.push(label('네거티브'), code(c.uc, wide));
          const icon = c.gender === 'Female' ? '👩' : c.gender === 'Male' ? '👨' : '🙂';
          if (!c.pic) return callout(text(c.name, { bold: true }), icon, bg(c.color), body);
          const up = await upload(n, await c.pic.file(), c.pic.name);
          return columns([0.3, [image(up)]], [0.7, [callout(text(c.name, { bold: true }), icon, bg(c.color)), ...body]]);
        },
      });
    }
  }
  return syncPage('book', CHAR_TITLE, '👥', callout('자주 쓰는 캐릭터예요. 칸을 복사해서 NovelAI 캐릭터 프롬프트에 붙여넣으세요.', '💡', 'gray_background'), entries, opt);
}
// cats: [{ id, name, color, items: [{ label, text, color }], subs: [같은 모양] }]
export function syncChunks(cats, opt) {
  const item = (n, x) => callout(text(x.label, { bold: true }), '🧩', bg(x.color), [maker(n)(x.text || ' ', true)]);
  const fill = async (n, id, c, from) => {
    for (let i = from; i < c.items.length; i += 50) await append(n, id, c.items.slice(i, i + 50).map((x) => item(n, x)));
    for (const s of c.subs) {
      const r = await append(n, id, [B('toggle', { rich_text: text('📁 ' + s.name, { bold: true }), children: s.items.length ? s.items.slice(0, 50).map((x) => item(n, x)) : undefined })]);
      await fill(n, r.results[0].id, s, 50);
    }
  };
  const entries = cats.map((c) => ({
    key: 'k:' + c.id, hash: JSON.stringify([c, opt.pretty]),
    build: async (n) => B('heading_2', Object.assign({ rich_text: text(`${c.name}`), color: bg(c.color), is_toggleable: true }, c.items.length ? { children: c.items.slice(0, 50).map((x) => item(n, x)) } : {})),
    fill: (n, id) => fill(n, id, c, 50),
  }));
  return syncPage('chunk', CHUNK_TITLE, '🧩', callout('분류를 눌러 펼치고, 칸을 복사해서 쓰세요.', '💡', 'gray_background'), entries, opt);
}
