// 노션 연동 — 고른 그림 · 캐릭터 · 청크를 노션에 '보기 좋고 복사하기 쉬운 페이지'로 꾸며서 올림 (표가 아니라 페이지)
//   NAI Folio 노트 (연한 표지 · 아이콘 · 메뉴판)
//   ├ 메뉴(여러 개): 갤러리 번호 카드 + 인원수 · 해상도 · 캐릭터 · 그림체 · 주의필요 탭 → 열면 큰 그림과 프롬프트 복사 칸. 프롬프트가 같은 그림은 카드 하나로
//   ├ 캐릭터 도감: 폴더 → [대표 그림 | 이름 · 복사 칸]
//   └ 청크 모음: 분류 · 하위 폴더 그대로 접었다 펴기
// · 자동으로 올리는 일은 없음. 스튜디오에서 고르고 누를 때만
// · 토큰은 chrome.storage.local 'notion' 에만 두고 api.notion.com 에만 보냄 (백업 파일에는 안 들어감)
import { convertBlob, blobKind, firstTag, modelName, makeThumb } from './shared.js';
import { splitPrompt, dropArtists } from './split.js';

const API = 'https://api.notion.com/v1';
const VER = '2026-03-11';
export const NOTION_ORIGIN = 'https://api.notion.com/*';
export const NOTE_TITLE = 'NAI Folio 노트', CHAR_TITLE = '캐릭터 도감', CHUNK_TITLE = '청크 모음';
const MB = 1024 * 1024;

/* ---------- 설정 ---------- */
// { token, workspace, root, url, limit, format, pretty, theme, title:'num'|'name', notes:[{id,ds,name,url,icon}], book:{id,url,at,idx}, chunk:{…} }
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

/* ---------- 겉모습 ---------- */
export const THEMES = {
  berry: { name: '딸기', color: '#fbe1e6', icon: '🍰', mark: '🍓', call: 'pink_background' },
  cream: { name: '크림', color: '#fdeee1', icon: '🧁', mark: '🍑', call: 'orange_background' },
  mint: { name: '말차', color: '#e0f2e7', icon: '🍵', mark: '🌿', call: 'green_background' },
  sky: { name: '소다', color: '#e0eefb', icon: '🍧', mark: '🫧', call: 'blue_background' },
  grape: { name: '포도', color: '#ece4f8', icon: '🍇', mark: '🔮', call: 'purple_background' },
  choco: { name: '초코', color: '#ecdfd2', icon: '🍫', mark: '🤎', call: 'brown_background' },
};
export const MENU_ICONS = ['🍮', '🍩', '🍪', '🍦', '🥞', '🍡', '🍒', '🌸', '☀️', '🍁', '🎃', '🎄', '💝', '🌙', '⭐', '🐰'];
const themeOf = (n) => THEMES[n.theme] || THEMES.berry;
// 표지: 테마 색으로 채운 그림을 만들어 올림
async function coverUp(n) {
  const c = new OffscreenCanvas(1500, 600), x = c.getContext('2d');
  x.fillStyle = themeOf(n).color;
  x.fillRect(0, 0, 1500, 600);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const up = await api(n.token, 'POST', '/file_uploads', { safe: true, body: { mode: 'single_part', filename: 'cover.png', content_type: 'image/png' } });
  await api(n.token, 'POST', `/file_uploads/${up.id}/send`, { safe: true, form: () => { const f = new FormData(); f.append('file', blob, 'cover.png'); return f; } });
  return up.id;
}
const coverOf = (id) => ({ type: 'file_upload', file_upload: { id } });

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
const makePage = (token, parent, title, icon, children, cover) => api(token, 'POST', '/pages', { body: Object.assign({ parent, icon: emoji(icon), properties: { title: { title: text(title) } }, children }, cover ? { cover: coverOf(cover) } : {}) });

const INTRO = '내 NovelAI 프롬프트 모음. 회색 칸의 복사를 누르면 돼요', MENU_HEAD = '🧁 메뉴판';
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
  const n = { token, workspace: bot.workspace_name || '', limit, format: 'webp', pretty: true, theme: 'berry', title: 'num', notes: [], book: null, chunk: null };
  const t = themeOf(n);
  if (old) {
    for (const b of await kidsOf(token, old.id)) {
      if (b.in_trash || b.archived) continue;
      if (b.type === 'child_database') { // 메뉴
        const d = await api(token, 'GET', '/databases/' + b.id), ds = (d.data_sources || [])[0];
        if (ds) n.notes.push({ id: b.id, ds: ds.id, name: plain(d.title) || b.child_database.title, url: d.url || pageUrl(b.id), icon: (d.icon && d.icon.emoji) || '🍮' });
      } else if (b.type === 'child_page') {
        const o = { id: b.id, name: b.child_page.title, url: pageUrl(b.id) };
        if (o.name === CHAR_TITLE && !n.book) n.book = { ...o, idx: null };
        else if (o.name === CHUNK_TITLE && !n.chunk) n.chunk = { ...o, idx: null };
      }
    }
  } else {
    const cv = await coverUp(n);
    try {
      root = await makePage(token, parentId ? { type: 'page_id', page_id: parentId } : { type: 'workspace', workspace: true }, NOTE_TITLE, t.icon, [
        callout(INTRO, t.mark, t.call),
        B('heading_3', { rich_text: text(MENU_HEAD) }),
      ], cv);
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
// 겉모습 바꾸기: 노트와 메뉴 · 도감 · 청크의 표지, 안내 칸 색 (직접 고친 글은 그대로)
export async function applyTheme(theme) {
  const n = Object.assign(await getNotion(), { theme });
  await needRoot(n);
  const t = themeOf(n), cover = coverOf(await coverUp(n));
  await api(n.token, 'PATCH', '/pages/' + n.root, { safe: true, body: { icon: emoji(t.icon), cover } });
  const kids = await kidsOf(n.token, n.root), c = kids.find((b) => b.type === 'callout');
  if (c) await api(n.token, 'PATCH', '/blocks/' + c.id, { safe: true, body: { callout: { icon: emoji(t.mark), color: t.call } } });
  if (!kids.some((b) => /^heading_/.test(b.type) && plain(b[b.type].rich_text) === MENU_HEAD)) await append(n, n.root, [B('heading_3', { rich_text: text(MENU_HEAD) })], c ? c.id : 'start');
  const skip = (e) => { if (e.status !== 404 && e.status !== 400) throw e; }; // 노션에서 지운 건 건너뜀
  for (const x of n.notes || []) if (x.ds) await api(n.token, 'PATCH', '/databases/' + x.id, { safe: true, body: { cover } }).catch(skip);
  for (const x of [n.book, n.chunk]) if (x) await api(n.token, 'PATCH', '/pages/' + x.id, { safe: true, body: { cover } }).catch(skip);
  return patchNotion({ theme });
}
const child = (n) => ({ type: 'page_id', page_id: n.root });

/* ---------- 그림 올리기 ---------- */
// clean: 글에서 무언가를 빼고 올릴 때 — 그림 파일 안(PNG 글자 · EXIF · 투명도에 숨긴 정보)과 파일 이름에 남은 프롬프트까지 지움
async function upload(n, blob0, name, clean) {
  const max = Math.min(n.limit || 5 * MB, 20 * MB);
  let blob = blob0;
  if (clean) { blob = await convertBlob(blob, { format: 'webp', quality: 92, scale: 100, scrub: true }); name = 'image.webp'; }
  else if (blobKind(blob) !== 'webp' && (n.format !== 'original' || blob.size > max)) {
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

/* ---------- 메뉴 (그림 카드) ---------- */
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
// 올릴 때 고르는 것. style: 'split' 따로 칸으로 | 'drop' 빼기 | 'keep' 안 나눔 · neg: 'fold' 접어서 | 'drop' 빼기
export const PIC_OPTS = { style: 'split', neg: 'fold', chars: true, info: true };
export const hides = (o) => o.style === 'drop' || o.neg === 'drop' || !o.chars || !o.info;
function cardOf(n, group, ups, who, o, cutOf) {
  const code = maker(n), m = group[0].meta || {}, sp = splitPrompt(m.prompt, cutOf(m.prompt));
  const names = [...new Set((m.chars || []).map((c) => (who(c) || {}).name).filter(Boolean))];
  const tags = String(sp.scene || (o.style === 'drop' ? '' : m.prompt) || '').split(/[,\n|]/).map(firstTag).filter(Boolean).slice(0, 3).join(', ');
  const facts = [
    m.w && m.h ? `${m.w}×${m.h}` : '', m.modelName || (m.model ? modelName(m.model) || m.model : ''), m.steps ? `${m.steps}스텝` : '', m.scale != null && m.scale !== '' ? `가이던스 ${m.scale}` : '', m.sampler || '',
    group.some((r) => r.meta && r.meta.seed != null) ? '시드 ' + group.map((r) => r.meta && r.meta.seed).filter((x) => x != null).join(', ') : '',
  ].filter(Boolean).join('  ·  ');
  // 첫 그림은 크게 (갤러리 카드에도 이 그림이 보임), 나머지는 아래에 나란히
  const kids = [image(ups[0])], rest = ups.slice(1);
  if (rest.length === 1) kids.push(image(rest[0]));
  else if (rest.length) { const c = Math.min(3, rest.length), cols = Array.from({ length: c }, () => []); rest.forEach((id, i) => cols[i % c].push(image(id))); kids.push(columns(...cols.map((x) => [0, x]))); }
  if (o.style === 'keep' || (o.style === 'split' && !(sp.style && sp.scene))) { if (m.prompt) kids.push(code(m.prompt, true)); } else {
    if (o.style === 'split') kids.push(label(`🎨 그림체${sp.name ? ' · ' + sp.name : ''}`), code(sp.style, true), label('🎬 장면'));
    if (sp.scene) kids.push(code(sp.scene, true));
  }
  if (o.chars) (m.chars || []).forEach((c0, i) => { const w = who(c0), c = o.style === 'drop' ? dropArtists(c0) : c0; if (c) kids.push(label(`캐릭터 ${i + 1}${w ? ' · ' + w.name : ''}`), code(c, true)); });
  const neg = [];
  if (m.neg) neg.push(code(m.neg, true));
  if (o.chars) (m.charNegs || []).forEach((c, i) => { if (c) neg.push(label(`캐릭터 ${i + 1}`), code(c, true)); });
  if (neg.length && o.neg !== 'drop') kids.push(B('toggle', { rich_text: text('네거티브', { color: 'gray' }), children: neg }));
  if (facts && o.info) kids.push(para(facts, { color: 'gray' }));
  return { kids: kids.slice(0, 100), props: { ...sortOut(m, names), 그림체: o.style === 'drop' ? '' : sp.name.replace(/,/g, '·').slice(0, 100) }, name: (names.join(' · ') || tags || (hides(o) ? '그림' : group[0].name.replace(/\.[^.]+$/, ''))).slice(0, 100) };
}
/* 카드에 붙는 색깔 칸 — 프롬프트와 크기를 읽어 자동으로 채우고, 탭(보기)도 이걸로 나눔 */
const P_NAME = '이름';
const MENU_PROPS = {
  인원수: ['select', [['한 명', 'blue'], ['두 명', 'purple'], ['여러 명', 'orange'], ['사람 없음', 'gray']]],
  해상도: ['select', [['세로', 'green'], ['가로', 'brown'], ['정사각형', 'pink'], ['넓은 가로', 'orange'], ['긴 세로', 'blue']]],
  캐릭터: ['multi_select', []],
  그림체: ['select', []],
  주의필요: ['select', [['안전', 'green'], ['주의', 'red']]],
  태그: ['multi_select', []],
};
const plainTags = (m) => [m.prompt, ...(m.chars || [])].join(', ').replace(/-\d+(?:\.\d+)?::[\s\S]*?::/g, ' ').toLowerCase(); // 빼라고 적은 태그(-1::…::)는 뺌
// 노션이 금지하는 노골적인 그림일 수 있는지 (프롬프트 낱말로만 봄 — 그림을 보고 판단하는 건 아님)
export const risky = (m) => !!m && /\b(nsfw|explicit|nude|naked|nipples?|topless|bottomless|sex|penis|vagina|pussy|cum|genitals?|uncensored|gore|guro)\b/.test(plainTags(m));
function people(m) {
  const t = plainTags(m), n = (m.chars || []).filter(Boolean).length;
  if (/\bno humans\b/.test(t)) return '사람 없음';
  let c = 0;
  for (const x of String(m.prompt || '').toLowerCase().matchAll(/\b(\d)\+?\s?(?:girl|boy|other)s?\b/g)) c += +x[1];
  if (/\bmultiple (girls|boys|others)\b/.test(t)) c = Math.max(c, 3);
  c = Math.max(c, n) || (/\bsolo\b/.test(t) ? 1 : 0);
  return c > 2 ? '여러 명' : c === 2 ? '두 명' : c === 1 ? '한 명' : '';
}
function shape(m) {
  const r = +m.w / +m.h;
  return !r ? '' : r > 1.9 ? '넓은 가로' : r > 1.05 ? '가로' : r < 0.53 ? '긴 세로' : r < 0.95 ? '세로' : '정사각형';
}
function sortOut(m, names) {
  const t = plainTags(m), clean = (l) => [...new Set(l.map((x) => String(x).replace(/,/g, '·').trim().slice(0, 100)).filter(Boolean))].slice(0, 20);
  const tags = [...(m.snips || [])];
  if (/\bchibi\b/.test(t)) tags.push('치비');
  if (/\b(simple|white|transparent) background\b/.test(t)) tags.push('배경 없음');
  return { 인원수: people(m), 해상도: shape(m), 캐릭터: clean(names), 주의필요: m.prompt ? (risky(m) ? '주의' : '안전') : '', 태그: clean(tags) };
}
async function makeMenu(n, name, icon) {
  const properties = { [P_NAME]: { type: 'title', title: {} } };
  for (const [k, [type, opts]] of Object.entries(MENU_PROPS)) properties[k] = { type, [type]: opts.length ? { options: opts.map(([x, color]) => ({ name: x, color })) } : {} };
  const d = await api(n.token, 'POST', '/databases', { body: { parent: child(n), title: text(name), icon: emoji(icon), cover: coverOf(await coverUp(n)), is_inline: false, initial_data_source: { properties } } });
  const ds = d.data_sources[0].id, failed = [];
  // 탭 만들기: 갤러리 | 인원수 | 해상도 | 캐릭터 | 주의필요 | 표 (하나가 안 돼도 나머지와 그림은 그대로)
  try {
    const props = (await api(n.token, 'GET', '/data_sources/' + ds)).properties, id = (k) => props[k].id;
    const show = (...ks) => Object.keys(props).map((k) => ({ property_id: id(k), visible: ks.includes(k) }));
    const base = { database_id: d.id, data_source_id: ds, sorts: [{ property: id(P_NAME), direction: 'ascending' }] };
    const look = { cover: { type: 'page_content' }, cover_aspect: 'cover' };
    const table = ((await api(n.token, 'GET', '/views?database_id=' + d.id)).results || [])[0];
    const tabs = [{ name: '갤러리', type: 'gallery', position: { type: 'start' }, configuration: { type: 'gallery', ...look, cover_size: 'medium', properties: show(P_NAME, '인원수', '해상도') } }];
    for (const k of ['인원수', '해상도', '캐릭터', '그림체', '주의필요']) tabs.push({ name: k, type: 'board', configuration: { type: 'board', group_by: { type: MENU_PROPS[k][0], property_id: id(k), sort: { type: 'manual' }, hide_empty_groups: true }, ...look, cover_size: 'small', properties: show(P_NAME) } });
    let last = '';
    for (const v of tabs) {
      try { last = (await api(n.token, 'POST', '/views', { body: { ...base, ...(last ? { position: { type: 'after_view', view_id: last } } : {}), ...v } })).id || last; } catch (e) { failed.push(v.name); console.warn('[NAI Folio] 노션 탭', v.name, e.message); }
    }
    if (table) await api(n.token, 'PATCH', '/views/' + table.id, { safe: true, body: { name: '표' } }).catch(() => {});
  } catch (e) { failed.push('탭'); console.warn('[NAI Folio] 노션 탭', e.message); }
  return { menu: { id: d.id, ds, name, icon, url: d.url || pageUrl(d.id) }, failed };
}
// 노션에서 지우거나 이름을 바꾼 칸은 건너뜀
const fillProps = (have, vals) => Object.fromEntries(Object.entries(vals).filter(([k, v]) => v && v.length && have[k] && have[k].type === MENU_PROPS[k][0]).map(([k, v]) => [k, MENU_PROPS[k][0] === 'select' ? { select: { name: v } } : { multi_select: v.map((x) => ({ name: x })) }]));
// 메뉴 안의 카드 전부 (번호순)
async function listCards(n, ds) {
  const out = [];
  let cur;
  do {
    const r = await api(n.token, 'POST', `/data_sources/${ds}/query`, { safe: true, body: Object.assign({ sorts: [{ property: 'title', direction: 'ascending' }], page_size: 100 }, cur ? { start_cursor: cur } : {}) });
    for (const p of r.results || []) if (!p.in_trash && !p.archived) out.push({ id: p.id, url: p.url || pageUrl(p.id), title: titleOf(p), icon: (p.icon && p.icon.emoji) || '', props: Object.fromEntries(Object.entries(p.properties || {}).filter(([, v]) => v.type === 'select' || v.type === 'multi_select').map(([k, v]) => [k, v.type === 'select' ? (v.select ? v.select.name : '') : (v.multi_select || []).map((x) => x.name)])) });
    cur = r.has_more ? r.next_cursor : null;
  } while (cur);
  return out;
}
const lastNumber = (cards) => Math.max(0, ...cards.map((c) => (/^\d+$/.test(c.title.trim()) ? +c.title : 0)));
// note: { id } 있는 메뉴에 이어서 | { name, icon } 새 메뉴. recs: [{ path, name, meta, file() }]
// opts: PIC_OPTS 모양 · cutOf(프롬프트) → splitPrompt 의 두 번째 값 (청크 이름 · 직접 고친 경계)
export async function addPictures({ note, recs, chars, opts, cutOf = () => ({}), onProgress, stopped }) {
  const o = Object.assign({}, PIC_OPTS, opts);
  const n = await getNotion();
  await needRoot(n);
  const st = { ok: 0, dup: 0, fail: 0, cards: 0, why: '', note: null }, who = charMatcher(chars);
  let have = Object.fromEntries(Object.entries(MENU_PROPS).map(([k, [type]]) => [k, { type }]));
  const live = new Set(); // 지금 노션에 있는 카드 (지운 카드의 그림은 다시 올릴 수 있게)
  let menu = note.id ? (n.notes || []).find((x) => x.id === note.id && x.ds) : null, num = 0;
  if (menu) {
    const gone = async () => { await patchNotion({ notes: n.notes.filter((x) => x.id !== menu.id) }); throw new NotionError('그 메뉴는 노션에서 지워졌어요. 다른 메뉴를 골라 주세요', 'notegone'); };
    const d = await api(n.token, 'GET', '/data_sources/' + menu.ds).catch((e) => { if (e.status === 404) return null; throw e; });
    if (!d || d.in_trash || d.archived) await gone();
    have = d.properties || {};
    const cards = await listCards(n, menu.ds);
    num = lastNumber(cards);
    cards.forEach((c) => live.add(c.id));
  }
  for (const group of groupPics(recs)) {
    if (stopped()) break;
    const res = await Promise.all(group.map(async (r) => {
      try {
        const f = await r.file(), sha = await shaOf(f);
        const had = menu && await dget(`${menu.id}|${sha}`);
        if (had && (!had.page || live.has(had.page))) { st.dup++; return null; }
        return { sha, r, f, id: await upload(n, f, r.name, hides(o)) };
      } catch (e) { st.fail++; st.why = e.message; if (fatal(e)) st.halt = true; return null; } finally { onProgress(); }
    }));
    const got = res.filter(Boolean);
    if (got.length) {
      try {
        if (!menu) {
          const mk = await makeMenu(n, note.name, note.icon || MENU_ICONS[0]);
          menu = mk.menu; st.tabs = mk.failed;
          await patchNotion({ notes: [...((await getNotion()).notes || []), menu] });
        }
        const c = cardOf(n, got.map((x) => x.r), got.map((x) => x.id), who, o, cutOf);
        const pg = await api(n.token, 'POST', '/pages', { body: {
          parent: { type: 'data_source_id', data_source_id: menu.ds }, icon: emoji(menu.icon || '🍮'),
          properties: { [P_NAME]: { title: text(n.title === 'name' ? c.name : String(num + 1).padStart(3, '0')) }, ...fillProps(have, c.props) },
          children: c.kids,
        } });
        num++;
        st.cards++;
        live.add(pg.id);
        for (const x of got) await dset(`${menu.id}|${x.sha}`, { page: pg.id });
        await makeThumb(got[0].f, 160).then((b) => dset('t|' + pg.id, b)).catch(() => {}); // 관리 화면용 작은 그림
        st.ok += got.length;
      } catch (e) { st.fail += got.length; st.why = e.message; if (fatal(e)) st.halt = true; }
    }
    if (st.halt) break;
  }
  st.note = menu;
  return st;
}

/* ---------- 관리: 메뉴와 카드 고치기 · 더하기 · 지우기 ----------
 * 지우기는 모두 노션 휴지통으로 (노션에서 되살릴 수 있음) */
const menuOf = (n, id) => { const m = (n.notes || []).find((x) => x.id === id && x.ds); if (!m) throw new NotionError('이 메뉴를 찾을 수 없어요', 'notegone'); return m; };
export async function openMenu(id) {
  const n = await getNotion(), m = menuOf(n, id);
  let d;
  try { d = await api(n.token, 'GET', '/data_sources/' + m.ds); } catch (e) { if (e.status !== 404) throw e; }
  if (!d || d.in_trash || d.archived) { await patchNotion({ notes: n.notes.filter((x) => x.id !== id) }); throw new NotionError('이 메뉴는 노션에서 지워졌어요', 'notegone'); }
  return { menu: m, cards: await listCards(n, m.ds), have: Object.entries(MENU_PROPS).filter(([k, [t]]) => d.properties[k] && d.properties[k].type === t).map(([k, [type]]) => ({ k, type, options: ((d.properties[k][type] || {}).options || []).map((x) => x.name) })) };
}
export async function saveMenu(id, { name, icon }) {
  const n = await getNotion();
  menuOf(n, id);
  await api(n.token, 'PATCH', '/databases/' + id, { safe: true, body: { title: text(name), icon: emoji(icon) } });
  await patchNotion({ notes: (await getNotion()).notes.map((x) => (x.id === id ? { ...x, name, icon } : x)) });
}
export async function trashMenu(id) {
  const n = await getNotion();
  await api(n.token, 'PATCH', '/databases/' + id, { safe: true, body: { in_trash: true } }).catch((e) => { if (e.status !== 404) throw e; });
  await patchNotion({ notes: (await getNotion()).notes.filter((x) => x.id !== id) });
}
// field: 'book' | 'chunk'
export async function trashPage(field) {
  const n = await getNotion();
  if (n[field]) await api(n.token, 'PATCH', '/pages/' + n[field].id, { safe: true, body: { in_trash: true } }).catch((e) => { if (e.status !== 404) throw e; });
  await patchNotion({ [field]: null });
}
export async function trashCards(ids, { onProgress, stopped }) {
  const n = await getNotion();
  let done = 0;
  for (const id of ids) {
    if (stopped()) break;
    await api(n.token, 'PATCH', '/pages/' + id, { safe: true, body: { in_trash: true } }).catch((e) => { if (e.status !== 404) throw e; });
    done++;
    onProgress();
  }
  return done;
}
// 지운 자리가 빈 번호를 001 부터 다시 (번호 카드만, 순서는 그대로)
export async function renumber(cards, { onProgress, stopped }) {
  const n = await getNotion();
  let i = 0, done = 0;
  for (const c of cards.filter((x) => /^\d+$/.test(x.title.trim())).sort((a, b) => a.title - b.title)) {
    if (stopped()) break;
    const t = String(++i).padStart(3, '0');
    if (t !== c.title.trim()) { await api(n.token, 'PATCH', '/pages/' + c.id, { safe: true, body: { properties: { title: { title: text(t) } } } }); done++; }
    onProgress();
  }
  return done;
}
export const cardThumb = (id) => dget('t|' + id).catch(() => null);
// 카드 속 복사 칸들. 노션에서 직접 고친 것도 그대로 읽음 → [{ id, labelId, label, text }] · image: 첫 그림 주소
export async function loadCard(id) {
  const n = await getNotion(), out = [];
  let img = '';
  const walk = (kids, pre) => {
    let lab = null;
    for (const b of kids) {
      if (b.type === 'code') { out.push({ id: b.id, labelId: lab ? lab.id : '', label: [pre, lab && plain(lab.paragraph.rich_text)].filter(Boolean).join(' · ') || '프롬프트', text: plain(b.code.rich_text) }); lab = null; }
      else lab = b.type === 'paragraph' && plain(b.paragraph.rich_text).length < 60 ? b : null;
      if (b.type === 'image' && !img) img = (b.image.file && b.image.file.url) || (b.image.external && b.image.external.url) || '';
    }
  };
  const kids = await kidsOf(n.token, id);
  walk(kids, '');
  for (const b of kids) if (b.type === 'toggle' && b.has_children !== false) walk(await kidsOf(n.token, b.id), plain(b.toggle.rich_text));
  return { sections: out, img };
}
// card: listCards 의 카드 · next: { title, props:{칸:값}, texts:{ 블록id: 새 글 }, adds:[{ label, text }] } — 바뀐 것만 보냄
export async function saveCard(card, sections, next) {
  const n = await getNotion(), properties = {};
  if (next.title && next.title !== card.title) properties.title = { title: text(next.title) };
  for (const [k, v] of Object.entries(next.props)) {
    if (JSON.stringify(v) === JSON.stringify(card.props[k])) continue;
    const cl = (x) => String(x).replace(/,/g, '·').trim().slice(0, 100);
    properties[k] = Array.isArray(v) ? { multi_select: v.map(cl).filter(Boolean).map((name) => ({ name })) } : { select: cl(v) ? { name: cl(v) } : null };
  }
  if (Object.keys(properties).length) await api(n.token, 'PATCH', '/pages/' + card.id, { safe: true, body: { properties } });
  for (const s of sections) {
    const t = next.texts[s.id];
    if (t == null || t === s.text) continue;
    if (t.trim()) await api(n.token, 'PATCH', '/blocks/' + s.id, { safe: true, body: { code: { language: 'plain text', rich_text: text(t) } } });
    else { await dropBlock(n, s.id); if (s.labelId) await dropBlock(n, s.labelId); } // 비우면 그 칸을 지움
  }
  const adds = next.adds.filter((a) => a.text.trim());
  if (adds.length) await append(n, card.id, adds.flatMap((a) => [label(a.label.trim() || '메모'), B('code', { language: 'plain text', rich_text: text(a.text) })]));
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
    const p = await makePage(n.token, child(n), title, icon, [intro], await coverUp(n));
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
          const up = await upload(n, await c.pic.file(), c.pic.name, true); // 대표 그림엔 그 그림의 프롬프트가 필요 없음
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
