// NovelAI 페이지 위에 뜨는 작은 패널 (isolated world)
(() => {
  'use strict';
  // 이미 살아 있는 패널이 있으면 그만. 확장 프로그램이 다시 켜져서 끊긴 옛 패널이면 치우고 새로 붙음
  const prev = window.__naiStudioPanel;
  if (prev && prev.alive && prev.alive()) return; // (예전 버전이 남긴 true 는 업데이트로 이미 끊긴 것)
  let reopenPanel = false;
  // 옛 패널은 지우면 스스로 다시 붙으므로(예전 버전), 숨긴 상자 안으로 치워 둠
  const retireOld = () => document.querySelectorAll('#nai-studio-host').forEach((h) => {
    const p = h.shadowRoot && h.shadowRoot.querySelector('.panel');
    if (p && !p.hidden) reopenPanel = true;
    let box = document.getElementById('nai-studio-retired');
    if (!box) { box = document.createElement('div'); box.id = 'nai-studio-retired'; box.style.cssText = 'display:none!important'; document.documentElement.appendChild(box); }
    h.id = 'nai-studio-old';
    box.appendChild(h);
  });
  retireOld();
  document.querySelectorAll('.nais-save').forEach((b) => (b.closest('.nais-save-wrap') || b).remove());
  // NovelAI 의 AI Settings 칸을 원래 자리(.nf-ai-home 표시)로 돌려놓음 — 표시가 없으면 false
  function aiHome(ais) {
    const ph = document.querySelector('.nf-ai-home');
    if (!ph) return false;
    ph.parentElement.insertBefore(ais, ph);
    ph.remove();
    return true;
  }
  // 확장이 다시 켜져 새로 붙는 경우: 옛 패널이 남긴 시트 · 손잡이 · 버튼을 치움 (안 치우면 캐릭터 시트가 둘로 보이고, 눌러도 안 되는 쪽이 남음)
  // (확장을 새로고침하면 새 패널은 다른 세계에서 돌아 옛 패널의 표시(prev)가 안 보임 → 조건 없이 늘 치움. 처음 열 때는 치울 게 없어서 그대로 지나감)
  {
    document.querySelectorAll('.nf-acc .image-gen-ai-settings').forEach((ais) => { if (!aiHome(ais)) { const ft = document.querySelector('.image-gen-footer'); if (ft) ft.insertBefore(ais, ft.firstChild); } });
    document.querySelectorAll('[id^="nai-folio"],.nf-acc,.nf-ctabs,.nf-pos,.nf-dock,.nf-stabs,.nf-backdrop,.nf-sresize,.nf-bp-modewrap,.nf-ucre,.nf-csub,.nf-csadd').forEach((x) => x.remove());
    document.querySelectorAll('[data-nf-cm],[data-nf-bp-hide]').forEach((x) => { x.removeAttribute('data-nf-cm'); x.removeAttribute('data-nf-bp-hide'); });
  }
  window.__naiStudioPanel = { alive: () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } } };

  /* ------------------------------------------------------------------ *
   * 확장 프로그램과 통신
   * ------------------------------------------------------------------ */
  let alive = true;
  function sendOnce(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(r || { ok: false, error: '응답 없음' });
        });
      } catch (e) {
        resolve({ ok: false, error: isAlive() ? String((e && e.message) || e) : 'invalidated' });
      }
    });
  }
  // 확장 프로그램 쪽(서비스 워커)이 잠들었다 깨는 중이면 응답이 늦거나 끊길 수 있어서 한 번 더
  async function send(msg) {
    let r = await sendOnce(msg);
    if (!r.ok && r.error !== 'invalidated' && /Receiving end|message port closed|응답 없음|Could not establish/i.test(String(r.error || ''))) {
      await new Promise((ok) => setTimeout(ok, 300));
      r = await sendOnce(msg);
    }
    if (r.error === 'invalidated') alive = false;
    return r;
  }
  // 확장 프로그램을 새로고침(업데이트)하면 이미 열려 있던 페이지는 연결이 끊김 → 저장이 조용히 실패함
  const isAlive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  // 확장 프로그램이 다시 켜지면 이 패널은 끊김 → 새 패널이 대신 들어오므로, 끊긴 쪽은 손 떼기
  /* 확장 프로그램이 두 벌(옛 버전 + 새 버전, 스토어판 + 압축 해제판 등) 깔려 있으면 같은 페이지에 패널이 둘 붙음.
   * 서로 상대 버튼을 지우고 다시 붙이느라 깜빡이고, 그림도 두 번 저장됨 → 페이지에 이름표를 달고 한 쪽만 일함
   * (새 버전이 우선, 같으면 먼저 온 쪽. 일하던 쪽이 끊기면 몇 초 안에 남은 쪽이 이어받음) */
  const INST = Math.random().toString(36).slice(2);
  const VER = (() => { try { return chrome.runtime.getManifest().version; } catch (e) { return '0'; } })();
  const SINCE = Date.now();
  const TAG = 'data-nais-folio-';
  const cmpVer = (a, b) => {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
    return 0;
  };
  let leader = true, lastElect = 0, onLeaderChange = null;
  const peers = () => new Set([...document.documentElement.attributes].filter((a) => a.name.startsWith(TAG)).map((a) => a.name.slice(TAG.length)));
  function elect() {
    const de = document.documentElement, now = Date.now();
    lastElect = now;
    if (isAlive()) de.setAttribute(TAG + INST, `${VER},${SINCE},${now}`);
    else de.removeAttribute(TAG + INST);
    let best = null;
    for (const a of [...de.attributes]) {
      if (!a.name.startsWith(TAG)) continue;
      const [ver, since, beat] = a.value.split(',');
      // 숨긴 탭에서는 타이머가 느려지니 오래된 이름표 정리는 보이는 동안에만
      if (now - Number(beat) > 4000) { if (!document.hidden) de.removeAttribute(a.name); continue; }
      const c = { id: a.name.slice(TAG.length), ver, since: Number(since) };
      const v = best ? cmpVer(c.ver, best.ver) : 1;
      if (!best || v > 0 || (v === 0 && (c.since < best.since || (c.since === best.since && c.id < best.id)))) best = c;
    }
    const was = leader;
    leader = isAlive() && !!best && best.id === INST;
    if (leader !== was && onLeaderChange) { try { onLeaderChange(leader); } catch (e) { /* noop */ } }
  }
  const isActive = () => {
    if (!isAlive()) return false;
    if (Date.now() - lastElect > 500) elect();
    return leader;
  };
  // 패널을 보여 줄지: 일하는 쪽이거나, 끊겼는데 이어받을 쪽이 없을 때(새로고침 안내를 보여야 하니)
  const showMine = () => isActive() || (!isAlive() && !peers().size);
  setTimeout(elect, 0);
  setInterval(elect, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) elect(); });
  const live = (fn) => function (...a) { if (!isActive()) return undefined; return fn.apply(this, a); };
  // 진짜 끊겼을 때만 '새로고침' 안내. 연결이 살아 있으면 잠깐 실패한 거라 짧게만 알림
  const deadToast = () => { if (isAlive()) toast('잠깐 실패했어요. 한 번 더 해 주세요', 'err', 2200); else showDead(); };
  function showDead() {
    if (isAlive()) return;
    alive = false;
    toast('확장 프로그램이 새로 켜져서 연결이 끊겼어요. 새로고침해 주세요', 'err', 4000);
    const pnl = root && root.querySelector('.panel');
    if (!pnl || pnl.querySelector('.dead')) return;
    const bar = document.createElement('div');
    bar.className = 'dead';
    bar.innerHTML = `<span class="grow">확장 프로그램이 업데이트돼서 연결이 끊겼어요</span><button class="btn sm pri">새로고침</button>`;
    bar.querySelector('button').addEventListener('click', () => {
      // 쓰던 내용은 새로고침 뒤에 되살림
      try { sessionStorage.setItem('nai-studio-draft', JSON.stringify({ sn: { name: SN.name, text: SN.text, editing: SN.editing }, tr: T.input, tab: UI.tab })); } catch (e) { /* noop */ }
      location.reload();
    });
    pnl.insertBefore(bar, pnl.querySelector('.tabs'));
  }
  async function sget(k) {
    if (!isAlive()) { showDead(); throw new Error('invalidated'); }
    return chrome.storage.local.get(k);
  }
  async function sset(o) {
    if (!isAlive()) { showDead(); throw new Error('invalidated'); }
    try { await chrome.storage.local.set(o); } catch (e) { deadToast(); throw e; }
  }

  const DEFAULTS = { autoSave: true, saveMode: 'original', pngOnly: true, snipExpand: true, snipTrigger: '%', theme: 'auto', autoIns: false, compactUI: false, tagMode: true, lowercase: true, stripArticles: true, convFormat: 'webp' };
  let S = Object.assign({}, DEFAULTS);
  let history = [], dict = {}, snippets = {}, favs = {}, folder = { name: '', perm: 'none' }, stats = { day: '', count: 0 };

  async function loadStore() {
    try {
      const d = await chrome.storage.local.get(['settings', 'history', 'dict', 'snippets', 'folderName', 'folderPerm', 'stats', 'imgFavs']);
      favs = d.imgFavs || {};
      S = Object.assign({}, DEFAULTS, d.settings || {});
      history = d.history || [];
      dict = d.dict || {};
      snippets = d.snippets || {};
      folder = { name: d.folderName || '', perm: d.folderPerm || 'none' };
      stats = d.stats || stats;
      postCfg();
    } catch (e) { alive = false; }
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.settings) { const wasCompact = S.compactUI !== false; S = Object.assign({}, DEFAULTS, ch.settings.newValue || {}); if (!wasCompact && S.compactUI !== false && typeof compactGuideMaybe === 'function') compactGuideMaybe(); postCfg(); applyTheme(); renderTabs(); updateChrome(); hlSchedule(); applyCompact(); }
      if (ch.history) { history = ch.history.newValue || []; refreshTab('history'); TGS.data.hist = null; }
      if (ch.dict) { dict = ch.dict.newValue || {}; refreshTab('dict'); }
      if (ch.imgFavs) { favs = ch.imgFavs.newValue || {}; favPaint(); if (LIB.fav) libDirty = true; } // 즐겨찾기 목록은 다시 열 때 새로 읽음
      if (ch.snippets) { snippets = ch.snippets.newValue || {}; postCfg(); hlSchedule(); if (!SN.editing) refreshTab('snip'); }
      if (ch.folderId) { try { folderChanged(); } catch (e) { /* 아직 준비 전 */ } } // 이름이 같은 폴더로 바꿔도 알아차림
      if (ch.folderName || ch.folderPerm || ch.folderId) {
        if (ch.folderName) folder.name = ch.folderName.newValue || '';
        if (ch.folderPerm) folder.perm = ch.folderPerm.newValue || 'none';
        refreshTab('recent');
        refreshTab('settings');
      }
      if (ch.stats) stats = ch.stats.newValue || stats;
    });
  } catch (e) { alive = false; }
  async function setS(patch) {
    const turnOnCompact = patch.compactUI === true && S.compactUI === false;
    Object.assign(S, patch);
    if (turnOnCompact) compactGuideMaybe();
    try {
      const { settings } = await sget('settings');
      await sset({ settings: Object.assign({}, settings || {}, patch) });
    } catch (e) { deadToast(); }
  }
  const TG = () => S.snipTrigger || '%'; // 치환어 앞 기호
  const postCfg = () => isActive() && window.postMessage({ __naiStudio: 1, from: 'panel', type: 'cfg', cfg: { pngOnly: S.pngOnly, snipExpand: S.snipExpand, snippets, trigger: TG() } }, location.origin);
  // hook.js 가 나중에 준비될 수도 있어서 한 번 더
  setTimeout(() => postCfg(), 1500);

  /* ------------------------------------------------------------------ *
   * %이름 치환 (앞 기호는 설정값)
   * ------------------------------------------------------------------ */
  const TRIGGERS = ['%', '#', '$', '~', '&', '!', '@'];
  const cleanSnipName = (s) => String(s || '').trim().replace(/^[%#$~&!@]+/, '').replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_\-.]/gu, '');
  const snipRe = () => new RegExp(TG().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([\\p{L}\\p{N}_\\-.]+)', 'gu');
  function expandSnippets(text, used = new Set(), depth = 0) {
    if (typeof text !== 'string' || text.indexOf(TG()) < 0 || depth > 6) return text;
    return text.replace(snipRe(), (all, name) => {
      let n = name, tail = '';
      while (!(n in snippets) && /[.\-]$/.test(n)) { tail = n.slice(-1) + tail; n = n.slice(0, -1); }
      if (!(n in snippets)) return all;
      used.add(n);
      return expandSnippets(snippets[n], used, depth + 1) + tail;
    });
  }
  // 기호를 바꾸면 치환어 안에 적어 둔 다른 치환어(%화풍 → #화풍)도 같이 바꿈
  async function changeTrigger(nt) {
    const old = TG();
    if (nt === old) return;
    const re = new RegExp(old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([\\p{L}\\p{N}_\\-.]+)', 'gu');
    let changed = false;
    const next = {};
    for (const [k, v] of Object.entries(snippets)) {
      next[k] = String(v).replace(re, (all, n) => {
        let m = n;
        while (!(m in snippets) && /[.\-]$/.test(m)) m = m.slice(0, -1);
        if (!(m in snippets)) return all;
        changed = true;
        return nt + n;
      });
    }
    await setS({ snipTrigger: nt });
    if (changed) await saveSnippets(next);
    postCfg();
    toast(`이제 ${nt}이름 으로 써요`, 'ok');
  }
  // 저장이 실제로 끝난 뒤에만 반영 (실패하면 false)
  async function saveSnippets(next) {
    try { await sset({ snippets: next }); } catch (e) { return false; }
    snippets = next;
    postCfg();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * 유틸
   * ------------------------------------------------------------------ */
  const HANGUL = /[ㄱ-ㆎ가-힣]/;
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function fmtTime(t) {
    const d = new Date(t), now = new Date();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return d.toDateString() === now.toDateString() ? `오늘 ${hm}` : `${d.getMonth() + 1}.${d.getDate()} ${hm}`;
  }
  const fmtBytes = (n) => (n < 1024 * 1024 ? (n / 1024).toFixed(0) + 'KB' : (n / 1024 / 1024).toFixed(1) + 'MB');
  function blobToDataURL(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  }
  function rebuildOutput(r) {
    if (!r.pieces) return r.output;
    const pieces = r.pieces.slice();
    r.jobs.forEach((j) => (pieces[j.i] = j.lead + j.dst + j.tail));
    r.output = pieces.join('');
    return r.output;
  }
  /* ---------- 칸을 고칠 땐 '내 치환어 자리'만 ----------
     칸 전체를 글자로 뽑아 다시 쓰면 NovelAI 청크(⌜macro:…⌟ 블록)가 풀려 버림 → 절대 통째로 바꾸지 않음 */
  // 칸 안의 글자 조각만 (청크 같은 편집 불가 블록 안은 제외)
  function textNodesOf(rootEl) {
    const out = [];
    const w = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const lock = n.parentElement && n.parentElement.closest('[contenteditable="false"]');
        return lock && rootEl.contains(lock) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }
  // NovelAI 는 1.2::…:: 같은 강조를 색칠하느라 글자를 여러 조각으로 나눔 → 조각들을 이어 붙인 글자로 찾고, 위치를 다시 조각으로 바꿈
  function flatText(rootEl) {
    let text = '', prevBlock = null;
    const map = [];
    for (const n of textNodesOf(rootEl)) {
      const blk = n.parentElement && n.parentElement.closest('p, li, h1, h2, h3, pre, blockquote');
      if (map.length && blk !== prevBlock) text += '\n'; // 문단이 바뀌면 줄바꿈으로 구분
      prevBlock = blk;
      map.push({ node: n, start: text.length, end: text.length + n.nodeValue.length });
      text += n.nodeValue;
    }
    return { text, map };
  }
  function rangeOf(flat, a, b) {
    const s = flat.map.find((m) => a >= m.start && a < m.end) || flat.map.find((m) => a === m.end);
    const e = flat.map.find((m) => b > m.start && b <= m.end);
    if (!s || !e) return null;
    const r = document.createRange();
    r.setStart(s.node, a - s.start);
    r.setEnd(e.node, b - e.start);
    return r;
  }
  function replaceRange(el, r, text) {
    el.focus();
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    return execInsert(el, text);
  }
  function replaceText(el, node, start, end, text) {
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    return replaceRange(el, r, text);
  }
  // 치환어 자리를 하나씩 펼침 → 되돌릴 수 있게 [{ token, expanded }]
  function expandTokensInPlace(el, used) {
    const applied = [];
    for (let guard = 0; guard < 60; guard++) {
      const t = scanTokens(el).find((x) => x.known);
      if (!t) break;
      const token = t.token;
      const expanded = expandSnippets(token, used);
      if (expanded === token) break;
      if (!replaceRange(el, t.range, expanded)) break;
      applied.push({ token, expanded });
    }
    return applied;
  }
  // 펼쳤던 자리를 다시 치환어로 (뒤에서부터)
  function collapseInPlace(el, applied) {
    for (let i = applied.length - 1; i >= 0; i--) {
      const { token, expanded } = applied[i];
      const flat = flatText(el);
      const k = flat.text.lastIndexOf(expanded);
      if (k < 0) continue;
      const r = rangeOf(flat, k, k + expanded.length);
      if (r) replaceRange(el, r, token);
    }
  }
  // Alt+E: 칸 안의 %이름 을 그 자리에서 펼쳐 보기 (청크는 그대로)
  function expandInField() {
    const el = editableRoot(document.activeElement) || findPromptTarget();
    if (!el) { toast('프롬프트 칸을 클릭한 뒤 Alt+E 를 눌러 주세요', 'info'); return; }
    const used = new Set();
    if (isTextField(el)) {
      const out = expandSnippets(el.value, used);
      if (used.size) { el.focus(); el.select(); execInsert(el, out); }
    } else {
      expandTokensInPlace(el, used);
    }
    if (!used.size) { toast(`펼칠 ${TG()}치환어가 없어요`, 'info'); return; }
    toast(`펼쳤어요 · ${[...used].map((n) => TG() + n).join(' ')}`, 'ok');
  }

  /* ---------- % 자동완성 ---------- */
  const AC = { open: false, items: [], idx: 0, ctx: null, box: null };
  function caretContext() {
    const el = editableRoot(document.activeElement);
    if (!el || (host && host.contains(el))) return null;
    let before, rect, node = null, end;
    if (isTextField(el)) {
      if (el.selectionStart !== el.selectionEnd) return null;
      end = el.selectionStart;
      before = el.value.slice(0, end);
      const r = el.getBoundingClientRect();
      rect = { left: r.left + 12, bottom: r.bottom };
    } else {
      const sel = window.getSelection();
      if (!sel.rangeCount || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== 3) return null;
      node = sel.anchorNode;
      end = sel.anchorOffset;
      before = node.textContent.slice(0, end);
    }
    const at = before.lastIndexOf(TG());
    if (at < 0) return null;
    const q = before.slice(at + 1);
    if (!/^[\p{L}\p{N}_\-.]*$/u.test(q)) return null;
    if (at > 0 && /[\p{L}\p{N}_]/u.test(before[at - 1])) return null; // 이메일 같은 건 무시
    if (node) {
      const r = document.createRange();
      r.setStart(node, at);
      r.setEnd(node, end);
      const b = r.getBoundingClientRect();
      rect = { left: b.left, bottom: b.bottom };
    }
    return { el, node, start: at, end, q, rect };
  }
  function acMatches(q) {
    const names = Object.keys(snippets);
    const lq = q.toLowerCase();
    const a = names.filter((n) => n.toLowerCase().startsWith(lq));
    const b = names.filter((n) => !n.toLowerCase().startsWith(lq) && n.toLowerCase().includes(lq));
    return a.sort().concat(b.sort()).slice(0, 8);
  }
  function acClose() {
    AC.open = false;
    if (AC.box) AC.box.hidden = true;
  }
  function acUpdate() {
    if (!root || !Object.keys(snippets).length) return acClose();
    const ctx = caretContext();
    if (!ctx) return acClose();
    const items = acMatches(ctx.q);
    if (!items.length) return acClose();
    if (!AC.box) {
      AC.box = document.createElement('div');
      AC.box.className = 'ac';
      root.querySelector('.root').appendChild(AC.box);
      AC.box.addEventListener('mousedown', (e) => {
        e.preventDefault(); // 프롬프트 칸 포커스 유지
        const it = e.target.closest('[data-ac]');
        if (it) acAccept(+it.dataset.ac, e.shiftKey);
      });
    }
    const same = AC.open && AC.items.join('|') === items.join('|');
    AC.items = items;
    AC.ctx = ctx;
    if (!same) AC.idx = 0;
    AC.open = true;
    AC.box.hidden = false;
    AC.box.innerHTML = items.map((n, i) => `<div class="aci ${i === AC.idx ? 'on' : ''}" data-ac="${i}"><b>${esc(TG() + n)}</b><span>${esc(snippets[n])}</span></div>`).join('')
      + `<div class="acf"><kbd>Enter</kbd> 넣기 · <kbd>Shift</kbd>+<kbd>Enter</kbd> 펼쳐 넣기 · <kbd>Esc</kbd></div>`;
    const w = 340;
    const x = Math.min(Math.max(8, ctx.rect.left), window.innerWidth - w - 8);
    let y = ctx.rect.bottom + 6;
    const h = AC.box.offsetHeight || 200;
    if (y + h > window.innerHeight - 8) y = Math.max(8, ctx.rect.bottom - h - 30);
    Object.assign(AC.box.style, { left: x + 'px', top: y + 'px' });
  }
  function acAccept(i, expand) {
    const name = AC.items[i];
    const ctx = caretContext() || AC.ctx;
    acClose();
    if (!name || !ctx) return;
    const el = ctx.el;
    el.focus();
    if (isTextField(el)) el.setSelectionRange(ctx.start, ctx.end);
    else {
      const r = document.createRange();
      r.setStart(ctx.node, ctx.start);
      r.setEnd(ctx.node, Math.min(ctx.end, ctx.node.textContent.length));
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
    execInsert(el, expand ? expandSnippets(snippets[name]) : TG() + name);
  }
  let acTimer = 0;
  const acSchedule = () => { clearTimeout(acTimer); acTimer = setTimeout(acUpdate, 0); };
  document.addEventListener('input', live(acSchedule), true);
  document.addEventListener('selectionchange', live(() => { if (AC.open) acSchedule(); }));
  document.addEventListener('focusout', (e) => { if (!host || !e.composedPath().includes(host)) setTimeout(() => { if (!editableRoot(document.activeElement)) acClose(); }, 0); }, true);
  window.addEventListener('resize', live(acClose));
  function acKey(e) {
    if (!AC.open || e.isComposing || e.keyCode === 229) return false;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { acClose(); return false; } // Ctrl+Enter 는 생성
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      AC.idx = (AC.idx + (e.key === 'ArrowDown' ? 1 : -1) + AC.items.length) % AC.items.length;
      AC.box.querySelectorAll('.aci').forEach((x, i) => x.classList.toggle('on', i === AC.idx));
    } else if (e.key === 'Enter' || e.key === 'Tab') acAccept(AC.idx, e.shiftKey);
    else if (e.key === 'Escape') acClose();
    else return false;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    return true;
  }

  /* ---------- 프롬프트 칸의 치환어 표시 ----------
     NovelAI 칸의 글은 건드리지 않고 브라우저 하이라이트로 밑줄만 그림 + 칸 아래 꼬리표 */
  const HL_OK = 'nai-snip', HL_BAD = 'nai-snip-bad';
  let hlStyled = false, hlTimer = 0, badge = null;
  function ensureHlStyle() {
    if (hlStyled) return;
    hlStyled = true;
    const css = `::highlight(${HL_OK}){background-color:rgba(217,194,126,.2);text-decoration:underline 1.5px rgba(217,194,126,.95);text-underline-offset:3px}
::highlight(${HL_BAD}){text-decoration:underline wavy rgba(226,126,100,.95);text-underline-offset:3px}`;
    try {
      const sh = new CSSStyleSheet();
      sh.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sh];
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = css;
      (document.head || document.documentElement).appendChild(st);
    }
  }
  function editorRoots() {
    const set = new Set();
    document.querySelectorAll('.ProseMirror, [contenteditable="true"]').forEach((el) => {
      const r = editableRoot(el);
      if (r && !(host && host.contains(r))) set.add(r);
    });
    return [...set];
  }
  function scanTokens(rootEl) {
    const out = [];
    const tg = TG();
    const flat = flatText(rootEl);
    const t = flat.text;
    if (t.indexOf(tg) < 0) return out;
    const re = snipRe();
    let m;
    while ((m = re.exec(t))) {
      if (m.index > 0 && /[\p{L}\p{N}_]/u.test(t[m.index - 1])) continue; // 50%off 같은 건 무시
      let name = m[1];
      while (!(name in snippets) && /[.\-]$/.test(name)) name = name.slice(0, -1);
      const end = m.index + tg.length + name.length;
      const r = rangeOf(flat, m.index, end);
      if (r) out.push({ range: r, name, token: t.slice(m.index, end), known: name in snippets });
    }
    return out;
  }
  function refreshHighlights() {
    try {
      // 이 파일엔 스타일 문자열 상수 CSS 가 있어서 브라우저의 CSS 는 window.CSS 로 써야 함
      const reg = window.CSS && window.CSS.highlights;
      if (!reg || !window.Highlight) return;
      ensureHlStyle();
      const ok = [], bad = [];
      const roots = editorRoots();
      for (const r of roots) for (const t of scanTokens(r)) (t.known ? ok : bad).push(t.range);
      hlSig = hlSigOf(roots);
      hlRanges = ok.concat(bad);
      reg.set(HL_OK, new Highlight(...ok));
      reg.set(HL_BAD, new Highlight(...bad));
      updateBadge();
    } catch (e) {
      console.warn('[NAI Folio] 치환어 표시 실패', e);
    }
  }
  function updateBadge() {
    if (!root) return;
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'snipbadge';
      badge.hidden = true;
      root.querySelector('.root').appendChild(badge);
    }
    const el = editableRoot(document.activeElement);
    const toks = el && !(host && host.contains(el)) && !isTextField(el) ? scanTokens(el) : [];
    if (!toks.length) { badge.hidden = true; return; }
    const known = [...new Set(toks.filter((t) => t.known).map((t) => t.name))];
    const unknown = [...new Set(toks.filter((t) => !t.known).map((t) => t.name))];
    const text = (el.innerText || '').replace(/\n+$/, '');
    const expanded = expandSnippets(text);
    // 작게: 칸 오른쪽 위 테두리에 걸치는 꼬리표 (아래 칸을 안 가리게). 자세한 건 마우스를 올리면
    badge.className = 'snipbadge' + (unknown.length ? ' warn' : '');
    badge.innerHTML = `${icon('at')}<span>${known.length}${unknown.length ? ` · <b>?${unknown.length}</b>` : ''}</span>`;
    badge.dataset.tip = (known.length ? (S.snipExpand ? `생성 버튼을 누르면 펼쳐져서 보내져요.\n\n${expanded.length > 600 ? expanded.slice(0, 600) + '…' : expanded}` : '펼치기가 꺼져 있어요 (치환 탭)') : '')
      + (unknown.length ? `${known.length ? '\n\n' : ''}없는 이름: ${unknown.map((n) => TG() + n).join(' ')}` : '');
    const r = el.getBoundingClientRect();
    badge.hidden = false;
    const w = badge.offsetWidth;
    badge.style.left = Math.max(8, Math.min(r.right - w - 10, innerWidth - w - 8)) + 'px';
    badge.style.top = Math.max(4, r.top - 9) + 'px';
  }
  const hlSchedule = () => { clearTimeout(hlTimer); hlTimer = setTimeout(refreshHighlights, 120); };
  // 2초마다 칸을 통째로 다시 훑던 것 → 글자 · 치환어 목록이 그대로고 표시한 자리도 살아 있으면 건너뜀
  let hlSig = '', hlRanges = [];
  const hlSigOf = (roots) => TG() + '\u0001' + Object.keys(snippets).join('\u0002') + '\u0001' + roots.map((r) => r.textContent).join('\u0003');
  const hlStale = () => hlSigOf(editorRoots()) !== hlSig || hlRanges.some((r) => !r.startContainer.isConnected || !r.endContainer.isConnected);
  document.addEventListener('input', live(hlSchedule), true);
  document.addEventListener('focusin', live(hlSchedule), true);
  document.addEventListener('focusout', () => setTimeout(updateBadge, 0), true);
  window.addEventListener('resize', live(hlSchedule));
  let badgeRaf = 0;
  window.addEventListener('scroll', () => { if (!badge || badge.hidden || badgeRaf) return; badgeRaf = requestAnimationFrame(() => { badgeRaf = 0; updateBadge(); }); }, true);
  setInterval(live(() => { if (!document.hidden && !document.querySelector(':focus-within > .ProseMirror:focus') && hlStale()) refreshHighlights(); }), 4000); // NovelAI 가 칸 내용을 직접 바꿨을 때 대비 (입력 중엔 input 이벤트가 대신 맡음)

  /* ---------- 생성 버튼을 누르는 순간: 칸에서 잠깐 펼쳤다가 되돌림 ----------
     NovelAI 요청 형식이 바뀌어도(V5 등) 칸 내용을 그대로 읽어 가니 확실하게 펼쳐짐 */
  let fieldRestore = null, restoreTimer = 0, lastGen = null;
  function scanTokensText(text) {
    const out = [], re = snipRe();
    let m;
    while ((m = re.exec(text))) {
      let n = m[1];
      while (!(n in snippets) && /[.\-]$/.test(n)) n = n.slice(0, -1);
      if (n in snippets) out.push(n);
    }
    return out;
  }
  const hasKnownTokens = () => editorRoots().some((el) => scanTokens(el).some((t) => t.known));
  function genButtonOf(node) {
    const b = node && node.closest && node.closest('button, [role="button"]');
    if (!b || (host && host.contains(b))) return null;
    return /generate|생성/i.test(b.textContent || '') ? b : null;
  }
  function findGenButton() {
    return [...document.querySelectorAll('button, [role="button"]')].find((b) => b.offsetParent !== null && /^\s*generate/i.test(b.textContent || ''))
      || [...document.querySelectorAll('button, [role="button"]')].find((b) => b.offsetParent !== null && /generate|생성/i.test(b.textContent || ''));
  }
  function expandFieldsForGenerate() {
    if (!S.snipExpand || !Object.keys(snippets).length || fieldRestore) return false;
    const used = new Set(), changed = [];
    const active = document.activeElement;
    for (const el of editorRoots()) {
      if (!scanTokens(el).some((t) => t.known)) continue;
      const applied = expandTokensInPlace(el, used); // 치환어 자리만 — 청크는 그대로
      if (applied.length) changed.push({ el, applied });
    }
    try { if (active && active.focus) active.focus(); } catch (e) { /* noop */ }
    if (!changed.length) return false;
    fieldRestore = changed;
    window.postMessage({ __naiStudio: 1, from: 'panel', type: 'fieldExpanded', names: [...used] }, location.origin);
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(restoreFields, 6000); // 요청을 못 봤어도 결국 되돌림
    return true;
  }
  function restoreFields() {
    clearTimeout(restoreTimer);
    if (!fieldRestore) return;
    const list = fieldRestore;
    fieldRestore = null;
    const active = document.activeElement;
    for (const { el, applied } of list) if (el.isConnected) collapseInPlace(el, applied);
    try { if (active && active.focus) active.focus(); } catch (e) { /* noop */ }
    hlSchedule();
  }
  // 마우스: 버튼을 누르는 순간(click 보다 먼저) 펼쳐 둠
  document.addEventListener('pointerdown', (e) => {
    if (!isActive()) return;
    if (e.button !== 0 || !e.isTrusted) return;
    if (genButtonOf(e.composedPath()[0])) {
      if (typeof bpFlush === 'function') bpFlush();
      if (typeof cmFlushDirty === 'function') cmFlushDirty(true);
      if (hasKnownTokens()) expandFieldsForGenerate();
    }
  }, true);
  // 키보드: Ctrl+Enter 생성 → 펼친 뒤 생성 버튼을 대신 눌러 줌
  function onGenKey(e) {
    if (e.__naiSkip || !(e.ctrlKey || e.metaKey) || e.altKey || e.key !== 'Enter' || e.isComposing) return false;
    if (host && e.composedPath().includes(host)) return false;
    if (!editableRoot(document.activeElement) || !S.snipExpand || !hasKnownTokens()) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (typeof cmFlushDirty === 'function') cmFlushDirty(true);
    expandFieldsForGenerate();
    setTimeout(() => {
      const b = findGenButton();
      if (b) { b.click(); return; }
      const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: e.ctrlKey, metaKey: e.metaKey, bubbles: true, cancelable: true });
      ev.__naiSkip = true;
      (document.activeElement || document.body).dispatchEvent(ev);
    }, 120);
    return true;
  }

  function copyText(text, silent) {
    navigator.clipboard.writeText(text).then(
      () => { if (!silent) toast('복사했어요', 'ok', 1200); },
      () => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.documentElement.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        if (!silent) toast('복사했어요', 'ok', 1200);
      }
    );
  }

  /* ------------------------------------------------------------------ *
   * 생성 감지 → 기록 · 자동 저장
   * ------------------------------------------------------------------ */
  const R = { items: [] }; // 이번 세션에 잡힌 이미지
  let sessionSaved = 0;

  window.addEventListener('message', async (e) => {
    if (!isActive()) return;
    const d = e.data;
    if (e.source !== window || !d || d.__naiStudio !== 1 || d.from !== 'hook') return;
    if (d.type === 'gen') {
      const r = await send({ type: 'gen', meta: d.meta });
      if (!r.ok && r.error === 'invalidated') deadToast();
    } else if (d.type === 'img') {
      const blob = new Blob([d.buf], { type: 'image/' + d.kind });
      const it = { id: uid(), blob, url: URL.createObjectURL(blob), w: d.w, h: d.h, kind: d.kind, hash: d.hash, meta: d.meta, n: d.n, t: d.t, status: 'idle', path: '', via: '' };
      R.items.unshift(it);
      while (R.items.length > 40) URL.revokeObjectURL(R.items.pop().url);
      keepRecent(it);
      if (d.auto && S.autoSave) await saveItem(it, false);
      else if (d.auto) showSavePill(it);
      refreshTab('recent');
    } else if (d.type === 'macros') {
      ckSet(d.list);
    } else if (d.type === 'macroAction') {
      if (!d.ok) {
        if (d.action === 'edit') {
          const m = CK.byId.get(String(d.id || ''));
          if (m) ckOpenForm('edit', m);
        } else if (d.action === 'new') {
          ckOpenForm('new');
        }
      }
    } else if (d.type === 'expanded') {
      toast(`치환해서 생성 · ${d.names.map((n) => TG() + n).join(' ')}`, 'ok', 1800);
    } else if (d.type === 'genSeen') {
      lastGen = d;
      // 칸에서 펼쳤던 거면: 알림 + NovelAI 가 다 읽어 갔으니 원래대로
      if (fieldRestore) {
        const names = [...new Set(fieldRestore.flatMap(({ applied }) => applied.flatMap(({ token }) => scanTokensText(token))))];
        toast(`치환해서 생성 · ${names.map((n) => TG() + n).join(' ')}`, 'ok', 1800);
        setTimeout(restoreFields, 400);
      }
    } else if (d.type === 'scanDone') {
      toast(d.found ? `화면에서 ${d.found}장 확인했어요` : '화면에서 가져올 이미지를 못 찾았어요', 'info');
      refreshTab('recent');
    }
  });

  async function saveItem(it, force, pick) {
    it.status = 'saving';
    refreshTab('recent');
    const dataUrl = await blobToDataURL(it.blob);
    decorateBars();
    const r = await send(Object.assign({ type: 'save', dataUrl, kind: it.kind, meta: it.meta, t: it.t, n: it.n, w: it.w, h: it.h, hash: it.hash, force }, pick || {}));
    if (r.ok) {
      it.status = 'saved';
      it.path = r.path || '';
      it.via = r.via || '';
      it.key = r.via === 'folder' && r.name && r.size ? `${r.name}|${r.size}` : '';
      if (r.via === 'folder') libDirty = true;
      if (!r.dup) {
        sessionSaved++;
        updateChrome();
        if (r.driveError) toast(`구글 드라이브에 못 올려서 ${r.via === 'folder' ? '내 폴더' : '다운로드 폴더'}에 저장했어요 · ${r.driveError}`, 'err', 5500);
        else if (r.via === 'drive') toast(`구글 드라이브에 저장 · ${r.path}`, 'ok', 2200);
        else if (r.via === 'folder') { toast(`저장됨${r.drive ? ' (드라이브에도)' : ''} · ${folder.name || '폴더'}/${r.path}`, 'ok', 2200); }
        else if (r.fallbackReason === 'rootgone') toast('연결한 폴더를 찾을 수 없어서 다운로드 폴더에 저장했어요. 폴더를 옮기거나 이름을 바꿨다면 스튜디오에서 다시 연결해 주세요', 'err', 5500);
        else if (r.fallbackReason === 'perm') toast('폴더 권한이 꺼져 있어서 다운로드 폴더에 저장했어요. 툴바 아이콘을 눌러 다시 허용해 주세요', 'err', 4500);
        else toast(`다운로드 폴더에 저장 · ${r.path}`, 'ok', 2200);
      }
    } else {
      it.status = 'fail';
      if (r.error === 'invalidated') deadToast();
      else toast('저장 실패: ' + (r.error || r.reason || '알 수 없음'), 'err');
    }
    decorateBars();
    refreshTab('recent');
    if (it.kept) send({ type: 'recentUpdate', id: it.id, patch: { status: it.status === 'saved' ? 'saved' : 'idle', path: it.path, key: it.key || '', via: it.via } });
  }

  /* ---------- 최근 생성 10장 — 새로고침해도 '사진' 칸에 다시 띄움 (폴더 저장과는 별개, 확장 프로그램 안에만 보관) ---------- */
  async function keepRecent(it) {
    try {
      const dataUrl = await blobToDataURL(it.blob);
      const r = await send({ type: 'recentPut', item: { id: it.id, dataUrl, kind: it.kind, w: it.w, h: it.h, hash: it.hash, meta: it.meta, n: it.n, t: it.t, status: it.status === 'saved' ? 'saved' : 'idle', path: it.path, key: it.key || '', via: it.via } });
      if (!r.ok) return;
      it.kept = true;
      // 남기는 사이에 저장이 먼저 끝났으면 그 결과도 반영
      if (it.status === 'saved') send({ type: 'recentUpdate', id: it.id, patch: { status: 'saved', path: it.path, key: it.key || '', via: it.via } });
    } catch (e) { /* 못 남겨도 생성 · 저장은 그대로 */ }
  }
  let recentLoaded = false;
  async function loadRecent() {
    if (recentLoaded || !isActive()) return;
    recentLoaded = true;
    const r = await send({ type: 'recentList' });
    if (!r.ok || !r.items || !r.items.length) return;
    const have = new Set(R.items.map((x) => x.hash || x.id));
    const old = [];
    for (const x of r.items) {
      if (have.has(x.hash || x.id)) continue;
      try {
        const blob = await (await fetch(x.dataUrl)).blob();
        old.push({ id: x.id, blob, url: URL.createObjectURL(blob), w: x.w, h: x.h, kind: x.kind, hash: x.hash, meta: x.meta, n: x.n, t: x.t, status: x.status === 'saved' ? 'saved' : 'idle', path: x.path || '', via: x.via || '', key: x.key || '', kept: true, restored: true });
      } catch (e) { /* 깨진 항목은 건너뜀 */ }
    }
    // 이번 접속에서 새로 생긴 그림이 먼저, 그 뒤에 지난 그림
    R.items.push(...old);
    R.items.sort((a, b) => (b.t || 0) - (a.t || 0));
    refreshTab('recent');
    updateChrome();
  }

  // 자동 저장이 꺼져 있을 때: 새 그림이 오면 NovelAI 도구 줄의 우리 버튼에 금색 테두리, 플로팅 별 버튼엔 작은 금색 점
  function showSavePill(it) {
    pendingIt = it;
    decorateBars();
  }
  function hideSavePill() {
    if (pendingIt) pendingIt = null;
    decorateBars();
  }

  /* ---------- NovelAI 도구 줄(핀 · 클립보드 · 저장) 끝에 우리 저장 버튼 ----------
   * 1) 오른쪽 아래 도구 줄: 클래스 이름이 없어서 아이콘 파일로 찾음 (핀 · 클립보드 · 저장 중 2개 이상 있는 묶음)
   * 2) 그림 위에 마우스를 올리면 나오는 줄 (.image-gen-save-bar, 여러 장 보기 등) */
  const BAR_SEL = '.image-gen-save-bar';
  const TOOL_ICONS = ['8a391c7b.svg', '579cb9e6.svg', '36b86afc.svg'];
  let pendingIt = null;
  let toolGroups = [];
  const ME = INST; // 이 패널이 붙인 버튼 표시 (끊긴 옛 패널 · 함께 깔린 다른 벌 버튼과 구분)
  const BAR_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M12 10v6"/><path d="m9 13 3 3 3-3"/></svg>';
  const iconFile = (d) => { const cs = getComputedStyle(d); return ((cs.maskImage || cs.webkitMaskImage || '').match(/[\w-]+\.svg/) || [''])[0]; };
  let toolScanAt = 0, toolRetry = 0;
  function findToolGroups() {
    if (toolGroups.length && toolGroups.every((g) => g.isConnected)) return toolGroups;
    // 도구 줄은 생성한 그림이 떠 있을 때만 있음. 못 찾았으면 잠깐은 다시 훑지 않음
    // (전에는 화면이 조금만 바뀌어도 0.3초마다 모든 버튼의 스타일 · 위치를 다시 쟀음)
    if (!genImgs(document).length) { toolGroups = []; return toolGroups; }
    const wait = 1500 - (Date.now() - toolScanAt);
    if (!toolGroups.length && wait > 0) {
      // 화면이 조용해져서 감시가 더 안 불려도 한 번은 다시 찾아봄
      if (!toolRetry) toolRetry = setTimeout(() => { toolRetry = 0; if (isActive()) decorateBars(); }, wait + 50);
      return toolGroups;
    }
    toolScanAt = Date.now();
    const hits = new Map();
    document.querySelectorAll('button > div').forEach((d) => {
      if (!TOOL_ICONS.includes(iconFile(d))) return;
      const g = d.parentElement.parentElement && d.parentElement.parentElement.parentElement;
      if (g) hits.set(g, (hits.get(g) || 0) + 1);
    });
    // 기록(History) 칸 아래 줄은 빼고 기억 (그것만 잡혀서 진짜 도구 줄을 다시 안 찾는 일이 없게)
    const real = (arr) => arr.filter((g) => !g.closest('.image-gen-history'));
    toolGroups = real([...hits].filter(([, n]) => n >= 2).map(([g]) => g));
    if (!toolGroups.length) toolGroups = real(findToolGroupsByShape());
    return toolGroups;
  }
  // NovelAI 가 업데이트돼서 아이콘 파일 이름이 바뀌었을 때: 글자 없는 작은 아이콘 버튼이 3~4개 모인 화면 아래쪽 묶음
  // (버튼이 묶음 바로 아래에 있든, 한 겹 감싼 칸 안에 있든 다 찾음 · 아이콘이 svg 든 mask 든 ::before 든 상관없음)
  const isIconBtn = (b) => {
    if (b.textContent.trim() || b.closest('.nais-save-wrap') || b.classList.contains('nais-save')) return false;
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.width <= 64 && r.height <= 64;
  };
  const groupBtns = (g) => [...g.children].filter((c) => !c.classList.contains('nais-save-wrap') && !c.classList.contains('nais-save'))
    .map((c) => (c.tagName === 'BUTTON' ? c : c.children.length === 1 && c.firstElementChild.tagName === 'BUTTON' ? c.firstElementChild : null));
  function findToolGroupsByShape() {
    const seen = new Set(), ok = [];
    document.querySelectorAll('button').forEach((b) => {
      if (host && host.contains(b)) return;
      for (const g of [b.parentElement, b.parentElement && b.parentElement.parentElement]) {
        if (!g || seen.has(g)) continue;
        seen.add(g);
        if (g.closest(BAR_SEL) || g.querySelector(BAR_SEL)) continue; // 그림 위 줄은 아래에서 따로 붙임
        const btns = groupBtns(g);
        if (btns.length < 3 || btns.length > 4 || btns.some((x) => !x || !isIconBtn(x))) continue;
        const r = g.getBoundingClientRect();
        if (r.width > 0 && r.width < 400 && r.top > innerHeight * 0.5) ok.push(g);
      }
    });
    return ok.filter((g) => !ok.some((o) => o !== g && g.contains(o)));
  }
  function makeBarButton(like, wrapLike, onClick) {
    const b = like ? like.cloneNode(false) : document.createElement('button');
    b.removeAttribute('disabled');
    b.removeAttribute('aria-label');
    b.type = 'button';
    b.classList.add('nais-save');
    b.dataset.owner = ME;
    b.title = 'NAI Folio · 폴더 · 이름 정해서 저장 (Alt+S)';
    b.innerHTML = BAR_ICON;
    b.style.color = '#e9c46a';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
    if (!wrapLike) return b;
    const w = wrapLike.cloneNode(false);
    w.classList.add('nais-save-wrap');
    w.appendChild(b);
    return w;
  }
  const killed = new Map(); // 지운 남의 버튼 주인 → 지운 횟수
  const noRoom = new WeakSet(); // 붙여 봤더니 자리가 없어서 잘리던 줄
  const dropBtn = (b) => (b.closest('.nais-save-wrap') || b).remove();
  // 오른쪽 기록(History) 칸 아래 줄(잠금 · 저장 · 삭제)은 폭이 좁아 붙이면 잘림 → 건드리지 않음
  const skipGroup = (g) => noRoom.has(g) || !!g.closest('.image-gen-history');
  // 붙인 버튼이 줄이나 화면 밖으로 삐져나가면 도로 떼고 그 줄은 다음부터 건너뜀
  function fitOrDrop(g, el) {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const box = (g.parentElement || g).getBoundingClientRect();
    if (r.right > Math.min(innerWidth, box.right) + 1 || r.bottom > box.bottom + 1) { el.remove(); noRoom.add(g); }
  }
  /* ---------- NovelAI 왼쪽 줄 스크롤 줄이기 ----------
   * · 큰 칸 줄이기: 캐릭터 프롬프트 설명 · 생성 설정(Steps 등) · Opus 남은 횟수
   * · 캐릭터 · 참조 이미지 · 이미지 설정을 탭 한 줄로 (고른 하나만 보임, 탭에 요약)
   * · 접힌 캐릭터 미리보기는 두 줄까지만 (칩은 그대로 두고 감싼 칸의 높이만 제한 — 칩에 display 를 주면 한 줄씩 늘어짐) · 캐릭터 칸 테두리 · 글자 크기 정리
   * · 캐릭터 칸은 탭으로 (고른 한 명만 보임 · "캐릭터 목록"에서 저장한 캐릭터 넣기 · 탭 줄은 가로로 밀기 · 켜기/끄기 · 옮기기 · 지우기는 탭 줄에서) · Position 은 이미지 설정 탭으로
   * · Model · Mode · Effort 는 이미지 설정 탭으로 (보이는 순서만 바꿈)
   * · Model · Mode · Effort 를 한 줄로 (폭이 좁으면 이름표를 숨김)
   * · 왼쪽 줄 폭을 오른쪽 가장자리를 끌어서 조절 (두 번 누르면 원래 폭)
   * NovelAI 클래스 이름은 배포 때마다 바뀌니, 안 바뀌는 image-gen-* 이름과 글자로 찾아 표시(data-nf)를 붙이고 CSS 로 바꿈 */
  const LAY = { fold: { inputs: true, settings: true }, w: 0, sh: 0.82, aiAcc: false, bpSplit: 0.44, bpTwo: true, ucSplit: 0.44, ucTwo: false, sec: 'chars', clist: false, pf: {} };
  try { const v = JSON.parse(localStorage.getItem('nai-folio-layout') || '{}'); Object.assign(LAY.fold, v.fold || {}); LAY.w = +v.w || 0; if (+v.sh >= 0.42 && +v.sh <= 0.95) LAY.sh = +v.sh; if (typeof v.aiAcc === 'boolean') LAY.aiAcc = v.aiAcc; if (+v.bpSplit >= 0.2 && +v.bpSplit <= 0.8) LAY.bpSplit = +v.bpSplit; if (typeof v.bpTwo === 'boolean') LAY.bpTwo = v.bpTwo; if (+v.ucSplit >= 0.2 && +v.ucSplit <= 0.8) LAY.ucSplit = +v.ucSplit; if (typeof v.ucTwo === 'boolean') LAY.ucTwo = v.ucTwo; if (typeof v.sec === 'string') LAY.sec = v.sec; LAY.clist = !!v.clist; } catch (e) { /* 처음 */ }
  const saveLay = () => { try { localStorage.setItem('nai-folio-layout', JSON.stringify(LAY)); } catch (e) { /* noop */ } };
  const FOLDS = { inputs: '.image-gen-image-inputs', settings: '.image-gen-image-settings' };
  const COMPACT_CSS = `
.image-gen-ai-settings > div > div{padding:6px 10px!important;min-height:0!important}
.image-gen-ai-settings > div > div > div:first-child{flex-direction:row!important;flex-wrap:wrap!important;gap:2px 10px!important}
.image-gen-ai-settings > div > div > div:first-child > div{display:contents!important}
.image-gen-ai-settings > div > div > div:first-child > div > * > span:first-child{font-size:12px!important;line-height:16px!important;opacity:.75}
.image-gen-ai-settings > div > div > div:first-child > div > * > :not(span:first-child),
.image-gen-ai-settings > div > div > div:first-child > div > * > :not(span:first-child) *{font-size:14px!important;line-height:20px!important;min-height:0!important}
[data-nf="cdesc"]{display:none!important}
.image-gen-character-prompts-header{padding:8px 12px!important;gap:6px!important}
.image-gen-character-prompts-header > div:first-child:not(.nf-ctabs) button{width:34px!important;height:34px!important;min-height:0!important}
.image-gen-character-prompts-header > div:last-child:not(.nf-ctabs) > div{padding:2px!important}
.image-gen-character-prompts-header > div:last-child:not(.nf-ctabs) button{height:28px!important;min-height:0!important}
.image-gen-model-mode-row{container-type:inline-size}
.image-gen-model-mode-row > div{flex-wrap:nowrap!important;gap:6px!important}
.image-gen-model-mode-row > div > div{padding:3px 3px 3px 8px!important;gap:6px!important;min-width:0;flex:0 1 auto}
@container (max-width:540px){.image-gen-model-mode-row > div > div > span:first-child{display:none!important}.image-gen-model-mode-row > div > div{padding:3px!important}}
.character-prompt-input > button > div{max-height:64px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 62%,transparent)}
.character-prompt-input{border:1px solid rgba(255,255,255,.07);border-radius:10px;overflow:hidden}
.character-prompt-input > div:first-child{border-radius:0!important;min-height:34px;align-items:center}
.character-prompt-input > div:first-child input{font-size:14.5px!important;font-weight:600}
.character-prompt-input > div:first-child button{opacity:.6;transition:opacity .12s}
.character-prompt-input > div:first-child button:hover{opacity:1}
.character-prompt-input > div:nth-child(2) > div:first-child{padding:8px 12px 2px!important}
.character-prompt-input .prompt-input-box-character .ProseMirror{font-size:15px!important;line-height:1.7!important;min-height:3.4em}
.character-prompt-input .prompt-input-box-character .relative > div{padding:8px 12px!important}
.character-prompt-input > button{padding:8px 12px!important;font-size:13.5px!important;opacity:.8}
.character-prompt-input > button:hover{opacity:1}
[data-nf="quota-in"]{flex-direction:row!important;align-items:center!important;gap:12px!important;padding:6px 10px!important}
[data-nf="quota-in"] > div:first-child{flex:none!important}
[data-nf="quota-in"] > div:last-child{flex:1!important;min-width:0}
[data-nf-pct] > *{display:none!important}
[data-nf-pct]::before{content:attr(data-nf-pct);font-size:15px;font-weight:700;line-height:20px;white-space:nowrap}
.image-gen-footer{gap:8px!important;padding:10px 12px!important}
.image-gen-character-prompts-header > .nf-ctabs + div{display:none!important}
.character-prompt-input[data-nf-ctab="0"]{display:none!important}
[data-nf-sec="0"]{display:none!important}
.image-gen-model-mode-row[data-nf-sec]{order:1;margin-bottom:-4px}
.image-gen-image-settings[data-nf-sec]{order:2}
.image-gen-image-inputs[data-nf-sec] > div:first-child,.image-gen-image-settings[data-nf-sec] > div:first-child{display:none!important}
.nf-stabs{display:flex;gap:4px;padding:4px;border-radius:12px;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.07)}
.nf-stabs button{all:unset;box-sizing:border-box;cursor:pointer;flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:6px 6px;border-radius:9px;color:inherit;font-family:inherit;text-align:center;opacity:.7;transition:background .12s,opacity .12s}
.nf-stabs button:hover{opacity:1;background:rgba(255,255,255,.06)}
.nf-stabs button.on{opacity:1;background:rgba(245,243,194,.13);box-shadow:inset 0 0 0 1px rgba(245,243,194,.5)}
.nf-stabs b{font-size:14px;font-weight:700;line-height:18px}
.nf-stabs small{font-size:11.5px;line-height:15px;opacity:.7;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.character-prompt-input > div:first-child{display:none!important}
.character-prompt-input,.character-prompt-input *{transition:none!important;animation:none!important}
.image-gen-character-prompts[data-nf-clist] > .character-prompt-input[data-nf-ctab="0"]{display:block!important}
.image-gen-character-prompts[data-nf-clist] > .character-prompt-input::before{content:attr(data-nf-name);display:block;padding:9px 12px 0;font-size:13.5px;font-weight:700;opacity:.85}
.image-gen-character-prompts[data-nf-clist] > .character-prompt-input[data-nf-ctab="1"]{box-shadow:0 0 0 1px rgba(245,243,194,.5)}
.image-gen-character-prompts[data-nf-clist] > .character-prompt-input[data-nf-off]{opacity:.55}
.image-gen-character-prompts[data-nf-clist] > .character-prompt-input > button > div{max-height:none;-webkit-mask-image:none}
.character-prompt-input{border-radius:10px}
[data-nf="posrow"]{display:none!important}
.image-gen-character-prompts-header{padding:10px 12px!important}
.nf-ctabs{display:flex;flex-direction:column;gap:8px;min-width:0}
.nf-crow{display:flex;align-items:center;gap:8px;min-width:0}
.nf-ctl{user-select:none;touch-action:pan-y;flex:1;min-width:0;display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;scroll-behavior:smooth}
.nf-ctl::-webkit-scrollbar{display:none}
.nf-ctl.more{-webkit-mask-image:linear-gradient(90deg,#000 82%,transparent)}
.nf-ctabs .nf-cl{font-size:15px;font-weight:600;opacity:.75;flex:1}
.nf-ctabs button{all:unset;box-sizing:border-box;cursor:pointer;flex:none;display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border-radius:10px;font:600 15px/1 inherit;font-family:inherit;color:inherit;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);max-width:160px;transition:background .12s,border-color .12s,opacity .12s}
.nf-ctabs button:hover{background:rgba(255,255,255,.1)}
.nf-ctl button.on{background:rgba(245,243,194,.13);border-color:rgba(245,243,194,.55)}
.nf-ctl button.off{opacity:.5}
.nf-ctl button.off .nf-cn{text-decoration:line-through}
.nf-ctl.pan,.nf-ctl.pan button{cursor:grabbing!important}
.nf-ctl button.drag{opacity:.45;transform:translateY(-2px);box-shadow:0 6px 14px -6px rgba(0,0,0,.6)}
.nf-ctl button.drop-l{box-shadow:-3px 0 0 0 rgba(245,243,194,.9)}
.nf-ctl button.drop-r{box-shadow:3px 0 0 0 rgba(245,243,194,.9)}
.nf-ctabs .nf-cn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nf-ctabs .nf-dot{flex:none;width:16px;height:16px;margin:-4px;display:grid;place-items:center;border-radius:50%}
.nf-ctabs .nf-dot::after{content:"";width:9px;height:9px;border-radius:50%;background:#7bd88f;box-shadow:0 0 0 2px rgba(123,216,143,.18)}
.nf-ctabs .nf-dot:hover::after{box-shadow:0 0 0 3px rgba(255,255,255,.35)}
.nf-ctl button.off .nf-dot::after{background:#8a8288;box-shadow:none}
.nf-ctabs .nf-add{width:38px;padding:0;justify-content:center;font-size:21px;font-weight:400}
.nf-ctabs .nf-add.wide{width:auto;padding:0 14px;font-size:15px;font-weight:600}
.nf-cact{display:flex;justify-content:flex-end;gap:4px}
.nf-ctabs{position:relative}
@keyframes nf-sheet-in{from{opacity:0;transform:translateY(16px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes nf-fade-in{from{opacity:0}to{opacity:1}}
[data-nf-sc]{position:relative!important}
[data-nf-sc][data-nf-open="1"]{overflow:hidden!important}
[data-nf-wrap]{flex:1 1 auto;min-height:100%}
[data-nf-sc] > [data-nf-wrap][data-nf-open="1"]{position:static!important;height:100%!important;max-height:100%!important;overflow:hidden!important}
[data-nf-wrap] > .image-gen-prompt-main{flex:1 1 auto;display:flex!important;flex-direction:column;min-height:170px}
[data-nf-wrap] > .image-gen-prompt-main[data-nf-pm="1"]{background:transparent!important;border:0!important;box-shadow:none!important;outline:none!important;padding:0!important;gap:6px!important}
[data-nf-wrap] > .image-gen-prompt-main > div:last-child{flex:1 1 auto;grid-template-rows:minmax(0,1fr)!important;min-height:0}
[data-nf-wrap] > .image-gen-prompt-main[data-nf-pm="1"] > div:last-child,[data-nf-pwrap="1"]{background:transparent!important;border:0!important;box-shadow:none!important;outline:none!important;padding:0!important;border-radius:0!important}
[data-nf-wrap] > .image-gen-prompt-main > div:last-child > div{min-height:0}
.image-gen-prompt-main .prompt-input-box-base-prompt,.image-gen-prompt-main .prompt-input-box-undesired-content,.image-gen-prompt-main .prompt-input-box-prompt{height:100%!important}
.image-gen-prompt-main .prompt-input-box-base-prompt > .relative,.image-gen-prompt-main .prompt-input-box-undesired-content > .relative,.image-gen-prompt-main .prompt-input-box-prompt > .relative{flex:1 1 auto!important;min-height:0}
[data-nf-pcol="1"]{flex-direction:column;height:100%!important;min-height:0!important}
[data-nf-pcol="1"] > .prompt-input-box-base-prompt,[data-nf-pcol="1"] > .prompt-input-box-undesired-content,[data-nf-pcol="1"] > .prompt-input-box-prompt{flex:1 1 0!important;height:auto!important;min-height:0!important}
[data-nf-pbox-clean]{flex-direction:column;background:transparent!important;border:0!important;box-shadow:none!important;outline:none!important;padding:0!important;border-radius:0!important}
[data-nf-pbox-clean="bp"][data-nf-bp-two="1"] > .relative,[data-nf-pbox-clean="uc"][data-nf-uc-two="1"] > .relative{background:transparent!important;border:0!important;box-shadow:none!important;outline:none!important;padding:0!important;margin:0!important;border-radius:0!important;display:flex!important;flex-direction:column!important;flex:1 1 0!important;overflow:hidden!important}
[data-nf-pbox-clean="bp"]:not([data-nf-bp-two="1"]) > .relative,[data-nf-pbox-clean="uc"]:not([data-nf-uc-two="1"]) > .relative{flex:1 1 0!important;border-radius:10px!important;background:rgba(0,0,0,.26)!important;border:1px solid rgba(255,255,255,.10)!important;box-shadow:none!important;overflow-y:auto!important;transition:border-color .16s ease!important}
[data-nf-pbox-clean="bp"]:not([data-nf-bp-two="1"]) > .relative:focus-within{border-color:rgba(245,243,194,.48)!important}
[data-nf-pbox-clean="uc"]:not([data-nf-uc-two="1"]) > .relative:focus-within{border-color:rgba(255,115,115,.48)!important}
[data-nf-popt="1"]{flex:none!important;margin:8px 0 0!important;padding:7px 10px!important;border-radius:10px!important;background:rgba(255,255,255,.035)!important;border:1px solid rgba(255,255,255,.10)!important;box-shadow:none!important}
[data-nf-popt-row="1"]{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important;flex-wrap:wrap!important;width:100%!important}
[data-nf-popt="1"]{margin:6px 0 0!important;padding:5px 9px 7px!important;gap:5px!important}
[data-nf-popt-row="1"]{padding:0!important;min-height:0!important}
[data-nf-popt="1"] > :not([data-nf-popt-row]){height:auto!important;min-height:0!important;padding:0!important;margin:0!important;align-items:center!important}
[data-nf-popt="1"] > :not([data-nf-popt-row]) > *{margin:0!important}
.nf-bp-modewrap{display:inline-flex;align-items:center;gap:2px;padding:2px;margin-left:auto;border-radius:999px;background:rgba(0,0,0,.32);border:1px solid rgba(255,255,255,.10);flex:none}
.nf-bp-modewrap button{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;height:22px;padding:0 6px;border-radius:999px;font-family:inherit;font-size:11.5px;font-weight:700;line-height:1;white-space:nowrap;color:rgba(248,236,239,.6);transition:background .15s ease,color .15s ease,border-color .15s ease}
.nf-bp-modewrap button:hover{color:rgb(248,236,239);background:rgba(255,255,255,.08)}
.nf-bp-modewrap button.on{color:rgb(245,243,194);background:rgba(245,243,194,.18);box-shadow:inset 0 0 0 1px rgba(245,243,194,.42)}
.nf-bp-modewrap[data-nf-bpk="uc"] button.on{color:#ffb0b0;background:rgba(255,115,115,.18);box-shadow:inset 0 0 0 1px rgba(255,115,115,.44)}
[data-nf="phead"]{display:flex!important;align-items:center!important;justify-content:space-between!important;padding:0 0 2px!important;gap:8px!important;min-height:0!important;height:auto!important;background:transparent!important;border:0!important;box-shadow:none!important;border-radius:0!important}
[data-nf="phead"] > *{margin:0!important;padding-top:0!important;padding-bottom:0!important}
[data-nf="ptabbar"]{display:inline-flex!important;align-items:center!important;gap:3px!important;padding:3px!important;margin:0!important;border-radius:10px!important;background:rgba(0,0,0,.32)!important;border:1px solid rgba(255,255,255,.08)!important}
[data-nf="ptabbar"] > *{margin:0!important}
[data-nf="ptabbar"] > *:not([data-nf-ptab]),[data-nf="ptabbar"] > *:not([data-nf-ptab]) > *:not([data-nf-ptab]){background:transparent!important;border:0!important;box-shadow:none!important;padding:0!important;margin:0!important;border-radius:0!important}
[data-nf-ptab]{all:unset!important;box-sizing:border-box!important;cursor:pointer!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;height:30px!important;min-height:0!important;padding:0 12px!important;margin:0!important;border-radius:7px!important;font-family:inherit!important;font-size:13px!important;font-weight:700!important;line-height:1!important;white-space:nowrap!important;color:rgba(248,236,239,.62)!important;background:transparent!important;border:1px solid transparent!important;transition:background .16s ease,color .16s ease,border-color .16s ease!important}
[data-nf-ptab]:hover{color:rgb(248,236,239)!important;background:rgba(255,255,255,.07)!important}
[data-nf-ptab="prompt"][data-nf-on="1"]{color:rgb(245,243,194)!important;background:rgba(245,243,194,.20)!important;border-color:rgba(245,243,194,.52)!important;box-shadow:0 1px 4px rgba(0,0,0,.25)!important}
[data-nf-ptab="uc"][data-nf-on="1"]{color:#ffb8b8!important;background:rgba(255,115,115,.20)!important;border-color:rgba(255,115,115,.52)!important;box-shadow:0 1px 4px rgba(0,0,0,.25)!important}
[data-nf="phead"] button:not([data-nf-ptab]){width:30px!important;height:30px!important;min-height:0!important;padding:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;border-radius:8px!important;opacity:.75;transition:opacity .14s ease,background .14s ease!important}
[data-nf="phead"] button:not([data-nf-ptab]):hover{opacity:1;background:rgba(255,255,255,.09)!important}
[data-nf-bp-hide="1"]{display:none!important}
#nai-folio-base,#nai-folio-uc{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;height:100%;width:100%}
.nf-bp-splitbtn{all:unset;box-sizing:border-box;position:absolute;top:6px;right:8px;z-index:6;cursor:pointer;height:22px;padding:0 7px;border-radius:6px;font-size:11px;font-weight:600;color:rgba(248,236,239,.75);background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);transition:background .14s,color .14s}
.nf-bp-splitbtn:hover{background:rgba(245,243,194,.16);color:rgb(245,243,194);border-color:rgba(245,243,194,.4)}
[data-nf-wrap] > .image-gen-prompt-main{order:0}
.nf-backdrop{display:none}
[data-nf-open="1"] .nf-backdrop{display:block;position:absolute;inset:0;z-index:15;background:rgba(0,0,0,.46);backdrop-filter:blur(2px);cursor:pointer;animation:nf-fade-in .18s ease-out}
.nf-sresize{display:none}
[data-nf-open="1"] .nf-sresize{display:flex;align-items:center;justify-content:center;position:absolute;left:calc(50% - 70px);width:140px;bottom:calc(var(--nf-sbot,8px) + var(--nf-smax,520px) - 18px);height:18px;z-index:25;cursor:ns-resize;touch-action:none;border-radius:16px 16px 0 0;animation:nf-fade-in .2s ease-out}
.nf-sresize::after{content:"";width:44px;height:4px;border-radius:99px;background:rgba(255,255,255,.24);transition:background .16s,width .16s}
.nf-sresize:hover::after,.nf-sresize.drag::after{background:rgba(245,243,194,.7);width:64px}
[data-nf-wrap] > [data-nf-sec="1"]{position:absolute!important;left:8px;right:8px;bottom:var(--nf-sbot,8px);width:auto!important;max-width:none!important;margin:0!important;z-index:20;flex:none;height:var(--nf-smax,520px);max-height:calc(100% - var(--nf-sbot,8px) - 8px);overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;overscroll-behavior:contain;scrollbar-width:thin;background:var(--nf-bg,rgb(25,22,26));border:1px solid rgba(255,255,255,.16);border-radius:16px;padding:20px 14px 14px;box-shadow:0 -18px 44px -10px rgba(0,0,0,.85),0 0 0 1px rgba(0,0,0,.45);animation:nf-sheet-in .22s cubic-bezier(.22,1,.36,1)}
[data-nf-wrap] > .image-gen-model-mode-row[data-nf-sec="1"]{height:auto!important;bottom:calc(var(--nf-sbot,8px) + var(--nf-smax2,460px))!important;overflow:visible!important;z-index:22!important;border-radius:16px 16px 0 0;border-bottom:1px solid rgba(255,255,255,.08);margin-bottom:0!important;padding:20px 12px 8px!important;box-shadow:0 -18px 44px -10px rgba(0,0,0,.85)}
[data-nf-wrap] > .image-gen-model-mode-row[data-nf-sec="1"] > div{min-width:0;flex:1 1 auto;overflow-x:auto;scrollbar-width:none}
[data-nf-wrap] > .image-gen-model-mode-row[data-nf-sec="1"] ~ .image-gen-image-settings[data-nf-sec="1"]{height:var(--nf-smax2,460px);border-radius:0 0 16px 16px;border-top:0;padding-top:8px;box-shadow:0 12px 32px -12px rgba(0,0,0,.7)}
[data-nf-wrap] > .image-gen-image-inputs[data-nf-sec="1"]::before{content:attr(data-nf-title);display:block;flex:1 0 100%;font-size:16px;font-weight:700;line-height:22px;margin-bottom:10px}
[data-nf-wrap] > .nf-snip[data-nf-sec="0"]{display:none}
[data-nf-wrap] > .nf-snip{display:block}
[data-nf-wrap] > .image-gen-character-prompts[data-nf-sec="1"]{padding:18px 0 0}
.nf-acc{border-radius:12px;border:1px solid rgba(255,255,255,.11);background:rgba(255,255,255,.035);margin-bottom:10px;overflow:hidden;transition:border-color .18s ease,background .18s ease}
.nf-acc[data-open="1"]{border-color:rgba(245,243,194,.34);background:rgba(245,243,194,.035)}
.nf-acc-hd{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:flex;align-items:center;gap:8px;padding:10px 12px;color:inherit;font-family:inherit;user-select:none;transition:background .15s ease}
.nf-acc-hd:hover{background:rgba(255,255,255,.05)}
.nf-acc-chev{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;font-size:10px;opacity:.7;transition:transform .22s cubic-bezier(.22,1,.36,1)}
.nf-acc[data-open="1"] .nf-acc-chev{transform:rotate(90deg);opacity:1;color:rgb(245,243,194)}
.nf-acc-hd b{font-size:14px;font-weight:700;white-space:nowrap}
.nf-acc-sum{flex:1;min-width:0;text-align:right;font-size:12px;opacity:.68;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nf-acc-wrap{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .24s cubic-bezier(.22,1,.36,1),opacity .18s ease}
.nf-acc[data-open="1"] .nf-acc-wrap{grid-template-rows:1fr;opacity:1}
.nf-acc-in{overflow:hidden;min-height:0}
.nf-acc[data-open="1"] .nf-acc-in{padding:0 8px 8px}
.nf-acc-in > .image-gen-ai-settings{display:block!important;border:0!important;background:transparent!important;width:100%!important;margin:0!important}
.nf-dock{flex:none;display:flex;gap:6px;padding:0;order:-1}
.image-gen-footer > .image-gen-ai-settings{order:-2}
.image-gen-footer > .image-gen-ai-settings[data-nf-sec="1"]{border:1px solid rgba(245,243,194,.35)}
[data-nf-wrap] > [data-nf-sec="1"],[data-nf-wrap],.image-gen-panel-sidebar *{scrollbar-width:thin;scrollbar-color:rgba(245,243,194,.28) transparent}
.nf-dock button{all:unset;box-sizing:border-box;cursor:pointer;position:relative;flex:1 1 0;min-width:0;height:44px;display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:12px;border:1px solid rgba(255,255,255,.13);background:rgba(255,255,255,.04);font-family:inherit;font-size:14.5px;font-weight:600;color:inherit;white-space:nowrap;transition:background .16s ease,color .16s ease,border-color .16s ease,transform .12s ease}
.nf-dock button:active{transform:scale(.96)}
@media (prefers-reduced-motion:reduce){.nf-backdrop,.nf-sresize,[data-nf-wrap] > [data-nf-sec="1"],.nf-acc-wrap,.nf-acc-chev,.nf-dock button{animation:none!important;transition:none!important}}
.nf-dock button:hover{background:rgba(255,255,255,.09)}
.nf-dock button.on{background:rgb(245,243,194);color:rgb(28,24,26);border-color:transparent}
.nf-dock button.sq{flex:none;width:44px}
.nf-dock svg{width:17px;height:17px;flex:none}
.nf-dock .bd{position:absolute;top:-7px;right:-3px;min-width:19px;height:19px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:rgb(28,24,26);color:#fff;font-style:normal;font-size:11px;font-weight:700;line-height:16px;text-align:center;border:1.5px solid rgba(255,255,255,.3)}
.image-gen-character-prompts[data-nf-cm] > .character-prompt-input,.image-gen-character-prompts[data-nf-cm] .nf-ctabs{display:none!important}
#nai-folio-cm{display:block;padding:6px 12px 14px}
.image-gen-character-prompts[data-nf-cm] > .image-gen-character-prompts-header{height:0!important;min-height:0!important;padding:0!important;margin:0!important;overflow:visible!important;border:0!important}
.image-gen-character-prompts[data-nf-cm]{gap:0!important}
.nf-gmenu{position:absolute;right:0;top:44px;z-index:30;display:flex;flex-direction:column;gap:2px;padding:5px;border-radius:10px;background:rgb(30,26,28);border:1px solid rgba(255,255,255,.12);box-shadow:0 12px 30px -10px rgba(0,0,0,.7)}
.nf-ctabs .nf-gmenu button{height:34px;max-width:none;justify-content:flex-start;background:transparent;border-color:transparent;font-size:14.5px;padding:0 14px 0 10px}
.nf-ctabs .nf-gmenu button:hover{background:rgba(255,255,255,.08)}
.nf-gmenu .gi{width:18px;text-align:center;opacity:.8}
.nf-cact .nf-cview{margin-right:auto}
.nf-cact .nf-cview.on{opacity:1;background:rgba(245,243,194,.13);border-color:rgba(245,243,194,.4)}
.nf-cact button{height:30px;padding:0 10px;gap:5px;font-size:13.5px;background:transparent;border-color:transparent;opacity:.75}
.nf-cact button:hover{opacity:1;background:rgba(255,255,255,.08)}
.nf-cact button[disabled]{opacity:.25;pointer-events:none}
.nf-cact svg{width:15px;height:15px}
.nf-pos{display:flex;flex-direction:column;gap:8px;margin-top:16px;padding-bottom:4px}
.nf-pos > span{font-size:16px;font-weight:600}
.nf-pos .nf-pr{display:flex;gap:8px}
.nf-pos .nf-seg{flex:1;display:flex;gap:4px;padding:4px;border-radius:10px;border:1px solid rgba(255,255,255,.1)}
.nf-pos button{all:unset;box-sizing:border-box;cursor:pointer;flex:1;height:34px;padding:0 12px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;font:600 15px/1 inherit;font-family:inherit;color:inherit;opacity:.7}
.nf-pos button:hover{opacity:1;background:rgba(255,255,255,.06)}
.nf-pos button.on{opacity:1;background:rgba(255,255,255,.12)}
.nf-pos .nf-edit{flex:none;height:44px;border:1px solid rgba(255,255,255,.1);border-radius:10px}
#nai-folio-grip{position:fixed;top:0;width:10px;margin-left:-5px;cursor:col-resize;z-index:2147483000;touch-action:none}
#nai-folio-grip::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:2px;background:transparent;transition:background .12s}
#nai-folio-grip:hover::after,#nai-folio-grip.drag::after{background:rgba(245,243,194,.45)}
.image-gen-prompt-main[data-nf-ucdet="1"] > *{flex-shrink:0}
.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-base-prompt,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-prompt{flex:1 1 0!important;min-height:120px!important;height:auto!important;display:flex!important;flex-direction:column!important}
.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-undesired-content{flex:0 0 36%!important;min-height:110px!important;height:auto!important;display:flex!important;flex-direction:column!important}
.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-base-prompt > .relative,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-prompt > .relative,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-undesired-content > .relative{flex:1 1 0!important;min-height:0!important;height:auto!important;overflow:auto!important;display:flex!important;flex-direction:column!important}
.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-base-prompt > .relative > *,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-prompt > .relative > *,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-undesired-content > .relative > *{flex:1 1 auto!important;min-height:0!important}
.image-gen-prompt-main[data-nf-ucdet="1"] > [data-nf-uchead]{display:none!important}
.image-gen-prompt-main[data-nf-ucdet="1"] .nf-bp-modewrap[data-nf-bpk="uc"],.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-undesired-content .nf-bp-splitbtn{display:none!important}
.nf-ucre{all:unset;box-sizing:border-box;cursor:pointer;margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 10px;border-radius:999px;font-family:inherit;font-size:11.5px;font-weight:700;white-space:nowrap;color:#ffb0b0;background:rgba(0,0,0,.32);border:1px solid rgba(255,115,115,.30);transition:background .15s ease}
.nf-ucre:hover{background:rgba(255,115,115,.16)}
.image-gen-prompt-main[data-nf-ucdet="1"] .nf-bp-modewrap[data-nf-bpk="bp"],.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-base-prompt .nf-bp-splitbtn,.image-gen-prompt-main[data-nf-ucdet="1"] > .prompt-input-box-prompt .nf-bp-splitbtn{display:none!important}
`;
  const visSide = () => [...document.querySelectorAll('.image-gen-panel-sidebar')].find((e) => e.getClientRects().length) || null;
  function sideWidth() {
    let st = document.getElementById('nai-folio-sidew');
    if (!(LAY.w > 0) || S.compactUI === false || !isActive()) { if (st) st.remove(); return; }
    const w = Math.round(Math.max(340, Math.min(LAY.w, innerWidth - 480)));
    if (!st) { st = document.createElement('style'); st.id = 'nai-folio-sidew'; (document.head || document.documentElement).appendChild(st); }
    const css = `.image-gen-panel-sidebar{width:${w}px!important;max-width:none!important}div:has(> .image-gen-panel-sidebar){width:${w}px!important;max-width:none!important}`;
    if (st.textContent !== css) st.textContent = css;
  }
  let grip = null, gripDrag = false;
  function placeGrip() {
    const side = location.pathname.startsWith('/image') && S.compactUI !== false && isActive() ? visSide() : null;
    if (!side) { if (grip) grip.style.display = 'none'; return; }
    if (!grip) {
      grip = document.createElement('div');
      grip.id = 'nai-folio-grip';
      grip.title = '끌어서 왼쪽 줄 폭 조절 · 두 번 누르면 원래 폭';
      grip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const s = visSide();
        if (!s) return;
        const x0 = e.clientX, w0 = s.getBoundingClientRect().width;
        gripDrag = true;
        grip.classList.add('drag');
        grip.setPointerCapture(e.pointerId);
        const move = (ev) => { LAY.w = Math.round(Math.max(340, Math.min(innerWidth - 480, w0 + ev.clientX - x0))); sideWidth(); placeGrip(); };
        const up = () => { gripDrag = false; grip.classList.remove('drag'); grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); saveLay(); };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
      });
      grip.addEventListener('dblclick', () => { LAY.w = 0; saveLay(); sideWidth(); setTimeout(placeGrip, 50); });
    }
    if (!grip.isConnected) document.documentElement.appendChild(grip);
    const r = side.getBoundingClientRect();
    // NovelAI 창(모달)이 왼쪽 줄 가장자리를 덮고 있으면 숨김 — 그 위의 클릭을 가로채지 않게
    if (!gripDrag) {
      const top = document.elementFromPoint(r.right - 9, r.top + r.height / 2);
      if (top && !side.contains(top) && !top.contains(side) && !top.closest('[id^="nai-"]')) { grip.style.display = 'none'; return; }
    }
    grip.style.display = '';
    grip.style.left = r.right + 'px';
    grip.style.top = r.top + 'px';
    grip.style.height = r.height + 'px';
  }
  function foldSummary(key, sec) {
    if (key === 'inputs') {
      const n = sec.querySelectorAll('img').length;
      return n ? `이미지 ${n}개 붙음` : '비어 있음';
    }
    const v = [...sec.querySelectorAll('.image-gen-resolution input')].map((i) => i.value).filter(Boolean);
    const cnt = [...sec.querySelectorAll('.image-gen-image-count button')];
    // 고른 칸만 배경이 있음
    const on = cnt.find((b) => { const bg = getComputedStyle(b).backgroundColor; return bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg); });
    return [v.length >= 2 ? `${v[0]}×${v[1]}` : '', on ? `${on.textContent.trim()}장` : ''].filter(Boolean).join(' · ');
  }
  /* 캐릭터 칸을 탭으로: 위에 [● 캐릭터1] [○ 캐릭터2] [+] 줄을 두고, 고른 한 명의 칸만 보임.
   * NovelAI 는 원래 한 명만 펼쳐 두므로(다른 칸은 미리보기 버튼) 탭을 누르면 그 미리보기를 대신 눌러 펼침 */
  let ctSel = 0, ctHold = null, ctHoldUntil = 0, ctNoClick = 0;
  const CT_ICON = [['arrow_up', '앞으로 옮기기'], ['arrow_down', '뒤로 옮기기'], ['check', '켜져 있음 · 누르면 끔'], ['small_cross', '꺼져 있음 · 누르면 켬'], ['trash', '이 캐릭터 지우기'], ['unfold', '칸 높이 늘이기 · 줄이기']];
  const ctIcon = (b) => { const d = b.querySelector('div') || b; return getComputedStyle(d).maskImage || getComputedStyle(d).webkitMaskImage || ''; };
  const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC_ALL = SVG('<path d="M4 6h16M4 12h16M4 18h16"/>'), IC_ONE = SVG('<rect x="4" y="5" width="16" height="14" rx="2"/>');
  const IC_L = SVG('<path d="m15 18-6-6 6-6"/>'), IC_R = SVG('<path d="m9 18 6-6-6-6"/>'), IC_DEL = SVG('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>');
  // 캐릭터 칸 머리줄(숨김)의 버튼을 아이콘 그림 이름으로 찾음
  const ctBtn = (card, key) => card && card.firstElementChild && [...card.firstElementChild.querySelectorAll('button')].find((b) => ctIcon(b).includes(key));
  const cardsOf = (box) => [...box.querySelectorAll(':scope > .character-prompt-input')];
  function charTabs() {
    document.querySelectorAll('.image-gen-character-prompts').forEach((box) => {
      const head = box.querySelector('.image-gen-character-prompts-header');
      if (!head) return;
      // Position 줄은 이미지 설정 탭으로 옮겨 보여 줌 (여기선 숨김)
      [...head.children].forEach((r) => { if (!r.classList.contains('nf-ctabs') && /Position/i.test(r.textContent) && r.querySelector('button')) { if (r.getAttribute('data-nf') !== 'posrow') r.setAttribute('data-nf', 'posrow'); } });
      const cards = cardsOf(box);
      const open = cards.findIndex((c) => !c.querySelector(':scope > button'));
      if (open >= 0) ctSel = open;
      const sel = Math.max(0, Math.min(ctSel, cards.length - 1));
      const info = cards.map((c, i) => {
        const inp = c.firstElementChild && c.firstElementChild.querySelector('input');
        const raw = (inp && (inp.value.trim() || inp.placeholder)) || 'Character ' + (i + 1);
        const v = c.getAttribute('data-nf-ctab'), want = i === sel ? '1' : '0';
        if (v !== want) c.setAttribute('data-nf-ctab', want);
        const nm = raw.replace(/^Character (\d+)$/i, '캐릭터 $1'), isOn = !ctBtn(c, 'small_cross');
        const lab = nm + (isOn ? '' : ' · 꺼짐');
        if (c.getAttribute('data-nf-name') !== lab) c.setAttribute('data-nf-name', lab);
        if (c.hasAttribute('data-nf-off') === isOn) c.toggleAttribute('data-nf-off', !isOn);
        return { name: nm, on: isOn, tip: (c.querySelector(':scope > button') || c).textContent.replace(/\s+/g, ' ').trim().slice(0, 160) };
      });
      const cur = cards[sel];
      const canL = !!(cur && ctBtn(cur, 'arrow_up') && !ctBtn(cur, 'arrow_up').disabled);
      const canR = !!(cur && ctBtn(cur, 'arrow_down') && !ctBtn(cur, 'arrow_down').disabled);
      let bar = head.querySelector(':scope > .nf-ctabs');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'nf-ctabs';
        head.prepend(bar);
        // 탭이 많으면 가로로 밀어서 보기 (세로 휠도 가로로)
        bar.addEventListener('wheel', (e) => {
          const l = e.target.closest('.nf-ctl');
          if (!l || l.scrollWidth <= l.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
          e.preventDefault();
          l.scrollLeft += e.deltaY;
        }, { passive: false });
        // NovelAI 가 칸을 펼치거나 접거나 더하고 뺄 때 바로(화면 그리기 전에) 탭을 맞춤 — 늦으면 칸이 잠깐 다 숨어 스크롤이 튐
        new MutationObserver((ms) => {
          if (!isActive() || S.compactUI === false) return;
          if (!ms.some((m) => m.target === box || (m.target.classList && m.target.classList.contains('character-prompt-input')))) return;
          charTabs();
          if (ctHold && performance.now() < ctHoldUntil) ctHold();
        }).observe(box, { childList: true, subtree: true });
        // 끌기: 그냥 끌면 탭 줄을 옆으로 밀고, 탭을 꾹(0.3초) 누른 뒤 끌면 순서 바꾸기
        let pd = null;
        const clearDrop = () => bar.querySelectorAll('.drop-l, .drop-r, .drag').forEach((x) => x.classList.remove('drop-l', 'drop-r', 'drag'));
        const dropAt = (x, y) => {
          const t = document.elementFromPoint(x, y);
          const tb = t && t.closest && t.closest('.nf-ctl [data-ci]');
          if (!tb || !bar.contains(tb)) return null;
          const r = tb.getBoundingClientRect(), i = +tb.dataset.ci;
          return { tb, at: x < r.left + r.width / 2 ? i : i + 1 };
        };
        bar.addEventListener('pointerdown', (e) => {
          const l = e.target.closest('.nf-ctl');
          if (!l || e.button !== 0 || e.target.closest('.nf-dot')) return;
          const t = e.target.closest('[data-ci]');
          pd = { x: e.clientX, left: l.scrollLeft, l, t, id: e.pointerId, mode: '', timer: 0 };
          if (t) pd.timer = setTimeout(() => { if (pd && !pd.mode) { pd.mode = 'order'; t.classList.add('drag'); try { l.setPointerCapture(pd.id); } catch (er) { /* noop */ } } }, 300);
        });
        bar.addEventListener('pointermove', (e) => {
          if (!pd || e.pointerId !== pd.id) return;
          const dx = e.clientX - pd.x;
          if (!pd.mode) {
            if (Math.abs(dx) < 6) return;
            clearTimeout(pd.timer);
            pd.mode = 'pan';
            pd.l.classList.add('pan');
            try { pd.l.setPointerCapture(pd.id); } catch (er) { /* noop */ }
          }
          if (pd.mode === 'pan') { pd.l.style.scrollBehavior = 'auto'; pd.l.scrollLeft = pd.left - dx; return; }
          bar.querySelectorAll('.drop-l, .drop-r').forEach((x) => x.classList.remove('drop-l', 'drop-r'));
          const d = dropAt(e.clientX, e.clientY);
          if (d && d.tb !== pd.t) d.tb.classList.add(d.at === +d.tb.dataset.ci ? 'drop-l' : 'drop-r');
          const lr = pd.l.getBoundingClientRect();
          if (e.clientX > lr.right - 30) pd.l.scrollLeft += 10; else if (e.clientX < lr.left + 30) pd.l.scrollLeft -= 10;
        });
        const endDrag = (e) => {
          if (!pd || e.pointerId !== pd.id) return;
          clearTimeout(pd.timer);
          const p = pd;
          pd = null;
          p.l.classList.remove('pan');
          p.l.style.scrollBehavior = '';
          if (p.mode) ctNoClick = performance.now() + 250;
          if (p.mode === 'order' && e.type === 'pointerup') {
            const d = dropAt(e.clientX, e.clientY), from = +p.t.dataset.ci;
            if (d) { const to = d.at > from ? d.at - 1 : d.at; if (to !== from) moveChar(box, from, to); }
          }
          clearDrop();
        };
        bar.addEventListener('pointerup', endDrag);
        bar.addEventListener('pointercancel', endDrag);
        bar.addEventListener('dragstart', (e) => e.preventDefault());
        bar.addEventListener('dblclick', (e) => {
          const t = e.target.closest('[data-ci]');
          if (t) { e.preventDefault(); e.stopPropagation(); renameChar(box, +t.dataset.ci); }
        }, true);
      }
      const sig = JSON.stringify([sel, info, canL, canR]);
      if (bar.dataset.sig === sig) return;
      bar.dataset.sig = sig;
      const keep = bar.querySelector('.nf-ctl');
      const left = keep ? keep.scrollLeft : 0;
      bar.innerHTML = info.length
        ? `<div class="nf-crow"><div class="nf-ctl">${info.map((x, i) => `<button type="button" data-ci="${i}" class="${i === sel ? 'on' : ''}${x.on ? '' : ' off'}" title="${esc(x.name + (x.on ? '' : ' (꺼짐)') + (x.tip ? '\n' + x.tip : '') + '\n· 점: 켜기/끄기 · 끌기: 옆으로 밀기 · 꾹 눌러 끌기: 순서 바꾸기 · 두 번 누르기: 이름 바꾸기')}"><span class="nf-dot" data-ctoggle="${i}"></span><span class="nf-cn">${esc(x.name)}</span></button>`).join('')}</div>
<button type="button" class="nf-add" data-cadd title="캐릭터 추가">+</button></div>
          <div class="nf-cact"><button type="button" class="nf-cview" data-clib title="저장해 둔 캐릭터 목록 (폴더 · 검색 · 넣기)">${IC_ALL}캐릭터 목록</button><button type="button" data-cact="arrow_up" title="고른 캐릭터를 앞으로"${canL ? '' : ' disabled'}>${IC_L}앞으로</button><button type="button" data-cact="arrow_down" title="고른 캐릭터를 뒤로"${canR ? '' : ' disabled'}>뒤로${IC_R}</button><button type="button" data-cact="trash" title="고른 캐릭터 지우기">${IC_DEL}지우기</button></div>`
        : `<div class="nf-crow"><span class="nf-cl">캐릭터 없음</span><button type="button" class="nf-add wide" data-clib title="저장해 둔 캐릭터 목록">캐릭터 목록</button><button type="button" class="nf-add wide" data-cadd title="캐릭터 추가">+ 캐릭터 추가</button></div>`;
      const l = bar.querySelector('.nf-ctl');
      if (l) {
        l.style.scrollBehavior = 'auto';
        l.scrollLeft = left;
        const on = l.querySelector('.on');
        if (on && (on.offsetLeft < l.scrollLeft || on.offsetLeft + on.offsetWidth > l.scrollLeft + l.clientWidth)) l.scrollLeft = on.offsetLeft - 8;
        l.style.scrollBehavior = '';
        l.classList.toggle('more', l.scrollWidth > l.clientWidth + 2 && l.scrollLeft + l.clientWidth < l.scrollWidth - 2);
        l.addEventListener('scroll', () => l.classList.toggle('more', l.scrollLeft + l.clientWidth < l.scrollWidth - 2), { passive: true });
      }
    });
  }
  // 캐릭터 성별: 이름 앞 아이콘으로 판단 (사람 모양 = Other · 화살표 있는 ♂ = Male · 그 밖의 svg = Female)
  function charGender(card) {
    const ic = card && card.firstElementChild && card.firstElementChild.firstElementChild && card.firstElementChild.firstElementChild.firstElementChild;
    if (!ic) return 'Other';
    if (ic.tagName.toLowerCase() === 'svg') return ic.querySelector('path[d^="M19 5"]') ? 'Male' : 'Female';
    return 'Other';
  }
  // NovelAI 의 캐릭터 + 는 성별 메뉴(Female · Male · Other)를 먼저 띄움 → 숨긴 + 를 잠깐 꺼내 누르고 메뉴에서 골라 줌
  // 메뉴 글자는 띄어쓰기 없이 'FemaleMaleOther' 로 붙어 나옴
  const isGenderMenu = (n) => { const t = (n.textContent || '').replace(/[^A-Za-z]/g, ''); return /^(Female|Male|Other){1,3}$/.test(t); };
  async function nativeAddChar(box, gender) {
    const row = box.querySelector('.image-gen-character-prompts-header > .nf-ctabs + div');
    const btn = row && row.querySelector('button');
    if (!btn) return false;
    const n0 = cardsOf(box).length;
    const restoreBox = getComputedStyle(box).display === 'none' ? clReveal(box) : null;
    const old = row.getAttribute('style');
    // 자리를 차지하지 않게 겹쳐서 보이지 않게만 꺼냄 (메뉴가 + 위치를 기준으로 열리므로 display 는 살려야 함)
    row.style.cssText = (old || '') + ';display:flex!important;visibility:hidden!important;position:absolute!important;right:12px;top:8px;pointer-events:none';
    const hold = scrollHold(box);
    // NovelAI 의 Female / Male / Other 메뉴가 잠깐 보였다 사라지며 깜빡이지 않게: 새로 붙는 메뉴를 그려지기 전에 투명하게
    const added = [];
    const mo = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || (n.id && n.id.startsWith('nai'))) continue;
        if (isGenderMenu(n)) { n.style.setProperty('opacity', '0', 'important'); n.style.setProperty('pointer-events', 'none', 'important'); added.push(n); }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    try {
      btn.click();
      const re = new RegExp('^\\W*' + (gender || 'Other') + '\\s*$', 'i');
      let item = null;
      const pick = (root) => [...root.querySelectorAll('*')].filter((e) => re.test(e.textContent) && !e.closest('.nf-ctabs')).pop() || null;
      for (let k = 0; k < 30 && !item; k++) {
        await new Promise((r) => setTimeout(r, 20));
        for (const n of added) { item = n.isConnected ? pick(n) || (re.test(n.textContent) ? n : null) : null; if (item) break; }
        if (!item && k > 4) item = [...document.querySelectorAll('body *')].filter((e) => re.test(e.textContent) && e.getClientRects().length && !e.closest('.nf-ctabs')).pop() || null;
      }
      if (!item) { document.body.click(); return false; }
      item.click();
    } finally {
      mo.disconnect();
      setTimeout(() => added.forEach((n) => { if (n.isConnected) { n.style.removeProperty('opacity'); n.style.removeProperty('pointer-events'); } }), 300);
      if (old == null) row.removeAttribute('style'); else row.setAttribute('style', old);
      if (restoreBox) restoreBox();
    }
    for (let k = 0; k < 40 && cardsOf(box).length <= n0; k++) await new Promise((r) => setTimeout(r, 25));
    hold();
    return cardsOf(box).length > n0;
  }
  // 왼쪽 줄 스크롤 위치를 붙잡아 두는 함수 (NovelAI 가 칸을 펼치며 스크롤을 옮기는 걸 되돌림)
  // 사용자가 직접 스크롤하기 시작했으면(휠 · 터치 · 스크롤바 누르기) 되돌리지 않음 — 맞추는 동안 스크롤하면 제자리로 튀던 문제
  let userScrollAt = 0;
  ['wheel', 'touchmove', 'pointerdown'].forEach((t) => window.addEventListener(t, (e) => { if (e.isTrusted) userScrollAt = performance.now(); }, { capture: true, passive: true }));
  function scrollHold(el) {
    const t0 = performance.now();
    let sc = el;
    while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const top = sc && sc !== document.body ? sc.scrollTop : 0;
    return () => { if (userScrollAt > t0) return; if (sc && sc !== document.body && Math.abs(sc.scrollTop - top) > 1) sc.scrollTop = top; };
  }
  // 끌어서 순서 바꾸기: NovelAI 의 앞/뒤 버튼을 칸 수만큼 차례로 눌러 옮김
  async function moveChar(box, from, to) {
    if (from === to) return;
    const hold = scrollHold(box);
    ctHold = hold;
    ctHoldUntil = performance.now() + 600 + Math.abs(to - from) * 60;
    const dir = to > from ? 'arrow_down' : 'arrow_up', step = to > from ? 1 : -1;
    let cur = from;
    while (cur !== to) {
      const b = ctBtn(cardsOf(box)[cur], dir);
      if (!b || b.disabled) break;
      b.click();
      cur += step;
      charTabs();
      hold();
      await new Promise((r) => setTimeout(r, 30));
    }
    charTabs();
    hold();
    setTimeout(() => { applyCompact(); hold(); }, 120);
  }
  async function renameChar(box, i) {
    const card = cardsOf(box)[i];
    const inp = card && card.firstElementChild && card.firstElementChild.querySelector('input');
    if (!inp) return;
    const v = await uiPrompt('캐릭터 이름 (비우면 기본 이름)', inp.value);
    if (v == null) return;
    // React 가 관리하는 입력칸이라 값을 넣고 input 이벤트를 보내야 반영됨
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, v.trim());
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    setTimeout(applyCompact, 50);
  }
  // 이미지 설정 탭에 넣는 Position 대신 버튼 (원래 버튼을 대신 누름)
  function posProxy() {
    document.querySelectorAll('.image-gen-image-settings').forEach((setSec) => {
      const par = setSec.parentElement;
      const row = par && par.querySelector(':scope > .image-gen-character-prompts [data-nf="posrow"]');
      let px = setSec.querySelector(':scope > .nf-pos');
      if (!row) { if (px) px.remove(); return; }
      const bs = [...row.querySelectorAll('button')];
      const ai = bs.find((b) => /AI/i.test(b.textContent)), cu = bs.find((b) => /Custom/i.test(b.textContent)), ed = bs.find((b) => !b.textContent.trim());
      const isOn = (b) => { if (!b) return false; const bg = getComputedStyle(b.parentElement).backgroundColor; return bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent'; };
      const mode = isOn(cu) ? 'custom' : 'ai';
      if (!px) { px = document.createElement('div'); px.className = 'nf-pos'; setSec.appendChild(px); }
      const sig = mode + (ed ? 1 : 0);
      if (px.dataset.sig === sig) return;
      px.dataset.sig = sig;
      px.innerHTML = `<span>캐릭터 위치</span><div class="nf-pr"><div class="nf-seg"><button type="button" data-pos="ai" class="${mode === 'ai' ? 'on' : ''}">AI 선택</button><button type="button" data-pos="custom" class="${mode === 'custom' ? 'on' : ''}">직접 지정</button></div>${ed ? '<button type="button" class="nf-edit" data-pos="edit" title="캐릭터마다 위치 정하기">위치 편집</button>' : ''}</div>`;
    });
  }
  const posMode = () => { const p = document.querySelector('.nf-pos .on'); return p ? p.textContent : ''; };
  // 아래 탭 줄 아이콘
  const DK = {
    inputs: SVG('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>'),
    chars: SVG('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>'),
    snip: SVG('<path d="M15 4h-3a2 2 0 1 0-4 0H5v5a2 2 0 1 1 0 4v6h5a2 2 0 1 1 4 0h5v-5a2 2 0 1 0 0-4V4z"/>'),
    settings: SVG('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>'),
  };
  const DK_TITLE = { inputs: '참조 이미지 · 바이브', chars: '캐릭터', snip: '청크 (NovelAI Prompt Chunks)', settings: '이미지 설정' };
  const sheetBg = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && b !== 'transparent' && !/,\s*0\)$/.test(b)) return b; } return 'rgb(25,22,26)'; };
  const nfRO = new WeakSet();
  function nfUpdateSheetSize(par) {
    if (!par || !LAY.sec) return;
    const side = par.closest('.image-gen-panel-sidebar');
    const sc = par.parentElement;
    const ft = side && side.querySelector(':scope > .image-gen-footer');
    const sameSide = !sc || sc === side;
    const availH = !sameSide && sc.clientHeight > 200
      ? sc.clientHeight
      : Math.max(320, ((side ? side.clientHeight : innerHeight) || innerHeight) - (ft ? ft.offsetHeight : 140));
    const ratio = Math.max(0.42, Math.min(0.95, +LAY.sh || 0.82));
    const smax = Math.max(Math.min(340, availH - 16), Math.min(availH - 16, Math.round(availH * ratio)));
    const mm = par.querySelector(':scope > .image-gen-model-mode-row');
    const mh = LAY.sec === 'settings' && mm ? mm.offsetHeight : 0;
    const smax2 = Math.max(180, smax - mh);
    const effSmax = mh ? Math.min(availH - 16, smax2 + mh) : smax;
    const sbot = sameSide && ft ? ft.offsetHeight + 8 : 8;
    par.style.setProperty('--nf-sbot', sbot + 'px');
    par.style.setProperty('--nf-smax', effSmax + 'px');
    par.style.setProperty('--nf-smax2', smax2 + 'px');
    if (!par.style.getPropertyValue('--nf-bg')) par.style.setProperty('--nf-bg', sheetBg(sc || par));
  }
  /* 캐릭터 · 참조 이미지 · 청크 · 이미지 설정은 아래 탭 줄에서 열고, 프롬프트 위에 별도 오버레이 레이어로 뜸 (같은 탭·바깥 영역·Esc 로 닫힘) */
  const SECS = [['chars', '.image-gen-character-prompts', '캐릭터'], ['inputs', '.image-gen-image-inputs', '참조 이미지'], ['settings', '.image-gen-image-settings', '이미지 설정']];
  function secTabs() {
    const pars = new Set([...document.querySelectorAll('.image-gen-character-prompts, .image-gen-image-inputs, .image-gen-image-settings')].map((e) => e.parentElement));
    pars.forEach((par) => {
      if (!par) return;
      const list = SECS.map(([k, sel, name]) => ({ k, name, el: par.querySelector(':scope > ' + sel) })).filter((x) => x.el);
      if (!list.length) return;
      const side = par.closest('.image-gen-panel-sidebar');
      const sc = par.parentElement;
      const hostBox = sc && sc !== side ? sc : par;
      const wasOpen = par.getAttribute('data-nf-open') === '1';
      if (!par.hasAttribute('data-nf-wrap')) par.setAttribute('data-nf-wrap', '');
      if (hostBox && !hostBox.hasAttribute('data-nf-sc')) hostBox.setAttribute('data-nf-sc', '');
      par.querySelectorAll(':scope > .nf-stabs').forEach((b) => b.remove());
      // 프롬프트 위 별도 레이어용 백드롭 · 상단 높이 조절 바
      let bdEl = par.querySelector(':scope > .nf-backdrop');
      if (!bdEl) { bdEl = document.createElement('div'); bdEl.className = 'nf-backdrop'; par.appendChild(bdEl); }
      let rzEl = par.querySelector(':scope > .nf-sresize');
      if (!rzEl) {
        rzEl = document.createElement('div');
        rzEl.className = 'nf-sresize';
        rzEl.title = '위아래로 끌어서 탭 크기 조절 · 두 번 누르면 기본 크기';
        rzEl.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const s = par.closest('.image-gen-panel-sidebar');
          const sc0 = par.parentElement;
          const ft0 = s && s.querySelector(':scope > .image-gen-footer');
          const avail = sc0 && sc0 !== s && sc0.clientHeight > 200 ? sc0.clientHeight : Math.max(320, (s ? s.clientHeight : innerHeight) - (ft0 ? ft0.offsetHeight : 140));
          const y0 = e.clientY, h0 = parseFloat(par.style.getPropertyValue('--nf-smax')) || Math.round(avail * (LAY.sh || 0.82));
          rzEl.classList.add('drag');
          try { rzEl.setPointerCapture(e.pointerId); } catch (er) { /* noop */ }
          const move = (ev) => {
            const nh = Math.max(Math.min(300, avail - 16), Math.min(avail - 16, h0 - (ev.clientY - y0)));
            LAY.sh = Math.max(0.42, Math.min(0.95, +(nh / avail).toFixed(3)));
            nfUpdateSheetSize(par);
          };
          const up = () => {
            rzEl.classList.remove('drag');
            rzEl.removeEventListener('pointermove', move);
            rzEl.removeEventListener('pointerup', up);
            rzEl.removeEventListener('pointercancel', up);
            saveLay();
          };
          rzEl.addEventListener('pointermove', move);
          rzEl.addEventListener('pointerup', up);
          rzEl.addEventListener('pointercancel', up);
        });
        rzEl.addEventListener('dblclick', (e) => { e.preventDefault(); LAY.sh = 0.82; saveLay(); nfUpdateSheetSize(par); });
        par.appendChild(rzEl);
      }
      const ckh = ckMount(par);
      if (ckh) list.push({ k: 'snip', name: '청크', el: ckh });
      for (const x of list) {
        const want = LAY.sec === x.k ? '1' : '0';
        if (x.el.getAttribute('data-nf-sec') !== want) {
          // 탭을 닫으면 스크롤이 맨 위로 풀리므로 기억했다가 다시 열 때 되살림
          if (want === '0' && x.el.getAttribute('data-nf-sec') === '1') x.el.__nfTop = x.el.scrollTop;
          x.el.setAttribute('data-nf-sec', want);
          if (want === '1' && x.el.__nfTop) { const top = x.el.__nfTop, at = performance.now(); x.el.scrollTop = top; requestAnimationFrame(() => { if (userScrollAt < at && x.el.scrollTop !== top) x.el.scrollTop = top; }); }
        }
        if (x.k === 'inputs' && x.el.getAttribute('data-nf-title') !== x.name) x.el.setAttribute('data-nf-title', x.name);
        if (x.el.hasAttribute('data-nf-folded')) x.el.removeAttribute('data-nf-folded');
        const h0 = x.el.firstElementChild;
        if (h0 && h0.hasAttribute && h0.hasAttribute('data-nf-fold')) { h0.removeAttribute('data-nf-fold'); h0.removeAttribute('data-nf-sum'); }
      }
      // Model · Mode · Effort 줄은 이미지 설정 시트 맨 위로 (DOM 은 그대로)
      const mm = par.querySelector(':scope > .image-gen-model-mode-row');
      const setEl = list.find((x) => x.k === 'settings');
      if (mm && setEl) {
        const want = LAY.sec === 'settings' ? '1' : '0';
        if (mm.getAttribute('data-nf-sec') !== want) mm.setAttribute('data-nf-sec', want);
        if (mm.getAttribute('data-nf-title') !== '이미지 설정') mm.setAttribute('data-nf-title', '이미지 설정');
        if (!nfRO.has(mm) && window.ResizeObserver) {
          nfRO.add(mm);
          new ResizeObserver(() => nfUpdateSheetSize(par)).observe(mm);
        }
      }
      // AI Settings 를 이미지 설정 탭 안 아코디언으로 이동 (끄면 원래 footer 자리로 복구)
      const ft = side && side.querySelector(':scope > .image-gen-footer');
      const ais = (ft && ft.querySelector(':scope > .image-gen-ai-settings')) || (setEl && setEl.el.querySelector('.image-gen-ai-settings'));
      if (ais && setEl) {
        if (!ais.__nfHome) ais.__nfHome = { parent: ais.parentElement, next: ais.nextSibling };
        let acc = setEl.el.querySelector(':scope > .nf-acc[data-nf-ai-acc]');
        if (!acc) {
          acc = document.createElement('div');
          acc.className = 'nf-acc';
          acc.setAttribute('data-nf-ai-acc', '1');
          acc.innerHTML = `<button type="button" class="nf-acc-hd" data-nf-ai-toggle><span class="nf-acc-chev">▶</span><b>AI Settings</b><span class="nf-acc-sum"></span></button><div class="nf-acc-wrap"><div class="nf-acc-in"></div></div>`;
          const after = setEl.el.firstElementChild;
          if (after && after.nextSibling) setEl.el.insertBefore(acc, after.nextSibling);
          else setEl.el.appendChild(acc);
        }
        const wantOpen = LAY.aiAcc ? '1' : '0';
        if (acc.getAttribute('data-open') !== wantOpen) acc.setAttribute('data-open', wantOpen);
        const inn = acc.querySelector('.nf-acc-in');
        if (inn && ais.parentElement !== inn) {
          if (!document.querySelector('.nf-ai-home')) { const ph = document.createElement('span'); ph.className = 'nf-ai-home'; ph.hidden = true; ais.parentElement.insertBefore(ph, ais); } // 돌아올 자리
          ais.removeAttribute('data-nf-sec');
          inn.appendChild(ais);
        }
        const sumEl = acc.querySelector('.nf-acc-sum');
        if (sumEl) {
          const txt = [...ais.querySelectorAll('span, input, button')].map((n) => (n.tagName === 'INPUT' ? n.value : (!n.childElementCount ? n.textContent : ''))).map((s) => String(s || '').trim()).filter(Boolean);
          const summary = [...new Set(txt)].slice(0, 6).join(' · ');
          if (sumEl.textContent !== summary) sumEl.textContent = summary;
        }
      }
      const openFlag = LAY.sec ? '1' : '0';
      if (par.getAttribute('data-nf-open') !== openFlag) par.setAttribute('data-nf-open', openFlag);
      if (hostBox && hostBox.getAttribute('data-nf-open') !== openFlag) hostBox.setAttribute('data-nf-open', openFlag);
      if (LAY.sec && !wasOpen && sc && sc !== side && sc.scrollTop) sc.scrollTop = 0;
      if (hostBox && !nfRO.has(hostBox) && window.ResizeObserver) {
        nfRO.add(hostBox);
        new ResizeObserver(() => nfUpdateSheetSize(par)).observe(hostBox);
      }
      if (LAY.sec) nfUpdateSheetSize(par);
      if (!ft) return;
      let dock = side.querySelector('.nf-dock');
      if (!dock) { dock = document.createElement('div'); dock.className = 'nf-dock'; }
      if (dock.parentElement !== ft) ft.insertBefore(dock, ft.firstChild);
      const inp = list.find((x) => x.k === 'inputs'), chs = list.find((x) => x.k === 'chars');
      const refN = inp ? +((foldSummary('inputs', inp.el).match(/\d+/) || [0])[0]) : 0;
      const cards = chs ? [...chs.el.querySelectorAll(':scope > .character-prompt-input')] : [];
      const charN = cards.filter((c) => !ctBtn(c, 'small_cross')).length;
      const items = [['inputs', '참조', refN], ['chars', '캐릭터', charN], ['snip', '청크', 0], ['settings', '', 0]];
      const sig = JSON.stringify([LAY.sec, items]);
      if (dock.dataset.sig === sig) return;
      dock.dataset.sig = sig;
      dock.innerHTML = items.map(([k, l, n]) => `<button type="button" data-dock="${k}" class="${LAY.sec === k ? 'on' : ''}${l ? '' : ' sq'}" title="${DK_TITLE[k]}${LAY.sec === k ? ' · 다시 누르면 닫기' : ''}">${DK[k]}${l ? `<span>${l}</span>` : ''}${n ? `<i class="bd">${n}</i>` : ''}</button>`).join('');
    });
  }
  function clearCharTabs() {
    if (typeof bpUnmount === 'function') bpUnmount();
    document.querySelectorAll('.image-gen-ai-settings').forEach((ais) => {
      if (ais.closest('.nf-acc') && aiHome(ais)) { /* 돌려놓음 */ } else if (ais.__nfHome && ais.__nfHome.parent && ais.__nfHome.parent.isConnected && ais.parentElement !== ais.__nfHome.parent) {
        const ref = ais.__nfHome.next && ais.__nfHome.next.parentElement === ais.__nfHome.parent ? ais.__nfHome.next : null;
        ais.__nfHome.parent.insertBefore(ais, ref);
      }
      ais.removeAttribute('data-nf-sec');
    });
    document.querySelectorAll('.nf-acc').forEach((a) => a.remove());
    document.querySelectorAll('[data-nf-two]').forEach((x) => x.removeAttribute('data-nf-two'));
    document.querySelectorAll('[data-nf-pbox]').forEach((x) => { x.removeAttribute('data-nf-pbox'); x.removeAttribute('data-nf-t'); x.removeAttribute('data-nf-pf'); });
    if (typeof cmUnmount === 'function') cmUnmount();
    document.querySelectorAll('.nf-stabs, .nf-dock, .nf-backdrop, .nf-sresize').forEach((b) => b.remove());
    if (CK.host) CK.host.remove();
    document.querySelectorAll('[data-nf-sc], [data-nf-open]').forEach((x) => { x.removeAttribute('data-nf-sc'); x.removeAttribute('data-nf-open'); });
    document.querySelectorAll('[data-nf-wrap]').forEach((p) => { p.removeAttribute('data-nf-wrap'); ['--nf-smax', '--nf-smax2', '--nf-sbot', '--nf-bg', '--nf-sh'].forEach((v) => p.style.removeProperty(v)); });
    document.querySelectorAll('[data-nf-sec]').forEach((c) => c.removeAttribute('data-nf-sec'));
    document.querySelectorAll('.nf-ctabs, .nf-pos').forEach((b) => b.remove());
    document.querySelectorAll('[data-nf="posrow"], [data-nf="phead"], [data-nf="ptabbar"]').forEach((c) => c.removeAttribute('data-nf'));
    document.querySelectorAll('[data-nf-ptab]').forEach((c) => { c.removeAttribute('data-nf-ptab'); c.removeAttribute('data-nf-on'); });
    document.querySelectorAll('[data-nf-pm], [data-nf-pwrap], [data-nf-pcol], [data-nf-pbox-clean], [data-nf-bp-two], [data-nf-uc-two], [data-nf-popt], [data-nf-popt-row]').forEach((c) => {
      c.removeAttribute('data-nf-pm'); c.removeAttribute('data-nf-pwrap'); c.removeAttribute('data-nf-pcol');
      c.removeAttribute('data-nf-pbox-clean'); c.removeAttribute('data-nf-bp-two'); c.removeAttribute('data-nf-uc-two'); c.removeAttribute('data-nf-popt'); c.removeAttribute('data-nf-popt-row');
    });
    document.querySelectorAll('.nf-bp-modewrap').forEach((b) => b.remove());
    document.querySelectorAll('[data-nf-clist]').forEach((c) => c.removeAttribute('data-nf-clist'));
    document.querySelectorAll('[data-nf-ctab]').forEach((c) => c.removeAttribute('data-nf-ctab'));
  }
  let nfPromptTab = 'prompt';
  /* NovelAI 'Detach Undesired Content' 로 네거티브가 프롬프트 아래 따로 있을 때:
   * 베이스는 2칸 설정이어도 1칸으로 쓰고(설정값은 그대로 둠), 아래에 네거티브 칸이 보이게 높이를 나눔 */
  const ucDetached = () => S.compactUI !== false && !!document.querySelector('.image-gen-prompt-main > .prompt-input-box-undesired-content');
  let ucDetLast = null;
  const nfShown = (el) => {
    if (!el || !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
  };
  function stylePromptHeader() {
    const isP = (s) => /^(?:Base\s+)?Prompt$/i.test(s);
    const isU = (s) => /^Undesired\s+Content$/i.test(s);
    const isOpt = (s) => /^(?:[×x✓✔]\s*)?(?:Transparent\s+BG|Quality\s+Tags\b|UC\s+Preset\b|Undesired\s+Content\s+Preset\b)/i.test(s);
    document.querySelectorAll('.image-gen-prompt-main').forEach((main) => {
      if (main.getAttribute('data-nf-pm') !== '1') main.setAttribute('data-nf-pm', '1');
      const bp = main.querySelector('.prompt-input-box-base-prompt, .prompt-input-box-prompt');
      const uc = main.querySelector('.prompt-input-box-undesired-content');
      const bpVis = nfShown(bp);
      const ucVis = nfShown(uc);
      const det = S.compactUI !== false && !!main.querySelector(':scope > .prompt-input-box-undesired-content');
      if (det) { if (main.getAttribute('data-nf-ucdet') !== '1') main.setAttribute('data-nf-ucdet', '1'); }
      else if (main.hasAttribute('data-nf-ucdet')) main.removeAttribute('data-nf-ucdet');
      // 떼어 둔 네거티브의 머리줄('Undesired Content' 글자 줄)은 숨기고, Reattach 버튼만 네거티브 칸 오른쪽 위에 띄움
      const ucHead = det ? [...main.children].find((c) => !/prompt-input-box/.test(c.className) && /Undesired\s+Content/i.test(c.textContent) && !/Base\s+Prompt/i.test(c.textContent)) : null;
      main.querySelectorAll(':scope > [data-nf-uchead]').forEach((x) => { if (x !== ucHead) x.removeAttribute('data-nf-uchead'); });
      if (ucHead && ucHead.getAttribute('data-nf-uchead') !== '1') ucHead.setAttribute('data-nf-uchead', '1');
      const bpTwoOn = bpVis && !det && LAY.bpTwo !== false && !!(bp && bp.querySelector('#nai-folio-base'));
      const ucTwoOn = ucVis && !(S.compactUI !== false && !!main.querySelector(':scope > .prompt-input-box-undesired-content')) && LAY.ucTwo === true && !!(uc && uc.querySelector('#nai-folio-uc'));
      if (bp) {
        if (bp.getAttribute('data-nf-pbox-clean') !== 'bp') bp.setAttribute('data-nf-pbox-clean', 'bp');
        if (bpTwoOn) { if (bp.getAttribute('data-nf-bp-two') !== '1') bp.setAttribute('data-nf-bp-two', '1'); }
        else if (bp.hasAttribute('data-nf-bp-two')) bp.removeAttribute('data-nf-bp-two');
      }
      if (uc) {
        if (uc.getAttribute('data-nf-pbox-clean') !== 'uc') uc.setAttribute('data-nf-pbox-clean', 'uc');
        if (ucTwoOn) { if (uc.getAttribute('data-nf-uc-two') !== '1') uc.setAttribute('data-nf-uc-two', '1'); }
        else if (uc.hasAttribute('data-nf-uc-two')) uc.removeAttribute('data-nf-uc-two');
      }
      // 프롬프트 칸을 감싸는 중간 래퍼의 이중 배경/테두리 제거
      const wantWrap = new Set();
      for (const box of [bp, uc]) {
        for (let e = box && box.parentElement; e && e !== main; e = e.parentElement) wantWrap.add(e);
      }

      const cands = [...main.querySelectorAll('button, [role="tab"]')];
      let pBtn = cands.find((b) => isP((b.textContent || '').trim()));
      let uBtn = cands.find((b) => isU((b.textContent || '').trim()));
      if (!pBtn || !uBtn) {
        const leaves = [...main.querySelectorAll('div, span')].filter((e) => !e.childElementCount);
        if (!pBtn) pBtn = leaves.find((e) => isP((e.textContent || '').trim()));
        if (!uBtn) uBtn = leaves.find((e) => isU((e.textContent || '').trim()));
      }
      let head = null;
      if (pBtn && uBtn) {
        const pWrap = pBtn.parentElement, uWrap = uBtn.parentElement;
        const tabBar = pWrap === uWrap ? pWrap : (pWrap && uWrap && pWrap.parentElement === uWrap.parentElement ? pWrap.parentElement : null);
        head = (tabBar && tabBar.parentElement && tabBar.parentElement !== main ? tabBar.parentElement : tabBar) || main.firstElementChild;
        if (head && head !== main && head.getAttribute('data-nf') !== 'phead') head.setAttribute('data-nf', 'phead');
        if (tabBar && tabBar !== head && tabBar.getAttribute('data-nf') !== 'ptabbar') tabBar.setAttribute('data-nf', 'ptabbar');
        if (pBtn.getAttribute('data-nf-ptab') !== 'prompt') pBtn.setAttribute('data-nf-ptab', 'prompt');
        if (uBtn.getAttribute('data-nf-ptab') !== 'uc') uBtn.setAttribute('data-nf-ptab', 'uc');
        for (let e = head && head.parentElement; e && e !== main; e = e.parentElement) wantWrap.add(e);
        let ucOn;
        if (ucVis && !bpVis) ucOn = true;
        else if (bpVis && !ucVis) ucOn = false;
        else if (uBtn.getAttribute('aria-selected') === 'true') ucOn = true;
        else if (pBtn.getAttribute('aria-selected') === 'true') ucOn = false;
        else ucOn = nfPromptTab === 'uc';
        nfPromptTab = ucOn ? 'uc' : 'prompt';
        const pOn = ucOn ? '0' : '1', uOn = ucOn ? '1' : '0';
        if (pBtn.getAttribute('data-nf-on') !== pOn) pBtn.setAttribute('data-nf-on', pOn);
        if (uBtn.getAttribute('data-nf-on') !== uOn) uBtn.setAttribute('data-nf-on', uOn);
      }

      // Transparent BG / Quality Tags / UC Preset 바를 프롬프트 칸 바깥 하단 별도 옵션 바로 분리
      const wantOpt = new Set();
      const wantCol = new Set();
      let optEls = [...main.querySelectorAll('button, [role="button"], [role="combobox"]')].filter((el) => {
        if (el.closest('#nai-folio-base, #nai-folio-uc, .nf-bp-modewrap') || (head && head.contains(el))) return false;
        return isOpt((el.textContent || '').trim());
      });
      const optLeaves = [...main.querySelectorAll('div, span, label')].filter((el) => {
        if (el.childElementCount || el.closest('#nai-folio-base, #nai-folio-uc, .nf-bp-modewrap') || (head && head.contains(el))) return false;
        return isOpt((el.textContent || '').trim());
      });
      if (optLeaves.length) optEls = [...new Set([...optEls, ...optLeaves])];
      for (const el of optEls) {
        let cur = el;
        while (cur.parentElement && cur.parentElement !== main) {
          const p = cur.parentElement;
          if (p === bp || p === uc || p === head || p.querySelector('.ProseMirror, #nai-folio-base, #nai-folio-uc') || (head && p.contains(head))) break;
          cur = p;
        }
        if (cur && cur !== main && cur !== bp && cur !== uc && cur !== head) {
          wantOpt.add(cur);
          const p = cur.parentElement;
          if (p && p !== main && p !== bp && p !== uc && (p.contains(bp) || p.contains(uc))) wantCol.add(p);
        }
      }
      main.querySelectorAll('[data-nf-popt]').forEach((x) => { if (!wantOpt.has(x)) x.removeAttribute('data-nf-popt'); });
      wantOpt.forEach((x) => { wantWrap.delete(x); if (x.getAttribute('data-nf-popt') !== '1') x.setAttribute('data-nf-popt', '1'); });
      main.querySelectorAll('[data-nf-pcol]').forEach((x) => { if (!wantCol.has(x)) x.removeAttribute('data-nf-pcol'); });
      wantCol.forEach((x) => { if (x.getAttribute('data-nf-pcol') !== '1') x.setAttribute('data-nf-pcol', '1'); });
      main.querySelectorAll('[data-nf-pwrap]').forEach((x) => { if (!wantWrap.has(x)) x.removeAttribute('data-nf-pwrap'); });
      wantWrap.forEach((x) => { if (x.getAttribute('data-nf-pwrap') !== '1') x.setAttribute('data-nf-pwrap', '1'); });

      // 1칸 / 2칸 전환 버튼을 Transparent BG · Quality Tags · UC Preset 과 같은 줄에 배치
      const wantRows = new Map();
      wantOpt.forEach((bar) => {
        if (!bar.getClientRects().length) return;
        const btns = [...new Set(optEls.filter((e) => bar.contains(e)).map((e) => e.closest('button, [role="button"], [role="combobox"]') || e))];
        if (!btns.length) return;
        let row = null;
        if (btns.length >= 2) {
          row = btns[0].parentElement;
          while (row && row !== bar && !btns.every((b) => row.contains(b))) row = row.parentElement;
        } else {
          const barCs = getComputedStyle(bar);
          const isCol = barCs.flexDirection.startsWith('column') || bar.childElementCount > 1;
          if (isCol) {
            row = btns[0];
            while (row && row.parentElement && row.parentElement !== bar) row = row.parentElement;
            if (!row || row === btns[0]) row = btns[0].parentElement;
          } else {
            row = bar;
          }
        }
        if (row && (row === bar || bar.contains(row))) {
          const k = (uc && (bar.closest('.prompt-input-box-undesired-content') === uc || (ucVis && !bpVis))) ? 'uc' : 'bp';
          wantRows.set(row, k);
        }
      });
      main.querySelectorAll('[data-nf-popt-row]').forEach((r) => {
        if (!wantRows.has(r)) {
          r.removeAttribute('data-nf-popt-row');
          r.querySelectorAll(':scope > .nf-bp-modewrap').forEach((m) => m.remove());
        }
      });
      wantRows.forEach((k, row) => {
        if (row.getAttribute('data-nf-popt-row') !== '1') row.setAttribute('data-nf-popt-row', '1');
        let wrap = row.querySelector(':scope > .nf-bp-modewrap');
        if (!wrap) {
          wrap = document.createElement('div');
          wrap.className = 'nf-bp-modewrap';
          wrap.innerHTML = '<button type="button" data-nf-bpm="1">1칸</button><button type="button" data-nf-bpm="2">2칸</button><button type="button" data-nf-tidy title="겹치는 태그 · 긴 표현 · 센 가중치 찾기">정리</button>';
          wrap.querySelector('[data-nf-tidy]').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const kk = wrap.getAttribute('data-nf-bpk'); tidyField(bpPmOf(kk), kk === 'uc' ? '네거티브' : '베이스 프롬프트'); });
          row.appendChild(wrap);
        }
        if (wrap.getAttribute('data-nf-bpk') !== k) wrap.setAttribute('data-nf-bpk', k);
        wrap.title = k === 'uc' ? 'Undesired Content 1칸 / 2칸 전환' : '베이스 프롬프트 1칸 / 2칸 전환';
        const isTwo = !ucDetached() && (k === 'uc' ? LAY.ucTwo === true : LAY.bpTwo !== false);
        const b1 = wrap.querySelector('[data-nf-bpm="1"]');
        const b2 = wrap.querySelector('[data-nf-bpm="2"]');
        if (b1) b1.classList.toggle('on', !isTwo);
        if (b2) b2.classList.toggle('on', isTwo);
        const bt = wrap.querySelector('[data-nf-tidy]');
        if (bt) bt.style.display = isTwo ? 'none' : ''; // 2칸이면 칸마다 따로 있음
        // 떼어 둔 네거티브: 1칸/2칸 대신 그 자리에 '다시 붙이기' 버튼 (숨긴 NovelAI Reattach 버튼을 대신 누름)
        let re = row.querySelector(':scope > .nf-ucre');
        if (k === 'uc' && ucDetached() && row.closest('.prompt-input-box-undesired-content')) {
          if (!re) {
            re = document.createElement('button');
            re.type = 'button';
            re.className = 'nf-ucre';
            re.title = 'Undesired Content 다시 붙이기 (Base Prompt 옆 탭으로)';
            re.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>다시 붙이기';
            re.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              const h = main.querySelector(':scope > [data-nf-uchead]');
              const nb = h && [...h.querySelectorAll('button')].find((b) => !b.textContent.trim());
              if (nb) { nb.click(); setTimeout(applyCompact, 80); } else toast('NovelAI 의 Reattach 버튼을 찾지 못했어요', 'err');
            });
            row.appendChild(re);
          }
        } else if (re) re.remove();
      });
      if (wantRows.size) main.querySelectorAll('.nf-bp-splitbtn').forEach((b) => b.remove());
    });
  }
  /* ---------- NovelAI 화면이 바뀌어도 버티기 ----------
   * 기능이 기대는 NovelAI 화면 조각을 몇 초마다 확인. 페이지가 다 떴는데(생성 버튼이 보이는데) 조각을 못 찾으면
   * 그 기능만 잠시 끄고 한 번 알려 줌 → 화면이 깨지는 대신 NovelAI 기본 화면으로 돌아감. 다시 찾으면 저절로 켜짐 */
  const NAI_BROKEN = { compact: false, split: false };
  const naiMiss = { compact: 0, split: 0 };
  const naiWarned = new Set();
  function naiHealth() {
    if (!isActive() || document.hidden || !location.pathname.startsWith('/image')) return;
    if (!findGenButton()) return; // 아직 다 안 떴음
    const main = document.querySelector('.image-gen-prompt-main');
    const pbox = main && main.querySelector('.prompt-input-box-base-prompt, .prompt-input-box-prompt');
    const side = visSide();
    const checks = {
      compact: !!(main && pbox && side && pbox.querySelector('.ProseMirror')),
      split: !!(pbox && pbox.querySelector('.ProseMirror')),
    };
    const NAME = { compact: '왼쪽 줄 스크롤 줄이기', split: '프롬프트 2칸' };
    let changed = false;
    for (const k of Object.keys(checks)) {
      if (checks[k]) { naiMiss[k] = 0; if (NAI_BROKEN[k]) { NAI_BROKEN[k] = false; changed = true; toast(`${NAME[k]}을(를) 다시 켰어요`, 'ok', 1600); } continue; }
      if (++naiMiss[k] < 3 || NAI_BROKEN[k]) continue; // 3번(약 9초) 연속 못 찾을 때만
      NAI_BROKEN[k] = true; changed = true;
      if (!naiWarned.has(k)) { naiWarned.add(k); toast(`NovelAI 화면이 바뀌어서 '${NAME[k]}'을(를) 잠시 껐어요 · NovelAI 기본 화면으로 쓸 수 있어요 (확장 업데이트를 기다려 주세요)`, 'err', 7000); }
    }
    if (changed) { if (NAI_BROKEN.split && typeof bpUnmount === 'function') bpUnmount(); applyCompact(); }
  }
  setInterval(live(naiHealth), 3000);
  // 스크롤 줄이기를 끄면 캐릭터 프롬프트가 NovelAI 원래 칸에 있도록: 칸이 비어 있으면 목록의 '사용 중' 캐릭터로 채움
  let nativeBackTried = false;
  async function nativeCharsBack() {
    try {
      await clLoad();
      if (S.compactUI !== false || !location.pathname.startsWith('/image')) return;
      const box = clBox();
      if (!box || CM.syncing) return;
      const L = cmLib();
      // 한 번 NovelAI 칸으로 돌려준 뒤엔(released) 다시 채우지 않음 — 스크롤 줄이기를 끈 채 직접 지운 칸이 되살아나지 않게
      if (!L.active.length) {
        if (!cardsOf(box).length && L.chars.length && !L.released) { L.released = true; clSave(); toast("캐릭터 목록에서 눈 버튼으로 '사용 중'을 켠 캐릭터만 NovelAI 캐릭터 칸에 들어가요", 'info', 5000); }
        return;
      }
      if (L.released) return;
      if (!cardsOf(box).length) await cmSyncNow(true);
      L.released = true;
      clSave();
    } catch (e) { /* NovelAI 화면이 아직 준비 안 됨 */ }
  }
  function applyCompact() {
    let st = document.getElementById('nai-folio-compact');
    const on = S.compactUI !== false && isActive() && !NAI_BROKEN.compact;
    sideWidth();
    if (!on) {
      if (st) st.remove();
      if (grip) grip.style.display = 'none';
      clearCharTabs();
      if (isActive() && !nativeBackTried) { nativeBackTried = true; nativeCharsBack(); }
      return;
    }
    nativeBackTried = false;
    if (!st) { st = document.createElement('style'); st.id = 'nai-folio-compact'; (document.head || document.documentElement).appendChild(st); }
    if (st.textContent !== COMPACT_CSS) st.textContent = COMPACT_CSS;
    document.querySelectorAll('.image-gen-character-prompts-header').forEach((h) => {
      if (h.querySelector('[data-nf="cdesc"]')) return;
      const d = [...h.querySelectorAll('div')].find((e) => !e.childElementCount && /^Create a separate prompt/i.test(e.textContent.trim()));
      if (d) d.setAttribute('data-nf', 'cdesc');
    });
    document.querySelectorAll('.image-gen-footer').forEach((f) => {
      const sp = [...f.querySelectorAll('span')].find((e) => !e.childElementCount && /generations remaining/i.test(e.textContent));
      const row = sp && sp.parentElement, box = row && row.parentElement;
      if (!box || box === f || !f.contains(box)) return;
      if (box.getAttribute('data-nf') !== 'quota-in') box.setAttribute('data-nf', 'quota-in');
      // "73% of Opus Generations remaining · More Info" → "73%"
      // Usage Boost 를 쓰면 "68% … remaining, +100% Extra Usage" → "68% +100%" 로 같이 보여 줌
      let pct = (sp.textContent.match(/\d+(?:\.\d+)?\s*%/) || [])[0];
      const extra = (sp.textContent.match(/\+\s*(\d+(?:\.\d+)?)\s*%\s*Extra/i) || [])[1];
      if (pct) { pct = pct.replace(/\s+/g, '') + (extra ? ` +${extra}%` : ''); if (row.getAttribute('data-nf-pct') !== pct) row.setAttribute('data-nf-pct', pct); }
      else row.removeAttribute('data-nf-pct');
    });
    charTabs();
    cmMount();
    bpMount();
    stylePromptHeader();
    document.querySelectorAll('[data-nf-two], [data-nf-split]').forEach((x) => { x.removeAttribute('data-nf-two'); x.removeAttribute('data-nf-split'); });
    document.querySelectorAll('[data-nf-pbox]').forEach((x) => { x.removeAttribute('data-nf-pbox'); x.removeAttribute('data-nf-t'); x.removeAttribute('data-nf-pf'); });
    document.querySelectorAll('.nf-pos').forEach((x) => x.remove()); // 위치는 캐릭터 시트 머리로 옮김
    secTabs();
    if (!gripDrag) placeGrip();
  }
  // 접힌 칸 머리를 누르면 펼치기 · 접기
  document.addEventListener('click', async (e) => {
    if (!isActive() || S.compactUI === false) return;
    if (!(e.target.closest && e.target.closest('.nf-gmenu, [data-cadd]'))) document.querySelectorAll('.nf-gmenu').forEach((m) => m.remove());
    const ptabEl = e.target.closest && e.target.closest('[data-nf-ptab]');
    if (ptabEl) {
      nfPromptTab = ptabEl.getAttribute('data-nf-ptab') === 'uc' ? 'uc' : 'prompt';
      const m = ptabEl.closest('.image-gen-prompt-main');
      if (m) m.querySelectorAll('[data-nf-ptab]').forEach((b) => b.setAttribute('data-nf-on', b.getAttribute('data-nf-ptab') === nfPromptTab ? '1' : '0'));
      setTimeout(() => { bpMount(); stylePromptHeader(); }, 30);
      setTimeout(() => { bpMount(); stylePromptHeader(); }, 120);
    }
    const bpmBtn = e.target.closest && e.target.closest('[data-nf-bpm]');
    if (bpmBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = bpmBtn.closest('.nf-bp-modewrap');
      const k = (wrap && wrap.getAttribute('data-nf-bpk')) || 'bp';
      const wantTwo = bpmBtn.getAttribute('data-nf-bpm') === '2';
      const curTwo = k === 'uc' ? LAY.ucTwo === true : LAY.bpTwo !== false;
      if (curTwo !== wantTwo) {
        if (!wantTwo && typeof bpFlush === 'function') bpFlush(false, k);
        if (k === 'uc') LAY.ucTwo = wantTwo; else LAY.bpTwo = wantTwo;
        saveLay();
        applyCompact();
      }
      return;
    }
    const aiAccBtn = e.target.closest && e.target.closest('[data-nf-ai-toggle]');
    if (aiAccBtn) {
      e.preventDefault();
      e.stopPropagation();
      const acc = aiAccBtn.closest('.nf-acc');
      LAY.aiAcc = !LAY.aiAcc;
      if (acc) acc.setAttribute('data-open', LAY.aiAcc ? '1' : '0');
      saveLay();
      return;
    }
    if (e.target.closest && e.target.closest('.nf-backdrop')) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof bpFlush === 'function') bpFlush();
      if (typeof cmFlushDirty === 'function') cmFlushDirty();
      LAY.sec = '';
      saveLay();
      applyCompact();
      return;
    }
    const sb = e.target.closest && e.target.closest('.nf-dock button');
    if (sb) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof bpFlush === 'function') bpFlush();
      if (typeof cmFlushDirty === 'function') cmFlushDirty();
      LAY.sec = LAY.sec === sb.dataset.dock ? '' : sb.dataset.dock;
      saveLay();
      applyCompact();
      return;
    }
    const pb = e.target.closest && e.target.closest('.nf-pos button');
    if (pb) {
      e.preventDefault();
      e.stopPropagation();
      const setSec = pb.closest('.image-gen-image-settings');
      const row = setSec && setSec.parentElement.querySelector(':scope > .image-gen-character-prompts [data-nf="posrow"]');
      const bs = row ? [...row.querySelectorAll('button')] : [];
      const t = pb.dataset.pos === 'ai' ? bs.find((b) => /AI/i.test(b.textContent)) : pb.dataset.pos === 'custom' ? bs.find((b) => /Custom/i.test(b.textContent)) : bs.find((b) => !b.textContent.trim());
      if (t) t.click(); else toast('Position 버튼을 찾지 못했어요', 'err');
      setTimeout(applyCompact, 60);
      setTimeout(applyCompact, 300);
      return;
    }
    const tab = e.target.closest && e.target.closest('.nf-ctabs button, .nf-ctabs .nf-dot');
    if (tab) {
      e.preventDefault();
      e.stopPropagation();
      const box = tab.closest('.image-gen-character-prompts');
      // 탭을 바꿀 때 NovelAI 가 왼쪽 줄 스크롤을 옮기므로, 원래 자리로 되돌림
      const hold = scrollHold(box);
      const cards = box ? cardsOf(box) : [];
      const dot = e.target.closest('.nf-dot');
      if (performance.now() < ctNoClick) return; // 방금 끌기(스크롤 · 순서)가 끝난 클릭은 무시
      if (tab.hasAttribute('data-clib')) { clToggle(); return; }
      if (dot) {
        const c = cards[+dot.dataset.ctoggle];
        const b = ctBtn(c, 'small_cross') || ctBtn(c, 'check');
        if (b) b.click();
      } else if (tab.hasAttribute('data-cadd')) {
        const bar = tab.closest('.nf-ctabs');
        const m0 = bar.querySelector('.nf-gmenu');
        if (m0) { m0.remove(); return; }
        const m = document.createElement('div');
        m.className = 'nf-gmenu';
        m.innerHTML = [['Female', '♀', '여성'], ['Male', '♂', '남성'], ['Other', '○', '기타']].map(([g, i, l]) => `<button type="button" data-cg="${g}"><span class="gi">${i}</span>${l}</button>`).join('');
        bar.appendChild(m);
        return;
      } else if (tab.hasAttribute('data-cg')) {
        const g = tab.dataset.cg;
        tab.closest('.nf-gmenu').remove();
        nativeAddChar(box, g).then((ok) => { if (!ok) toast('캐릭터를 더하지 못했어요 (최대 개수일 수 있어요)', 'err'); setTimeout(applyCompact, 40); });
        return;
      } else if (tab.dataset.cact) {
        const c = cards[Math.max(0, Math.min(ctSel, cards.length - 1))];
        const b = ctBtn(c, tab.dataset.cact);
        if (tab.dataset.cact === 'trash') {
          const nm = (tab.closest('.nf-ctabs').querySelector('.nf-ctl .on .nf-cn') || {}).textContent || '이 캐릭터';
          if (!await uiConfirm(`${nm}를 지울까요? 프롬프트도 같이 지워져요.`)) return;
          ctSel = Math.max(0, ctSel - 1);
        } else if (tab.dataset.cact === 'arrow_up') ctSel = Math.max(0, ctSel - 1);
        else if (tab.dataset.cact === 'arrow_down') ctSel = ctSel + 1;
        if (b) b.click();
      } else {
        const i = +tab.dataset.ci;
        const card = cards[i];
        ctSel = i;
        const pv = card && card.querySelector(':scope > button');
        if (pv) pv.click();
      }
      // NovelAI 는 조금 뒤(약 70ms)에 칸을 바꿈 → 바뀌는 순간 아래 지켜보기(MutationObserver)가 그리기 전에 탭 · 스크롤을 맞춤
      ctHold = hold;
      ctHoldUntil = performance.now() + 600;
      charTabs();
      hold();
      requestAnimationFrame(hold);
      for (const ms of [40, 160]) setTimeout(() => { applyCompact(); hold(); }, ms);
      return;
    }
    const head = e.target.closest && e.target.closest('[data-nf-fold]');
    if (!head) return;
    const key = head.getAttribute('data-nf-fold');
    LAY.fold[key] = !LAY.fold[key];
    saveLay();
    applyCompact();
  }, true);
  window.addEventListener('resize', live(() => applyCompact()));
  /* ---------- 캐릭터 목록 (NAIS2 식: 폴더 · 검색 · 눌러서 NovelAI 캐릭터 칸에 넣기) ----------
   * 저장: chrome.storage.local 'charLib' = { folders:[{id,name,open}], chars:[{id,folder,name,html,text,ucHtml,ucText,t}] }
   * html 은 NovelAI 칸 내용을 그대로(⟦칩⟧ 포함) 담아 두고, 넣을 때 '붙여넣기'로 돌려놓음 → 칩이 살아 있음 */
  const CL = { lib: { folders: [], chars: [] }, loaded: false, host: null, sr: null, el: null, q: '', open: {}, cur: '', busy: false };
  const clId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  async function clLoad() {
    if (CL.loaded) return;
    // 폴더 파일(_백업/캐릭터_목록.json)과 먼저 맞춘 뒤에 읽음 — 안 그러면 이 브라우저의 예전 목록이 '더 최근'으로 저장돼 파일 쪽 최신 내용을 덮을 수 있음
    try { await Promise.race([chrome.runtime.sendMessage({ type: 'charLibSync' }), new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* 폴더 없음 · 연결 끊김 */ }
    if (CL.loaded) return;
    try { const d = await sget('charLib'); if (d && d.charLib) CL.lib = Object.assign({ folders: [], chars: [] }, d.charLib); } catch (e) { /* 처음 */ }
    CL.loaded = true;
  }
  const clSave = () => { CL.selfJson = JSON.stringify(CL.lib); return sset({ charLib: CL.lib }).catch(() => toast('캐릭터 목록을 저장하지 못했어요', 'err')); };
  // 다른 탭(또는 스튜디오)에서 목록이 바뀌면 따라감
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local' || !isAlive()) return;
      if (ch.charLib) {
        const nv = ch.charLib.newValue || {};
        const nj = JSON.stringify(nv);
        if (nj === CL.selfJson) { /* 이 탭이 방금 저장한 것 — 비교 생략 */ }
        else if (nj !== JSON.stringify(CL.lib)) {
          // 이 탭에서 아직 저장 안 된(입력 중인) 캐릭터는 지키고 합침 — 예전엔 다른 탭 저장이 오면 마지막 입력이 사라졌음
          if (CM.dirty && (CM.dirty.size || CM.saveT)) {
            const keep = new Map(CL.lib.chars.filter((c) => CM.dirty.has(c.id) || CM.saveT).map((c) => [c.id, c]));
            nv.chars = (nv.chars || []).map((c) => { const k = keep.get(c.id); return k && (+k.t || 0) >= (+c.t || 0) ? k : c; });
          }
          CL.lib = Object.assign({ folders: [], chars: [] }, nv);
          if (CL.el) clRender();
          if (CM.el && !(CM.sr.activeElement) && !CM.dirty.size && !CM.writing && !CM.syncing) cmRender();
        }
      }
      if (ch.chunkStore) {
        const nv = ch.chunkStore.newValue || { custom: [], edits: {}, cats: [] };
        if (JSON.stringify(nv) !== JSON.stringify(CK.store)) {
          CK.store = Object.assign({ custom: [], edits: {}, cats: [] }, nv);
          ckRebuild();
        }
      }
    });
  } catch (e) { /* noop */ }

  // NovelAI 캐릭터 칸 (보이는 쪽 왼쪽 줄 기준)
  const clBox = () => { const s = visSide(); return s && s.querySelector('.image-gen-character-prompts'); };
  function clField(n, uc, card) {
    const s = visSide();
    const direct = s && s.querySelector(`.prompt-input-box-character-prompts-${n}${uc ? '-undesired-content' : ''} .ProseMirror`);
    if (direct) return direct;
    const c = card || (clBox() && cardsOf(clBox())[n - 1]);
    if (!c) return null;
    const all = [...c.querySelectorAll('.ProseMirror')];
    if (!all.length) return null;
    const neg = all.find((p) => p.closest('[class*="undesired"]'));
    if (uc) return neg || all[1] || null;
    return all.find((p) => p !== neg) || all[0] || null;
  }
  const pmHtml = (pm) => (pm ? pm.innerHTML : '');
  const pmText = (pm) => (pm ? [...pm.querySelectorAll('p')].map((p) => p.textContent).join('\n') || pm.textContent : '');
  // 숨은 칸(display:none / visibility:hidden)을 화면 밖에서 잠깐 살려서 편집 · 클릭 가능하게 (깜빡임 없음, 끝나면 복구)
  function clReveal(el) {
    const saved = [];
    let outerNone = null;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') {
        saved.push([e, e.getAttribute('style'), cs.display === 'none', cs.visibility === 'hidden']);
        if (cs.display === 'none') outerNone = e;
      }
    }
    for (const [e, , isNone, isVis] of saved) {
      if (isNone) e.style.setProperty('display', 'block', 'important');
      if (isVis) e.style.setProperty('visibility', 'visible', 'important');
      if (e === outerNone) {
        e.style.setProperty('position', 'fixed', 'important');
        e.style.setProperty('left', '-9999px', 'important');
        e.style.setProperty('top', '0', 'important');
        e.style.setProperty('width', '420px', 'important');
        e.style.setProperty('opacity', '0', 'important');
        e.style.setProperty('pointer-events', 'none', 'important');
      }
    }
    return () => { for (const [e, s] of saved) { if (s == null) e.removeAttribute('style'); else e.setAttribute('style', s); } };
  }
  function clVisible(pm, fn) {
    const restore = clReveal(pm);
    try { return fn(); } finally { restore(); }
  }
  const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  // ProseMirror 칸 내용을 통째로 바꿈: 전체 선택 → 붙여넣기 (비울 땐 Backspace, 안 맞으면 한 번 더 · 포커스/커서 보존)
  function clWrite(pm, html, text, expectedSrc) {
    if (!pm) return false;
    const hold = scrollHold(pm);
    const prevHost = document.activeElement;
    const prevSr = prevHost && prevHost.shadowRoot;
    const prevEl = prevSr && prevSr.activeElement ? prevSr.activeElement : null;
    let prevRange = null;
    if (prevEl && prevEl.isContentEditable) {
      try {
        const s0 = peSel(prevEl);
        if (s0 && s0.rangeCount && prevEl.contains(s0.anchorNode)) prevRange = s0.getRangeAt(0).cloneRange();
      } catch (e) { /* noop */ }
    }
    CM.writing = true;
    CM.ownAt = Date.now();
    try {
      clVisible(pm, () => {
        const kd = (o) => pm.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, o)));
        const doPaste = () => {
          if (html || text) {
            const dt = new DataTransfer();
            if (html) dt.setData('text/html', html);
            dt.setData('text/plain', text || '');
            pm.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
          } else kd({ key: 'Backspace', code: 'Backspace', keyCode: 8 });
        };
        pm.focus({ preventScroll: true });
        selectNodeContents(pm, false);
        kd({ key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: !IS_MAC, metaKey: IS_MAC });
        doPaste();
        const miss = expectedSrc != null
          ? pmToSrc(pm) !== expectedSrc
          : pmText(pm).replace(/\s+/g, '') !== String(text || '').replace(/\s+/g, '');
        if (miss) {
          pm.focus({ preventScroll: true });
          selectNodeContents(pm, false);
          try { document.execCommand('selectAll'); } catch (e) { /* noop */ }
          kd({ key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: !IS_MAC, metaKey: IS_MAC });
          kd({ key: 'Backspace', code: 'Backspace', keyCode: 8 });
          if (html || text) doPaste();
        }
        pm.blur();
      });
      if (prevEl && prevEl.isConnected) {
        prevEl.focus({ preventScroll: true });
        if (prevRange && prevEl.contains(prevRange.startContainer)) {
          try { const s1 = peSel(prevEl); if (s1) { s1.removeAllRanges(); s1.addRange(prevRange); } } catch (e) { /* noop */ }
        }
      }
    } finally { CM.writing = false; }
    hold();
    return expectedSrc != null
      ? pmToSrc(pm) === expectedSrc
      : pmText(pm).replace(/\s+/g, '') === String(text || '').replace(/\s+/g, '');
  }
  function clSetName(card, name) {
    const inp = card && card.firstElementChild && card.firstElementChild.querySelector('input');
    if (!inp || inp.value === name) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, name);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const clCurIndex = () => { const b = clBox(); if (!b) return -1; const cs = cardsOf(b); return cs.length ? Math.max(0, Math.min(ctSel, cs.length - 1)) : -1; };

  // 지금 NovelAI 에서 고른 캐릭터를 목록에 저장
  async function clSaveCurrent() {
    await clLoad();
    const i = clCurIndex();
    if (i < 0) { toast('NovelAI 에 캐릭터 칸이 없어요', 'info'); return; }
    const card = cardsOf(clBox())[i];
    const pm = clField(i + 1), uc = clField(i + 1, true);
    const text = pmText(pm);
    if (!text.trim()) { toast('고른 캐릭터 프롬프트가 비어 있어요', 'info'); return; }
    const inp = card.firstElementChild && card.firstElementChild.querySelector('input');
    const def = (inp && inp.value.trim()) || text.replace(/\s+/g, ' ').slice(0, 20);
    const name = await uiPrompt('목록에 저장할 이름', def);
    if (name == null) return;
    CL.lib.chars.push({ id: clId(), folder: CL.cur || '', name: name.trim() || def, gender: charGender(card), html: pmHtml(pm), text, ucHtml: pmHtml(uc), ucText: pmText(uc), t: Date.now() });
    if (CL.cur) CL.open[CL.cur] = true;
    await clSave();
    clRender();
    toast(`'${name.trim() || def}' 저장했어요`, 'ok', 1600);
  }
  // 목록의 캐릭터를 NovelAI 에 넣기: mode 'add' = 새 캐릭터로 · 'replace' = 지금 고른 캐릭터 칸을 바꿈
  async function clApply(id, mode) {
    const c = CL.lib.chars.find((x) => x.id === id);
    const box = clBox();
    if (!c || !box || CL.busy) return;
    CL.busy = true;
    try {
      if (LAY.sec !== 'chars') { LAY.sec = 'chars'; saveLay(); applyCompact(); }
      let i;
      if (mode === 'add') {
        if (!(await nativeAddChar(box, c.gender || 'Other'))) { toast('캐릭터를 더하지 못했어요 (최대 개수일 수 있어요)', 'err'); return; }
        i = cardsOf(box).length - 1;
        await new Promise((r) => setTimeout(r, 60));
      } else {
        i = clCurIndex();
        if (i < 0) { toast('바꿀 캐릭터 칸이 없어요. 새로 넣기를 써 주세요', 'info'); return; }
        if (!await uiConfirm(`지금 고른 캐릭터 칸 내용을 '${c.name}'(으)로 바꿀까요?`)) return;
      }
      const ok1 = clWrite(clField(i + 1), c.html, c.text);
      const ok2 = clWrite(clField(i + 1, true), c.ucHtml, c.ucText);
      clSetName(cardsOf(box)[i], c.name);
      ctSel = i;
      const pv = cardsOf(box)[i].querySelector(':scope > button');
      if (pv) pv.click();
      setTimeout(applyCompact, 60);
      toast(ok1 && ok2 ? `'${c.name}' ${mode === 'add' ? '넣었어요' : '(으)로 바꿨어요'}` : '넣었지만 내용이 조금 다를 수 있어요. 확인해 주세요', ok1 && ok2 ? 'ok' : 'info', 1800);
    } finally { CL.busy = false; }
  }

  const CL_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.w{position:fixed;display:flex;flex-direction:column;background:rgb(30,26,28);color:rgb(248,236,239);border-right:1px solid rgba(255,255,255,.08);box-shadow:12px 0 40px -18px rgba(0,0,0,.7);font:14px/1.45 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;-webkit-font-smoothing:antialiased;z-index:1}
button{font-family:inherit;color:inherit}
svg{flex:none;width:18px;height:18px}
.hd{display:flex;align-items:center;gap:8px;padding:14px 14px 10px}
.hd > svg{width:20px;height:20px;opacity:.85}
.hd b,.hd .n,.save{white-space:nowrap;flex:none}
.hd b{font-size:16px}
.hd .n{opacity:.55;font-size:13px}
.hd .g{flex:1}
.ib{all:unset;cursor:pointer;width:34px;height:34px;display:grid;place-items:center;border-radius:9px;opacity:.8}
.ib:hover{opacity:1;background:rgba(255,255,255,.08)}
.ib svg{width:18px;height:18px}
.save{all:unset;white-space:nowrap;flex:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border-radius:9px;font-size:13.5px;font-weight:700;background:rgba(245,243,194,.14);box-shadow:inset 0 0 0 1px rgba(245,243,194,.45)}
.save:hover{background:rgba(245,243,194,.22)}
.save svg{width:15px;height:15px}
.sr{margin:0 14px 10px;display:flex;align-items:center;gap:8px;height:40px;padding:0 12px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08)}
.sr svg{width:16px;height:16px;opacity:.6}
.sr input{all:unset;flex:1;font-size:14px}
.sr input::placeholder{color:rgba(248,236,239,.45)}
.ls{flex:1;min-height:0;overflow:auto;padding:0 8px 14px}
.fd{display:flex;align-items:center;gap:8px;height:42px;padding:0 8px;border-radius:9px;cursor:pointer;user-select:none}
.fd:hover{background:rgba(255,255,255,.05)}
.fd.cur{background:rgba(245,243,194,.08)}
.fd.over{background:rgba(245,243,194,.18);box-shadow:inset 0 0 0 1px rgba(245,243,194,.6)}
.fd .chev{display:grid;opacity:.7;transition:transform .12s}.fd .chev svg{width:15px;height:15px}
.fd.open .chev{transform:rotate(90deg)}
.fd .fi{display:grid;color:#f2b84b}.fd .fi svg{width:19px;height:19px}
.fd .fn{font-size:14.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fd .fc{opacity:.5;font-size:13px}
.fd .g{flex:1}
.fd .fa{display:none;gap:2px}.fd:hover .fa{display:flex}
.fd .fa .ib{width:28px;height:28px}.fd .fa svg{width:15px;height:15px}
.kids{margin:2px 0 6px 18px;padding-left:10px;border-left:2px solid rgba(242,184,75,.55);display:flex;flex-direction:column;gap:6px}
.ch{border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07)}
.ch.drag{opacity:.4}
.cr{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 10px;cursor:grab}
.av{width:32px;height:32px;border-radius:8px;display:grid;place-items:center;background:rgba(255,255,255,.08);flex:none}
.av svg{width:16px;height:16px;opacity:.75}
.cn{flex:1;min-width:0}
.cn b{display:block;font-size:14.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cn small{display:block;font-size:12px;opacity:.55;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ca{display:flex;gap:4px;align-items:center}
.pill{all:unset;cursor:pointer;height:30px;padding:0 10px;border-radius:8px;font-size:13px;font-weight:700;display:inline-flex;align-items:center;gap:4px;background:rgba(255,255,255,.07)}
.pill:hover{background:rgba(255,255,255,.14)}
.pill.pri{background:rgba(245,243,194,.16);box-shadow:inset 0 0 0 1px rgba(245,243,194,.4)}
.pill.pri:hover{background:rgba(245,243,194,.26)}
.ch .more{display:none;padding:0 12px 12px;gap:8px;flex-direction:column}
.ch.open .more{display:flex}
.ch.open .cr .tg svg{transform:rotate(180deg)}
.pv{font-size:13px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.22)}
.pv i{display:block;font-style:normal;font-size:11.5px;opacity:.55;margin-bottom:2px}
.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.row select{all:unset;cursor:pointer;height:30px;padding:0 10px;border-radius:8px;font-size:13px;background:rgba(255,255,255,.07)}
.row .g{flex:1}
.empty{padding:40px 16px;text-align:center;opacity:.6;font-size:13.5px;line-height:1.7}
.ft{padding:8px 14px 12px;font-size:12px;opacity:.5}
`;
  const IC = {
    users: SVG('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
    user: SVG('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>'),
    x: SVG('<path d="M18 6 6 18M6 6l12 12"/>'),
    plus: SVG('<path d="M12 5v14M5 12h14"/>'),
    fadd: SVG('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"/><path d="M12 10v6M9 13h6"/>'),
    folder: '<svg viewBox="0 0 24 24" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"/></svg>',
    right: SVG('<path d="m9 18 6-6-6-6"/>'),
    down: SVG('<path d="m6 9 6 6 6-6"/>'),
    search: SVG('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
    pen: SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    del: SVG('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'),
    save: SVG('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>'),
  };
  function clBuild() {
    const h = document.createElement('div');
    h.id = 'nai-folio-charlib';
    h.style.cssText = 'position:fixed;inset:0 auto auto 0;z-index:2147483601;'; // NAI Folio 떠 있는 버튼(2147483600)보다 위
    const sr = h.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(CL_CSS);
    sr.adoptedStyleSheets = [sh];
    const el = document.createElement('div');
    el.className = 'w';
    el.innerHTML = `
      <div class="hd">${IC.users}<b>캐릭터 목록</b><span class="n"></span><span class="g"></span>
        <button class="save" data-a="savecur" title="지금 NovelAI 에서 고른 캐릭터를 목록에 저장">${IC.save}지금 캐릭터 저장</button>
        <button class="ib" data-a="newf" title="새 폴더">${IC.fadd}</button>
        <button class="ib" data-a="close" title="닫기 (Esc)">${IC.x}</button></div>
      <label class="sr">${IC.search}<input data-r="q" placeholder="캐릭터 검색…" spellcheck="false"></label>
      <div class="ls"></div>
      <div class="ft">넣기: 새 캐릭터로 추가 · 바꾸기: 지금 고른 캐릭터 칸을 이걸로 · 끌어서 폴더로 옮기기</div>`;
    sr.appendChild(el);
    CL.host = h; CL.sr = sr; CL.el = el;
    el.addEventListener('input', (e) => { if (e.target.dataset.r === 'q') { CL.q = e.target.value; clRender(); } });
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') clClose(); });
    el.addEventListener('click', clClick);
    // 끌어서 폴더 옮기기
    let dragId = '';
    el.addEventListener('dragstart', (e) => { const c = e.target.closest('.ch'); if (!c) return; dragId = c.dataset.id; c.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', ''); } catch (er) { /* noop */ } });
    el.addEventListener('dragend', () => { dragId = ''; el.querySelectorAll('.drag, .over').forEach((x) => x.classList.remove('drag', 'over')); });
    el.addEventListener('dragover', (e) => { const f = e.target.closest('[data-fid]'); if (!dragId || !f) return; e.preventDefault(); el.querySelectorAll('.over').forEach((x) => x !== f && x.classList.remove('over')); f.classList.add('over'); });
    el.addEventListener('drop', async (e) => {
      const f = e.target.closest('[data-fid]');
      if (!dragId || !f) return;
      e.preventDefault();
      const c = CL.lib.chars.find((x) => x.id === dragId);
      if (c) { c.folder = f.dataset.fid; CL.open[f.dataset.fid] = true; await clSave(); clRender(); }
    });
  }
  function clPlace() {
    if (!CL.el) return;
    const s = visSide();
    const r = s ? s.getBoundingClientRect() : { left: 0, top: 0, width: 400, height: innerHeight };
    Object.assign(CL.el.style, { left: r.left + 'px', top: r.top + 'px', width: Math.max(360, r.width) + 'px', height: r.height + 'px' });
  }
  function clRender() {
    if (!CL.el) return;
    const { folders, chars } = CL.lib;
    CL.el.querySelector('.n').textContent = `(${chars.length})`;
    chars.forEach((c) => { if (c.folder && !folders.some((f) => f.id === c.folder)) c.folder = ''; });
    const q = CL.q.trim().toLowerCase();
    const hit = (c) => !q || c.name.toLowerCase().includes(q) || (c.text || '').toLowerCase().includes(q);
    const groups = [...folders.map((f) => ({ id: f.id, name: f.name })), { id: '', name: '미분류' }];
    let num = 0;
    const charRow = (c) => {
      num++;
      const open = CL.open['c:' + c.id];
      return `<div class="ch${open ? ' open' : ''}" data-id="${c.id}" draggable="true">
        <div class="cr" data-a="toggle"><span class="av">${IC.user}</span><span class="cn"><b>${esc(c.name)}</b><small>${esc((c.text || '').replace(/\s+/g, ' ').slice(0, 80))}</small></span>
          <span class="ca"><button class="pill pri" data-a="add" title="새 캐릭터로 넣기">넣기</button><button class="pill" data-a="replace" title="지금 고른 캐릭터 칸을 이걸로 바꾸기">바꾸기</button><button class="ib tg" data-a="toggle" title="펼쳐 보기">${IC.down}</button></span></div>
        <div class="more"><div class="pv"><i>프롬프트</i>${esc(c.text || '')}</div>${c.ucText ? `<div class="pv"><i>네거티브</i>${esc(c.ucText)}</div>` : ''}
          <div class="row"><select data-a="move" title="폴더 옮기기">${groups.map((g) => `<option value="${g.id}"${(c.folder || '') === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select><span class="g"></span>
          <button class="pill" data-a="overwrite" title="지금 고른 NovelAI 캐릭터 칸 내용으로 덮어쓰기">지금 칸으로 덮어쓰기</button><button class="pill" data-a="rename">이름</button><button class="pill" data-a="delc">지우기</button></div></div></div>`;
    };
    const html = groups.map((g) => {
      const list = chars.filter((c) => (c.folder || '') === g.id && hit(c));
      if (g.id === '' && !list.length && !q && folders.length) return '';
      if (q && !list.length) return '';
      const open = q ? true : CL.open[g.id] != null ? CL.open[g.id] : g.id === '';
      const cnt = chars.filter((c) => (c.folder || '') === g.id).length;
      return `<div class="fd${open ? ' open' : ''}${CL.cur === g.id && g.id ? ' cur' : ''}" data-fid="${g.id}" data-a="fold"><span class="chev">${IC.right}</span><span class="fi">${IC.folder}</span><span class="fn">${esc(g.name)}</span><span class="fc">(${cnt})</span><span class="g"></span>
        ${g.id ? `<span class="fa"><button class="ib" data-a="renf" title="폴더 이름">${IC.pen}</button><button class="ib" data-a="delf" title="폴더 지우기">${IC.del}</button></span>` : ''}</div>
        ${open && list.length ? `<div class="kids">${list.map(charRow).join('')}</div>` : ''}`;
    }).join('');
    CL.el.querySelector('.ls').innerHTML = html || `<div class="empty">${chars.length ? '찾는 캐릭터가 없어요' : '아직 저장한 캐릭터가 없어요.<br>NovelAI 에서 캐릭터를 고르고 <b>지금 캐릭터 저장</b>을 눌러 보세요.'}</div>`;
  }
  async function clClick(e) {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'move') return; // select 는 change 에서
    const ch = b.closest('.ch'), fd = b.closest('.fd');
    const id = ch && ch.dataset.id;
    const c = id && CL.lib.chars.find((x) => x.id === id);
    if (a === 'close') clClose();
    else if (a === 'savecur') clSaveCurrent();
    else if (a === 'newf') {
      const n = await uiPrompt('새 폴더 이름');
      if (!n || !n.trim()) return;
      const f = { id: clId(), name: n.trim() };
      CL.lib.folders.push(f);
      CL.open[f.id] = true; CL.cur = f.id;
      await clSave(); clRender();
    } else if (a === 'fold' && fd) {
      const fid = fd.dataset.fid;
      const was = CL.open[fid] != null ? CL.open[fid] : fid === '';
      CL.open[fid] = !was;
      CL.cur = fid;
      clRender();
    } else if (a === 'renf' && fd) {
      e.stopPropagation();
      const f = CL.lib.folders.find((x) => x.id === fd.dataset.fid);
      const n = f && await uiPrompt('폴더 이름', f.name);
      if (!n || !n.trim()) return;
      f.name = n.trim(); await clSave(); clRender();
    } else if (a === 'delf' && fd) {
      e.stopPropagation();
      const f = CL.lib.folders.find((x) => x.id === fd.dataset.fid);
      if (!f) return;
      const n = CL.lib.chars.filter((x) => x.folder === f.id).length;
      if (!await uiConfirm(`'${f.name}' 폴더를 지울까요?${n ? ` 안의 캐릭터 ${n}개는 미분류로 옮겨져요.` : ''}`)) return;
      CL.lib.chars.forEach((x) => { if (x.folder === f.id) x.folder = ''; });
      CL.lib.folders = CL.lib.folders.filter((x) => x.id !== f.id);
      if (CL.cur === f.id) CL.cur = '';
      await clSave(); clRender();
    } else if (a === 'toggle' && ch) {
      if (e.target.closest('.pill')) return;
      CL.open['c:' + id] = !CL.open['c:' + id];
      ch.classList.toggle('open', CL.open['c:' + id]);
    } else if ((a === 'add' || a === 'replace') && c) { e.stopPropagation(); clApply(id, a); }
    else if (a === 'rename' && c) {
      const n = await uiPrompt('캐릭터 이름', c.name);
      if (!n || !n.trim()) return;
      c.name = n.trim(); await clSave(); clRender();
    } else if (a === 'delc' && c) {
      if (!await uiConfirm(`'${c.name}'를 목록에서 지울까요? (NovelAI 칸은 그대로예요)`)) return;
      CL.lib.chars = CL.lib.chars.filter((x) => x.id !== id);
      await clSave(); clRender();
    } else if (a === 'overwrite' && c) {
      const i = clCurIndex();
      if (i < 0) { toast('NovelAI 에 캐릭터 칸이 없어요', 'info'); return; }
      if (!await uiConfirm(`'${c.name}'를 지금 고른 NovelAI 캐릭터 칸 내용으로 덮어쓸까요?`)) return;
      const pm = clField(i + 1), uc = clField(i + 1, true);
      Object.assign(c, { html: pmHtml(pm), text: pmText(pm), ucHtml: pmHtml(uc), ucText: pmText(uc), t: Date.now() });
      await clSave(); clRender(); toast('덮어썼어요', 'ok', 1400);
    }
  }
  async function clOpen() {
    await clLoad();
    if (!CL.host) {
      clBuild();
      CL.el.addEventListener('change', async (e) => {
        if (e.target.dataset.a !== 'move') return;
        const c = CL.lib.chars.find((x) => x.id === e.target.closest('.ch').dataset.id);
        if (c) { c.folder = e.target.value; CL.open[c.folder] = true; await clSave(); clRender(); }
      });
    }
    if (!CL.host.isConnected) document.documentElement.appendChild(CL.host);
    clPlace();
    clRender();
    setTimeout(() => CL.el.querySelector('input').focus(), 30);
  }
  function clClose() { if (CL.host) CL.host.remove(); }
  const clToggle = () => (CL.host && CL.host.isConnected ? clClose() : clOpen());
  window.addEventListener('resize', () => { if (CL.host && CL.host.isConnected) clPlace(); });
  /* ---------- 청크 (NovelAI Prompt Chunks + 추가 · 수정) ----------
   * NovelAI 페이지의 React 상태에서 읽어온 청크 + 확장 프로그램에 저장한 추가/수정 청크를 합쳐 보여 줌 */
  const CK_COLORS = ['#e07a7a', '#e8a86b', '#e5d06e', '#7cc98e', '#6cb8c9', '#7f9ce0', '#b58be0', '#d982b5'];
  const CK = { native: null, store: { custom: [], edits: {}, cats: [] }, storeLoaded: false, list: null, byId: new Map(), byLabel: new Map(), host: null, sr: null, el: null, q: '', open: {}, askT: 0, sig: '', form: null, justCat: '' };
  const IC_RELOAD = SVG('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>');
  async function ckStoreLoad() {
    if (CK.storeLoaded) return;
    CK.storeLoaded = true;
    try {
      const d = await sget('chunkStore');
      if (d && d.chunkStore) CK.store = Object.assign({ custom: [], edits: {}, cats: [] }, d.chunkStore);
    } catch (e) { /* 처음 */ }
    ckRebuild();
  }
  // 스튜디오가 노션에 청크를 정리할 수 있게 지금 목록을 남겨 둠 (NovelAI 청크는 이 페이지에서만 읽을 수 있음)
  let ckSnapT = 0, ckSnapJ = '';
  function ckSnapSave() {
    clearTimeout(ckSnapT);
    ckSnapT = setTimeout(() => {
      if (!isActive() || !Array.isArray(CK.native) || !CK.native.length) return;
      const snap = CK.list.map((x) => (x.isCategory ? { id: String(x.id), label: x.label || x.name || '', color: x.color || '', isCategory: true, childOrder: (x.childOrder || []).map(String) } : { id: String(x.id), label: x.label || '', expansion: x.expansion || '', color: x.color || '', cat: String(x.cat || '_') }));
      const j = JSON.stringify(snap);
      if (j === ckSnapJ) return;
      ckSnapJ = j;
      sset({ chunkSnap: snap }).catch(() => {});
    }, 1500);
  }
  const ckStoreSave = () => sset({ chunkStore: CK.store }).catch(() => toast('청크를 저장하지 못했어요', 'err'));
  function ckAsk(force) {
    ckStoreLoad();
    const now = Date.now();
    if (!force && now - CK.askT < 1500) return;
    CK.askT = now;
    window.postMessage({ __naiStudio: 1, from: 'panel', type: 'macros' }, location.origin);
  }
  function ckRebuild() {
    const nat = Array.isArray(CK.native) ? CK.native : [];
    const st = CK.store || { custom: [], edits: {}, cats: [] };
    const edits = st.edits || {};
    const custom = Array.isArray(st.custom) ? st.custom : [];
    const customCats = Array.isArray(st.cats) ? st.cats : [];
    if (CK.native == null && !custom.length && !customCats.length) {
      CK.list = null;
      ckRender();
      return;
    }
    const merged = [];
    const natCatOf = new Map();
    for (const x of nat) {
      if (x && x.isCategory && Array.isArray(x.childOrder)) {
        for (const cid of x.childOrder) natCatOf.set(String(cid), String(x.id));
      }
    }
    for (const x of nat) {
      if (!x) continue;
      const xid = String(x.id);
      if (x.isCategory) { merged.push(Object.assign({}, x, { id: xid, childOrder: Array.isArray(x.childOrder) ? x.childOrder.map(String) : x.childOrder, categoryOrder: Array.isArray(x.categoryOrder) ? x.categoryOrder.map(String) : x.categoryOrder })); continue; }
      const ed = edits[xid];
      const baseCat = natCatOf.get(xid) || '_';
      if (ed) {
        merged.push(Object.assign({}, x, {
          id: xid,
          label: ed.label != null ? ed.label : x.label,
          expansion: ed.expansion != null ? ed.expansion : x.expansion,
          color: ed.color || x.color || '#808080',
          cat: ed.cat != null ? String(ed.cat) : baseCat,
          edited: true,
          macroId: 'nf_ed_' + xid,
        }));
      } else {
        merged.push(Object.assign({}, x, { id: xid, cat: baseCat }));
      }
    }
    for (const c of customCats) {
      if (c && c.id) merged.push({ id: String(c.id), label: c.label, color: c.color || '#808080', isCategory: true, customCat: true, childOrder: [] });
    }
    for (const x of custom) {
      if (!x || !x.id) continue;
      const cid = String(x.id);
      merged.push({ id: cid, label: String(x.label || ''), expansion: String(x.expansion || ''), color: x.color || '#7f9ce0', isCategory: false, cat: String(x.cat || '_'), custom: true, macroId: cid });
    }
    CK.list = merged;
    CK.byId = new Map(merged.map((x) => [String(x.id), x]));
    ckSnapSave();
    CK.byLabel = new Map();
    merged.forEach((x) => { if (!x.isCategory && x.label && (!CK.byLabel.has(x.label) || x.custom || x.edited)) CK.byLabel.set(x.label, x); });
    const L = cmLib();
    merged.forEach((x) => { if (!x.isCategory && x.label) L.chips[x.label] = ckNodeHtml(x); });
    ckRender();
    if (typeof bpRefreshChips === 'function') bpRefreshChips();
  }
  function ckSet(list) {
    if (!Array.isArray(list)) {
      if (CK.native == null) { CK.native = []; ckRebuild(); }
      return;
    }
    const sig = JSON.stringify(list);
    if (sig === CK.sig) return;
    const prevById = new Map((Array.isArray(CK.native) ? CK.native : []).filter(Boolean).map((x) => [String(x.id), x]));
    CK.sig = sig;
    CK.native = list;
    setTimeout(() => { try { csApply(); } catch (e) { /* noop */ } }, 0);
    // NovelAI 계정 청크가 공식 창에서 수정됐으면, 같은 id 의 옛 로컬 덮어쓰기(edits)는 지우고 프롬프트/캐릭터 칩도 자동 갱신
    const changed = [];
    let clearedEdits = false;
    for (const x of list) {
      if (!x || x.isCategory) continue;
      const xid = String(x.id);
      const old = prevById.get(xid);
      if (old && (old.label !== x.label || old.expansion !== x.expansion || old.color !== x.color)) {
        changed.push({ old, cur: x });
        if (CK.store && CK.store.edits && CK.store.edits[xid]) {
          delete CK.store.edits[xid];
          clearedEdits = true;
        }
      }
    }
    if (clearedEdits) ckStoreSave();
    ckRebuild();
    if (changed.length) {
      const L = cmLib();
      let charRename = false, charSync = false;
      for (const { old, cur } of changed) {
        if (old.label && old.label !== cur.label) {
          delete L.chips[old.label];
          const oldTok = '⟦' + old.label + '⟧', newTok = '⟦' + cur.label + '⟧';
          L.chars.forEach((c) => {
            cmSrc(c);
            if ((c.src || '').includes(oldTok)) { c.src = c.src.split(oldTok).join(newTok); charRename = true; }
            if ((c.ucSrc || '').includes(oldTok)) { c.ucSrc = c.ucSrc.split(oldTok).join(newTok); charRename = true; }
          });
          if (typeof bpRenameChunk === 'function') bpRenameChunk(old.label, cur.label);
          ckRefreshSinglePanePrompts(old.label, cur.label);
        } else if (cur.label) {
          const tok = '⟦' + cur.label + '⟧';
          if (L.active.some((id) => { const c = L.chars.find((ch) => ch.id === id); return c && ((c.src || '').includes(tok) || (c.ucSrc || '').includes(tok)); })) charSync = true;
          if (typeof bpRefreshChips === 'function') bpRefreshChips(true);
          ckRefreshSinglePanePrompts(cur.label, cur.label);
        }
      }
      if (charRename) { clSave(); cmRender(); cmSync(true); }
      else if (charSync) cmSync(true);
    }
  }
  function ckAllCats() {
    const list = CK.list || [], byId = CK.byId, cats = [], seen = new Set();
    const root = list.find((x) => x.isCategory && x.id === 'default');
    const push = (c) => {
      if (!c || !c.isCategory || seen.has(c.id) || c.id === 'default') return;
      seen.add(c.id);
      cats.push({ id: c.id, label: c.label, color: c.color || '#808080', childOrder: c.childOrder || [], customCat: !!c.customCat });
    };
    ((root && root.categoryOrder) || []).forEach((id) => push(byId.get(id)));
    list.forEach(push);
    return cats;
  }
  function ckTree() {
    const list = CK.list || [], byId = CK.byId;
    const rawCats = ckAllCats();
    const catMap = new Map(rawCats.map((c) => [c.id, { id: c.id, label: c.label, color: c.color, items: [] }]));
    const seenItem = new Set();
    for (const c of rawCats) {
      const box = catMap.get(c.id);
      for (const id of c.childOrder || []) {
        const it = byId.get(id);
        if (it && !it.isCategory && (it.cat == null || it.cat === c.id) && !seenItem.has(it.id)) {
          box.items.push(it);
          seenItem.add(it.id);
        }
      }
    }
    const loose = [];
    for (const it of list) {
      if (it.isCategory || seenItem.has(it.id)) continue;
      seenItem.add(it.id);
      const target = it.cat && catMap.get(it.cat);
      if (target) target.items.push(it);
      else loose.push(it);
    }
    const cats = [...catMap.values()];
    if (loose.length) cats.push({ id: '_', label: '분류 없음', color: '#808080', items: loose });
    return cats;
  }
  const ckChip = (m, editable) => editable
    ? `<span class="ck-wrap" style="--c:${esc(m.color || '#888888')}"><button type="button" class="ck" data-ck="${esc(m.id)}" title="${esc(String(m.expansion || '').slice(0, 400))}">${esc(m.label)}${m.edited || m.custom ? '<i class="ck-dot" title="직접 추가 · 수정한 청크"></i>' : ''}</button><button type="button" class="ck-ed" data-cked="${esc(m.id)}" title="청크 수정">${IC.pen}</button></span>`
    : `<button type="button" class="ck" data-ck="${esc(m.id)}" style="--c:${esc(m.color || '#888888')}" title="${esc(String(m.expansion || '').slice(0, 400))}">${esc(m.label)}</button>`;
  // 색 폴더 줄 + 펼치면 칩들 (청크 탭 · 캐릭터 편집칸 안 고르기 칸에서 같이 씀)
  function ckTreeHtml(q, editable) {
    if (CK.list == null) return '<div class="empty">NovelAI 청크를 불러오는 중…</div>';
    const cats = ckTree();
    if (!cats.some((c) => c.items.length)) return `<div class="empty">저장된 청크가 없어요${editable ? '<br>오른쪽 위 <b>+</b> 버튼으로 새 청크를 추가해 보세요' : ''}</div>`;
    q = (q || '').trim().toLowerCase();
    const out = cats.map((c) => {
      const items = q ? c.items.filter((x) => x.label.toLowerCase().includes(q) || String(x.expansion || '').toLowerCase().includes(q)) : c.items;
      if (q && !items.length) return '';
      const open = q ? true : !!CK.open[c.id];
      const anim = open && CK.justCat === c.id ? ' anim' : '';
      return `<div class="cat${open ? ' open' : ''}" data-cat="${esc(c.id)}" style="--c:${esc(c.color || '#808080')}"><span class="tri">▶</span><b>${esc(c.label)}</b><span class="g"></span><span class="n">${c.items.length}</span></div>
        ${open ? `<div class="cks${anim}">${items.map((m) => ckChip(m, editable)).join('') || '<span class="none">비어 있음</span>'}</div>` : ''}`;
    }).join('');
    return out || '<div class="empty">찾는 청크가 없어요</div>';
  }
  function ckFormHtml() {
    const f = CK.form;
    if (!f) return '';
    const cats = ckAllCats();
    return `<div class="ck-form anim">
      <div class="ck-fh"><b>${f.mode === 'new' ? '새 청크 추가' : '청크 수정'}</b><span class="g"></span><button type="button" class="ib" data-a="ckcancel" title="닫기">${IC.x}</button></div>
      <div class="r"><input class="nm" data-ckf="label" value="${esc(f.label)}" placeholder="청크 이름 (예: 화풍_수채화)" spellcheck="false">
        <span class="sel-wrap"><select data-ckf="cat" title="분류">${cats.map((c) => `<option value="${esc(c.id)}"${f.cat === c.id ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}<option value="_"${!f.cat || f.cat === '_' ? ' selected' : ''}>분류 없음</option><option value="__new__">＋ 새 분류…</option></select></span></div>
      <div class="ck-cols">${CK_COLORS.map((col) => `<button type="button" class="ck-sw${(f.color || '').toLowerCase() === col ? ' on' : ''}" data-ckcol="${col}" style="--c:${col}" title="${col}"></button>`).join('')}<label class="ck-cp" title="직접 색 고르기"><input type="color" data-ckf="color" value="${esc(/^#[0-9a-f]{6}$/i.test(f.color || '') ? f.color : '#7f9ce0')}"></label></div>
      <textarea data-ckf="expansion" placeholder="펼쳐질 프롬프트 / 태그 내용…&#10;예) masterpiece, best quality, watercolor style" spellcheck="false">${esc(f.expansion)}</textarea>
      <div class="r">
        <button type="button" class="btn pri" data-a="cksave">${f.mode === 'new' ? '추가' : '저장'}</button>
        <button type="button" class="mini" data-a="ckcancel">취소</button>
        <span class="g"></span>
        ${f.isCustom ? `<button type="button" class="mini del" data-a="ckdel">삭제</button>` : f.isEdited ? `<button type="button" class="mini" data-a="ckreset" title="NovelAI 원래 내용으로 되돌리기">원래대로</button>` : ''}
      </div>
    </div>`;
  }
  function ckOpenForm(mode, m) {
    if (mode === 'new') {
      const cats = ckAllCats();
      CK.form = { mode: 'new', id: '', origLabel: '', label: '', expansion: '', color: CK_COLORS[5], cat: (cats[0] && cats[0].id) || '_', isCustom: false, isEdited: false };
    } else if (m) {
      CK.form = { mode: 'edit', id: String(m.id), origLabel: m.label, label: m.label, expansion: m.expansion || '', color: m.color || '#808080', cat: String(m.cat || '_'), isCustom: !!m.custom, isEdited: !!m.edited };
    }
    ckRender(true);
    if (CK.host) CK.host.scrollTop = 0;
    const formEl = CK.el && CK.el.querySelector('.ck-form');
    if (formEl && formEl.scrollIntoView) formEl.scrollIntoView({ block: 'nearest' });
    const inp = CK.el && CK.el.querySelector(mode === 'edit' ? '[data-ckf="expansion"]' : '[data-ckf="label"]');
    if (inp) { inp.focus({ preventScroll: true }); if (mode === 'new') inp.select(); }
  }
  function ckRefreshSinglePanePrompts(oldLabel, newLabel) {
    const s = visSide();
    if (!s) return;
    const targets = [
      ['bp', '.image-gen-prompt-main .prompt-input-box-base-prompt .ProseMirror, .image-gen-prompt-main .prompt-input-box-prompt .ProseMirror'],
      ['uc', '.image-gen-prompt-main .prompt-input-box-undesired-content .ProseMirror'],
    ];
    for (const [k, sel] of targets) {
      if (typeof bpIsTwo === 'function' && bpIsTwo(k)) continue;
      const pm = s.querySelector(sel);
      if (!pm) continue;
      let cur = pmToSrc(pm);
      const oldTok = '⟦' + oldLabel + '⟧';
      const newTok = '⟦' + newLabel + '⟧';
      if (!cur.includes(oldTok) && !cur.includes(newTok)) continue;
      if (oldLabel && oldLabel !== newLabel) cur = cur.split(oldTok).join(newTok);
      clWrite(pm, cur ? srcToHtml(cur) : '', srcPlain(cur), cur);
    }
  }
  async function ckSaveForm() {
    const f = CK.form;
    if (!f) return;
    if (CK.el) {
      const lEl = CK.el.querySelector('[data-ckf="label"]');
      const eEl = CK.el.querySelector('[data-ckf="expansion"]');
      const cEl = CK.el.querySelector('[data-ckf="cat"]');
      const colEl = CK.el.querySelector('[data-ckf="color"]');
      if (lEl) f.label = lEl.value;
      if (eEl) f.expansion = eEl.value;
      if (cEl && cEl.value !== '__new__') f.cat = cEl.value;
      if (colEl && colEl.value && !f.color) f.color = colEl.value;
    }
    const label = String(f.label || '').trim();
    const expansion = String(f.expansion || '').trim();
    if (!label || !expansion) { toast('청크 이름과 내용을 둘 다 적어 주세요', 'info'); return; }
    const color = f.color || '#7f9ce0';
    const cat = f.cat && f.cat !== '__new__' ? String(f.cat) : '_';
    CK.store = Object.assign({ custom: [], edits: {}, cats: [] }, CK.store || {});
    if (!Array.isArray(CK.store.custom)) CK.store.custom = [];
    if (!CK.store.edits || typeof CK.store.edits !== 'object') CK.store.edits = {};
    if (!Array.isArray(CK.store.cats)) CK.store.cats = [];
    if (f.mode === 'new') {
      const id = 'nf_ck_' + clId();
      CK.store.custom.push({ id, label, expansion, color, cat });
    } else if (f.isCustom) {
      const it = CK.store.custom.find((x) => String(x.id) === String(f.id));
      if (it) Object.assign(it, { label, expansion, color, cat });
    } else {
      CK.store.edits[String(f.id)] = { label, expansion, color, cat };
    }
    if (cat && cat !== '_') CK.open[cat] = true;
    const origLabel = f.origLabel;
    CK.form = null;
    await ckStoreSave();
    ckRebuild();
    // 이름이 바뀌었으면 캐릭터 목록 · 분할 프롬프트 · 단일 프롬프트의 ⟦이름⟧ 참조도 같이 갱신
    if (origLabel && origLabel !== label) {
      const L = cmLib();
      delete L.chips[origLabel];
      let charChanged = false;
      const oldTok = '⟦' + origLabel + '⟧', newTok = '⟦' + label + '⟧';
      L.chars.forEach((c) => {
        cmSrc(c);
        if ((c.src || '').includes(oldTok)) { c.src = c.src.split(oldTok).join(newTok); charChanged = true; }
        if ((c.ucSrc || '').includes(oldTok)) { c.ucSrc = c.ucSrc.split(oldTok).join(newTok); charChanged = true; }
      });
      if (charChanged) { await clSave(); cmRender(); cmSync(); }
      if (typeof bpRenameChunk === 'function') bpRenameChunk(origLabel, label);
      ckRefreshSinglePanePrompts(origLabel, label);
    } else {
      // 내용/색이 바뀐 청크를 쓰는 활성 캐릭터 및 프롬프트 칸에도 새 expansion 반영
      const L = cmLib(), tok = '⟦' + label + '⟧';
      if (L.active.some((id) => { const c = L.chars.find((x) => x.id === id); return c && ((c.src || '').includes(tok) || (c.ucSrc || '').includes(tok)); })) cmSync(true);
      if (typeof bpRefreshChips === 'function') bpRefreshChips(true);
      ckRefreshSinglePanePrompts(label, label);
    }
    toast(`'${label}' 청크를 저장했어요`, 'ok', 1400);
  }
  const ckNodeHtml = (m) => `<span class="macro-node" data-macro-id="${esc(m.macroId || m.id || '')}" data-macro-label="${esc(m.label)}" data-macro-expansion="${esc(m.expansion || '')}" data-macro-color="${esc(m.color || '#888888')}" draggable="true" contenteditable="false">${esc(m.label)}</span>`;
  // NovelAI 프롬프트 칸(또는 마지막으로 누른 캐릭터/분할 프롬프트 편집칸)에 청크 칩 넣기
  function ckInsertPage(m) {
    const L = cmLib();
    if (m.label) L.chips[m.label] = ckNodeHtml(m);
    if (CM.lastTarget) {
      const c = L.chars.find((x) => x.id === CM.lastTarget.id);
      if (c) {
        const f = CM.lastTarget.f === 'ucSrc' ? 'ucSrc' : 'src';
        cmSrc(c);
        const pe = CM.el && CM.el.querySelector(`.ch[data-id="${c.id}"] .pe[data-f="${f}"]`);
        if (pe) {
          peInsert(pe, peChip(m.label), true);
        } else {
          const cur = String(c[f] || '');
          const sep = cur.trim() && !/,\s*$/.test(cur) ? ', ' : '';
          c[f] = cur + sep + '⟦' + m.label + '⟧';
          delete c.html; delete c.ucHtml;
          c.t = Date.now();
          CM.dirty.add(c.id);
          clSave();
          cmRender();
        }
        if (L.active.includes(c.id)) cmFlushDirty();
        toast(`'${m.label}' 청크를 '${c.name}'${f === 'ucSrc' ? ' 네거티브' : ''}에 넣었어요`, 'ok', 1400);
        return;
      }
      CM.lastTarget = null;
    }
    if (typeof bpInsertChunk === 'function' && bpInsertChunk(m)) return;
    const vis = (e) => e && e.isConnected && e.getClientRects().length;
    const s = visSide();
    const el = vis(lastEditable) ? lastEditable : s && s.querySelector('.image-gen-prompt-main .ProseMirror');
    if (!el) { toast('NovelAI 프롬프트 칸을 한 번 누른 뒤 다시 눌러 주세요', 'info'); return; }
    el.focus({ preventScroll: true });
    if (isTextField(el)) { execInsert(el, m.label); return; }
    const dt = new DataTransfer();
    dt.setData('text/html', ckNodeHtml(m) + ', ');
    dt.setData('text/plain', m.label + ', ');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    toast(`'${m.label}' 청크를 넣었어요`, 'ok', 1300);
  }
  function ckBuild() {
    const h = document.createElement('div');
    h.className = 'nf-snip';
    h.id = 'nai-folio-chunks';
    const sr = h.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(CM_CSS);
    sr.adoptedStyleSheets = [sh];
    const el = document.createElement('div');
    el.className = 'w';
    sr.appendChild(el);
    Object.assign(CK, { host: h, sr, el });
    // 버튼을 눌러도 NovelAI 칸의 커서가 그대로 남게
    el.addEventListener('mousedown', (e) => { if (e.target.closest('[data-ck]')) e.preventDefault(); });
    const openChunkEditor = (m) => {
      if (!m) return;
      if (m.custom) { ckOpenForm('edit', m); return; }
      window.postMessage({ __naiStudio: 1, from: 'panel', type: 'editMacro', id: String(m.id) }, location.origin);
    };
    el.addEventListener('contextmenu', (e) => {
      const ck = e.target.closest('[data-ck], [data-cked]');
      if (!ck) return;
      const id = ck.dataset.ck || ck.dataset.cked;
      const m = CK.byId.get(String(id));
      if (m) { e.preventDefault(); openChunkEditor(m); }
    });
    el.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-cked]');
      if (ed) { const m = CK.byId.get(String(ed.dataset.cked)); if (m) openChunkEditor(m); return; }
      const sw = e.target.closest('[data-ckcol]');
      if (sw && CK.form) {
        CK.form.color = sw.dataset.ckcol;
        el.querySelectorAll('.ck-sw').forEach((x) => x.classList.toggle('on', x === sw));
        const cp = el.querySelector('[data-ckf="color"]');
        if (cp) cp.value = CK.form.color;
        return;
      }
      const ck = e.target.closest('[data-ck]');
      if (ck) { const m = CK.byId.get(String(ck.dataset.ck)); if (m) ckInsertPage(m); return; }
      const cat = e.target.closest('[data-cat]');
      if (cat) {
        const cid = cat.dataset.cat;
        CK.open[cid] = !CK.open[cid];
        CK.justCat = CK.open[cid] ? cid : '';
        ckRender(true);
        CK.justCat = '';
        return;
      }
      const b = e.target.closest('[data-a]');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'cleartarget') { CM.lastTarget = null; ckRender(true); }
      else if (a === 'reload') { ckAsk(true); toast('NovelAI 청크를 다시 읽었어요', 'ok', 1200); }
      else if (a === 'cknew') { window.postMessage({ __naiStudio: 1, from: 'panel', type: 'newMacro' }, location.origin); }
      else if (a === 'ckcancel') { CK.form = null; ckRender(true); }
      else if (a === 'cksave') { ckSaveForm(); }
      else if (a === 'ckdel' && CK.form && CK.form.isCustom) {
        if (!await uiConfirm(`'${CK.form.label}' 청크를 지울까요?`)) return;
        CK.store.custom = CK.store.custom.filter((x) => String(x.id) !== String(CK.form.id));
        CK.form = null;
        await ckStoreSave();
        ckRebuild();
        toast('청크를 지웠어요', 'info', 1300);
      } else if (a === 'ckreset' && CK.form && CK.form.isEdited) {
        const oldLab = CK.form.origLabel;
        const fid = String(CK.form.id);
        delete CK.store.edits[fid];
        CK.form = null;
        await ckStoreSave();
        ckRebuild();
        const orig = CK.byId.get(fid);
        if (orig && oldLab && oldLab !== orig.label) {
          if (typeof bpRenameChunk === 'function') bpRenameChunk(oldLab, orig.label);
          ckRefreshSinglePanePrompts(oldLab, orig.label);
        } else if (orig) {
          if (typeof bpRefreshChips === 'function') bpRefreshChips(true);
          ckRefreshSinglePanePrompts(orig.label, orig.label);
        }
        toast('NovelAI 원래 청크로 되돌렸어요', 'ok', 1400);
      }
    });
    el.addEventListener('input', (e) => {
      if (e.target.dataset.r === 'q') { CK.q = e.target.value; ckRender(true); return; }
      const f = e.target.dataset.ckf;
      if (f && CK.form) {
        CK.form[f] = e.target.value;
        if (f === 'expansion') cmSize(e.target);
        if (f === 'color') el.querySelectorAll('.ck-sw').forEach((x) => x.classList.toggle('on', x.dataset.ckcol.toLowerCase() === e.target.value.toLowerCase()));
      }
    });
    el.addEventListener('change', async (e) => {
      if (e.target.dataset.ckf === 'cat' && CK.form) {
        if (e.target.value === '__new__') {
          const nm = await uiPrompt('새 분류 이름');
          if (!nm || !nm.trim()) { e.target.value = CK.form.cat || '_'; return; }
          const cid = 'nf_cat_' + clId();
          CK.store.cats.push({ id: cid, label: nm.trim(), color: CK.form.color || CK_COLORS[5] });
          CK.form.cat = cid;
          CK.open[cid] = true;
          await ckStoreSave();
          ckRebuild();
          ckRender(true);
        } else {
          CK.form.cat = e.target.value;
        }
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.target.dataset.r === 'q' && e.key === 'Escape') { CK.q = ''; ckRender(true); return; }
      if (CK.form && e.key === 'Escape') { CK.form = null; ckRender(true); return; }
      if (CK.form && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ckSaveForm(); }
    });
    el.addEventListener('paste', taPaste);
    ['keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut'].forEach((t) => h.addEventListener(t, (e) => e.stopPropagation()));
  }
  function ckRender(force) {
    if (CM.el && CM.pick) {
      const p = CM.el.querySelector('.pick');
      if (p) { const py = p.scrollTop; p.innerHTML = ckTreeHtml(); p.scrollTop = py; }
    }
    if (!CK.el) return;
    // 편집 폼에 포커스가 있을 때 배경 갱신으로 입력 중인 폼이 초기화되지 않게 보호
    if (!force && CK.form && CK.sr && CK.sr.activeElement && CK.sr.activeElement.closest('.ck-form')) return;
    const sc = CK.host;
    const y = sc ? sc.scrollTop : 0;
    const focusQ = CK.sr.activeElement && CK.sr.activeElement.dataset.r === 'q';
    const n = (CK.list || []).filter((x) => !x.isCategory).length;
    const tc = CM.lastTarget && cmLib().chars.find((x) => x.id === CM.lastTarget.id);
    const bpLab = !tc && typeof bpTargetLabel === 'function' ? bpTargetLabel() : '';
    const tgtHtml = tc
      ? `<button class="mini on" data-a="cleartarget" title="지금 누르면 '${esc(tc.name)}' 캐릭터 칸에 들어가요 · 누르면 베이스 프롬프트로 바뀜">→ ${esc(tc.name)}${CM.lastTarget.f === 'ucSrc' ? '(네거)' : ''} ×</button>`
      : bpLab ? `<span class="ck-tgt">${esc(bpLab)}</span>` : '';
    const topHtml = `<b>청크</b><span class="cnt">${n}개</span>${tgtHtml}<span class="g"></span><button class="btn sq pri" data-a="cknew" title="새 청크 추가">${IC.plus}</button><button class="btn sq" data-a="reload" title="NovelAI 청크 다시 읽기 (NovelAI 청크 창에서 고친 뒤)">${IC_RELOAD}</button>`;
    // 검색 중엔 검색칸을 그대로 두고 목록 · 머리만 바꿈 (한글 조합 끊김 방지)
    const oldTop = CK.el.querySelector(':scope > .top'), oldList = CK.el.querySelector(':scope > .list');
    if (focusQ && oldTop && oldList) { const qi = CK.el.querySelector('[data-r="q"]'); if (qi && qi.value !== CK.q) qi.value = CK.q; oldTop.innerHTML = topHtml; oldList.innerHTML = ckTreeHtml(CK.q, true); }
    else CK.el.innerHTML = `
      <div class="top">${topHtml}</div>
      ${ckFormHtml()}
      <label class="sr">${IC.search}<input data-r="q" placeholder="청크 검색…" spellcheck="false" value="${esc(CK.q)}"></label>
      <div class="list">${ckTreeHtml(CK.q, true)}</div>`;
    CK.el.querySelectorAll('textarea').forEach(cmSize);
    if (sc && sc.scrollTop !== y) sc.scrollTop = y; // (한 박자 뒤에 또 맞추면 그 사이 사용자가 스크롤한 걸 되돌려 버림)
    if (focusQ) { const i = CK.el.querySelector('[data-r="q"]'); if (CK.sr.activeElement !== i) { i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  function ckMount(par) {
    const side = visSide();
    if (!side || !side.contains(par)) return null;
    if (!CK.host) ckBuild();
    if (CK.host.parentElement !== par) { par.appendChild(CK.host); ckRender(); }
    else if (!CK.el.childElementCount) ckRender();
    if (LAY.sec === 'snip' || CK.list == null) ckAsk();
    return CK.host;
  }
  /* ---------- 캐릭터 관리 (캐릭터 탭 = 캐릭터 목록) ----------
   * 목록에서 눈(사용)을 켠 캐릭터만, 켠 순서대로 NovelAI 캐릭터 칸에 맞춰 넣음 (모자라면 더하고 남으면 지움).
   * 프롬프트는 글자로 고치고, NovelAI 칩은 ⟦이름⟧ 으로 보였다가 칸에 넣을 때 칩으로 돌려놓음. %치환어는 생성할 때 펼쳐짐 */
  const CM = { dirty: new Set(), host: null, sr: null, el: null, edit: '', q: '', open: {}, chain: Promise.resolve(), syncing: false, saveT: 0, syncT: 0, lastTarget: null };
  const MAX_CHARS = 6;
  const cmLib = () => { const L = CL.lib; L.folders = L.folders || []; L.chars = L.chars || []; L.active = (L.active || []).filter((id) => L.chars.some((c) => c.id === id)); L.chips = L.chips || {}; return L; };
  // NovelAI 칸(또는 같은 모양의 html) → ⟦칩⟧ 이 든 글자. 칩 모양은 이름별로 기억해 둠
  function pmToSrc(root) {
    const L = cmLib();
    const line = (n) => {
      let s = '';
      for (const c of n.childNodes) {
        if (c.nodeType === 3) s += c.textContent;
        else if (c.nodeType === 1) {
          if (c.classList.contains('macro-node')) {
            const lab = c.getAttribute('data-macro-label') || c.textContent.trim();
            if (lab) { s += '⟦' + lab + '⟧'; if (!L.chips[lab]) L.chips[lab] = c.outerHTML; }
          } else if (c.tagName === 'BR' || c.tagName === 'IMG') { /* ProseMirror 꼬리표 */ } else s += line(c);
        }
      }
      return s;
    };
    if (!root) return '';
    const ps = root.querySelectorAll(':scope > p');
    return macroRawToSrc((ps.length ? [...ps] : [root]).map(line).join('\n').replace(/​/g, ''));
  }
  // NovelAI 가 칸을 막 그리는 중이면 청크가 칩 대신 '⌜macro:아이디⌟' 글자로 잠깐 보임 → 청크 이름(⟦이름⟧)으로 바꿔서 읽음
  // (예전엔 이걸 다른 내용으로 보고 같은 캐릭터를 하나 더 만들었음)
  function macroLabelById(id) {
    if (!id) return '';
    for (const m of CK.byLabel.values()) if (m && (m.macroId === id || m.id === id)) return m.label;
    const chips = cmLib().chips || {};
    for (const [lab, h] of Object.entries(chips)) if (h && h.indexOf(`data-macro-id="${id}"`) >= 0) return lab;
    return '';
  }
  const macroRawToSrc = (txt) => String(txt || '').replace(/[⌜「]macro:([0-9a-fA-F-]{8,})[⌟」]?/g, (a, id) => { const l = macroLabelById(id); return l ? '⟦' + l + '⟧' : a; });
  const macroRawRe = /[⌜「]macro:[0-9a-fA-F-]{8,}/;
  const srcPlain = (src) => String(src || '').replace(/⟦([^⟦⟧]+)⟧/g, (a, l) => (macroOf(l) ? l : a));
  function srcToHtml(src) {
    const L = cmLib();
    return String(src || '').split('\n').map((ln) => '<p>' + ln.split(/(⟦[^⟦⟧]+⟧)/).map((seg) => {
      const m = seg.match(/^⟦([^⟦⟧]+)⟧$/);
      if (!m) return esc(seg);
      const mc = macroOf(m[1]);
      return mc ? ckNodeHtml(mc) : (L.chips[m[1]] || esc(seg));
    }).join('') + '</p>').join('');
  }
  /* ---------- 청크 칩 두 번 누르기 → 청크를 풀어 내용(글자)으로 바꿈 (NovelAI 기본 동작과 같게) ----------
   * · NovelAI 캐릭터 칸(왼쪽 줄 스크롤 줄이기의 캐릭터 탭): NovelAI 가 스스로 풀면 그대로 두고, 못 풀었을 때만 대신 풂
   * · NAI Folio 편집칸(캐릭터 목록 · 나눠 쓰기 칸)의 칩도 똑같이 */
  const chunkText = (label, attr) => attr || ((macroOf(label) || {}).expansion || '');
  function pmUnchip(pm, node) {
    const label = node.getAttribute('data-macro-label') || node.textContent.trim();
    const exp = chunkText(label, node.getAttribute('data-macro-expansion'));
    if (!label || !exp) { toast('이 청크의 내용을 찾지 못했어요', 'err'); return; }
    const same = [...pm.querySelectorAll('.macro-node')].filter((n) => (n.getAttribute('data-macro-label') || n.textContent.trim()) === label);
    const k = same.indexOf(node);
    const tok = '⟦' + label + '⟧';
    const src = pmToSrc(pm);
    let at = -1;
    for (let i = 0; i <= k; i++) { at = src.indexOf(tok, at + 1); if (at < 0) break; }
    if (at < 0) return;
    const next = src.slice(0, at) + exp + src.slice(at + tok.length);
    if (clWrite(pm, srcToHtml(next), srcPlain(next), next)) toast(`'${label}' 청크를 풀었어요`, 'ok', 1200);
    else toast('청크를 풀지 못했어요', 'err');
  }
  document.addEventListener('dblclick', (e) => {
    if (!isActive() || S.compactUI === false || !e.isTrusted) return;
    const node = e.target && e.target.closest && e.target.closest('.macro-node');
    const pm = node && node.closest('.ProseMirror');
    if (!pm || !node.closest('.character-prompt-input')) return;
    chunkPeekClose();
    // NovelAI 가 먼저 풀었으면(칩이 사라졌으면) 아무것도 안 함 → 두 번 풀리는 일 없음
    setTimeout(() => { if (node.isConnected && pm.contains(node)) pmUnchip(pm, node); }, 90);
  }, true);
  /* ---------- 청크 칩 한 번 누르기 → 안에 든 내용을 말풍선으로 보여 줌 (두 번 누르면 풀기는 그대로) ---------- */
  let cpHost = null, cpFor = null, cpTimer = 0;
  const CP_CSS = `:host{all:initial}
.bx{position:fixed;z-index:2147483646;max-width:min(360px,calc(100vw - 24px));min-width:180px;background:#211d24;color:#f3eee6;border:1px solid rgba(255,255,255,.14);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.45);font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;animation:pop .14s ease-out}
@keyframes pop{from{opacity:0;transform:translateY(-3px)}}
.hd{display:flex;align-items:center;gap:7px;padding:9px 12px 7px;font-size:13px;font-weight:700;border-bottom:1px solid rgba(255,255,255,.08)}
.dot{width:9px;height:9px;border-radius:50%;flex:none}
.tx{padding:9px 12px;font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto;user-select:text}
.tx.none{opacity:.55}
.ft{padding:0 12px 9px;font-size:11px;opacity:.5}
@media (prefers-reduced-motion:reduce){.bx{animation:none}}`;
  function chunkPeekClose() {
    clearTimeout(cpTimer); cpTimer = 0;
    if (!cpHost) return;
    cpHost.remove(); cpHost = null; cpFor = null;
    removeEventListener('pointerdown', cpOutside, true);
    removeEventListener('keydown', cpKey, true);
    removeEventListener('scroll', chunkPeekClose, true);
    removeEventListener('resize', chunkPeekClose);
  }
  function cpOutside(e) { if (cpHost && !e.composedPath().includes(cpHost) && !e.composedPath().includes(cpFor)) chunkPeekClose(); }
  function cpKey(e) { if (e.key === 'Escape') { e.stopPropagation(); chunkPeekClose(); } }
  function chunkPeekShow(chip, label, exp, color) {
    chunkPeekClose();
    cpFor = chip;
    cpHost = document.createElement('div');
    cpHost.id = 'nai-folio-chunkpeek';
    const sr = cpHost.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(CP_CSS);
    sr.adoptedStyleSheets = [sh];
    sr.innerHTML = `<div class="bx" role="dialog" aria-label="청크 내용"><div class="hd"><span class="dot" style="background:${esc(color || '#888888')}"></span>${esc(label)}</div><div class="tx${exp ? '' : ' none'}">${exp ? esc(exp) : '(내용을 찾지 못했어요)'}</div><div class="ft">두 번 누르면 청크가 풀려요 · Esc 닫기</div></div>`;
    document.documentElement.appendChild(cpHost);
    const bx = sr.querySelector('.bx');
    const r = chip.getBoundingClientRect(), w = bx.offsetWidth, h = bx.offsetHeight;
    const x = Math.max(12, Math.min(innerWidth - w - 12, r.left));
    const y = r.bottom + 6 + h <= innerHeight - 8 ? r.bottom + 6 : Math.max(8, r.top - 6 - h);
    bx.style.left = x + 'px'; bx.style.top = y + 'px';
    addEventListener('pointerdown', cpOutside, true);
    addEventListener('keydown', cpKey, true);
    addEventListener('scroll', chunkPeekClose, true);
    addEventListener('resize', chunkPeekClose);
  }
  // 한 번 누르기는 잠깐 기다렸다가 띄움 → 바로 두 번째 누르기(풀기)가 오면 취소
  function chunkPeekLater(chip, get) {
    if (cpFor === chip) { chunkPeekClose(); return; } // 같은 칩 다시 누르면 닫기
    clearTimeout(cpTimer);
    cpTimer = setTimeout(() => { cpTimer = 0; if (chip.isConnected) { const d = get(); chunkPeekShow(chip, d.label, d.exp, d.color); } }, 260);
  }
  function peChipClick(e) {
    const pe0 = e.target && e.target.closest && e.target.closest('.pe');
    if (pe0 && CAC.pe === pe0 && !e.target.closest('.ac')) cmAc(pe0); // 다른 자리를 누르면 목록 다시 판단(대개 닫힘)
    const chip = e.target && e.target.closest && e.target.closest('.pe .chip');
    if (!chip || e.detail > 1) return;
    const label = chip.dataset.l || chip.textContent.trim();
    chunkPeekLater(chip, () => { const m = macroOf(label); return { label, exp: (m && m.expansion) || '', color: m && m.color }; });
  }
  document.addEventListener('click', (e) => {
    if (!isActive() || S.compactUI === false || e.detail > 1) return;
    const node = e.target && e.target.closest && e.target.closest('.macro-node');
    if (!node || !node.closest('.character-prompt-input .ProseMirror')) return;
    const label = node.getAttribute('data-macro-label') || node.textContent.trim();
    chunkPeekLater(node, () => { const m = macroOf(label); return { label, exp: chunkText(label, node.getAttribute('data-macro-expansion')), color: node.getAttribute('data-macro-color') || (m && m.color) }; });
  }, true);
  function peUnchipDbl(e) {
    chunkPeekClose();
    const chip = e.target && e.target.closest && e.target.closest('.pe .chip');
    if (!chip) return;
    e.preventDefault();
    e.stopPropagation();
    const pe = chip.closest('.pe');
    const label = chip.dataset.l || chip.textContent.trim();
    const exp = chunkText(label, '');
    if (!exp) { toast('이 청크의 내용을 찾지 못했어요', 'err'); return; }
    const frag = document.createDocumentFragment();
    exp.split('\n').forEach((ln, i) => { if (i) frag.appendChild(document.createElement('br')); if (ln) frag.appendChild(document.createTextNode(ln)); });
    const last = frag.lastChild;
    chip.replaceWith(frag);
    pe.focus({ preventScroll: true });
    try {
      const sel = peSel(pe), r = document.createRange();
      if (last && last.isConnected) r.setStartAfter(last); else r.selectNodeContents(pe);
      r.collapse(true);
      sel.removeAllRanges(); sel.addRange(r);
    } catch (er) { /* 커서는 못 옮겨도 내용은 바뀜 */ }
    pe.dispatchEvent(new Event('input', { bubbles: true }));
    toast(`'${label}' 청크를 풀었어요`, 'ok', 1200);
  }
  function htmlToSrc(html) { const d = document.createElement('div'); d.innerHTML = html || ''; return pmToSrc(d); }
  const cmSrc = (c) => { if (c.src == null) c.src = c.html ? htmlToSrc(c.html) : (c.text || ''); if (c.ucSrc == null) c.ucSrc = c.ucHtml ? htmlToSrc(c.ucHtml) : (c.ucText || ''); return c; };
  const cmSaveSoon = () => { clearTimeout(CM.saveT); CM.saveT = setTimeout(() => { CM.saveT = 0; clSave(); }, 700); };

  // ----- NovelAI 칸 맞추기 -----
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function cmEnsureCardOpen(card) {
    if (!card) return false;
    if (card.querySelector('.ProseMirror')) return true;
    const pv = card.querySelector(':scope > button');
    if (!pv) return false;
    const restore = clReveal(card);
    try {
      pv.click();
      for (let t = 0; t < 30 && !card.querySelector('.ProseMirror'); t++) await wait(20);
    } finally { restore(); }
    return !!card.querySelector('.ProseMirror');
  }
  async function cmWaitMacros(s1, s2) {
    const all = String(s1 || '') + '\n' + String(s2 || '');
    const ms = [...all.matchAll(/⟦([^⟦⟧]+)⟧/g)].map((m) => m[1]);
    if (!ms.length || ms.every((l) => macroOf(l))) return;
    ckAsk(true);
    for (let t = 0; t < 25 && !ms.every((l) => macroOf(l)); t++) await wait(30);
  }
  async function cmWriteSlot(i, c, force) {
    const box = clBox();
    const card = box && cardsOf(box)[i];
    if (!card) return false;
    if (cmRemember(c)) cmSaveSoon();
    await cmWaitMacros(c.src, c.ucSrc);
    if (!clField(i + 1, false, card)) await cmEnsureCardOpen(card);
    const a = clField(i + 1, false, card), b = clField(i + 1, true, card);
    let ok = true;
    if (a && (force || pmToSrc(a) !== c.src)) ok = clWrite(a, c.src ? srcToHtml(c.src) : '', srcPlain(c.src), c.src) && ok;
    if (b && (force || pmToSrc(b) !== c.ucSrc)) ok = clWrite(b, c.ucSrc ? srcToHtml(c.ucSrc) : '', srcPlain(c.ucSrc), c.ucSrc) && ok;
    return ok;
  }
  function cmFlushDirty(syncImmediate) {
    clearTimeout(CM.syncT);
    if (!CM.dirty.size) return;
    const ids = [...CM.dirty];
    CM.dirty.clear();
    const L = cmLib();
    const activeIds = ids.filter((id) => L.active.includes(id));
    L.chars.forEach((c) => { if (activeIds.includes(c.id)) cmRemember(c); });
    clSave();
    if (!activeIds.length) return;
    if (CM.alien) { cmAlienHint(); return; }
    if (syncImmediate) {
      const box = clBox();
      const cards = box ? cardsOf(box) : [];
      if (box && cards.length === Math.min(L.active.length, MAX_CHARS) && !CM.syncing) {
        let allDirect = true;
        for (const id of activeIds) {
          const i = L.active.indexOf(id), c = L.chars.find((x) => x.id === id);
          if (i < 0 || !c || !cards[i]) continue;
          cmSrc(c);
          const a = clField(i + 1, false, cards[i]), b = clField(i + 1, true, cards[i]);
          if (!a) { allDirect = false; continue; }
          if (pmToSrc(a) !== c.src) clWrite(a, c.src ? srcToHtml(c.src) : '', srcPlain(c.src), c.src);
          if (b && pmToSrc(b) !== c.ucSrc) clWrite(b, c.ucSrc ? srcToHtml(c.ucSrc) : '', srcPlain(c.ucSrc), c.ucSrc);
          clSetName(cards[i], c.name);
        }
        if (allDirect) return;
      }
    }
    cmSync();
  }
  const cmSyncSoon = (ms = 260) => { clearTimeout(CM.syncT); CM.syncT = setTimeout(() => cmFlushDirty(), ms); };
  // 한 번에 하나씩 차례로
  const cmSync = (force) => (CM.chain = CM.chain.then(() => cmSyncNow(force)).catch((e) => { console.warn('[NAI Folio] sync', e); }));
  async function cmSyncNow(force) {
    const box = clBox();
    if (!box) return;
    if (CM.alien) { cmAlienHint(); return; } // 목록에 없는 캐릭터가 NovelAI 칸에 있는 동안은 저절로 덮어쓰지 않음
    const L = cmLib();
    const want = L.active.map((id) => L.chars.find((c) => c.id === id)).filter(Boolean).slice(0, MAX_CHARS);
    CM.syncing = true;
    cmBadge();
    const hold = scrollHold(box);
    try {
      // NovelAI 의 성별 아이콘은 프롬프트 글자(boy · girl)를 보고 저절로 바뀜 → 목록의 성별과 달라도 칸을 다시 만들지 않음
      // (예전엔 다르다고 보고 켜고 끌 때마다 모든 칸을 지웠다 다시 만들어서, 성별 메뉴가 여러 번 뜨고 느렸음)
      let cards;
      while ((cards = cardsOf(box)).length > want.length) {
        // 남는 칸만 지움: 목록에 없는 내용의 칸부터, 못 찾으면 맨 뒤
        const n = cards.length, left = want.map((c) => macroRawToSrc(cmSrc(c).src));
        let di = -1;
        cards.forEach((cd, i) => { const f = clField(i + 1, false, cd); if (!f) return; const j = left.indexOf(pmToSrc(f)); if (j >= 0) left.splice(j, 1); else if (di < 0) di = i; });
        const tb = ctBtn(cards[di < 0 ? n - 1 : di], 'trash');
        if (!tb) break;
        tb.click();
        for (let t = 0; t < 40 && cardsOf(box).length >= n; t++) await wait(20);
        if (cardsOf(box).length >= n) break;
      }
      for (let i = cardsOf(box).length; i < want.length; i++) {
        if (!(await nativeAddChar(box, want[i].gender || 'Other'))) { toast('NovelAI 캐릭터 칸을 더하지 못했어요', 'err'); break; }
        await wait(40);
      }
      cards = cardsOf(box);
      for (let i = 0; i < want.length; i++) {
        const c = want[i];
        if (!cards[i]) continue;
        await cmWriteSlot(i, c, force);
        clSetName(cards[i], c.name);
        const off = ctBtn(cards[i], 'small_cross'); // 꺼진 칸이면 켬
        if (off) off.click();
      }
      hold();
    } finally {
      CM.syncing = false;
      CM.ownAt = Date.now();
      cmBadge();
      setTimeout(applyCompact, 60);
    }
  }
  // NovelAI 칸이 진짜 내용: 칸마다 목록의 같은 내용 캐릭터를 찾아 '사용 중'으로 맞추고, 없으면 새로 만들어 넣음
  // (NovelAI 칸이 하나도 없을 때만 목록 쪽 '사용 중'으로 칸을 다시 만듦)
  /* NovelAI 가 스스로 캐릭터 칸을 바꾼 것 알아채기 (그림을 끌어 놓고 설정 불러오기 등)
   * 스크롤 줄이기에선 원래 칸이 안 보여서, 모르고 목록의 캐릭터를 켜고 끄면 불러온 칸이 지워지거나 덮어써졌음 → 먼저 목록으로 들여옴
   * · 확장이 쓴 뒤 2초 안의 변화, 목록에 있는 내용, 다른 탭이 목록을 바꾼 경우는 NovelAI 가 바꾼 게 아님
   * · 1.2초 동안 그대로일 때만 (불러오는 도중에 담지 않게) */
  // 같은 캐릭터인지 알아보기 — 띄어쓰기 · 빈 쉼표 차이는 같은 것으로 봄
  const cmLoose = (t) => String(t || '').normalize('NFC').split(/[,\n]/).map((x) => x.replace(/[\s\u200b]+/g, ' ').trim()).filter(Boolean).join(',');
  const cmSig = (src, uc) => { let h = 5381; const t = cmLoose(src) + '\u0001' + cmLoose(uc); for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
  // 캐릭터마다 NovelAI 칸에 넣었던 글의 지문(최근 40개)을 기억 → 새로고침 뒤 NovelAI 가 되살린 예전 글을 새 캐릭터로 착각하지 않음
  function cmRemember(c) {
    cmSrc(c);
    if (!cmLoose(c.src) && !cmLoose(c.ucSrc)) return false;
    const k = cmSig(c.src, c.ucSrc), h = c.h || [];
    if (h[h.length - 1] === k) return false;
    c.h = h.filter((x) => x !== k).concat(k).slice(-40);
    return true;
  }
  const cmWords = (t) => new Set(String(t || '').toLowerCase().split(/[^\p{L}\p{N}⟦⟧]+/u).filter(Boolean));
  function cmAlike(a, b) { // 낱말이 얼마나 겹치나 (0~1)
    const x = cmWords(a), y = cmWords(b);
    if (!x.size || !y.size) return 0;
    let n = 0; x.forEach((w) => { if (y.has(w)) n++; });
    return n / Math.max(x.size, y.size);
  }
  // 1.14.4 가 '임시'로 저절로 담았던 것 중 손대지 않은 캐릭터 (이제는 저절로 담지 않음 → 처음 열 때 치움)
  const cmAutoKey = (c) => [c.name || '', c.gender || 'Other', cmSig(cmSrc(c).src, c.ucSrc)].join('|');
  const cmIsAuto = (c) => !!c.auto && !c.folder && !c.color && c.auto === cmAutoKey(c);
  function cmPurgeAuto(L) {
    const inSet = new Set((L.sets || []).flatMap((st) => st.ids || []));
    const bad = new Set(L.chars.filter((c) => cmIsAuto(c) && !inSet.has(c.id)).map((c) => c.id));
    if (!bad.size) return false;
    L.chars = L.chars.filter((c) => !bad.has(c.id));
    L.active = L.active.filter((id) => !bad.has(id));
    return true;
  }
  /* 미분류에 복제된 것 찾기: 이름이 같고 내용이 거의 같은(또는 내용이 완전히 같은) 캐릭터가 폴더에 있거나 미분류에 먼저 있을 때 */
  function cmFindDups(L) {
    const out = [];
    L.chars.forEach((x, i) => {
      if (x.folder || x.color) return;
      cmSrc(x);
      if (!cmLoose(x.src)) return;
      const y = L.chars.find((o, j) => o !== x && (o.folder || j < i) && !out.some((d) => d.x === o) && o.name === x.name && (o.gender || 'Other') === (x.gender || 'Other') && cmAlike(cmSrc(o).src, x.src) >= 0.6);
      if (y) out.push({ x, y });
    });
    return out;
  }
  function cmDropDups(L, list) {
    const to = new Map(list.map((d) => [d.x.id, d.y.id]));
    const fix = (ids) => [...new Set((ids || []).map((id) => to.get(id) || id))];
    L.chars = L.chars.filter((c) => !to.has(c.id));
    L.active = fix(L.active);
    (L.sets || []).forEach((st) => { st.ids = fix(st.ids); });
  }
  const cmTextKey = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let cmWatchT = 0;
  function cmWatchNative(box) {
    if (!box || CM.syncing || CM.writing || CM.dirty.size || fieldRestore || !isActive()) return; // fieldRestore: 생성하느라 치환어를 잠깐 펼쳐 둔 중
    const cards = cardsOf(box);
    if (!cards.length) return;
    const now = [];
    for (let i = 0; i < cards.length; i++) {
      if (ctBtn(cards[i], 'small_cross')) { now.push('off'); continue; }
      const f = clField(i + 1, false, cards[i]);
      if (!f) return; // 접혀 있어 못 읽는 칸이 있으면 판단하지 않음
      const s = pmToSrc(f);
      if (macroRawRe.test(s)) return; // 청크 칩이 아직 덜 그려짐
      now.push(cmTextKey(s));
    }
    const sig = now.join('|');
    const lib = new Set(cmLib().chars.map((c) => cmTextKey(macroRawToSrc(cmSrc(c).src))));
    const foreign = now.some((s) => s && s !== 'off' && !lib.has(s));
    if (CM.alien) { // 알려 준 칸이 사라졌거나 목록에 담겼으면 알림도 내림
      const left = CM.alien.filter((a) => now.includes(cmTextKey(a.src)) && !lib.has(cmTextKey(a.src)));
      if (left.length !== CM.alien.length) cmSetAlien(left);
    }
    if (!foreign || Date.now() - (CM.ownAt || 0) < 2000) { CM.known = sig; CM.seenSig = ''; return; }
    if (sig === CM.known) return;
    if (CM.seenSig !== sig) { CM.seenSig = sig; CM.seenAt = Date.now(); }
    clearTimeout(cmWatchT);
    if (Date.now() - CM.seenAt < 1200) { cmWatchT = setTimeout(() => { try { cmWatchNative(clBox()); } catch (e) { /* noop */ } }, 1250); return; }
    CM.known = sig; CM.seenSig = '';
    if (cmAdoptNative(box, true)) cmRender();
  }
  /* NovelAI 칸에만 있고 목록에는 없는 캐릭터: 목록에 저절로 담지 않고 알려만 줌 → [목록에 담기] 를 눌러야 담김 */
  function cmSetAlien(list) {
    const L = cmLib(), sigs = (list || []).map((a) => cmSig(a.src, a.ucSrc)).join();
    const diff = sigs !== (CM.alien || []).map((a) => cmSig(a.src, a.ucSrc)).join();
    CM.alien = list && list.length ? list : null;
    if ((L.alien || '') !== sigs) { L.alien = sigs; clSave(); } // 새로고침해도 '예전 글'로 착각해 덮어쓰지 않게
    if (diff && CM.el) cmRender();
  }
  let cmHintAt = 0;
  function cmAlienHint() {
    if (Date.now() - cmHintAt < 15000) return;
    cmHintAt = Date.now();
    toast('NovelAI 칸에 목록에 없는 캐릭터가 있어서 아직 반영하지 않았어요 · 목록 맨 위에서 골라 주세요', 'info', 4500);
  }
  const cmAlienHtml = () => (CM.alien ? `<div class="sets"><div class="sh">NovelAI 칸에만 있는 캐릭터 ${CM.alien.length}명<span class="g"></span><button class="mini" data-a="alienadd" title="이 캐릭터를 목록에 새로 만들어요">목록에 담기</button><button class="mini" data-a="aliendrop" title="NovelAI 칸을 아래 목록에서 켜 둔 캐릭터로 되돌려요">목록대로</button></div>
      ${CM.alien.map((a) => `<div class="empty"><b>${esc(a.name)}</b> · ${esc(srcPlain(a.src).replace(/\s+/g, ' ').slice(0, 80))}</div>`).join('')}</div>` : '');
  // 켜고 끄면 NovelAI 칸이 목록대로 바뀜 → 목록에 없는 캐릭터가 말없이 사라지지 않게
  const cmAlienOk = async () => !CM.alien || uiConfirm(`NovelAI 칸에만 있는 캐릭터 ${CM.alien.length}명을 지울까요?\n목록에 없어서 되돌릴 수 없어요. 남기려면 먼저 [목록에 담기]를 눌러 주세요.`);
  function cmAlienAdd() {
    const L = cmLib(), list = CM.alien || [], ids = [];
    list.forEach((a) => { const c = { id: clId(), folder: '', name: a.name, gender: a.gender, src: a.src, ucSrc: a.ucSrc, t: Date.now() }; L.chars.push(c); ids.push(c.id); });
    CM.open[''] = true;
    cmSetAlien(null);
    clSave();
    cmAdoptNative(clBox(), true); // 이제 목록에 있으니 칸 순서대로 '사용 중'이 맞춰짐
    cmRender();
    toast(`목록에 ${ids.length}명 담았어요`, 'ok', 1500);
  }
  function cmAdoptNative(box, strict) {
    const L = cmLib();
    const cards = box ? cardsOf(box) : [];
    if (!cards.length) return false;
    // 화면이 막 열렸을 땐(NovelAI 가 칸을 늦게 되살리기도 함) 예전 글이 남아 있을 수 있음. 그 뒤의 변화는 그림 불러오기 등 → 있는 그대로 받음
    const fresh = !strict || Date.now() - (CM.mountAt || 0) < 8000;
    const used = new Set(), next = [], alien = [], known = new Set(String(L.alien || '').split(',').filter(Boolean));
    let needFill = false, edited = false;
    cards.forEach((card, i) => {
      if (ctBtn(card, 'small_cross')) return; // 꺼 둔 칸은 '사용 중'에서 뺌 (cmImport 와 같은 규칙)
      const fU = clField(i + 1, true);
      const src = pmToSrc(clField(i + 1)), ucSrc = pmToSrc(fU);
      const inp = card.firstElementChild && card.firstElementChild.querySelector('input');
      const own = inp ? inp.value.trim() : '', nm = own || `캐릭터 ${i + 1}`;
      const slot = L.chars.find((x) => x.id === L.active[next.length] && !used.has(x.id));
      const take = (c) => { used.add(c.id); next.push(c.id); };
      // 아직 '⌜macro:…⌟' 로만 보이는(덜 그려진) 칸이면 그 자리 '사용 중'을 그대로 둠
      if (slot && (macroRawRe.test(src) || macroRawRe.test(ucSrc))) { take(slot); return; }
      // 빈 칸(아직 그려지는 중이거나 방금 더한 칸)은 그 자리의 '사용 중' 캐릭터를 그대로 둠 → 아래에서 내용을 채움
      if (slot && !src && !ucSrc) { needFill = true; take(slot); return; }
      const pickBy = (ok) => (slot && ok(slot) ? slot : null) || L.chars.find((x) => !used.has(x.id) && x.name === nm && ok(x)) || L.chars.find((x) => !used.has(x.id) && ok(x));
      const s0 = cmLoose(src), u0 = cmLoose(ucSrc);
      // 네거티브 칸이 접혀 있어 못 읽을 땐 프롬프트만 비교 (예전엔 비었다고 보고 다른 캐릭터로 여겼음)
      let c = pickBy((x) => cmLoose(macroRawToSrc(cmSrc(x).src)) === s0 && (!fU || cmLoose(macroRawToSrc(x.ucSrc || '')) === u0));
      if (c) { take(c); return; }
      if (fresh && !known.has(cmSig(src, ucSrc))) {
        // 예전에 이 캐릭터에 적었던 글 = NovelAI 가 되살린 옛 내용 → 목록 쪽이 최신
        const k = cmSig(src, ucSrc);
        c = pickBy((x) => (x.h || []).includes(k));
        if (c) { needFill = true; take(c); return; }
        const kin = (x) => (own ? x.name === own : x === slot) && cmAlike(cmSrc(x).src, src) >= 0.6;
        c = pickBy(kin);
        // 스크롤 줄이기를 꺼 둔 동안 NovelAI 칸에서 고친 것 → 같은 캐릭터에 반영
        if (c && L.released) { c.src = src; if (fU) c.ucSrc = ucSrc; delete c.html; delete c.ucHtml; c.t = Date.now(); edited = true; take(c); return; }
        if (c) { needFill = true; take(c); return; } // 이름이 같고 거의 같은 글 → 목록 쪽이 최신
      }
      if (src || ucSrc) alien.push({ name: nm, gender: charGender(card), src, ucSrc });
    });
    CM.alienOn = used; // 그중 목록에 있는 캐릭터
    cmSetAlien(alien);
    if (alien.length) { if (edited) clSave(); return edited; } // 목록에 없는 캐릭터가 있으면 목록도 NovelAI 칸도 건드리지 않음
    // NovelAI 가 칸을 아직 다 안 그렸을 수 있음 → 칸 수보다 많은 '사용 중'은 버리지 않고 뒤에 그대로 둠 (모자란 칸은 아래에서 채움)
    const rest = strict ? [] : L.active.slice(cards.length).filter((id) => !used.has(id) && L.chars.some((x) => x.id === id));
    if (rest.length) { next.push(...rest); needFill = true; }
    // 칸이 전부 꺼져 있는 등으로 하나도 못 맞췄으면 '사용 중'을 비우지 않음
    if (!next.length && L.active.length) return false;
    let changed = edited || next.join() !== L.active.join();
    if (changed) { L.active = next.slice(0, MAX_CHARS); L.imported = true; }
    if (cmDedupe(L)) changed = true;
    L.chars.forEach((c) => { if (L.active.includes(c.id) && cmRemember(c)) changed = true; });
    if (changed) clSave();
    if (needFill) setTimeout(() => { if (!CM.syncing) cmSync(); }, 600);
    return !!changed;
  }
  // 같은 캐릭터가 둘로 생긴 것 정리: '⌜macro:…⌟' 글자로 저장된 내용은 청크 이름으로 고치고,
  // 이름 · 성별 · 내용 · 네거가 완전히 같은 캐릭터는 먼저 만든 쪽만 남김 ('사용 중'도 그쪽으로)
  function cmDedupe(L) {
    let ch = false;
    L.chars.forEach((c) => {
      ['src', 'ucSrc'].forEach((f) => { if (c[f] && macroRawRe.test(c[f])) { const v = macroRawToSrc(c[f]); if (v !== c[f]) { c[f] = v; ch = true; } } });
    });
    const key = (c) => [c.name || '', c.gender || 'Other', cmSrc(c).src || '', cmSrc(c).ucSrc || '', c.folder || ''].join('\u0001');
    const first = new Map(), drop = new Map();
    [...L.chars].sort((a, b) => (+a.t || 0) - (+b.t || 0)).forEach((c) => { const k = key(c); if (first.has(k)) drop.set(c.id, first.get(k).id); else first.set(k, c); });
    // 폴더에 넣어 둔 것과 이름 · 성별 · 내용이 완전히 같은 미분류 복제본도 정리
    const noF = (c) => key(Object.assign({}, c, { folder: '' })), inF = new Map();
    L.chars.forEach((c) => { if (c.folder && !drop.has(c.id) && !inF.has(noF(c))) inF.set(noF(c), c); });
    L.chars.forEach((c) => { if (!c.folder && !c.color && cmLoose(c.src) && !drop.has(c.id) && inF.has(noF(c))) drop.set(c.id, inF.get(noF(c)).id); });
    if (drop.size) {
      const to = (id) => { while (drop.has(id)) id = drop.get(id); return id; };
      (L.sets || []).forEach((st) => { st.ids = [...new Set((st.ids || []).map(to))]; });
      L.chars = L.chars.filter((c) => !drop.has(c.id));
      L.active = [...new Set(L.active.map(to))];
      ch = true;
    }
    return ch;
  }
  // 처음: 목록에 '사용 중'이 없는데 NovelAI 에 캐릭터가 있으면 그대로 목록에 들여옴 (아무것도 잃지 않게)
  function cmImport() {
    const L = cmLib();
    if (L.active.length || L.imported || L.chars.length) return false; // 목록이 텅 빈 맨 처음에만
    const box = clBox();
    const cards = box ? cardsOf(box) : [];
    L.imported = true;
    if (!cards.length) return true;
    cards.forEach((card, i) => {
      const inp = card.firstElementChild && card.firstElementChild.querySelector('input');
      const src = pmToSrc(clField(i + 1)), ucSrc = pmToSrc(clField(i + 1, true));
      const c = { id: clId(), folder: '', name: (inp && inp.value.trim()) || `캐릭터 ${i + 1}`, gender: charGender(card), src, ucSrc, t: Date.now() };
      L.chars.push(c);
      if (!ctBtn(card, 'small_cross')) L.active.push(c.id);
    });
    clSave();
    return true;
  }

  // ----- 화면 -----
  const G_ICON = { Female: '♀', Male: '♂', Other: '○' };
  const CM_CSS = `
:host{all:initial;display:block}
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:rgba(245,243,194,.28) transparent}
.w{color:rgb(248,236,239);font:14px/1.45 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column;gap:10px}
button{font-family:inherit;color:inherit}
svg{flex:none;width:17px;height:17px}
.top{display:flex;align-items:center;gap:6px;min-width:0}
.w{min-width:0;max-width:100%}
.top b{font-size:15px;white-space:nowrap}
.top .cnt{font-size:12.5px;opacity:.6;white-space:nowrap}
.top .g{flex:1}
.sync{font-size:12px;color:rgb(245,243,194);opacity:0;transition:opacity .2s;white-space:nowrap}.sync.on{opacity:.85}
.btn{all:unset;box-sizing:border-box;cursor:pointer;height:34px;padding:0 11px;border-radius:9px;display:inline-flex;align-items:center;gap:6px;font-size:13.5px;font-weight:700;white-space:nowrap;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09)}
.btn:hover{background:rgba(255,255,255,.11)}
.btn.sq{width:34px;padding:0;justify-content:center}
.btn.pri{background:rgba(245,243,194,.14);border-color:rgba(245,243,194,.45)}
.sr{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px;border-radius:10px;background:rgba(0,0,0,.2);border:1px solid rgba(255,255,255,.08)}
.sr svg{opacity:.55;width:16px;height:16px}
.sr input{all:unset;flex:1;font-size:14px}
.sr input::placeholder,textarea::placeholder,.ed input::placeholder{color:rgba(248,236,239,.4)}
.sec{font-size:12.5px;font-weight:700;opacity:.6;margin:4px 2px -4px;display:flex;align-items:center;gap:6px}
.list{display:flex;flex-direction:column;gap:6px}
.fd{display:flex;align-items:center;gap:8px;height:38px;padding:0 6px;border-radius:9px;cursor:pointer;user-select:none}
.fd:hover{background:rgba(255,255,255,.05)}
.fd.over{background:rgba(245,243,194,.16);box-shadow:inset 0 0 0 1px rgba(245,243,194,.55)}
.fd .chev{display:grid;opacity:.65;transition:transform .12s}.fd .chev svg{width:14px;height:14px}
.fd.open .chev{transform:rotate(90deg)}
.fd .fi{display:grid;color:var(--fc,#f2b84b)}.fd .fi svg{width:18px;height:18px}
.fd .fn{font-size:14.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fd .fc{opacity:.5;font-size:12.5px}
.fd .g{flex:1}
.fd .fa{display:none;gap:2px}.fd:hover .fa{display:flex}
.ib{all:unset;cursor:pointer;width:30px;height:30px;display:grid;place-items:center;border-radius:8px;opacity:.75;flex:none}
.ib:hover{opacity:1;background:rgba(255,255,255,.09)}
.ib svg{width:15px;height:15px}
.kids{margin:0 0 4px 16px;padding-left:10px;border-left:2px solid color-mix(in srgb,var(--fc,#f2b84b) 50%,transparent);display:flex;flex-direction:column;gap:6px}
.ch[style*="--cc"]{border-left:3px solid var(--cc);background:color-mix(in srgb,var(--cc) 7%,rgba(255,255,255,.04))}
.ch[style*="--cc"] .cn b{color:color-mix(in srgb,var(--cc) 55%,#fff)}
.cpk{position:fixed;z-index:30;display:grid;grid-template-columns:repeat(6,22px);gap:6px;padding:9px;border-radius:11px;background:rgb(40,35,38);border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 28px rgba(0,0,0,.45);animation:nf-pop .12s ease-out}
@keyframes nf-pop{from{opacity:0;transform:translateY(-3px)}}
.cpk button{all:unset;cursor:pointer;width:22px;height:22px;border-radius:50%;background:var(--sw);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18);transition:transform .1s}
.cpk button:hover{transform:scale(1.15)}
.cpk button.on{box-shadow:0 0 0 2px rgb(40,35,38),0 0 0 4px #fff}
.cpk button.none{background:transparent;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.35);display:grid;place-items:center;font-size:12px;color:rgba(255,255,255,.6)}
.colb{all:unset;cursor:pointer;width:18px;height:18px;border-radius:50%;flex:none;background:var(--sw,transparent);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.35)}
.fd .fcol{width:26px;height:26px;opacity:.55;flex:none}.fd .fcol .colb{width:13px;height:13px}.fd:hover .fcol,.fd .fcol:focus-visible{opacity:1}
.fd .fa .ib[disabled]{opacity:.25;pointer-events:none}
.sets{display:flex;flex-direction:column;gap:6px;margin:0 0 10px;padding:10px;border-radius:11px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09)}
.sets .sh{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700}
.sets .sh .g{flex:1}
.sets .st{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.04);cursor:pointer}
.sets .st:hover{background:rgba(255,255,255,.08)}
.sets .st.on{box-shadow:inset 0 0 0 1px rgba(245,243,194,.5)}
.sets .st b{font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}
.sets .st small{flex:1;min-width:0;opacity:.55;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sets .st .ib{width:24px;height:24px;opacity:.6}.sets .st .ib:hover{opacity:1}.sets .st .ib svg{width:14px;height:14px}
.sets .empty{font-size:12.5px;opacity:.55;padding:2px 2px 4px}
.ch{border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08)}
.ch.on{border-color:rgba(245,243,194,.38);background:rgba(245,243,194,.05)}
.ch.drag{opacity:.4}
.ch.ins-b{box-shadow:0 3px 0 0 rgba(245,243,194,.9)}.ch.ins-t{box-shadow:0 -3px 0 0 rgba(245,243,194,.9)}
.fd.ins-b{box-shadow:0 3px 0 0 rgba(245,243,194,.9)}.fd.ins-t{box-shadow:0 -3px 0 0 rgba(245,243,194,.9)}.fd.drag{opacity:.4}
.fd[draggable="true"]{cursor:grab}
.cr{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 8px;cursor:pointer;min-height:48px}
.hdl{cursor:grab;opacity:.45;display:grid;touch-action:none}.hdl:hover{opacity:.9}.hdl svg{width:15px;height:15px}
.num{flex:none;min-width:22px;height:22px;padding:0 5px;border-radius:6px;display:grid;place-items:center;font-size:12px;font-weight:700;background:rgba(245,243,194,.16);color:rgb(245,243,194)}
.gd{flex:none;width:26px;height:26px;border-radius:7px;display:grid;place-items:center;background:rgba(255,255,255,.07);font-size:14px}
.cn{flex:1;min-width:0}
.cn b{display:block;font-size:14.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cn small{display:block;font-size:12px;opacity:.55;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eye{all:unset;cursor:pointer;flex:none;width:34px;height:34px;display:grid;place-items:center;border-radius:9px;opacity:.5;transition:opacity .14s ease,background .14s ease,transform .12s ease}
.eye:hover{opacity:1;background:rgba(255,255,255,.08)}
.eye:active{transform:scale(.92)}
.eye.on{opacity:1;color:rgb(245,243,194)}
.eye svg{width:18px;height:18px}
@keyframes nf-slide-dn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
.anim{animation:nf-slide-dn .18s cubic-bezier(.22,1,.36,1)}
.ed{display:none;flex-direction:column;gap:8px;padding:4px 10px 10px;border-top:1px solid rgba(255,255,255,.06)}
.ch.open .ed{display:flex}
.ed .r,.ck-form .r{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ed input.nm,.ck-form input.nm{all:unset;box-sizing:border-box;flex:1;min-width:110px;height:32px;padding:0 10px;border-radius:8px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);font-size:13.5px;font-weight:600;transition:border-color .14s ease}
.ed input.nm:focus,.ck-form input.nm:focus{border-color:rgba(245,243,194,.5)}
.seg{display:flex;gap:2px;padding:2px;border-radius:9px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08)}
.seg button{all:unset;cursor:pointer;height:26px;padding:0 8px;border-radius:7px;font-size:12.5px;opacity:.65;white-space:nowrap;transition:background .14s ease,opacity .14s ease}
.seg button.on{opacity:1;background:rgba(255,255,255,.13)}
.lab-row{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:-4px}
.lab{font-size:12px;font-weight:700;opacity:.65}
.lab.neg{color:#ff8f8f;opacity:.88}
.pill-ck{height:24px!important;padding:0 8px!important;font-size:12px!important;border-radius:6px!important}
.ed-ft{display:flex;align-items:center;gap:6px;padding-top:8px;margin-top:2px;border-top:1px solid rgba(255,255,255,.07)}
.ed-ft .acts{display:flex;align-items:center;gap:5px;flex:none}
.sel-wrap{position:relative;display:inline-flex;align-items:center;min-width:0;max-width:160px}
.sel-wrap select{width:100%;height:28px;padding:0 24px 0 10px;border-radius:7px;font-size:12.5px;font-weight:600;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:background .14s ease,border-color .14s ease}
.sel-wrap select:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.16)}
.sel-wrap select option{background:rgb(30,26,28);color:rgb(248,236,239)}
.sel-wrap::after{content:"▾";position:absolute;right:8px;font-size:11px;opacity:.65;pointer-events:none}
.ta{position:relative}
textarea{all:unset;box-sizing:border-box;display:block;width:100%;min-height:72px;padding:9px 11px;border-radius:9px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);font:14.5px/1.65 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;resize:none;overflow:hidden;transition:border-color .14s ease}
textarea:focus{border-color:rgba(245,243,194,.5)}
.pe{box-sizing:border-box;min-height:72px;padding:9px 11px;border-radius:9px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);font:14.5px/1.85 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;outline:none;cursor:text;transition:border-color .14s ease}
.pe.neg{min-height:44px}
.pe:focus{border-color:rgba(245,243,194,.5)}
.pe:empty::before{content:attr(data-ph);color:rgba(248,236,239,.4);pointer-events:none}
.nwh{-webkit-box-decoration-break:clone;box-decoration-break:clone}
.chip{display:inline-flex;align-items:center;padding:0 8px;margin:0 2px;border-radius:5px;font-size:13px;font-weight:600;line-height:22px;vertical-align:baseline;cursor:default;user-select:none;background:color-mix(in srgb,var(--c) 24%,rgba(255,255,255,.06));border:1px solid color-mix(in srgb,var(--c) 62%,rgba(255,255,255,.18))}
.cat{display:flex;align-items:center;gap:10px;height:42px;padding:0 14px;border-radius:9px;cursor:pointer;user-select:none;background:color-mix(in srgb,var(--c) 16%,rgba(255,255,255,.03));border:1px solid color-mix(in srgb,var(--c) 55%,transparent);transition:background .15s ease,border-color .15s ease}
.cat:hover{background:color-mix(in srgb,var(--c) 24%,rgba(255,255,255,.05))}
.cat .tri{display:inline-block;font-size:10px;transition:transform .2s cubic-bezier(.22,1,.36,1)}
.cat.open .tri{transform:rotate(90deg)}
.cat b{font-size:14.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cat .n{opacity:.6;font-size:13px;font-weight:600}
.cks{display:flex;flex-wrap:wrap;gap:7px;padding:4px 2px 8px 16px}
.cat,.cks{flex-shrink:0}
.cks .none{opacity:.5;font-size:12.5px}
.ck-wrap{display:inline-flex;align-items:stretch;border-radius:7px;overflow:hidden;background:color-mix(in srgb,var(--c) 22%,rgba(255,255,255,.04));border:1px solid color-mix(in srgb,var(--c) 60%,rgba(255,255,255,.15));transition:background .14s ease,transform .12s ease,border-color .14s ease}
.ck-wrap:hover{background:color-mix(in srgb,var(--c) 34%,rgba(255,255,255,.08));border-color:color-mix(in srgb,var(--c) 80%,rgba(255,255,255,.25))}
.ck-wrap .ck{border:0;background:transparent;border-radius:0;padding:0 8px 0 11px;height:31px}
.ck-wrap .ck:hover{background:transparent}
.ck-ed{all:unset;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:28px;opacity:.7;border-left:1px solid color-mix(in srgb,var(--c) 35%,rgba(255,255,255,.1));transition:opacity .14s ease,background .14s ease}
.ck-wrap:hover .ck-ed{opacity:.95}
.ck-ed:hover{opacity:1!important;background:rgba(255,255,255,.16)}
.ck-ed svg{width:12px;height:12px;pointer-events:none}
.ck-dot{width:5px;height:5px;border-radius:50%;background:rgb(245,243,194);margin-left:5px;flex:none}
.ck-tgt{font-size:12px;padding:2px 8px;border-radius:6px;background:rgba(245,243,194,.12);color:rgb(245,243,194);white-space:nowrap}
.ck-form{display:flex;flex-direction:column;gap:8px;padding:11px;border-radius:11px;background:rgba(255,255,255,.045);border:1px solid rgba(245,243,194,.35)}
.ck-form textarea{max-height:220px;overflow-y:auto}
.ck-fh{display:flex;align-items:center;gap:6px}.ck-fh b{font-size:14px}
.ck-cols{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ck-sw{all:unset;cursor:pointer;width:20px;height:20px;border-radius:50%;background:var(--c);border:2px solid transparent;transition:transform .12s ease,border-color .12s ease}
.ck-sw:hover{transform:scale(1.12)}
.ck-sw.on{border-color:#fff;transform:scale(1.12)}
.ck-cp{width:22px;height:22px;border-radius:50%;overflow:hidden;border:1px solid rgba(255,255,255,.3);cursor:pointer;display:grid;place-items:center}
.ck-cp input{width:34px;height:34px;border:0;padding:0;background:none;cursor:pointer}
.ck{all:unset;cursor:pointer;height:32px;padding:0 12px;border-radius:7px;display:inline-flex;align-items:center;font-size:14px;font-weight:600;white-space:nowrap;background:color-mix(in srgb,var(--c) 22%,rgba(255,255,255,.04));border:1px solid color-mix(in srgb,var(--c) 60%,rgba(255,255,255,.15));transition:background .14s ease,transform .12s ease}
.ck:hover{background:color-mix(in srgb,var(--c) 36%,rgba(255,255,255,.08))}
.ck:active{transform:scale(.96)}
.pick{display:flex;flex-direction:column;gap:6px;max-height:300px;overflow-y:auto;scrollbar-gutter:stable;padding:8px;border-radius:10px;background:rgba(0,0,0,.2);border:1px solid rgba(255,255,255,.08);animation:nf-slide-dn .16s cubic-bezier(.22,1,.36,1)}
.pick .cat{height:36px}
.pick .ck{height:28px;font-size:13px;padding:0 10px}
.mini.on{background:rgba(245,243,194,.16)}
.mini:disabled{opacity:.35;cursor:default}
.ord{display:inline-flex;align-items:center;gap:4px;font-size:12.5px;opacity:.85;margin-right:4px}
.top .cnt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ac{position:absolute;left:8px;right:8px;z-index:5;display:flex;flex-direction:column;padding:4px;border-radius:9px;background:rgb(30,26,28);border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 26px -10px rgba(0,0,0,.8);animation:nf-slide-dn .12s ease-out}
.ac button{all:unset;cursor:pointer;display:flex;gap:8px;align-items:baseline;padding:6px 8px;border-radius:7px;font-size:13.5px}
.ac button.on,.ac button:hover{background:rgba(255,255,255,.09)}
.ac small{opacity:.55;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ac .acd{width:8px;height:8px;border-radius:50%;flex:none;align-self:center;background:var(--c)}
.ac.ck-ac{animation:none!important;right:auto;width:min(420px,calc(100vw - 16px));max-height:300px;overflow-y:auto;gap:2px;padding:6px;background:rgb(44,39,42);border-color:rgba(255,255,255,.12);scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent}
.ac.ck-ac button{display:flex;flex-direction:column;align-items:stretch;gap:3px;padding:8px 12px 8px 14px;border-radius:7px;box-sizing:border-box;border-left:3px solid transparent;min-width:0}
.ac.ck-ac button.on,.ac.ck-ac button:hover{background:color-mix(in srgb,var(--c) 16%,rgba(255,255,255,.04));border-left-color:var(--c)}
.ac.ck-ac .r1{display:flex;align-items:center;gap:9px;min-width:0}
.ac.ck-ac b{font-weight:500;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.ac.ck-ac em{font-style:normal;font-size:12px;font-weight:700;opacity:.45;white-space:nowrap;flex:none}
.ac.ck-ac small{display:block;padding-left:17px;font-size:12px;opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
select{all:unset;box-sizing:border-box;cursor:pointer;height:30px;padding:0 10px;border-radius:8px;font-size:13px;background:rgba(255,255,255,.07);display:inline-flex;align-items:center}
.mini{all:unset;box-sizing:border-box;cursor:pointer;height:28px;padding:0 10px;border-radius:7px;font-size:12.5px;font-weight:600;background:rgba(255,255,255,.07);white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:4px;transition:background .14s ease,transform .12s ease}
.mini:hover{background:rgba(255,255,255,.14)}
.mini:active{transform:scale(.96)}
.mini.del{color:#ff9b9b}
.mini.del:hover{background:rgba(255,90,90,.22);color:#ffd0d0}
.g{flex:1}
.empty{padding:18px 10px;text-align:center;opacity:.6;font-size:13px;line-height:1.7}
.hint{font-size:11px;opacity:.42;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (prefers-reduced-motion:reduce){.anim,.pick,.ac{animation:none!important}}
`;
  const CI = {
    pin: SVG('<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>'),
    grid: SVG('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>'),
    eye: SVG('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    eyeOff: SVG('<path d="M17.9 17.9A10.4 10.4 0 0 1 12 19c-6.4 0-10-7-10-7a18.4 18.4 0 0 1 5.1-5.9M9.9 5.2A9.1 9.1 0 0 1 12 5c6.4 0 10 7 10 7a18.5 18.5 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2M2 2l20 20"/>'),
    grip: SVG('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  };
  function cmBuild() {
    const h = document.createElement('div');
    h.id = 'nai-folio-cm';
    const sr = h.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(CM_CSS);
    sr.adoptedStyleSheets = [sh];
    const el = document.createElement('div');
    el.className = 'w';
    sr.appendChild(el);
    CM.host = h; CM.sr = sr; CM.el = el;
    el.addEventListener('click', cmClick);
    el.addEventListener('input', cmInput);
    el.addEventListener('change', cmChange);
    el.addEventListener('focusout', cmBlur);
    el.addEventListener('keydown', cmKey);
    el.addEventListener('paste', cmPaste);
    el.addEventListener('dblclick', peUnchipDbl);
    el.addEventListener('click', peChipClick);
    peUndoBind(el);
    el.addEventListener('focusin', (e) => {
      if (e.target.classList && e.target.classList.contains('pe')) {
        CM.lastF = e.target.dataset.f;
        const ch = e.target.closest('.ch');
        if (ch) { CM.lastTarget = { id: ch.dataset.id, f: e.target.dataset.f }; ckRender(); }
      }
    });
    // 청크 · 자동완성 버튼을 눌러도 편집칸 커서가 그대로 남게
    el.addEventListener('mousedown', (e) => { if (e.target.closest('.pick button, .pick .cat, .ac button')) e.preventDefault(); });
    // NovelAI 단축키가 여기 입력을 가로채지 않게
    ['keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut'].forEach((t) => h.addEventListener(t, (e) => e.stopPropagation()));
    cmDragSetup();
  }
  function cmPos() {
    const box = clBox();
    const row = box && box.querySelector('[data-nf="posrow"]');
    if (!row) return null;
    const bs = [...row.querySelectorAll('button')];
    const ai = bs.find((b) => /AI/i.test(b.textContent)), cu = bs.find((b) => /Custom/i.test(b.textContent)), ed = bs.find((b) => !b.textContent.trim());
    const isOn = (b) => { if (!b) return false; const bg = getComputedStyle(b.parentElement).backgroundColor; return bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent'; };
    return { ai, cu, ed, custom: isOn(cu) };
  }
  function cmTop() {
    const t = CM.el && CM.el.querySelector('.top');
    if (!t) return;
    const L = cmLib(), n = L.active.length, p = cmPos();
    const sig = [n, p && p.custom, !!(p && p.ed), !!CM.setsOpen].join();
    if (t.dataset.sig !== sig) {
      t.dataset.sig = sig;
      t.innerHTML = `<b>캐릭터</b><span class="cnt">${n}/${MAX_CHARS}</span><span class="sync">맞추는 중…</span><span class="g"></span>${p ? `<button class="btn sq${p.custom ? ' pri' : ''}" data-a="pos" title="${p.custom ? '캐릭터 위치를 직접 정하는 중 · 누르면 AI 가 정해요' : '캐릭터 위치 직접 정하기 켜기'}">${CI.pin}</button>${p.custom && p.ed ? `<button class="btn" data-a="posedit" title="이미지 안 캐릭터 위치 정하기">${CI.grid}위치</button>` : ''}` : ''}<button class="btn${CM.setsOpen ? ' pri' : ''}" data-a="sets" title="캐릭터 세트 (장면 프리셋)">세트</button><button class="btn sq" data-a="new" title="새 캐릭터">${IC.plus}</button><button class="btn sq" data-a="newf" title="새 폴더">${IC.fadd}</button>`;
    }
    cmBadge();
  }
  function cmBadge() { if (CM.el) { const s = CM.el.querySelector('.sync'); if (s) s.classList.toggle('on', CM.syncing); } }
  const FUP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';
  const FDOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  // 폴더 · 캐릭터 색 (목록에서 구분하기 쉽게)
  const CM_COLORS = ['#e76f6f', '#f2a65a', '#f2d16b', '#8fd18b', '#5cc9b0', '#6bb8f2', '#7f8cf0', '#b48cf2', '#f28cc4', '#c9a27e', '#9aa4ad'];
  const ccStyle = (col) => (col ? ` style="--cc:${esc(col)}"` : '');
  function cmColorPick(anchor, cur, onPick) {
    const old = CM.sr.querySelector('.cpk');
    if (old) { const same = old.__for === anchor; old.remove(); if (same) return; }
    const p = document.createElement('div');
    p.className = 'cpk';
    p.__for = anchor;
    p.innerHTML = CM_COLORS.map((c) => `<button type="button" data-col="${c}" style="--sw:${c}" class="${c === cur ? 'on' : ''}" title="${c}"></button>`).join('') + `<button type="button" class="none${cur ? '' : ' on'}" data-col="" title="색 없음">×</button>`;
    CM.el.appendChild(p);
    const r = anchor.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
    const x = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)), y = r.bottom + 6 + h < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - h);
    p.style.left = x + 'px'; p.style.top = y + 'px';
    const got = p.getBoundingClientRect(); // 위쪽에 transform 이 있으면 fixed 기준이 달라짐 → 보정
    if (Math.abs(got.left - x) > 1 || Math.abs(got.top - y) > 1) { p.style.left = (2 * x - got.left) + 'px'; p.style.top = (2 * y - got.top) + 'px'; }
    p.addEventListener('click', (e) => { const b = e.target.closest('[data-col]'); if (!b) return; e.stopPropagation(); p.remove(); onPick(b.dataset.col); });
    const bye = () => { p.remove(); removeEventListener('pointerdown', off, true); removeEventListener('scroll', bye, true); };
    const off = (e) => { if (!p.isConnected || (!e.composedPath().includes(p) && !e.composedPath().includes(anchor))) bye(); };
    setTimeout(() => { addEventListener('pointerdown', off, true); addEventListener('scroll', bye, true); }, 0); // 스크롤하면 색 창만 떠 있지 않게 닫음
  }
  // 캐릭터 세트(장면 프리셋): '사용 중' 묶음을 이름 붙여 저장해 두고 한 번에 바꿔 끼움
  function cmSetsHtml() {
    const L = cmLib();
    L.sets = L.sets || [];
    const curKey = L.active.join(',');
    const name = (id) => { const c = L.chars.find((x) => x.id === id); return c ? c.name : null; };
    return `<div class="sets"><div class="sh">캐릭터 세트<span class="g"></span><button class="mini" data-a="setsave" title="지금 생성에 넣는 캐릭터들을 세트로 저장">지금 구성 저장</button><button class="mini" data-a="sets" title="닫기">닫기</button></div>
      ${L.sets.length ? L.sets.map((st) => { const names = st.ids.map(name).filter(Boolean); return `<div class="st${st.ids.join(',') === curKey ? ' on' : ''}" data-set="${st.id}" data-a="setuse" title="누르면 이 세트로 바꿔요"><b>${esc(st.name)}</b><small>${esc(names.join(', ') || '(캐릭터 없음)')}${names.length < st.ids.length ? ` · ${st.ids.length - names.length}명 지워짐` : ''}</small><button class="ib" data-a="setren" title="세트 이름">${IC.pen}</button><button class="ib" data-a="setdel" title="세트 지우기">${IC.del}</button></div>`; }).join('') : '<div class="empty">아직 세트가 없어요. 눈 버튼으로 캐릭터를 고른 뒤 <b>지금 구성 저장</b>을 눌러 보세요.</div>'}
    </div>`;
  }
  function cmRow(c, num, inFolder) {
    cmSrc(c);
    const L = cmLib(), on = CM.alien ? CM.alienOn.has(c.id) : L.active.includes(c.id), open = CM.edit === c.id + (inFolder ? ':f' : ':a');
    const groups = [...L.folders.map((f) => [f.id, f.name]), ['', '미분류']];
    return `<div class="ch${on ? ' on' : ''}${open ? ' open' : ''}" data-id="${c.id}" data-where="${inFolder ? 'f' : 'a'}"${ccStyle(c.color)}>
      <div class="cr" data-a="edit" draggable="true"><span class="hdl" title="끌어서 순서 · 폴더 옮기기">${CI.grip}</span>${on && !CM.alien ? `<span class="num" title="NovelAI 캐릭터 ${L.active.indexOf(c.id) + 1}번">${L.active.indexOf(c.id) + 1}</span>` : ''}<span class="gd" title="${c.gender || 'Other'}">${G_ICON[c.gender || 'Other']}</span>
        <span class="cn"><b>${esc(c.name)}</b><small>${esc(srcPlain(c.src).replace(/\s+/g, ' ').slice(0, 90)) || '(비어 있음)'}</small></span>
        <button class="eye${on ? ' on' : ''}" data-a="eye" title="${on ? '생성에 넣는 중 · 누르면 뺌' : '생성에 넣기'}">${on ? CI.eye : CI.eyeOff}</button></div>
      ${open ? `<div class="ed${CM.justEdit === c.id ? ' anim' : ''}">
        <div class="r"><input class="nm" data-f="name" value="${esc(c.name)}" placeholder="이름" spellcheck="false">
          <div class="seg">${['Female', 'Male', 'Other'].map((g) => `<button data-g="${g}" class="${(c.gender || 'Other') === g ? 'on' : ''}" title="${g}">${G_ICON[g]} ${{ Female: '여성', Male: '남성', Other: '기타' }[g]}</button>`).join('')}</div></div>
        <div class="lab-row"><span class="lab">프롬프트</span><button type="button" class="mini pill-ck${CM.pick === c.id ? ' on' : ''}" data-a="ckpick" title="NovelAI 청크를 커서 자리에 칩으로 넣기">${CM.pick === c.id ? '청크 닫기' : '＋ 청크'}</button><button type="button" class="mini pill-ck" data-a="tidy" data-tf="src" title="겹치는 태그 · 긴 표현 · 센 가중치 찾기">정리</button></div>
        <div class="ta"><div class="pe" contenteditable="true" data-f="src" spellcheck="false" data-ph="캐릭터 프롬프트 · ${esc(TG())}치환어">${peHtml(c.src)}</div></div>
        ${CM.pick === c.id ? `<div class="pick">${ckTreeHtml()}</div>` : ''}
        <div class="lab-row"><span class="lab neg">네거티브</span><button type="button" class="mini pill-ck" data-a="tidy" data-tf="ucSrc" title="겹치는 태그 · 긴 표현 · 센 가중치 찾기">정리</button></div>
        <div class="ta"><div class="pe neg" contenteditable="true" data-f="ucSrc" spellcheck="false" data-ph="(비어 있음)">${peHtml(c.ucSrc)}</div></div>
        <div class="ed-ft">
          <span class="sel-wrap" title="폴더"><select data-f="folder">${groups.map(([id, n]) => `<option value="${id}"${(c.folder || '') === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></span>
          <button type="button" class="colb" data-a="colc" title="캐릭터 색" style="--sw:${esc(c.color || 'transparent')}"></button>
          <span class="g"></span>
          <div class="acts"><button type="button" class="mini" data-a="dup">복제</button><button type="button" class="mini del" data-a="delc">지우기</button></div>
        </div>
        <div class="hint" title="칩은 NovelAI 청크 그대로 들어가요 · ${esc(TG())}이름 은 생성할 때 치환어로 펼쳐져요 · 수정하면 자동 반영돼요">⋮⋮ 끌어서 순서 · 폴더 이동 · ${esc(TG())}치환어 자동 펼침</div>
      </div>` : ''}</div>`;
  }
  function cmRender() {
    if (!CM.el) return;
    const sc = CM.host && CM.host.parentElement;
    const y = sc ? sc.scrollTop : 0;
    const oldPick = CM.el.querySelector('.pick');
    const py = oldPick ? oldPick.scrollTop : 0;
    const L = cmLib();
    const keepFocus = CM.sr.activeElement && (CM.sr.activeElement.dataset.r || CM.sr.activeElement.dataset.f);
    const q = CM.q.trim().toLowerCase();
    const hit = (c) => !q || c.name.toLowerCase().includes(q) || (cmSrc(c).src || '').toLowerCase().includes(q);
    L.chars.forEach((c) => { if (c.folder && !L.folders.some((f) => f.id === c.folder)) c.folder = ''; });
    const groups = [...L.folders.map((f) => ({ id: f.id, name: f.name })), { id: '', name: '미분류' }];
    const dups = cmFindDups(L);
    const folders = groups.map((g) => {
      const list = L.chars.filter((c) => (c.folder || '') === g.id && hit(c));
      const all = L.chars.filter((c) => (c.folder || '') === g.id).length;
      if (g.id === '' && !all && L.folders.length) return '';
      if (q && !list.length) return '';
      const open = q ? true : CM.open[g.id] != null ? CM.open[g.id] : true;
      const anim = open && CM.justFold === g.id ? ' anim' : '';
      const fcol = g.id ? (L.folders.find((f) => f.id === g.id) || {}).color : L.unColor;
      const fst = fcol ? ` style="--fc:${esc(fcol)}"` : '';
      return `<div class="fd${open ? ' open' : ''}" data-fid="${g.id}" data-a="fold"${fst}${g.id ? ' draggable="true" title="끌어서 폴더 순서 바꾸기"' : ''}><span class="chev">${IC.right}</span><span class="fi">${IC.folder}</span><span class="fn">${esc(g.name)}</span><span class="fc">(${all})</span>${g.id === '' && dups.length ? `<button class="mini" data-a="dups" title="폴더에 있거나 먼저 만든 것과 거의 같은 캐릭터">복제 정리 ${dups.length}</button>` : ''}<span class="g"></span>
        <button class="ib fcol" data-a="colf" title="폴더 색 바꾸기"><span class="colb" style="--sw:${esc(fcol || 'transparent')}"></span></button>
        <span class="fa">${g.id ? `<button class="ib" data-a="renf" title="폴더 이름">${IC.pen}</button><button class="ib" data-a="delf" title="폴더 지우기">${IC.del}</button>` : ''}</span></div>
        ${open && list.length ? `<div class="kids${anim}"${fst}>${list.map((c) => cmRow(c, 0, true)).join('')}</div>` : ''}`;
    }).join('');
    const listHtml = cmAlienHtml() + (CM.setsOpen ? cmSetsHtml() : '') + (folders || `<div class="empty">${L.chars.length ? '찾는 캐릭터가 없어요' : '아직 캐릭터가 없어요. <b>새 캐릭터</b>로 만들어 보세요'}</div>`);
    // 검색칸은 다시 만들지 않음 — 새로 만들면 한글 조합이 끊겨 'ㅁㅗㅈㅏ' 처럼 낱자로 들어감
    const oldQ = CM.el.querySelector('.sr input[data-r="q"]'), oldList = CM.el.querySelector(':scope > .list');
    if (oldQ && oldList && CM.el.querySelector(':scope > .top')) { if (oldQ.value !== CM.q) oldQ.value = CM.q; oldList.innerHTML = listHtml; }
    else CM.el.innerHTML = `
      <div class="top"></div>
      <label class="sr">${IC.search}<input data-r="q" placeholder="캐릭터 검색…" spellcheck="false" value="${esc(CM.q)}"></label>
      <div class="list">${listHtml}</div>`;
    CM.el.querySelectorAll('textarea').forEach(cmSize);
    cmTop();
    const newPick = CM.el.querySelector('.pick');
    if (newPick && py) newPick.scrollTop = py;
    if (sc && sc.scrollTop !== y) sc.scrollTop = y; // (한 박자 뒤에 또 맞추면 그 사이 사용자가 스크롤한 걸 되돌려 버림)
    if (keepFocus === 'q') { const i = CM.el.querySelector('[data-r="q"]'); i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); }
  }
  function cmSize(t) { t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight + 2, parseInt(t.style.minHeight, 10) || 72) + 'px'; }
  const cmChar = (el) => { const ch = el.closest('.ch'); return ch && cmLib().chars.find((c) => c.id === ch.dataset.id); };
  async function cmClick(e) {
    const ckB = e.target.closest('[data-ck]');
    if (ckB) {
      const m = CK.byId.get(ckB.dataset.ck), ch = ckB.closest('.ch');
      const c = cmChar(ckB);
      const pe = ch && (ch.querySelector(`.pe[data-f="${CM.lastF || 'src'}"]`) || ch.querySelector('.pe[data-f="src"]'));
      if (m && pe) {
        if (m.label) cmLib().chips[m.label] = ckNodeHtml(m);
        peInsert(pe, peChip(m.label), true);
        if (c && cmLib().active.includes(c.id)) cmFlushDirty();
      }
      return;
    }
    const catB = e.target.closest('[data-cat]');
    if (catB) { CK.open[catB.dataset.cat] = !CK.open[catB.dataset.cat]; const p = catB.closest('.pick'); if (p) p.innerHTML = ckTreeHtml(); return; }
    const acB = e.target.closest('[data-ac]');
    if (acB) { cmAcPick(acB.dataset.ac); return; }
    const gB = e.target.closest('[data-g]');
    if (gB) {
      const c = cmChar(gB);
      if (!c || c.gender === gB.dataset.g) return;
      c.gender = gB.dataset.g;
      clSave(); cmRender();
      if (cmLib().active.includes(c.id)) cmSync();
      return;
    }
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a, L = cmLib(), c = cmChar(b);
    if (a === 'colf' || a === 'colc') {
      e.stopPropagation();
      if (a === 'colc' && c) cmColorPick(b, c.color || '', (col) => { c.color = col || undefined; c.t = Date.now(); clSave(); cmRender(); });
      else if (a === 'colf') {
        const fid = b.closest('[data-fid]') ? b.closest('[data-fid]').dataset.fid : '';
        const f = L.folders.find((x) => x.id === fid);
        cmColorPick(b, (f ? f.color : L.unColor) || '', (col) => { if (f) f.color = col || undefined; else L.unColor = col || undefined; clSave(); cmRender(); });
      }
      return;
    }
    if (a === 'fup' || a === 'fdown') {
      e.stopPropagation();
      const fid = b.closest('[data-fid]') ? b.closest('[data-fid]').dataset.fid : '';
      const i = L.folders.findIndex((x) => x.id === fid), j = i + (a === 'fup' ? -1 : 1);
      if (i < 0 || j < 0 || j >= L.folders.length) return;
      [L.folders[i], L.folders[j]] = [L.folders[j], L.folders[i]];
      clSave(); cmRender();
      return;
    }
    if (a === 'sets') { CM.setsOpen = !CM.setsOpen; cmTop(); cmRender(); return; }
    if (a === 'setsave') {
      if (!L.active.length) { toast("눈 버튼으로 생성에 넣을 캐릭터를 먼저 골라 주세요", 'info'); return; }
      const nm = await uiPrompt('세트 이름', L.active.map((id) => (L.chars.find((x) => x.id === id) || {}).name).filter(Boolean).join(' + ').slice(0, 40));
      if (nm == null || !nm.trim()) return;
      L.sets = L.sets || [];
      L.sets.push({ id: clId(), name: nm.trim(), ids: [...L.active], t: Date.now() });
      clSave(); cmRender(); toast(`'${nm.trim()}' 세트를 저장했어요`, 'ok', 1400);
      return;
    }
    const setEl = b.closest('[data-set]');
    const st = setEl && (L.sets || []).find((x) => x.id === setEl.dataset.set);
    if (a === 'setren' && st) { e.stopPropagation(); const nm = await uiPrompt('세트 이름', st.name); if (nm && nm.trim()) { st.name = nm.trim(); clSave(); cmRender(); } return; }
    if (a === 'setdel' && st) { e.stopPropagation(); if (await uiConfirm(`'${st.name}' 세트를 지울까요?\n(캐릭터는 그대로 남아요)`)) { L.sets = L.sets.filter((x) => x !== st); clSave(); cmRender(); } return; }
    if (a === 'setuse' && st) {
      const ids = st.ids.filter((id) => L.chars.some((x) => x.id === id)).slice(0, MAX_CHARS);
      if (!ids.length) { toast('이 세트의 캐릭터가 모두 지워졌어요', 'err'); return; }
      if (!await cmAlienOk()) return;
      cmSetAlien(null);
      L.active = ids;
      clSave(); cmRender(); cmTop(); cmSync();
      toast(`'${st.name}' 세트로 바꿨어요`, 'ok', 1400);
      return;
    }
    if (a === 'tidy' && c) { const f = b.dataset.tf; tidyPe(() => CM.el.querySelector(`.ch.open[data-id="${c.id}"] .pe[data-f="${f}"]`), `${c.name || '캐릭터'}${f === 'ucSrc' ? ' 네거티브' : ''}`); return; }
    if (a === 'ckpick' && c) {
      CM.pick = CM.pick === c.id ? '' : c.id;
      ckAsk(true);
      const p = b.closest('.ed');
      const box = p && p.querySelector('.pick');
      if (box) box.remove();
      if (CM.pick) {
        const d = document.createElement('div');
        d.className = 'pick';
        d.innerHTML = ckTreeHtml();
        const ta = p && p.querySelector('.ta');
        if (ta) ta.after(d);
      }
      b.textContent = CM.pick ? '청크 닫기' : '＋ 청크';
      b.classList.toggle('on', !!CM.pick);
      return;
    }
    if (a === 'pos' || a === 'posedit') {
      const p = cmPos();
      if (!p) return;
      const t = a === 'posedit' ? p.ed : p.custom ? p.ai : p.cu;
      if (t) t.click();
      setTimeout(cmTop, 60); setTimeout(cmTop, 250);
      return;
    }
    if ((a === 'up' || a === 'down') && c) {
      const i = L.active.indexOf(c.id), j = a === 'up' ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= L.active.length) return;
      [L.active[i], L.active[j]] = [L.active[j], L.active[i]];
      clSave(); cmRender(); cmSync();
      return;
    }
    if (a === 'alienadd') { cmAlienAdd(); return; }
    if (a === 'aliendrop') { if (await cmAlienOk()) { cmSetAlien(null); cmSync(); } return; }
    if (a === 'eye' && c) {
      e.stopPropagation();
      const lit = !CM.alien || CM.alienOn.has(c.id);
      if (!await cmAlienOk()) return;
      cmSetAlien(null);
      const i = L.active.indexOf(c.id);
      if (i >= 0) { if (lit) L.active.splice(i, 1); } // 꺼진 것처럼 보이던 캐릭터는 켜기
      else { if (L.active.length >= MAX_CHARS) { toast(`NovelAI 는 캐릭터를 ${MAX_CHARS}명까지 넣을 수 있어요`, 'info'); return; } L.active.push(c.id); }
      clSave(); cmRender(); cmSync();
    } else if (a === 'edit' && c) {
      if (e.target.closest('.eye, .hdl')) return;
      cmFlushDirty();
      const key = c.id + ':' + b.closest('.ch').dataset.where;
      const opening = CM.edit !== key;
      CM.edit = opening ? key : '';
      CM.justEdit = opening ? c.id : '';
      CM.lastF = 'src';
      cmRender();
      CM.justEdit = '';
      const ta = CM.edit && CM.el.querySelector(`.ch.open .pe[data-f="src"]`);
      if (ta) {
        ta.focus({ preventScroll: true });
        // 접었다 펼쳐도 커서가 맨 앞으로 가지 않게: 마지막 자리(없으면 맨 끝)로
        const k = peUndoKey(ta), pos = PE_CARET.get(k), len = peSrc(ta).length;
        if (pos) peSetOffsets(ta, Math.min(pos[0], len), Math.min(pos[1], len)); else peSetOffsets(ta, len, len);
      }
    } else if (a === 'new') {
      if (!await cmAlienOk()) return;
      cmSetAlien(null);
      cmFlushDirty();
      const nc = { id: clId(), folder: CM.cur || '', name: `캐릭터 ${L.chars.length + 1}`, gender: 'Other', src: '', ucSrc: '', t: Date.now() };
      L.chars.push(nc);
      // 새 캐릭터는 바로 NovelAI 캐릭터 칸에도 더함 (자리가 남아 있으면)
      const addNative = L.active.length < MAX_CHARS;
      if (addNative) L.active.push(nc.id);
      else toast(`NovelAI 는 캐릭터를 ${MAX_CHARS}명까지 넣을 수 있어요 — 목록에만 만들었어요`, 'info');
      CM.open[nc.folder] = true;
      CM.edit = nc.id + ':f';
      CM.justEdit = nc.id;
      CM.lastF = 'src';
      clSave(); cmRender();
      CM.justEdit = '';
      const nm = CM.el.querySelector('.ch.open input.nm');
      if (nm) { nm.closest('.ch').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); nm.focus({ preventScroll: true }); nm.select(); }
      if (addNative) cmSync();
    } else if (a === 'newf') {
      const n = await uiPrompt('새 폴더 이름');
      if (!n || !n.trim()) return;
      const f = { id: clId(), name: n.trim() };
      L.folders.push(f); CM.open[f.id] = true; CM.cur = f.id;
      clSave(); cmRender();
    } else if (a === 'fold') {
      const fd = b.closest('.fd'), fid = fd.dataset.fid;
      if (e.target.closest('.fa')) return;
      const nextOpen = !(CM.open[fid] != null ? CM.open[fid] : true);
      CM.open[fid] = nextOpen;
      CM.justFold = nextOpen ? fid : '';
      CM.cur = fid;
      cmRender();
      CM.justFold = '';
    } else if (a === 'renf') {
      e.stopPropagation();
      const f = L.folders.find((x) => x.id === b.closest('.fd').dataset.fid);
      const n = f && await uiPrompt('폴더 이름', f.name);
      if (!n || !n.trim()) return;
      f.name = n.trim(); clSave(); cmRender();
    } else if (a === 'delf') {
      e.stopPropagation();
      const f = L.folders.find((x) => x.id === b.closest('.fd').dataset.fid);
      if (!f) return;
      const n = L.chars.filter((x) => x.folder === f.id).length;
      if (!await uiConfirm(`'${f.name}' 폴더를 지울까요?${n ? ` 안의 캐릭터 ${n}개는 미분류로 옮겨져요.` : ''}`)) return;
      L.chars.forEach((x) => { if (x.folder === f.id) x.folder = ''; });
      L.folders = L.folders.filter((x) => x.id !== f.id);
      clSave(); cmRender();
    } else if (a === 'dups') {
      e.stopPropagation();
      const list = cmFindDups(L);
      if (!list.length) { cmRender(); return; }
      const tg = (t) => cmLoose(t).split(',').filter(Boolean);
      const cut = (arr) => arr.slice(0, 3).join(', ').slice(0, 60) + (arr.length > 3 ? ` 외 ${arr.length - 3}개` : '');
      const line = ({ x, y }) => {
        const p = tg(x.src), q = tg(y.src), only = p.filter((t) => !q.includes(t)), miss = q.filter((t) => !p.includes(t));
        return `· ${x.name} — ${only.length ? `지울 쪽에만: ${cut(only)}` : miss.length ? `남는 쪽에만: ${cut(miss)}` : cmLoose(x.ucSrc) === cmLoose(cmSrc(y).ucSrc) ? '내용이 같아요' : '네거티브만 달라요'}`;
      };
      if (!await uiConfirm(`미분류에 복제된 캐릭터 ${list.length}개를 지울까요?\n원래 캐릭터는 남고, 되돌릴 수는 없어요.\n\n${list.slice(0, 8).map(line).join('\n')}${list.length > 8 ? `\n외 ${list.length - 8}개` : ''}`)) return;
      const act = L.active.join();
      cmDropDups(L, list.filter((d) => L.chars.includes(d.x) && L.chars.includes(d.y)));
      clSave(); cmRender();
      if (L.active.join() !== act) cmSync();
      toast(`복제된 캐릭터 ${list.length}개를 지웠어요`, 'ok', 1800);
    } else if (a === 'dup' && c) {
      const d = Object.assign({}, cmSrc(c), { id: clId(), name: c.name + ' 복사', t: Date.now() });
      delete d.html; delete d.ucHtml; delete d.h; delete d.auto;
      L.chars.push(d); CM.edit = d.id + ':f';
      clSave(); cmRender();
    } else if (a === 'delc' && c) {
      if (!await uiConfirm(`'${c.name}'를 목록에서 지울까요?${L.active.includes(c.id) ? ' NovelAI 캐릭터 칸에서도 빠져요.' : ''}`)) return;
      const was = L.active.includes(c.id);
      L.chars = L.chars.filter((x) => x.id !== c.id);
      L.active = L.active.filter((x) => x !== c.id);
      clSave(); cmRender();
      if (was) cmSync();
    }
  }
  function cmInput(e) {
    const t = e.target;
    if (t.dataset.r === 'q') { CM.q = t.value; cmRender(); return; }
    const c = cmChar(t);
    if (!c) return;
    const f = t.dataset.f;
    if (f === 'name') { c.name = t.value; const b = t.closest('.ch').querySelector('.cn b'); if (b) b.textContent = t.value; }
    else if (f === 'src' || f === 'ucSrc') {
      c[f] = peSrc(t); delete c.html; delete c.ucHtml;
      if (f === 'src') { const sm = t.closest('.ch').querySelector('.cn small'); if (sm) sm.textContent = srcPlain(c.src).replace(/\s+/g, ' ').slice(0, 90); }
      cmAc(t);
    }
    c.t = Date.now();
    CM.dirty.add(c.id);
    cmSaveSoon();
    if (cmLib().active.includes(c.id)) cmSyncSoon(280);
  }
  function cmChange(e) {
    const t = e.target;
    if (t.dataset.f !== 'folder') return;
    const c = cmChar(t);
    if (c) { c.folder = t.value; CM.open[c.folder] = true; clSave(); cmRender(); }
  }
  // 칸을 벗어나면 NovelAI 칸에 반영 (생성 버튼을 누르면 먼저 여기로 와서 반영된 뒤 생성됨)
  function cmBlur(e) {
    if (CM.writing) return;
    const t = e.target;
    if (t.classList && t.classList.contains('pe')) setTimeout(() => cmAcClose(), 150);
    const c = cmChar(t);
    if (!c || !CM.dirty.has(c.id)) return;
    clearTimeout(CM.syncT);
    CM.dirty.delete(c.id);
    clSave();
    const i = cmLib().active.indexOf(c.id);
    if (i < 0) return;
    if (CM.alien) { cmAlienHint(); return; }
    if (t.dataset.f === 'name') { const card = cardsOf(clBox() || document.createElement('div'))[i]; if (card) clSetName(card, c.name); return; }
    const next = e.relatedTarget;
    CM.chain = CM.chain.then(async () => {
      const box = clBox();
      if (box && cardsOf(box).length === Math.min(cmLib().active.length, MAX_CHARS)) {
        await cmWriteSlot(i, c);
        if (next && CM.sr.contains(next)) next.focus({ preventScroll: true });
      } else await cmSyncNow();
    }).catch((err) => { console.warn('[NAI Folio] blur sync', err); });
  }
  // ----- 칩 편집칸 (NovelAI 청크처럼 색 칩으로 보임) -----
  function macroOf(label) { const m = CK.byLabel.get(label); if (m) return m; const h = cmLib().chips[label]; if (!h) return null; const d = document.createElement('div'); d.innerHTML = h; const s = d.firstElementChild; return s ? { id: s.getAttribute('data-macro-id') || '', label, expansion: s.getAttribute('data-macro-expansion') || '', color: s.getAttribute('data-macro-color') || '#888888' } : null; }
  const peChip = (label) => { const m = macroOf(label); return `<span class="chip" contenteditable="false" data-l="${esc(label)}" style="--c:${esc((m && m.color) || '#888888')}" title="눌러서 내용 보기 · 두 번 눌러 풀기">${esc(label)}</span>`; };
  function peHtml(src) {
    const s = String(src || '');
    const html = s.split(/(⟦[^⟦⟧]+⟧)/).map((seg) => {
      const m = seg.match(/^⟦([^⟦⟧]+)⟧$/);
      // 칩 뒤에 보이지 않는 글자(\u200b)를 둠 → 칩 바로 뒤에 커서가 설 자리가 생겨, 치는 글자가 칩 앞으로 들어가지 않음
      return m ? peChip(m[1]) + '\u200b' : esc(seg).replace(/\n/g, '<br>');
    }).join('');
    return s.endsWith('\n') ? html + '<br>' : html;
  }
  function peSrc(el) {
    let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) s += c.data;
        else if (c.nodeType === 1) {
          if (c.classList.contains('chip')) s += '⟦' + c.dataset.l + '⟧';
          else if (c.tagName === 'BR') s += '\n';
          else { if ((c.tagName === 'DIV' || c.tagName === 'P') && s && !s.endsWith('\n')) s += '\n'; walk(c); }
        }
      }
    };
    walk(el);
    return s.replace(/​/g, '').replace(/\n$/, '');
  }
  const peSel = (n) => { const r = n && n.getRootNode ? n.getRootNode() : CM.sr; return r && r.getSelection ? r.getSelection() : window.getSelection(); };
  // ----- NovelAI 가중치 강조 (Ctrl+↑/↓, {/[, 실시간 색상 하이라이트) -----
  const peRawToClean = (str, off) => str.slice(0, Math.max(0, Math.min(off, str.length))).replace(/\u200b/g, '').length;
  function peCleanToRaw(str, cleanOff) {
    let c = 0;
    for (let i = 0; i < str.length; i++) {
      if (c >= cleanOff) return i;
      if (str.charCodeAt(i) !== 0x200b) c++;
    }
    return str.length;
  }
  function peWalkTokens(pe) {
    const segs = [];
    let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) {
          const clean = c.data.replace(/\u200b/g, '');
          const start = s.length;
          s += clean;
          segs.push({ kind: 'text', node: c, start, end: s.length });
        } else if (c.nodeType === 1) {
          if (c.classList.contains('chip')) {
            const tok = '⟦' + c.dataset.l + '⟧';
            const start = s.length;
            s += tok;
            segs.push({ kind: 'chip', node: c, start, end: s.length });
          } else if (c.tagName === 'BR') {
            const start = s.length;
            s += '\n';
            segs.push({ kind: 'br', node: c, start, end: s.length });
          } else {
            if ((c.tagName === 'DIV' || c.tagName === 'P') && s && !s.endsWith('\n')) s += '\n';
            walk(c);
          }
        }
      }
    };
    walk(pe);
    const src = s.replace(/\n$/, '');
    return { src, segs };
  }
  function pePointToOffset(pe, targetNode, targetOffset, map) {
    const { src, segs } = map || peWalkTokens(pe);
    if (!targetNode || !pe.contains(targetNode)) return src.length;
    const chip = (targetNode.nodeType === 1 ? targetNode : targetNode.parentElement)?.closest('.chip');
    if (chip && pe.contains(chip)) {
      const sg = segs.find((x) => x.node === chip);
      if (sg) return targetOffset === 0 ? sg.start : sg.end;
    }
    if (targetNode.nodeType === 3) {
      const sg = segs.find((x) => x.node === targetNode);
      if (sg) return Math.min(src.length, sg.start + peRawToClean(targetNode.data, targetOffset));
    }
    if (targetNode.nodeType === 1) {
      const kids = targetNode.childNodes;
      if (targetOffset >= kids.length) {
        let lastEnd = 0;
        for (const sg of segs) if (targetNode.contains(sg.node)) lastEnd = sg.end;
        return Math.min(src.length, lastEnd);
      }
      const ref = kids[targetOffset];
      for (const sg of segs) {
        if (sg.node === ref || (ref.nodeType === 1 && ref.contains(sg.node))) return Math.min(src.length, sg.start);
        if (ref.compareDocumentPosition(sg.node) & Node.DOCUMENT_POSITION_FOLLOWING) return Math.min(src.length, sg.start);
      }
    }
    return src.length;
  }
  function peGetOffsets(pe) {
    const map = peWalkTokens(pe);
    const sel = peSel(pe);
    if (!sel || !sel.rangeCount || !pe.contains(sel.anchorNode)) return [map.src.length, map.src.length, map];
    const r = sel.getRangeAt(0);
    const a = pePointToOffset(pe, r.startContainer, r.startOffset, map);
    const b = r.collapsed ? a : pePointToOffset(pe, r.endContainer, r.endOffset, map);
    return [Math.min(a, b), Math.max(a, b), map];
  }
  function peOffsetToPoint(pe, off, map) {
    const { segs } = map || peWalkTokens(pe);
    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      if (off >= sg.start && off <= sg.end) {
        // 칩 바로 뒤 자리면 칩 경계 대신 뒤따르는 글자 칸 안(보이지 않는 글자 뒤)에 커서를 둠 → 되돌리기 뒤 커서가 칩 앞으로 가지 않게
        if (sg.kind === 'chip' && off === sg.end && off > sg.start) { const nx = segs[i + 1]; if (nx && nx.kind === 'text' && nx.start === off) continue; }
        if (sg.kind === 'text') {
          let raw = peCleanToRaw(sg.node.data, off - sg.start);
          if (off === sg.start) while (raw < sg.node.data.length && sg.node.data.charCodeAt(raw) === 0x200b) raw++;
          return { node: sg.node, offset: raw };
        }
        const p = sg.node.parentNode;
        if (p) {
          const idx = [...p.childNodes].indexOf(sg.node);
          return { node: p, offset: off <= sg.start ? idx : idx + 1 };
        }
      }
    }
    return { node: pe, offset: pe.childNodes.length };
  }
  function peSetOffsets(pe, a, b) {
    const map = peWalkTokens(pe);
    const ca = Math.max(0, Math.min(a, map.src.length));
    const cb = Math.max(ca, Math.min(b, map.src.length));
    const p1 = peOffsetToPoint(pe, ca, map);
    const p2 = peOffsetToPoint(pe, cb, map);
    const r = document.createRange();
    try {
      r.setStart(p1.node, p1.offset);
      r.setEnd(p2.node, p2.offset);
      const sel = peSel(pe);
      if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    } catch (e) { /* noop */ }
  }
  /* ---------- 편집칸(.pe) 되돌리기 · 다시 하기 ----------
   * 칩 넣기 · 강조 · 청크 풀기처럼 코드로 내용을 바꾸면 브라우저 기본 Ctrl+Z 기록이 끊김
   * → 칸마다 내용(src)과 커서 위치를 직접 기록해 Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z / 우클릭 메뉴 실행 취소를 처리 */
  // 기록은 칸(요소)이 아니라 '어느 캐릭터의 어느 칸'에 붙임 → 목록이 다시 그려져도(다른 캐릭터를 고친 뒤 돌아와도) 그대로 이어짐
  const PE_UNDO = new WeakMap(), PE_UNDO_K = new Map();
  const PE_CARET = new Map(); // 칸마다 마지막 커서 자리 (접었다 펼칠 때 되살림)
  const PE_UNDO_MAX = 200;
  function peUndoKey(pe) {
    const ch = pe.closest('[data-id]');
    if (ch && pe.dataset.f) return 'c:' + ch.dataset.id + ':' + pe.dataset.f;
    if (pe.dataset.bp != null) { const h = pe.getRootNode && pe.getRootNode().host; return 'bp:' + ((h && h.id) || '') + ':' + pe.dataset.bp; }
    return '';
  }
  function peUndoState(pe, ext) {
    const k = peUndoKey(pe);
    let st = k ? PE_UNDO_K.get(k) : PE_UNDO.get(pe);
    if (!st) {
      const [a, b, map] = peGetOffsets(pe);
      st = { stack: [{ src: map.src, a, b }], idx: 0, t: 0, busy: false, timer: 0 };
      if (k) PE_UNDO_K.set(k, st); else PE_UNDO.set(pe, st);
    } else if (ext && !st.busy) {
      // 다른 곳(다시 그리기 · NovelAI 쪽 변경)에서 바뀐 내용이면 한 칸으로 남겨 둠 → 그 전으로도 되돌릴 수 있게
      const cur = st.stack[st.idx], now = peSrc(pe);
      if (cur && cur.src !== now) { st.stack.length = st.idx + 1; st.stack.push({ src: now, a: now.length, b: now.length }); st.idx++; st.t = 0; }
    }
    return st;
  }
  function peUndoRecord(pe, force) {
    const st = peUndoState(pe);
    if (st.busy) return;
    const [a, b, map] = peGetOffsets(pe);
    const cur = st.stack[st.idx];
    if (cur && cur.src === map.src) { cur.a = a; cur.b = b; return; }
    const now = Date.now();
    // 글자를 이어서 치는 중(0.7초 안, 한 칸 차이)이면 한 덩어리로 묶음
    const typing = !force && st.idx > 0 && st.idx === st.stack.length - 1 && now - st.t < 700 && Math.abs(map.src.length - cur.src.length) <= 2 && !/[\s,]$/.test(map.src.slice(0, a));
    st.stack.length = st.idx + 1;
    if (typing) st.stack[st.idx] = { src: map.src, a, b };
    else { st.stack.push({ src: map.src, a, b }); st.idx++; }
    if (st.stack.length > PE_UNDO_MAX) { st.stack.shift(); st.idx--; }
    st.t = now;
  }
  function peUndoGo(pe, dir) {
    const st = peUndoState(pe);
    clearTimeout(st.timer);
    peUndoRecord(pe, true); // 아직 기록 안 된 마지막 변경부터 저장
    const ni = st.idx + dir;
    if (ni < 0 || ni >= st.stack.length) return false;
    st.idx = ni;
    const snap = st.stack[ni];
    st.busy = true;
    pe.innerHTML = peHtml(snap.src);
    pe.focus({ preventScroll: true });
    peSetOffsets(pe, snap.a, snap.b);
    pe.dispatchEvent(new Event('input', { bubbles: true }));
    setTimeout(() => { st.busy = false; st.t = 0; }, 0);
    return true;
  }
  function peUndoBind(root) {
    const peOf = (e) => { const t = e.target; const n = t && (t.nodeType === 1 ? t : t.parentElement); return n && n.closest ? n.closest('.pe') : null; };
    root.addEventListener('focusin', (e) => { const pe = peOf(e); if (pe) peUndoState(pe, true); });
    root.addEventListener('focusout', (e) => { const pe = peOf(e); if (!pe) return; const k = peUndoKey(pe); if (!k) return; try { const [a, b] = peGetOffsets(pe); PE_CARET.set(k, [a, b]); } catch (er) { /* noop */ } });
    root.addEventListener('keydown', (e) => {
      const pe = peOf(e);
      if (!pe || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const undo = (k === 'z' || e.code === 'KeyZ') && !e.shiftKey;
      const redo = ((k === 'z' || e.code === 'KeyZ') && e.shiftKey) || ((k === 'y' || e.code === 'KeyY') && !e.shiftKey);
      if (!undo && !redo) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      peUndoGo(pe, undo ? -1 : 1);
    }, true);
    root.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      const pe = peOf(e);
      if (!pe) return;
      e.preventDefault();
      peUndoGo(pe, e.inputType === 'historyUndo' ? -1 : 1);
    }, true);
    // 직접 입력 · 붙여넣기 · 칩 넣기 · 강조 등 모든 내용 변화를 기록 (되돌리기 중 바뀐 건 빼고)
    new MutationObserver((muts) => {
      const pes = new Set();
      for (const m of muts) { const n = m.target.nodeType === 1 ? m.target : m.target.parentElement; const pe = n && n.closest && n.closest('.pe'); if (pe) pes.add(pe); }
      pes.forEach((pe) => {
        const k = peUndoKey(pe);
        const st = k ? PE_UNDO_K.get(k) : PE_UNDO.get(pe);
        if (!st || st.busy) return;
        clearTimeout(st.timer);
        st.timer = setTimeout(() => peUndoRecord(pe), 0);
      });
    }).observe(root, { subtree: true, childList: true, characterData: true });
  }
  function peBalancedWrap(seg, openCh, closeCh) {
    if (seg.length < 2 || seg[0] !== openCh || seg[seg.length - 1] !== closeCh) return false;
    let d = 0;
    for (let i = 0; i < seg.length; i++) {
      if (seg[i] === openCh) d++;
      else if (seg[i] === closeCh) {
        d--;
        if (d === 0 && i < seg.length - 1) return false;
      }
    }
    return d === 0;
  }
  function peApplySrcEdit(pe, newSrc, selA, selB) {
    pe.innerHTML = peHtml(newSrc);
    pe.focus({ preventScroll: true });
    peSetOffsets(pe, selA, selB);
    pe.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function peWrapSelection(pe, openCh, closeCh) {
    const [s0, e0, map] = peGetOffsets(pe);
    if (e0 <= s0) return;
    const src = map.src;
    let s = s0, e = e0;
    while (s < e && /\s/.test(src[s])) s++;
    while (e > s && /\s/.test(src[e - 1])) e--;
    if (e <= s) return;
    const rep = openCh + src.slice(s, e) + closeCh;
    peApplySrcEdit(pe, src.slice(0, s) + rep + src.slice(e), s, s + rep.length);
  }
  function peAdjustWeight(pe, dir, bigStep) {
    const [s0, e0, map] = peGetOffsets(pe);
    const src = map.src;
    if (!src.trim()) return;
    let s = s0, e = e0;
    const numRe = /(-?\d+(?:\.\d+)?)::([\s\S]*?)::/g;
    if (s === e) {
      let hit = null, m;
      while ((m = numRe.exec(src))) {
        if (s >= m.index && s <= m.index + m[0].length) { hit = [m.index, m.index + m[0].length]; break; }
      }
      if (hit) { [s, e] = hit; }
      else {
        let l = s, r = s;
        while (l > 0 && !/[,\n|]/.test(src[l - 1])) l--;
        while (r < src.length && !/[,\n|]/.test(src[r])) r++;
        while (l < r && /\s/.test(src[l])) l++;
        while (r > l && /\s/.test(src[r - 1])) r--;
        s = l; e = r;
      }
    } else {
      while (s < e && /\s/.test(src[s])) s++;
      while (e > s && /\s/.test(src[e - 1])) e--;
      const pre = src.slice(0, s), post = src.slice(e);
      const pm = pre.match(/(-?\d+(?:\.\d+)?)::$/);
      if (pm && post.startsWith('::')) { s -= pm[0].length; e += 2; }
      else if (pre.endsWith('{') && post.startsWith('}')) {
        while (s > 0 && e < src.length && src[s - 1] === '{' && src[e] === '}') { s--; e++; }
      } else if (pre.endsWith('[') && post.startsWith(']')) {
        while (s > 0 && e < src.length && src[s - 1] === '[' && src[e] === ']') { s--; e++; }
      }
    }
    if (e <= s) return;
    const seg = src.slice(s, e);
    const step = bigStep ? 0.1 : 0.05;
    let rep = seg;
    const nm = seg.match(/^(-?\d+(?:\.\d+)?)::([\s\S]*)::$/);
    if (nm) {
      const cur = parseFloat(nm[1]);
      let next = Math.round((cur + dir * step) * 100) / 100;
      if (Object.is(next, -0)) next = 0;
      rep = Math.abs(next - 1) < 0.001 ? nm[2] : `${next}::${nm[2]}::`;
    } else if (peBalancedWrap(seg, '{', '}')) {
      rep = dir > 0 ? `{${seg}}` : seg.slice(1, -1);
    } else if (peBalancedWrap(seg, '[', ']')) {
      rep = dir < 0 ? `[${seg}]` : seg.slice(1, -1);
    } else {
      let next = Math.round((1 + dir * step) * 100) / 100;
      if (Object.is(next, -0)) next = 0;
      rep = `${next}::${seg}::`;
    }
    peApplySrcEdit(pe, src.slice(0, s) + rep + src.slice(e), s, s + rep.length);
  }
  function peWeightKey(e, pe) {
    if (!pe || e.isComposing || e.keyCode === 229) return false;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      peAdjustWeight(pe, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
      return true;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '{' || e.key === '[')) {
      const [s, en] = peGetOffsets(pe);
      if (en > s) {
        e.preventDefault();
        e.stopPropagation();
        peWrapSelection(pe, e.key, e.key === '{' ? '}' : ']');
        return true;
      }
    }
    return false;
  }
  // ----- NovelAI 기본 ProseMirror 가중치 강조 스타일을 2칸 편집칸에 그대로 미러링 -----
  function pmSpanCss(el, parentCs) {
    const cs = getComputedStyle(el);
    const parts = [];
    let hasBg = false, hasBorder = false;
    if (cs.color && cs.color !== parentCs.color) parts.push('color:' + cs.color);
    if (cs.backgroundColor && cs.backgroundColor !== 'transparent' && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      parts.push('background-color:' + cs.backgroundColor);
      hasBg = true;
    }
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      parts.push('background-image:' + cs.backgroundImage);
      hasBg = true;
    }
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const cap = side[0].toUpperCase() + side.slice(1);
      const bw = cs['border' + cap + 'Width'];
      const bs = cs['border' + cap + 'Style'];
      const bc = cs['border' + cap + 'Color'];
      if (bw && parseFloat(bw) > 0 && bs && bs !== 'none') {
        parts.push(`border-${side}:${bw} ${bs} ${bc}`);
        hasBorder = true;
      }
    }
    if ((hasBg || hasBorder) && cs.borderRadius && cs.borderRadius !== '0px') parts.push('border-radius:' + cs.borderRadius);
    if (cs.boxShadow && cs.boxShadow !== 'none') parts.push('box-shadow:' + cs.boxShadow);
    if (cs.textDecorationLine && cs.textDecorationLine !== 'none' && cs.textDecorationLine !== parentCs.textDecorationLine) {
      parts.push('text-decoration:' + cs.textDecoration);
    }
    if (cs.fontWeight && cs.fontWeight !== parentCs.fontWeight) parts.push('font-weight:' + cs.fontWeight);
    if (cs.fontStyle && cs.fontStyle !== parentCs.fontStyle) parts.push('font-style:' + cs.fontStyle);
    if (cs.opacity && parseFloat(cs.opacity) < 0.995) parts.push('opacity:' + cs.opacity);
    if (cs.textShadow && cs.textShadow !== 'none' && cs.textShadow !== parentCs.textShadow) parts.push('text-shadow:' + cs.textShadow);
    if (parseFloat(cs.paddingTop) > 0 || parseFloat(cs.paddingRight) > 0 || parseFloat(cs.paddingBottom) > 0 || parseFloat(cs.paddingLeft) > 0) parts.push('padding:' + cs.padding);
    return { css: parts.join(';'), cs };
  }
  function pmExtractUnits(pm) {
    const units = [];
    let src = '';
    if (!pm) return { src, units };
    const baseCs = getComputedStyle(pm);
    const walk = (node, parentCs, styles) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const txt = c.textContent.replace(/\u200b/g, '');
          for (let i = 0; i < txt.length; i++) {
            const start = src.length;
            src += txt[i];
            units.push({ kind: 'ch', ch: txt[i], start, end: start + 1, styles });
          }
        } else if (c.nodeType === 1) {
          if (c.classList.contains('ProseMirror-widget')) continue;
          if (c.classList.contains('macro-node')) {
            const lab = c.getAttribute('data-macro-label') || c.textContent.trim();
            if (lab) {
              const tok = '⟦' + lab + '⟧';
              const start = src.length;
              src += tok;
              units.push({ kind: 'chip', label: lab, start, end: start + tok.length, styles });
            }
          } else if (c.tagName === 'BR' || c.tagName === 'IMG') {
            /* ProseMirror 꼬리표 */
          } else {
            const info = pmSpanCss(c, parentCs);
            const nextStyles = info.css ? [...styles, info.css] : styles;
            walk(c, info.cs, nextStyles);
          }
        }
      }
    };
    const ps = pm.querySelectorAll(':scope > p');
    const lines = ps.length ? [...ps] : [pm];
    lines.forEach((ln, idx) => {
      if (idx > 0) {
        const start = src.length;
        src += '\n';
        units.push({ kind: 'br', start, end: start + 1, styles: [] });
      }
      const pCs = ln === pm ? baseCs : getComputedStyle(ln);
      walk(ln, pCs, []);
    });
    return { src, units };
  }
  function pmWrapStyles(inner, styles) {
    let out = inner;
    for (let i = styles.length - 1; i >= 0; i--) out = `<span class="nwh" style="${esc(styles[i])}">${out}</span>`;
    return out;
  }
  function pmSliceUnitsToHtml(units, start, end) {
    let out = '', runTxt = '', runStyles = null, runKey = '';
    const flushRun = () => {
      if (!runTxt) return;
      out += runStyles && runStyles.length ? pmWrapStyles(esc(runTxt), runStyles) : esc(runTxt);
      runTxt = ''; runStyles = null; runKey = '';
    };
    for (const u of units) {
      if (u.end <= start || u.start >= end) continue;
      if (u.kind === 'ch') {
        const key = u.styles.join('\u0002');
        if (runTxt && key === runKey) runTxt += u.ch;
        else { flushRun(); runTxt = u.ch; runStyles = u.styles; runKey = key; }
      } else {
        flushRun();
        if (u.kind === 'br') out += '<br>';
        else if (u.kind === 'chip') out += (u.styles.length ? pmWrapStyles(peChip(u.label), u.styles) : peChip(u.label)) + '\u200b';
      }
    }
    flushRun();
    return out;
  }
  let peHlTmp = null;
  function peNativeSig(rootEl) {
    const nodes = rootEl.querySelectorAll('span.nwh');
    if (!nodes.length) return '';
    let sig = '';
    for (const n of nodes) sig += (n.getAttribute('style') || '') + ':' + peSrc(n) + '\u0001';
    return sig;
  }
  function peApplyDecorated(pe, origSrc, html) {
    if (!pe || !pe.isConnected || pe._comp) return;
    if (peSrc(pe) !== origSrc) return;
    const want = origSrc.endsWith('\n') ? html + '<br>' : html;
    if (!peHlTmp) peHlTmp = document.createElement('div');
    peHlTmp.innerHTML = want;
    if (peNativeSig(pe) === peNativeSig(peHlTmp)) return;
    const rn = pe.getRootNode && pe.getRootNode();
    const focused = rn && rn.activeElement === pe;
    const pos = focused ? peGetOffsets(pe) : null;
    pe.innerHTML = want;
    if (focused && pos) peSetOffsets(pe, pos[0], pos[1]);
  }
  function bpMirrorNativeWeights(st) {
    if (!st || !st.host || !st.host.isConnected || st.dirty) return;
    const pm = bpPmOf(st.cfg.k);
    if (!pm) return;
    // NovelAI 칸 · 2칸 내용이 그대로면 무거운 강조 분석을 건너뜀
    const sig = pm.innerHTML.length + ':' + pm.innerHTML + '|' + st.p1 + '\u0001' + st.p2;
    if (st._mirSig === sig && st.pe && st.pe.every((p) => !p || p.isConnected)) return;
    st._mirSig = sig;
    const { src: pmSrc, units } = pmExtractUnits(pm);
    const combined = bpJoin(st.p1, st.p2);
    if (pmSrc !== combined) return;
    const buildPaneHtml = (orig, sliceStart, sliceEnd) => {
      const core = orig.trim();
      if (!core) return esc(orig).replace(/\n/g, '<br>');
      const lead = (orig.match(/^\s*/) || [''])[0];
      const trail = (orig.match(/\s*$/) || [''])[0];
      return esc(lead).replace(/\n/g, '<br>') + pmSliceUnitsToHtml(units, sliceStart, sliceEnd) + esc(trail).replace(/\n/g, '<br>');
    };
    const p1Core = st.p1.trim();
    const p2Core = st.p2.trim();
    if (st.pe[0] && (!p1Core || pmSrc.startsWith(p1Core))) {
      peApplyDecorated(st.pe[0], st.p1, buildPaneHtml(st.p1, 0, p1Core.length));
    }
    if (st.pe[1] && (!p2Core || pmSrc.endsWith(p2Core))) {
      const s2 = pmSrc.length - p2Core.length;
      peApplyDecorated(st.pe[1], st.p2, buildPaneHtml(st.p2, s2, pmSrc.length));
    }
  }
  function bpWatchPm(st, pm) {
    if (!pm || pm.__nfWeightObs) return;
    let t = 0;
    const obs = new MutationObserver(() => {
      if (CM.writing || st.dirty || !st.host || !st.host.isConnected) return;
      clearTimeout(t);
      t = setTimeout(() => bpMirrorNativeWeights(st), 40);
    });
    obs.observe(pm, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    pm.__nfWeightObs = obs;
  }
  function peRefreshHighlights() {
    if (typeof BPS !== 'undefined') {
      for (const st of Object.values(BPS)) bpMirrorNativeWeights(st);
    }
  }
  function peClearHighlights() { /* DOM span 기반이므로 별도 정리 불필요 */ }
  // 편집칸 커서 자리에 html 넣기 (Shadow DOM 에서 execCommand 가 칩을 누락하지 않도록 Range 로 직접 삽입)
  function peInsert(pe, html, sep) {
    pe.focus({ preventScroll: true });
    const sel = peSel(pe);
    let r = sel && sel.rangeCount && pe.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    if (!r) { r = document.createRange(); r.selectNodeContents(pe); r.collapse(false); }
    const sc = r.startContainer;
    const chipHost = (sc.nodeType === 1 ? sc : sc.parentElement)?.closest('.chip');
    if (chipHost && pe.contains(chipHost)) { r.setStartAfter(chipHost); r.collapse(true); }
    if (sep) {
      const pre = document.createRange();
      pre.selectNodeContents(pe);
      pre.setEnd(r.startContainer, r.startOffset);
      const t = pre.toString().replace(/\u200b/g, '');
      const hasBefore = !!(t.trim() || pre.cloneContents().querySelector('.chip'));
      if (hasBefore && !/[,\s]$/.test(t)) html = ', ' + html;
    }
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const frag = document.createDocumentFragment();
    let last = null;
    while (tmp.firstChild) { last = tmp.firstChild; frag.appendChild(last); }
    if (last && last.nodeType === 1 && last.classList.contains('chip')) {
      const zw = document.createTextNode('\u200b');
      frag.appendChild(zw);
      last = zw;
    }
    r.deleteContents();
    r.insertNode(frag);
    // 줄바꿈으로 끝나는 글은 맨 뒤에 자리만 잡는 <br> 가 하나 더 붙어 있음 (peHtml)
    // → 뒤에 내용이 있으면 빼고, 없으면 커서를 그 앞에 둠. 예전엔 이어 쓰면 줄바꿈이 두 번 들어갔음
    let atBr = null;
    if (last && last.nodeName === 'BR' && last.previousSibling && last.previousSibling.nodeName === 'BR') {
      let nx = last.nextSibling;
      while (nx && nx.nodeType === 3 && !nx.data) nx = nx.nextSibling;
      if (nx) { const keep = last.previousSibling; last.remove(); last = keep; } else atBr = last;
    }
    if (last) {
      const nr = document.createRange();
      if (atBr) nr.setStartBefore(atBr);
      else if (last.nodeType === 3) nr.setStart(last, last.data.length);
      else nr.setStartAfter(last);
      nr.collapse(true);
      if (sel) { sel.removeAllRanges(); sel.addRange(nr); }
    }
    pe.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // ----- %치환어 자동완성 (칩 편집칸) -----
  const CAC = { pe: null, node: null, start: 0, end: 0, items: [], sel: 0 };
  function cmAc(pe) {
    const sel = peSel(pe), tg = TG();
    if (!sel || !sel.rangeCount) { cmAcClose(); return; }
    const r = sel.getRangeAt(0), node = r.startContainer;
    if (node.nodeType !== 3 || !pe.contains(node)) { cmAcClose(); return; }
    const v = node.data.slice(0, r.startOffset);
    // @ + 이름 → 청크 목록 (NovelAI 프롬프트 칸과 같은 동작). 치환어 기호를 @ 로 바꿔 둔 경우엔 치환어가 먼저
    const cm = tg !== '@' && v.match(/(?:^|[\s,(\[{\u200b])@([^\s,@⟦⟧]*)$/u);
    if (cm) {
      if (!CK.byLabel.size) ckAsk();
      const p = cm[1].toLowerCase();
      // NovelAI 목록처럼 분류 순서대로 (분류 이름은 오른쪽에)
      const seen = new Set(), all = [];
      let tree = [];
      try { tree = CK.list ? ckTree() : []; } catch (e) { tree = []; }
      tree.forEach((c) => c.items.forEach((m) => { if (m && m.label && !seen.has(m.label)) { seen.add(m.label); all.push({ m, cat: c.label || '' }); } }));
      CK.byLabel.forEach((m) => { if (m && m.label && !seen.has(m.label)) { seen.add(m.label); all.push({ m, cat: '' }); } });
      const hit = (x) => !p || x.m.label.toLowerCase().includes(p);
      const list = all.filter(hit);
      if (p) list.sort((a, b) => (a.m.label.toLowerCase().startsWith(p) ? 0 : 1) - (b.m.label.toLowerCase().startsWith(p) ? 0 : 1));
      const rows = list.slice(0, 60);
      const items = rows.map((x) => x.m.label);
      if (!items.length) { cmAcClose(); return; }
      const len = cm[1].length + 1;
      Object.assign(CAC, { pe, node, start: r.startOffset - len, end: r.startOffset, items, sel: 0, mode: 'chunk' });
      let box = pe.parentElement.querySelector('.ac');
      if (!box) { box = document.createElement('div'); box.className = 'ac'; pe.parentElement.appendChild(box); }
      box.classList.add('ck-ac');
      box.innerHTML = rows.map((x, i) => { const m = x.m; return `<button data-ac="${esc(m.label)}" class="${i === 0 ? 'on' : ''}" style="--c:${esc(m.color || '#888888')}"><span class="r1"><i class="acd"></i><b>${esc(m.label)}</b><em>${esc(x.cat)}</em></span><small>${esc(String(m.expansion || '').replace(/\s+/g, ' ').slice(0, 120))}</small></button>`; }).join('');
      acPlace(box, pe, r);
      return;
    }
    CAC.mode = '';
    pe.parentElement.querySelectorAll('.ac.ck-ac').forEach((x) => x.remove());
    if (!tg) { cmAcClose(); return; }
    const m = v.match(new RegExp(tg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([\\p{L}\\p{N}_\\-.]*)$', 'u'));
    if (!m) { cmAcClose(); return; }
    const p = m[1].toLowerCase();
    const items = Object.keys(snippets || {}).filter((n) => n.toLowerCase().includes(p)).sort((a, b) => (a.toLowerCase().startsWith(p) ? 0 : 1) - (b.toLowerCase().startsWith(p) ? 0 : 1)).slice(0, 7);
    if (!items.length) { cmAcClose(); return; }
    Object.assign(CAC, { pe, node, start: r.startOffset - m[0].length, end: r.startOffset, items, sel: 0 });
    let box = pe.parentElement.querySelector('.ac');
    if (!box) { box = document.createElement('div'); box.className = 'ac'; pe.parentElement.appendChild(box); }
    if (pe.dataset.bp === '1') { box.style.top = 'auto'; box.style.bottom = 'calc(100% + 4px)'; }
    else { box.style.bottom = 'auto'; box.style.top = (pe.offsetTop + pe.offsetHeight + 4) + 'px'; }
    box.innerHTML = items.map((n, i) => `<button data-ac="${esc(n)}" class="${i === 0 ? 'on' : ''}"><b>${esc(tg + n)}</b><small>${esc(String(snippets[n]).slice(0, 60))}</small></button>`).join('');
  }
  // 목록을 커서 줄 바로 아래에 붙이고, 아래 공간이 모자라면 커서 줄 위로 띄움
  function acPlace(box, pe, range) {
    // 탭 · 칸 밖으로 나와도 되게 화면 기준(fixed)으로 띄움. 커서 줄 바로 아래, 화면 아래가 모자라면 위로
    let cr = null;
    try { const rr = range.cloneRange(); rr.collapse(true); cr = rr.getClientRects()[0] || rr.getBoundingClientRect(); } catch (e) { /* 커서 위치 모름 */ }
    if (!cr || (!cr.width && !cr.height && !cr.top)) cr = pe.getBoundingClientRect();
    Object.assign(box.style, { position: 'fixed', right: 'auto', bottom: 'auto', top: '0px', left: '0px', zIndex: '2147483646' });
    const h = box.offsetHeight, w = box.offsetWidth;
    const below = innerHeight - cr.bottom - 8, above = cr.top - 8;
    let y = below < h && above > below ? cr.top - 4 - h : cr.bottom + 4;
    y = Math.max(8, Math.min(innerHeight - h - 8, y));
    const x = Math.max(8, Math.min(innerWidth - w - 8, cr.left - 10));
    box.style.left = x + 'px'; box.style.top = y + 'px';
    // 위쪽 요소에 transform 이 있으면 fixed 기준이 달라짐 → 실제 위치를 재서 차이만큼 보정
    const got = box.getBoundingClientRect();
    if (Math.abs(got.left - x) > 1 || Math.abs(got.top - y) > 1) { box.style.left = (2 * x - got.left) + 'px'; box.style.top = (2 * y - got.top) + 'px'; }
    if (!acScrollOn) { acScrollOn = true; addEventListener('scroll', acOnScroll, true); addEventListener('resize', acOnScroll); }
  }
  let acScrollOn = false;
  // 스크롤되면 닫지 않고 커서 자리를 따라 다시 맞춤 (칸이 커서를 보이게 살짝 스크롤할 때 목록이 열렸다 닫히며 깜빡이던 문제)
  let acScrollRaf = 0;
  function acOnScroll(e) {
    const t = e.composedPath && e.composedPath()[0];
    if (t && t.nodeType === 1 && t.classList && t.classList.contains('ac')) return;
    if (acScrollRaf) return;
    acScrollRaf = requestAnimationFrame(() => {
      acScrollRaf = 0;
      const pe = CAC.pe, box = pe && pe.parentElement && pe.parentElement.querySelector('.ac');
      if (!box || !CAC.node || !CAC.node.isConnected) { cmAcClose(); return; }
      const r = document.createRange();
      try { r.setStart(CAC.node, Math.min(CAC.end, CAC.node.length)); r.collapse(true); } catch (er) { cmAcClose(); return; }
      const cr = r.getClientRects()[0] || r.getBoundingClientRect();
      const pr = pe.getBoundingClientRect();
      // 커서 줄이 칸 밖으로 완전히 나갔을 때만 닫음
      if (!cr || cr.bottom < pr.top - 2 || cr.top > pr.bottom + 2) { cmAcClose(); return; }
      acPlace(box, pe, r);
    });
  }
  function cmAcClose() {
    if (acScrollOn) { acScrollOn = false; removeEventListener('scroll', acOnScroll, true); removeEventListener('resize', acOnScroll); }
    if (CM.el) CM.el.querySelectorAll('.ac').forEach((x) => x.remove());
    if (typeof BPS !== 'undefined') Object.values(BPS).forEach((st) => { if (st.el) st.el.querySelectorAll('.ac').forEach((x) => x.remove()); });
    CAC.pe = null;
  }
  function cmAcPick(name) {
    const { pe, node, start, end, mode } = CAC;
    if (!pe || !node || !node.isConnected) { cmAcClose(); return; }
    cmAcClose();
    if (mode === 'chunk') {
      // '@이름' 을 지우고 그 자리에 청크 칩
      pe.focus({ preventScroll: true });
      const sel = peSel(pe), r = document.createRange();
      r.setStart(node, Math.min(start, node.length)); r.setEnd(node, Math.min(end, node.length));
      if (sel) { sel.removeAllRanges(); sel.addRange(r); }
      peInsert(pe, peChip(name), false);
      return;
    }
    pe.focus({ preventScroll: true });
    const sel = peSel(pe), r = document.createRange();
    r.setStart(node, Math.min(start, node.length)); r.setEnd(node, Math.min(end, node.length));
    const rep = TG() + name;
    r.deleteContents();
    const tn = document.createTextNode(rep);
    r.insertNode(tn);
    const nr = document.createRange();
    nr.setStart(tn, tn.data.length); nr.collapse(true);
    if (sel) { sel.removeAllRanges(); sel.addRange(nr); }
    pe.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function cmKey(e) {
    if (e.target.dataset.r === 'q' && e.key === 'Escape') { CM.q = ''; cmRender(); return; }
    const pe = e.target.closest && e.target.closest('.pe');
    let box = CAC.pe && pe === CAC.pe && pe.parentElement.querySelector('.ac');
    if (box) {
      // 커서가 목록을 연 자리에서 벗어났으면 목록을 닫고 키는 원래대로 (엉뚱한 곳이 바뀌는 문제)
      const s0 = peSel(pe), r0 = s0 && s0.rangeCount && s0.getRangeAt(0);
      if (!r0 || r0.startContainer !== CAC.node || r0.startOffset !== CAC.end) { cmAcClose(); box = null; }
    }
    if (box) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        CAC.sel = (CAC.sel + (e.key === 'ArrowDown' ? 1 : -1) + CAC.items.length) % CAC.items.length;
        box.querySelectorAll('button').forEach((x, i) => { x.classList.toggle('on', i === CAC.sel); if (i === CAC.sel) x.scrollIntoView({ block: 'nearest' }); });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); cmAcPick(CAC.items[CAC.sel]); return; }
      if (e.key === 'Escape') { e.preventDefault(); cmAcClose(); return; }
    }
    if (pe && peWeightKey(e, pe)) return;
    if (pe && (e.key === 'Backspace' || e.key === 'Delete') && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && peChipDelete(pe, e.key === 'Backspace')) { e.preventDefault(); return; }
    // NovelAI 칸과 같게: Enter = 생성, Shift+Enter = 줄바꿈 (한글 조합 중 Enter 는 글자 확정이라 건드리지 않음)
    if (pe && e.key === 'Enter') {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (e.shiftKey || e.altKey) { document.execCommand('insertLineBreak'); return; }
      peGenerate();
    }
  }
  // 커서 바로 앞(Backspace) · 뒤(Delete)가 청크 칩이면 칩을 통째로 한 번에 지움 (예전엔 두세 번 눌러야 지워지거나 글자만 지워졌음)
  function peChipDelete(pe, back) {
    const sel = peSel(pe);
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0);
    let node = r.startContainer, off = r.startOffset;
    const blank = (n) => n && n.nodeType === 3 && !n.data.replace(/[\u200b\ufeff]/g, '').length;
    let cand = null;
    if (node.nodeType === 3) {
      const before = node.data.slice(0, off).replace(/[\u200b\ufeff]/g, ''), after = node.data.slice(off).replace(/[\u200b\ufeff]/g, '');
      if (back && before.length) return false;
      if (!back && after.length) return false;
      cand = back ? node.previousSibling : node.nextSibling;
    } else cand = back ? node.childNodes[off - 1] : node.childNodes[off];
    while (cand && blank(cand)) cand = back ? cand.previousSibling : cand.nextSibling;
    if (!cand || cand.nodeType !== 1 || !cand.classList.contains('chip') || !pe.contains(cand)) return false;
    const anchor = document.createTextNode('');
    cand.replaceWith(anchor);
    const nr = document.createRange();
    nr.setStart(anchor, 0); nr.collapse(true);
    sel.removeAllRanges(); sel.addRange(nr);
    pe.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  function peGenerate() {
    if (typeof bpFlush === 'function') bpFlush();
    if (typeof cmFlushDirty === 'function') cmFlushDirty(true);
    if (S.snipExpand && hasKnownTokens()) expandFieldsForGenerate();
    setTimeout(() => { const b = findGenButton(); if (b && !b.disabled) b.click(); else toast('지금은 생성할 수 없어요 (생성 버튼이 꺼져 있어요)', 'info', 1800); }, 80);
  }
  // NovelAI 칸에서 복사한 글: 클립보드의 '글자' 쪽은 줄바꿈마다 빈 줄이 하나씩 더 들어 있음(\n\n) → 문단이 살아 있는 html 쪽을 읽음
  const pmClip = (html) => (html && /data-pm-slice/.test(html) ? htmlToSrc(html) : '');
  // 글 상자(textarea)에 붙여넣을 때도 같게. 청크 칩이 섞인 글은 브라우저 기본 붙여넣기에 맡김
  function taPaste(e) {
    const ta = e.composedPath()[0];
    if (!ta || ta.tagName !== 'TEXTAREA' || !e.clipboardData) return;
    const src = pmClip(e.clipboardData.getData('text/html'));
    if (!src || src.indexOf('\n') < 0 || /⟦/.test(src)) return;
    e.preventDefault();
    if (ta.getRootNode().activeElement === ta && document.execCommand('insertText', false, src)) return; // Ctrl+Z 가 되는 쪽 먼저
    ta.setRangeText(src, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // 붙여넣기: NovelAI 칩은 칩으로, 나머지는 글자로
  function cmPaste(e) {
    const pe = e.target.closest && e.target.closest('.pe');
    if (!pe) return;
    e.preventDefault();
    const dt = e.clipboardData, html = dt.getData('text/html');
    const src = pmClip(html) || (html && /macro-node/.test(html) ? htmlToSrc(html) : dt.getData('text/plain').replace(/\r\n?/g, '\n'));
    peInsert(pe, peHtml(src), false);
  }
  // 끌어서 캐릭터 순서 바꾸기 + 폴더 옮기기 (활성 캐릭터 순서도 함께 동기화)
  function cmDragSetup() {
    let dragId = '', dropInfo = null;
    const clearMarks = () => CM.el.querySelectorAll('.ins-t, .ins-b, .over').forEach((x) => x.classList.remove('ins-t', 'ins-b', 'over'));
    let dragFid = '', fdrop = null;
    CM.el.addEventListener('dragstart', (e) => {
      // 폴더 머리를 끌면 폴더 순서 바꾸기
      const fdh = e.target.closest && e.target.closest('.fd[draggable="true"]');
      if (fdh && !e.target.closest('button')) {
        dragFid = fdh.dataset.fid; fdrop = null;
        fdh.classList.add('drag');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('application/x-nai-folio-card', 'folder:' + dragFid); } catch (er) { /* noop */ }
        return;
      }
      const cr = e.target.closest('.cr[draggable="true"]');
      if (!cr || e.target.closest('.eye')) { e.preventDefault(); return; }
      const ch = cr.closest('.ch');
      if (!ch) return;
      dragId = ch.dataset.id;
      dropInfo = null;
      ch.classList.add('drag');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('application/x-nai-folio-card', dragId); } catch (er) { /* noop */ }
    });
    CM.el.addEventListener('dragend', () => {
      dragFid = ''; fdrop = null;
      dragId = '';
      dropInfo = null;
      clearMarks();
      CM.el.querySelectorAll('.drag').forEach((x) => x.classList.remove('drag'));
    });
    CM.el.addEventListener('dragover', (e) => {
      if (dragFid) {
        const sc = CM.host && CM.host.parentElement;
        if (sc) { const sr = sc.getBoundingClientRect(); if (e.clientY < sr.top + 38) sc.scrollTop -= 8; else if (e.clientY > sr.bottom - 38) sc.scrollTop += 8; }
        const fd = e.target.closest('.fd');
        if (!fd || fd.dataset.fid === dragFid) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rc = fd.getBoundingClientRect();
        const before = fd.dataset.fid === '' ? true : e.clientY < rc.top + rc.height / 2; // 미분류는 늘 맨 아래 → 그 위로만
        clearMarks();
        fd.classList.add(before ? 'ins-t' : 'ins-b');
        fdrop = { fid: fd.dataset.fid, before };
        return;
      }
      if (!dragId) return;
      // 시트 위·아래 가장자리에 닿으면 부드럽게 자동 스크롤
      const sc = CM.host && CM.host.parentElement;
      if (sc) {
        const sr = sc.getBoundingClientRect();
        if (e.clientY < sr.top + 38) sc.scrollTop -= 8;
        else if (e.clientY > sr.bottom - 38) sc.scrollTop += 8;
      }
      const ch = e.target.closest('.ch');
      if (ch && ch.dataset.id !== dragId) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rc = ch.getBoundingClientRect();
        const before = e.clientY < rc.top + rc.height / 2;
        clearMarks();
        ch.classList.add(before ? 'ins-t' : 'ins-b');
        dropInfo = { type: 'char', id: ch.dataset.id, before };
        return;
      }
      const fd = e.target.closest('.fd');
      if (fd) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        clearMarks();
        fd.classList.add('over');
        dropInfo = { type: 'folder', fid: fd.dataset.fid };
      }
    });
    CM.el.addEventListener('drop', (e) => {
      if (dragFid) {
        e.preventDefault();
        const L = cmLib();
        const from = L.folders.findIndex((f) => f.id === dragFid);
        if (from >= 0 && fdrop) {
          const [f] = L.folders.splice(from, 1);
          let to = fdrop.fid === '' ? L.folders.length : L.folders.findIndex((x) => x.id === fdrop.fid);
          if (to < 0) to = L.folders.length; else if (fdrop.fid !== '' && !fdrop.before) to += 1;
          L.folders.splice(to, 0, f);
          clSave();
        }
        dragFid = ''; fdrop = null; clearMarks();
        cmRender();
        return;
      }
      if (!dragId || !dropInfo) return;
      e.preventDefault();
      const L = cmLib();
      const fromIdx = L.chars.findIndex((x) => x.id === dragId);
      if (fromIdx < 0) return;
      const src = L.chars[fromIdx];
      const prevAct = L.active.join(',');
      if (dropInfo.type === 'folder') {
        src.folder = dropInfo.fid;
        CM.open[dropInfo.fid] = true;
      } else if (dropInfo.type === 'char' && dropInfo.id !== dragId) {
        const dst = L.chars.find((x) => x.id === dropInfo.id);
        if (!dst) return;
        src.folder = dst.folder || '';
        L.chars.splice(fromIdx, 1);
        const dstIdx = L.chars.indexOf(dst);
        L.chars.splice(dropInfo.before ? dstIdx : dstIdx + 1, 0, src);
      }
      // 활성(눈 켠) 캐릭터 순서도 화면 표시 순서(폴더 순 → 목록 순)에 맞춰 정렬
      const fOrder = new Map(L.folders.map((f, i) => [f.id, i]));
      fOrder.set('', L.folders.length);
      const visOrder = new Map(
        L.chars.slice().sort((a, b) => (fOrder.get(a.folder || '') ?? 999) - (fOrder.get(b.folder || '') ?? 999) || L.chars.indexOf(a) - L.chars.indexOf(b))
          .map((c, i) => [c.id, i])
      );
      L.active.sort((a, b) => (visOrder.get(a) ?? 999) - (visOrder.get(b) ?? 999));
      const actChanged = L.active.join(',') !== prevAct;
      dragId = '';
      dropInfo = null;
      clearMarks();
      clSave();
      cmRender();
      if (actChanged) cmSync();
    });
  }
  // 캐릭터 탭 안에 붙이기 (NovelAI 캐릭터 칸은 숨김 · 실제 생성은 그 칸으로 감)
  let cmLoading = false;
  function cmMount() {
    document.querySelectorAll('.image-gen-character-prompts').forEach((box) => {
      const head = box.querySelector('.image-gen-character-prompts-header');
      if (head) [...head.children].forEach((r) => { if (/Position/i.test(r.textContent) && r.querySelector('button') && r.getAttribute('data-nf') !== 'posrow') r.setAttribute('data-nf', 'posrow'); });
      if (!box.hasAttribute('data-nf-cm')) box.setAttribute('data-nf-cm', '');
    });
    const box = clBox();
    if (!box) return;
    if (!CL.loaded) { if (!cmLoading) { cmLoading = true; clLoad().then(() => { cmLoading = false; applyCompact(); }); } return; }
    if (!CM.host) { cmBuild(); cmImport(); ckAsk(); }
    // 처음 붙을 때: NovelAI 칸에 이미 있는 내용이 목록과 다르면 덮어쓰지 않고 목록으로 들여옴 (스크롤 줄이기를 켜는 순간 캐릭터 프롬프트가 사라지던 문제)
    if (!CM.adopted && !CM.syncing) {
      CM.adopted = true; CM.mountAt = Date.now();
      if (cmPurgeAuto(cmLib())) { clSave(); CM.el.innerHTML = ''; }
      if (cmAdoptNative(box)) CM.el.innerHTML = '';
      if (cmLib().released) { cmLib().released = false; clSave(); }
    }
    else cmWatchNative(box);
    if (CM.host.parentElement !== box) { box.appendChild(CM.host); cmRender(); }
    else if (!CM.el.childElementCount) cmRender();
    else cmTop();
    if (!CM.loadSynced && cmLib().active.length) { CM.loadSynced = true; setTimeout(() => { if (!CM.syncing && !cardsOf(clBox() || document.createElement('div')).length) cmSync(); }, 900); }
    // 화면 위 칩을 계속 모아 둠 (새 칩을 목록에서 쓸 수 있게)
    const L = cmLib(), n0 = Object.keys(L.chips).length;
    box.parentElement.querySelectorAll('.macro-node[data-macro-label]').forEach((c) => { const l = c.getAttribute('data-macro-label'); if (l && !L.chips[l]) L.chips[l] = c.outerHTML; });
    if (Object.keys(L.chips).length !== n0) clSave();
  }
  function cmUnmount() {
    if (S.compactUI === false) CM.adopted = false; // 다시 켤 때 그동안 NovelAI 칸에서 고친 것을 같은 캐릭터에 맞춤
    if (CM.host) CM.host.remove();
    document.querySelectorAll('[data-nf-cm]').forEach((b) => b.removeAttribute('data-nf-cm'));
  }
  /* ---------- 베이스 프롬프트 · Undesired Content 시각적 2분할 (#nai-folio-base / #nai-folio-uc) ----------
   * 위/아래 2개 입력칸으로 시각적으로만 나누고, 실제 NovelAI 입력칸(.ProseMirror)에는 하나로 합쳐 동기화함 */
  const BP_CFGS = {
    bp: {
      k: 'bp', hostId: 'nai-folio-base', storeKey: 'nai-folio-bp-split',
      boxSel: '.image-gen-prompt-main .prompt-input-box-base-prompt, .image-gen-prompt-main .prompt-input-box-prompt', // NovelAI 가 캐릭터가 없으면 'Prompt'(prompt-input-box-prompt) 로 이름을 바꿈
      twoKey: 'bpTwo', splitKey: 'bpSplit', attr: 'data-nf-bp-two',
      titles: ['프롬프트 1', '프롬프트 2'],
      phs: ['상단 프롬프트 (화풍 · 퀄리티 · 고정 태그 등)…', '하단 프롬프트 (장면 · 배경 · 행동 등)…'],
      neg: false,
    },
    uc: {
      k: 'uc', hostId: 'nai-folio-uc', storeKey: 'nai-folio-uc-split',
      boxSel: '.image-gen-prompt-main .prompt-input-box-undesired-content',
      twoKey: 'ucTwo', splitKey: 'ucSplit', attr: 'data-nf-uc-two',
      titles: ['네거티브 1', '네거티브 2'],
      phs: ['상단 네거티브 (공통 제외 태그 등)…', '하단 네거티브 (장면별 제외 태그 등)…'],
      neg: true,
    },
  };
  const mkBpState = (cfg) => ({ cfg, host: null, sr: null, el: null, pe: [null, null], p1: '', p2: '', lastIdx: 0, lastSynced: null, dirty: false, inited: false, syncT: 0 });
  const BPS = { bp: mkBpState(BP_CFGS.bp), uc: mkBpState(BP_CFGS.uc) };
  const BP_LAST = { k: 'bp', idx: 0 };
  const BP_CSS = `
:host{all:initial;visibility:inherit;pointer-events:inherit;display:flex;flex:1 1 auto;flex-direction:column;min-height:0;height:100%;width:100%} /* all:initial 이 visibility 까지 되살려서, NovelAI 가 숨긴 다른 탭(UC/Prompt) 칸이 겹쳐 보이던 문제 */
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:rgba(245,243,194,.28) transparent}
:host(.uc) *{scrollbar-color:rgba(255,140,140,.28) transparent}
.bw{flex:1 1 0;min-height:0;height:100%;display:flex;flex-direction:column;padding:0;gap:0;color:rgb(248,236,239);font:14.5px/1.65 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.pane{position:relative;display:flex;flex-direction:column;min-height:48px;border-radius:10px;background:rgba(0,0,0,.26);border:1px solid rgba(255,255,255,.10);transition:border-color .16s ease,background .16s ease}
.pane:focus-within{border-color:rgba(245,243,194,.48);background:rgba(0,0,0,.32)}
:host(.uc) .pane:focus-within{border-color:rgba(255,115,115,.48)}
.pane.p1{flex:0 0 calc(var(--bp-r, 48%) - 5px)}
.pane.p2{flex:1 1 0}
.ph{flex:none;display:flex;align-items:center;gap:6px;padding:4px 8px 0;font-size:11px;font-weight:700;letter-spacing:.02em;color:rgba(248,236,239,.48);user-select:none}
:host(.uc) .ph{color:rgba(255,176,176,.62)}
.tdb{all:unset;box-sizing:border-box;cursor:pointer;margin-left:auto;height:20px;display:inline-flex;align-items:center;padding:0 8px;border-radius:999px;font-size:11.5px;font-weight:700;line-height:1;color:rgba(248,236,239,.62)}
.tdb:hover,.tdb:focus-visible{color:rgb(248,236,239);background:rgba(255,255,255,.08)}
.pe{flex:1 1 0;min-height:0;overflow-y:auto;padding:4px 10px 8px;outline:none;cursor:text;white-space:pre-wrap;overflow-wrap:anywhere;font:14.5px/1.72 "Source Sans 3","Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif}
.pe:empty::before{content:attr(data-ph);color:rgba(248,236,239,.34);pointer-events:none}
.nwh{-webkit-box-decoration-break:clone;box-decoration-break:clone}
.chip{display:inline-flex;align-items:center;padding:0 7px;margin:0 1px 0 0;border-radius:5px;font-size:13px;font-weight:600;line-height:1.55;vertical-align:baseline;cursor:default;user-select:none;background:color-mix(in srgb,var(--c) 24%,rgba(255,255,255,.06));border:1px solid color-mix(in srgb,var(--c) 62%,rgba(255,255,255,.18))}
.div{flex:none;height:10px;position:relative;cursor:ns-resize;touch-action:none;display:flex;align-items:center;justify-content:center}
.div::before{content:"";position:absolute;left:4px;right:4px;height:1px;background:rgba(255,255,255,.09);transition:background .15s}
.div::after{content:"";position:relative;width:36px;height:3px;border-radius:99px;background:rgba(255,255,255,.22);transition:background .15s,width .15s}
.div:hover::before,.div.drag::before{background:rgba(245,243,194,.32)}
.div:hover::after,.div.drag::after{background:rgba(245,243,194,.78);width:54px}
:host(.uc) .div:hover::before,:host(.uc) .div.drag::before{background:rgba(255,115,115,.35)}
:host(.uc) .div:hover::after,:host(.uc) .div.drag::after{background:rgba(255,140,140,.82)}
.ac{position:absolute;left:8px;right:8px;z-index:10;display:flex;flex-direction:column;padding:4px;border-radius:9px;background:rgb(30,26,28);border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 26px -10px rgba(0,0,0,.8)}
.ac button{all:unset;cursor:pointer;display:flex;gap:8px;align-items:baseline;padding:6px 8px;border-radius:7px;font-size:13.5px}
.ac button.on,.ac button:hover{background:rgba(255,255,255,.09)}
.ac small{opacity:.55;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ac .acd{width:8px;height:8px;border-radius:50%;flex:none;align-self:center;background:var(--c)}
.ac.ck-ac{animation:none!important;right:auto;width:min(420px,calc(100vw - 16px));max-height:300px;overflow-y:auto;gap:2px;padding:6px;background:rgb(44,39,42);border-color:rgba(255,255,255,.12);scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent}
.ac.ck-ac button{display:flex;flex-direction:column;align-items:stretch;gap:3px;padding:8px 12px 8px 14px;border-radius:7px;box-sizing:border-box;border-left:3px solid transparent;min-width:0}
.ac.ck-ac button.on,.ac.ck-ac button:hover{background:color-mix(in srgb,var(--c) 16%,rgba(255,255,255,.04));border-left-color:var(--c)}
.ac.ck-ac .r1{display:flex;align-items:center;gap:9px;min-width:0}
.ac.ck-ac b{font-weight:500;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.ac.ck-ac em{font-style:normal;font-size:12px;font-weight:700;opacity:.45;white-space:nowrap;flex:none}
.ac.ck-ac small{display:block;padding-left:17px;font-size:12px;opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;
  const bpIsTwo = (k) => !ucDetached() && !(typeof NAI_BROKEN !== 'undefined' && NAI_BROKEN.split) && (k === 'uc' ? LAY.ucTwo === true : LAY.bpTwo !== false);
  const bpBoxOf = (k) => { const s = visSide(); return s && s.querySelector(BP_CFGS[k].boxSel); };
  const bpPmOf = (k) => { const b = bpBoxOf(k); return b && b.querySelector('.ProseMirror'); };
  function bpJoin(a, b) {
    const x = String(a || '').trim(), y = String(b || '').trim();
    if (!x) return y;
    if (!y) return x;
    return x + (/[,\n|]\s*$/.test(x) ? ' ' : ', ') + y;
  }
  function bpSaveLocal(st) {
    try { localStorage.setItem(st.cfg.storeKey, JSON.stringify({ p1: st.p1, p2: st.p2, combined: bpJoin(st.p1, st.p2) })); } catch (e) { /* noop */ }
  }
  function bpSetPe(st, idx, src) {
    const pe = st.pe[idx];
    if (!pe) return;
    if (peSrc(pe) !== src) {
      // 쓰는 중인 칸이면 커서 자리를 지킴 (예전엔 내용을 다시 그리면서 커서가 맨 앞으로 튐)
      const rn = pe.getRootNode && pe.getRootNode();
      const pos = rn && rn.activeElement === pe ? peGetOffsets(pe) : null;
      pe.innerHTML = peHtml(src);
      if (pos) peSetOffsets(pe, Math.min(pos[0], src.length), Math.min(pos[1], src.length));
    }
    peRefreshHighlights();
  }
  function bpFlushOne(st, force) {
    clearTimeout(st.syncT);
    if (!st.host || !st.host.isConnected) return;
    // 1칸으로 바뀌는 중(또는 UC 떼어 냄)이어도 아직 안 보낸 수정은 마저 보냄 — 예전엔 여기서 그냥 버려져 마지막 입력이 사라졌음
    if (!bpIsTwo(st.cfg.k) && !st.dirty) return;
    if (!force && st.pe && st.pe.some((p) => p && p._comp)) { bpSyncSoon(st, 220); return; }
    const pm = bpPmOf(st.cfg.k);
    if (!pm) return;
    const combined = bpJoin(st.p1, st.p2);
    st.dirty = false;
    st.lastSynced = combined;
    bpSaveLocal(st);
    if (force || pmToSrc(pm) !== combined) {
      clWrite(pm, combined ? srcToHtml(combined) : '', srcPlain(combined), combined);
    }
    bpMirrorNativeWeights(st);
    requestAnimationFrame(() => bpMirrorNativeWeights(st));
    setTimeout(() => bpMirrorNativeWeights(st), 80);
  }
  function bpFlush(force, onlyK) {
    if (onlyK && BPS[onlyK]) { bpFlushOne(BPS[onlyK], force); return; }
    bpFlushOne(BPS.bp, force);
    bpFlushOne(BPS.uc, force);
  }
  const bpSyncSoon = (st, ms = 220) => { clearTimeout(st.syncT); st.syncT = setTimeout(() => bpFlushOne(st), ms); };
  function bpPullOne(st) {
    if (st.dirty || CM.writing || fieldRestore || !st.host || !st.host.isConnected) return;
    if (st.pe && st.pe.some((p) => p && p._comp)) return; // 한글 조합 중엔 건드리지 않음
    const pm = bpPmOf(st.cfg.k);
    if (!pm) return;
    const cur = pmToSrc(pm);
    if (st.inited && cur === st.lastSynced) return;
    // NovelAI 가 띄어쓰기 · 줄 끝 공백만 다듬은 경우는 같은 내용 → 칸을 다시 나누지 않음 (커서 튐 · 2칸 내용 꼬임 방지)
    const bpNorm = (x) => String(x || '').replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
    if (st.inited && bpNorm(cur) === bpNorm(st.lastSynced)) { st.lastSynced = cur; return; }
    if (!st.inited) {
      st.inited = true;
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(st.cfg.storeKey) || 'null'); } catch (e) { saved = null; }
      if (saved && String(saved.combined || '').trim() === cur.trim()) {
        st.p1 = saved.p1 || '';
        st.p2 = saved.p2 || '';
      } else {
        st.p1 = cur;
        st.p2 = '';
      }
    } else {
      const p1t = st.p1.trim();
      if (p1t && cur.startsWith(p1t)) {
        st.p2 = cur.slice(p1t.length).replace(/^[\s,]+/, '');
      } else {
        st.p1 = cur;
        st.p2 = '';
      }
    }
    st.lastSynced = cur;
    bpSaveLocal(st);
    bpSetPe(st, 0, st.p1);
    bpSetPe(st, 1, st.p2);
    bpWatchPm(st, pm);
    bpMirrorNativeWeights(st);
    requestAnimationFrame(() => bpMirrorNativeWeights(st));
  }
  function bpActivePane() {
    if (lastEditable && lastEditable.isConnected && lastEditable.getClientRects().length) return null;
    const order = BP_LAST.k === 'uc' ? ['uc', 'bp'] : ['bp', 'uc'];
    for (const k of order) {
      const st = BPS[k];
      if (!bpIsTwo(k) || !st.host || !st.host.isConnected || !st.host.getClientRects().length) continue;
      const idx = st.lastIdx === 1 ? 1 : 0;
      if (st.pe[idx]) return { st, idx, pe: st.pe[idx], title: st.cfg.titles[idx] };
    }
    return null;
  }
  function bpTargetLabel() {
    const a = bpActivePane();
    return a ? `→ ${a.title}` : '';
  }
  function bpInsertChunk(m) {
    const a = bpActivePane();
    if (!a) return false;
    peInsert(a.pe, peChip(m.label), true);
    bpFlushOne(a.st);
    toast(`'${m.label}' 청크를 ${a.title}에 넣었어요`, 'ok', 1300);
    return true;
  }
  function bpRenameChunk(oldLab, newLab) {
    const o = '⟦' + oldLab + '⟧', n = '⟦' + newLab + '⟧';
    for (const st of Object.values(BPS)) {
      if (!st.inited) continue;
      let ch = false;
      if (st.p1.includes(o)) { st.p1 = st.p1.split(o).join(n); ch = true; }
      if (st.p2.includes(o)) { st.p2 = st.p2.split(o).join(n); ch = true; }
      if (ch) { bpSetPe(st, 0, st.p1); bpSetPe(st, 1, st.p2); bpFlushOne(st); }
    }
  }
  function bpRefreshChips(force) {
    for (const st of Object.values(BPS)) {
      if (!st.inited || !st.host || !st.host.isConnected) continue;
      if (!force && st.sr && st.sr.activeElement) continue;
      if (st.pe[0]) st.pe[0].innerHTML = peHtml(st.p1);
      if (st.pe[1]) st.pe[1].innerHTML = peHtml(st.p2);
      if (force) bpFlushOne(st, true);
    }
    peRefreshHighlights();
  }
  function bpBuildOne(st) {
    const cfg = st.cfg;
    const h = document.createElement('div');
    h.id = cfg.hostId;
    if (cfg.neg) h.className = 'uc';
    const sr = h.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(BP_CSS);
    sr.adoptedStyleSheets = [sh];
    const el = document.createElement('div');
    el.className = 'bw';
    el.style.setProperty('--bp-r', Math.round((LAY[cfg.splitKey] || 0.44) * 100) + '%');
    el.innerHTML = `
      <div class="pane p1">
        <div class="ph"><span>${cfg.titles[0]}</span><button type="button" class="tdb" data-td="0" title="겹치는 태그 · 긴 표현 · 센 가중치 찾기">정리</button></div>
        <div class="pe" contenteditable="true" data-bp="0" spellcheck="false" data-ph="${cfg.phs[0]}"></div>
      </div>
      <div class="div" title="끌어서 상·하 칸 비율 조절 · 두 번 누르면 기본 비율"></div>
      <div class="pane p2">
        <div class="ph"><span>${cfg.titles[1]}</span><button type="button" class="tdb" data-td="1" title="겹치는 태그 · 긴 표현 · 센 가중치 찾기">정리</button></div>
        <div class="pe" contenteditable="true" data-bp="1" spellcheck="false" data-ph="${cfg.phs[1]}"></div>
      </div>`;
    sr.appendChild(el);
    st.host = h; st.sr = sr; st.el = el;
    st.pe = [el.querySelector('[data-bp="0"]'), el.querySelector('[data-bp="1"]')];
    el.addEventListener('focusin', (e) => {
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (!pe) return;
      st.lastIdx = +pe.dataset.bp;
      BP_LAST.k = cfg.k;
      BP_LAST.idx = st.lastIdx;
      lastEditable = null;
      if (CM.lastTarget) { CM.lastTarget = null; }
      ckRender();
      if (UI.open && UI.tab === 'translate') updateTargetLabel();
    });
    el.addEventListener('compositionstart', (e) => {
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (pe) pe._comp = true;
    });
    el.addEventListener('compositionend', (e) => {
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (pe) { pe._comp = false; bpSyncSoon(st, 120); }
    });
    el.addEventListener('input', (e) => {
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (!pe) return;
      const idx = +pe.dataset.bp;
      const src = peSrc(pe);
      if (idx === 0) st.p1 = src; else st.p2 = src;
      st.dirty = true;
      bpSaveLocal(st);
      cmAc(pe);
      const fast = e.data && /[:{}\[\]]/.test(e.data);
      bpSyncSoon(st, fast ? 70 : 180);
    });
    el.addEventListener('focusout', (e) => {
      if (CM.writing) return;
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (pe) setTimeout(() => cmAcClose(), 150);
      if (st.dirty) bpFlushOne(st);
    });
    el.addEventListener('paste', cmPaste);
    el.addEventListener('dblclick', peUnchipDbl);
    el.addEventListener('click', peChipClick);
    peUndoBind(el);
    el.addEventListener('mousedown', (e) => { if (e.target.closest('.ac button')) e.preventDefault(); });
    el.addEventListener('click', (e) => {
      const acB = e.target.closest('[data-ac]');
      if (acB) { cmAcPick(acB.dataset.ac); return; }
      const td = e.target.closest('[data-td]');
      if (td) tidyPe(() => st.pe[+td.dataset.td], cfg.titles[+td.dataset.td]);
    });
    el.addEventListener('keydown', (e) => {
      const pe = e.target.closest && e.target.closest('.pe[data-bp]');
      if (pe && (e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        peGenerate();
        return;
      }
      cmKey(e);
    });
    const div = el.querySelector('.div');
    div.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      div.classList.add('drag');
      try { div.setPointerCapture(e.pointerId); } catch (er) { /* noop */ }
      const move = (ev) => {
        const pct = Math.max(0.2, Math.min(0.8, (ev.clientY - r.top) / Math.max(100, r.height)));
        LAY[cfg.splitKey] = +pct.toFixed(3);
        el.style.setProperty('--bp-r', Math.round(LAY[cfg.splitKey] * 100) + '%');
      };
      const up = () => {
        div.classList.remove('drag');
        div.removeEventListener('pointermove', move);
        div.removeEventListener('pointerup', up);
        div.removeEventListener('pointercancel', up);
        saveLay();
      };
      div.addEventListener('pointermove', move);
      div.addEventListener('pointerup', up);
      div.addEventListener('pointercancel', up);
    });
    div.addEventListener('dblclick', (e) => {
      e.preventDefault();
      LAY[cfg.splitKey] = 0.44;
      el.style.setProperty('--bp-r', '44%');
      saveLay();
    });
    ['keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut'].forEach((t) => h.addEventListener(t, (e) => e.stopPropagation()));
  }
  function bpUnmountOne(st, keepBtn) {
    if (st.dirty) bpFlushOne(st);
    const parent = st.host && st.host.parentElement;
    if (st.host) st.host.remove();
    if (parent) parent.querySelectorAll(':scope > [data-nf-bp-hide]').forEach((x) => x.removeAttribute('data-nf-bp-hide'));
    const box = bpBoxOf(st.cfg.k);
    if (box) {
      box.removeAttribute(st.cfg.attr);
      box.querySelectorAll('[data-nf-bp-hide]').forEach((x) => x.removeAttribute('data-nf-bp-hide'));
      if (!keepBtn) box.querySelectorAll('.nf-bp-splitbtn').forEach((b) => b.remove());
    }
  }
  function bpMountOne(st) {
    const cfg = st.cfg;
    const box = bpBoxOf(cfg.k);
    const pm = box && box.querySelector('.ProseMirror');
    const rel = box && (box.querySelector(':scope > .relative') || (pm && pm.parentElement));
    if (!box || !pm || !rel) return;
    if (!bpIsTwo(cfg.k)) {
      bpUnmountOne(st, true);
      if (!nfShown(box)) return;
      const main = box.closest('.image-gen-prompt-main');
      if (main && main.querySelector(`[data-nf-popt-row="1"] .nf-bp-modewrap[data-nf-bpk="${cfg.k}"]`)) {
        rel.querySelectorAll(':scope > .nf-bp-splitbtn').forEach((b) => b.remove());
        return;
      }
      let btn = rel.querySelector(':scope > .nf-bp-splitbtn');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nf-bp-splitbtn';
        btn.textContent = '2칸';
        btn.title = `${cfg.neg ? 'Undesired Content' : '베이스 프롬프트'}를 시각적으로 위/아래 2칸으로 나누기`;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          LAY[cfg.twoKey] = true;
          saveLay();
          applyCompact();
        });
        rel.appendChild(btn);
      }
      return;
    }
    if (!nfShown(box)) return;
    rel.querySelectorAll(':scope > .nf-bp-splitbtn').forEach((b) => b.remove());
    if (!st.host) bpBuildOne(st);
    [...rel.children].forEach((ch) => {
      if (ch === st.host) return;
      if (ch.getAttribute('data-nf-bp-hide') !== '1') ch.setAttribute('data-nf-bp-hide', '1');
    });
    if (st.host.parentElement !== rel) rel.appendChild(st.host);
    if (box.getAttribute(cfg.attr) !== '1') box.setAttribute(cfg.attr, '1');
    bpWatchPm(st, pm);
    bpPullOne(st);
    bpMirrorNativeWeights(st);
  }
  function bpMount() {
    bpMountOne(BPS.bp); // 안에서 강조 맞추기까지 함
    bpMountOne(BPS.uc);
  }
  function bpUnmount(keepBtn) {
    bpUnmountOne(BPS.bp, keepBtn);
    bpUnmountOne(BPS.uc, keepBtn);
    document.querySelectorAll('[data-nf-bp-hide]').forEach((x) => x.removeAttribute('data-nf-bp-hide'));
    document.querySelectorAll('[data-nf-bp-two], [data-nf-uc-two]').forEach((x) => { x.removeAttribute('data-nf-bp-two'); x.removeAttribute('data-nf-uc-two'); });
    if (!keepBtn) {
      document.querySelectorAll('.nf-bp-splitbtn').forEach((b) => b.remove());
      peClearHighlights();
    } else {
      peRefreshHighlights();
    }
  }
  // 그림 크게 보기 · 탭 고르기 창도 Esc 로 닫힘 (예전엔 뒤의 캐릭터 · 청크 시트가 대신 닫혔음)
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !UI.open || !isActive() || !root || document.getElementById('nai-folio-dialog')) return;
    const v = root.querySelector('.viewer:not(.savesheet)');
    if (!v || (v.classList.contains('tidy') && !v.classList.contains('cfg'))) return; // 정리 창은 스스로 닫힘
    e.preventDefault(); e.stopImmediatePropagation();
    v.remove(); renderTab();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !LAY.sec || !isActive() || S.compactUI === false) return;
    if (editableRoot(e.composedPath()[0])) return;
    cmFlushDirty();
    LAY.sec = ''; saveLay(); applyCompact();
  });
  /* ---------- 자주 쓰는 해상도 (Resolution 아래 칩 줄) ----------
   * '＋ 지금 크기 저장' 으로 담고, 칩을 누르면 NovelAI 가로 · 세로 칸에 바로 넣음. 칩 오른쪽 × 로 지움 */
  const RES_CSS = `:host{all:initial;display:block;visibility:inherit;margin:6px 0 2px}
.w{display:flex;flex-wrap:wrap;gap:6px;font-family:inherit}
button{all:unset;box-sizing:border-box;cursor:pointer;height:28px;padding:0 10px;border-radius:8px;font:600 12.5px/28px system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:rgba(255,255,255,.85);background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);display:inline-flex;align-items:center;gap:6px;transition:background .12s}
button:hover{background:rgba(255,255,255,.12)}
button.on{border-color:rgba(245,243,194,.6);color:#f5f3c2;background:rgba(245,243,194,.1)}
button.add{color:rgba(255,255,255,.6);border-style:dashed}
button i{font-style:normal;opacity:0;margin-right:-4px;padding:0 2px;border-radius:4px;transition:opacity .12s}
button:hover i{opacity:.6}button i:hover{opacity:1!important;background:rgba(255,255,255,.15)}`;
  let resHost = null;
  function resInputs() {
    const box = document.querySelector('[class*="image-gen-resolution"]');
    const ins = box ? [...box.querySelectorAll('input[type="number"]')] : [];
    return ins.length >= 2 ? { box, w: ins[0], h: ins[1] } : null;
  }
  function resSet(el, v) {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    el.focus();
    d.set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  }
  function resRender() {
    if (!resHost) return;
    const r = resInputs(), cur = r ? `${r.w.value}x${r.h.value}` : '';
    const list = Array.isArray(S.resPresets) ? S.resPresets : [];
    const sig = cur + '|' + JSON.stringify(list);
    if (resHost.__sig === sig) return;
    resHost.__sig = sig;
    resHost.shadowRoot.querySelector('.w').innerHTML = list.map(([w, h], i) => `<button type="button" data-i="${i}" class="${cur === `${w}x${h}` ? 'on' : ''}" title="${w} × ${h} 로 바꾸기">${w}×${h}<i data-del="${i}" title="지우기">×</i></button>`).join('') + `<button type="button" class="add" data-add title="지금 가로 × 세로를 자주 쓰는 크기로 저장">＋ 지금 크기 저장</button>`;
  }
  function resMount() {
    if (!isActive() || !location.pathname.startsWith('/image')) return;
    const r = resInputs();
    if (!r) return;
    if (!resHost) {
      resHost = document.createElement('div');
      resHost.id = 'nai-folio-res';
      const sr = resHost.attachShadow({ mode: 'open' });
      const sh = new CSSStyleSheet(); sh.replaceSync(RES_CSS); sr.adoptedStyleSheets = [sh];
      sr.innerHTML = '<div class="w"></div>';
      sr.addEventListener('click', async (e) => {
        const ri = resInputs();
        const del = e.target.closest('[data-del]');
        const list = Array.isArray(S.resPresets) ? [...S.resPresets] : [];
        if (del) { e.stopPropagation(); list.splice(+del.dataset.del, 1); await setS({ resPresets: list }); resRender(); return; }
        if (e.target.closest('[data-add]')) {
          if (!ri) return;
          const w = parseInt(ri.w.value, 10), h = parseInt(ri.h.value, 10);
          if (!w || !h) { toast('가로 · 세로 크기를 먼저 정해 주세요', 'info'); return; }
          if (list.some(([a, b]) => a === w && b === h)) { toast(`${w}×${h} 는 이미 있어요`, 'info', 1400); return; }
          list.push([w, h]);
          await setS({ resPresets: list.slice(-12) }); resRender(); toast(`${w}×${h} 를 저장했어요`, 'ok', 1200);
          return;
        }
        const b = e.target.closest('[data-i]');
        if (b && ri) { const [w, h] = list[+b.dataset.i] || []; if (w && h) { resSet(ri.w, w); resSet(ri.h, h); setTimeout(() => { resHost.__sig = ''; resRender(); }, 60); } }
      });
      ['keydown', 'keyup', 'keypress'].forEach((t) => resHost.addEventListener(t, (e) => e.stopPropagation()));
    }
    if (resHost.previousElementSibling !== r.box || !resHost.isConnected) r.box.after(resHost);
    resRender();
  }
  // 직접 크기를 바꾸면 칩 강조도 따라가게
  document.addEventListener('input', (e) => { const t = e.target; if (resHost && t && t.closest && t.closest('[class*="image-gen-resolution"]')) setTimeout(resRender, 0); }, true);
  function decorateBars() {
    applyCompact();
    try { resMount(); } catch (e) { /* NovelAI 화면이 바뀜 */ }
    const pending = !!(pendingIt && pendingIt.status !== 'saved' && pendingIt.status !== 'saving');
    // 일하는 쪽이 아니면(다른 벌이 일하는 중) 내 버튼만 치우고 손 뗌
    if (!isActive()) { document.querySelectorAll('.nais-save').forEach((b) => { if (b.dataset.owner === ME) dropBtn(b); }); return; }
    // 끊긴 옛 패널 · 양보한 다른 벌이 남긴 버튼은 치움.
    // 단, 이름표 없는 예전 버전이 살아 있어서 지워도 자꾸 다시 붙이면 서로 지우다 깜빡이니 그쪽에 맡김
    const ps = peers();
    let legacy = false;
    document.querySelectorAll('.nais-save').forEach((b) => {
      const o = b.dataset.owner || '';
      if (o === ME) return;
      if (!ps.has(o) && (killed.get(o) || 0) >= 3) { legacy = true; return; }
      killed.set(o, (killed.get(o) || 0) + 1);
      dropBtn(b);
    });
    if (legacy) { document.querySelectorAll('.nais-save').forEach((b) => { if (b.dataset.owner === ME) dropBtn(b); }); return; }
    for (const g of findToolGroups()) {
      if (skipGroup(g) || g.querySelector('.nais-save')) continue;
      const first = g.firstElementChild;
      let el;
      if (first && first.tagName === 'BUTTON') el = makeBarButton(first, null, () => saveFromImg(mainImage()));
      else {
        const wrap0 = [...g.children].find((c) => c.querySelector('button'));
        if (!wrap0) continue;
        el = makeBarButton(wrap0.querySelector('button'), wrap0, () => saveFromImg(mainImage()));
      }
      g.appendChild(el);
      fitOrDrop(g, el);
    }
    document.querySelectorAll(BAR_SEL).forEach((bar) => {
      if (bar.querySelector(':scope > .nais-save')) return;
      const ref = [...bar.querySelectorAll('button')].pop();
      bar.appendChild(makeBarButton(ref, null, () => saveFromImg(imageNear(bar))));
    });
    document.querySelectorAll('.nais-save').forEach((b) => { b.style.boxShadow = pending ? 'inset 0 0 0 1.5px #e9c46a' : ''; });
    if (fab) fab.classList.toggle('unsaved', pending);
  }
  const genImgs = (root) => [...root.querySelectorAll('img')].filter((i) => /^(blob|data):/.test(i.src) && i.naturalWidth >= 256);
  // 가운데 크게 떠 있는 그림 (화면에 그려진 크기가 제일 큰 것)
  // · 기록(History)에서 예전 그림을 고르면 NovelAI 가 새 그림 위에 겹쳐 띄우거나, 최신 그림을 투명 · 숨김으로 남겨 둠
  //   → 안 보이는 그림은 빼고, 크기가 같으면 실제로 맨 위에 그려진(마우스가 닿는) 그림을 고름
  function imgVisible(i) {
    const r = i.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    for (let el = i, k = 0; el && el.nodeType === 1 && k < 12; el = el.parentElement, k++) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false;
    }
    return true;
  }
  function onTop(i) {
    const r = i.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const stack = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    const firstImg = stack.find((e) => e.tagName === 'IMG' && /^(blob|data):/.test(e.src));
    return firstImg === i;
  }
  function mainImage() {
    const area = (i) => { const r = i.getBoundingClientRect(); return Math.round(r.width * r.height); };
    const side = visSide();
    const all = genImgs(document).filter((i) => !i.closest('.image-gen-history') && !i.closest('.image-gen-prompt-main') && !(side && side.contains(i)) && !i.closest('[id^="nai-folio"]'));
    const vis = all.filter(imgVisible);
    const pool = vis.length ? vis : all;
    if (!pool.length) return null;
    const max = Math.max(...pool.map(area));
    const big = pool.filter((i) => area(i) >= max * 0.9);
    return big.find(onTop) || big[big.length - 1];
  }
  // 마우스를 올린 그림의 줄이면 그 그림
  function imageNear(bar) {
    for (let el = bar.parentElement, k = 0; el && k < 8; el = el.parentElement, k++) {
      const imgs = genImgs(el);
      if (imgs.length) return imgs.sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)[0];
    }
    return mainImage();
  }
  async function saveFromImg(img) {
    if (!img) return openSaveSheet(R.items[0]);
    let blob = null;
    try { blob = await (await fetch(img.src)).blob(); } catch (e) {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      } catch (err) { /* 못 읽음 */ }
    }
    if (!blob) return openSaveSheet(R.items[0]);
    // 이번 접속에서 잡은 그림이면 그 기록(프롬프트 · 시드)을 그대로 씀
    // (예전엔 파일 크기만 비교해서 다른 그림이 잡힐 수 있었음 → 내용 해시로 확인)
    let hash = '';
    try { const hd = await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()); hash = [...new Uint8Array(hd)].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch (e) { /* 해시 못 냄 */ }
    let it = hash ? R.items.find((x) => x.hash === hash) : null;
    if (!it && !hash) it = R.items.find((x) => x.blob.size === blob.size);
    if (!it) {
      const kind = /webp/.test(blob.type) ? 'webp' : /jpe?g/.test(blob.type) ? 'jpeg' : 'png';
      it = { id: uid(), blob, url: URL.createObjectURL(blob), w: img.naturalWidth, h: img.naturalHeight, kind, hash, meta: null, n: 1, t: Date.now(), status: 'idle', path: '', via: '' };
      R.items.unshift(it);
    }
    openSaveSheet(it);
  }
  // 화면이 바뀔 때마다 (너무 자주는 말고) 다시 붙이기
  /* ---------- NovelAI 기본 청크 창(Prompt Chunks)에 하위 폴더 ----------
   * NovelAI 는 분류 한 단계만 됨 → 분류 안에 폴더 줄을 끼워 넣고, 청크는 CSS order 로 자리만 옮겨 보여 줌
   * (NovelAI 가 그린 요소는 옮기거나 지우지 않음 · NovelAI 에 저장된 청크도 그대로). 몇 단계든 됨
   * 저장: chrome.storage.local 'chunkSubs' = { subs: [{ id, cat, parent, name, open }], at: { 청크id: 폴더id } } */
  const CS = { d: null, loading: null, drag: null, pick: '' };
  const CS_CSS = `
.nf-csub{box-sizing:border-box;display:flex;align-items:center;gap:8px;height:30px;padding:0 8px 0 10px;border-radius:5px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);font-size:.8rem;font-weight:600;cursor:pointer;user-select:none}
.nf-csub:hover{background:rgba(255,255,255,.12)}
.nf-csub .cv{width:0;height:0;border-left:6px solid currentColor;border-top:4.5px solid transparent;border-bottom:4.5px solid transparent;flex:none;transition:transform .12s}
.nf-csub.open .cv{transform:rotate(90deg)}
.nf-csub .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nf-csub .ct{font-size:.75rem;opacity:.6}
.nf-csub.over{outline:2px solid rgba(245,243,194,.8);outline-offset:-1px}
[data-nf-cat][data-nf-out]{position:relative}
[data-nf-cat][data-nf-out]::after{content:'여기에 놓으면 폴더에서 빠져요';position:absolute;inset:0;display:grid;place-items:center;border-radius:4px;background:rgba(28,31,42,.92);outline:1.5px dashed rgba(245,243,194,.75);outline-offset:-3px;color:#f5f3c2;font-size:.8rem;font-weight:600;pointer-events:none}
.nf-csub.pick{background:rgba(245,243,194,.16);border-color:rgba(245,243,194,.6)}
.nf-csub button,.nf-csadd{all:unset;box-sizing:border-box;cursor:pointer;display:inline-grid;place-items:center;width:20px;height:20px;border-radius:4px;opacity:.5;flex:none}
.nf-csub button:hover,.nf-csadd:hover{opacity:1;background:rgba(255,255,255,.14)}
.nf-csub.pick button[data-cs="pick"]{opacity:1;color:#f5f3c2}
.nf-csub svg,.nf-csadd svg{width:14px;height:14px;display:block;pointer-events:none}
@media (prefers-reduced-motion:reduce){.nf-csub .cv{transition:none}}`;
  const CSI = {
    add: SVG('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>'),
    pick: SVG('<path d="m4 12 5 5L20 6"/>'),
    pen: SVG('<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    del: SVG('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'),
  };
  const csNorm = (d) => ({ subs: Array.isArray(d && d.subs) ? d.subs : [], at: (d && d.at) || {} });
  function csLoad() {
    if (!CS.loading) CS.loading = sget('chunkSubs').then((d) => { CS.d = csNorm(d.chunkSubs); csApply(); }).catch(() => { CS.loading = null; });
  }
  const csSave = () => { csApply(); return sset({ chunkSubs: CS.d }).catch(() => toast('청크 폴더를 저장하지 못했어요', 'err')); };
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.chunkSubs && CS.d) { CS.d = csNorm(ch.chunkSubs.newValue); csApply(); } }); } catch (e) { /* noop */ }
  // 화면의 분류 · 청크를 NovelAI 청크 목록의 아이디와 짝지음 (이름을 바꿔도 폴더가 풀리지 않게)
  function csScan() {
    const nat = Array.isArray(CK.native) ? CK.native.filter(Boolean) : null;
    if (!nat) return null;
    const byId = new Map(nat.map((x) => [String(x.id), x]));
    const seen = new Map(), out = [];
    document.querySelectorAll('button[title="Edit Category"]').forEach((eb) => {
      const head = eb.parentElement, group = head && head.parentElement;
      if (!group || !group.parentElement) return;
      const name = csLabel(head);
      const nth = seen.get(group.parentElement) || seen.set(group.parentElement, new Map()).get(group.parentElement);
      const i = nth.get(name) || 0; nth.set(name, i + 1);
      const cat = nat.filter((x) => x.isCategory && String(x.label || x.name || '') === name)[i];
      if (!cat) return;
      const btns = [...group.querySelectorAll('button[title="Edit Chunk"]')];
      const box = btns.length ? btns[0].parentElement.parentElement.parentElement : null;
      const order = (cat.childOrder || []).map(String), left = new Set(order);
      const chunks = btns.map((b, j) => {
        const el = b.parentElement, lab = csLabel(el), fit = (id) => left.has(id) && byId.get(id) && String(byId.get(id).label || '') === lab;
        const id = fit(order[j]) ? order[j] : order.find(fit) || '';
        left.delete(id);
        return { el, wrap: el.parentElement, id: id || 'L:' + lab, lab };
      });
      out.push({ id: String(cat.id), head, group, eb, box, chunks });
    });
    return out;
  }
  const csLabel = (el) => { const sp = [...el.children].filter((c) => c.tagName === 'SPAN' && !c.querySelector('div')); return sp.length ? sp[0].textContent.trim() : ''; };
  const csKids = (cat, parent) => CS.d.subs.filter((x) => x.cat === cat && (x.parent || '') === parent);
  const csRO = new WeakSet();
  // 줄바꿈되는 청크들을 폴더 깊이만큼 들여쓰기: 줄마다 첫 청크에만 왼쪽 여백을 줌 (폭이 바뀌면 다시 계산)
  function csIndent(box, runs) {
    box.__nfRuns = runs;
    const cs = getComputedStyle(box), W = box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0), gap = parseFloat(cs.columnGap) || 0;
    if (!(W > 60)) return;
    const w = runs.map((r) => r.els.map((e) => e.getBoundingClientRect().width));
    runs.forEach((r, i) => {
      let x = 0;
      r.els.forEach((e, j) => {
        const start = j === 0 || x + gap + w[i][j] > W + 0.1;
        x = start ? r.ind + w[i][j] : x + gap + w[i][j];
        const v = start && r.ind ? r.ind + 'px' : '';
        if (e.style.marginLeft !== v) e.style.marginLeft = v;
      });
    });
  }
  function csApply() {
    if (!isActive() || !document.querySelector('button[title="Edit Category"]')) return;
    if (!CS.d) { csLoad(); return; }
    const cats = csScan();
    if (!cats || !cats.length) { ckAsk(); return; }
    let st = document.getElementById('nai-folio-csub-css');
    if (!st) { st = document.createElement('style'); st.id = 'nai-folio-csub-css'; st.textContent = CS_CSS; (document.head || document.documentElement).appendChild(st); }
    for (const c of cats) {
      if (!c.head.querySelector(':scope > .nf-csadd')) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'nf-csadd'; b.title = '이 분류 안에 폴더 만들기'; b.innerHTML = CSI.add; b.dataset.cs = 'add';
        c.head.insertBefore(b, c.eb);
      }
      if (c.head.dataset.nfCat !== c.id) c.head.dataset.nfCat = c.id;
      if (!c.box) continue;
      const inSub = new Map();
      for (const k of c.chunks) {
        const sub = CS.d.subs.find((x) => x.id === CS.d.at[k.id] && x.cat === c.id);
        if (sub) { if (!inSub.has(sub.id)) inSub.set(sub.id, []); inSub.get(sub.id).push(k); }
        k.sub = sub || null;
      }
      const setO = (el, o, hide) => { const v = String(o); if (el.style.order !== v) el.style.order = v; const d = hide ? 'none' : ''; if (el.style.display !== d) el.style.display = d; };
      const live = new Set(), runs = [];
      let n = 1;
      const total = (id) => (inSub.get(id) || []).length + csKids(c.id, id).reduce((a, x) => a + total(x.id), 0);
      const walk = (parent, depth, hidden) => {
        for (const x of csKids(c.id, parent)) {
          live.add(x.id);
          let h = c.box.querySelector(`:scope > .nf-csub[data-sub="${x.id}"]`);
          if (!h) { h = document.createElement('div'); h.dataset.sub = x.id; h.className = 'nf-csub'; h.draggable = true; c.box.appendChild(h); }
          const cls = 'nf-csub' + (x.open !== false ? ' open' : '') + (CS.pick === x.id ? ' pick' : '');
          if (h.className !== cls) h.className = cls;
          const sig = x.name + '|' + total(x.id) + '|' + depth;
          if (h.dataset.sig !== sig) {
            h.dataset.sig = sig;
            h.title = '누르면 접기 · 펼치기 · 청크를 끌어다 놓으면 들어가고, 이 줄을 끌면 폴더째 옮겨져요';
            h.innerHTML = `<span class="cv"></span><span class="nm">${esc(x.name)}</span><span class="ct">${total(x.id)}</span><button type="button" data-cs="pick" title="청크 골라 담기 (켜고 청크를 누르면 들어가고, 다시 누르면 빠져요)">${CSI.pick}</button><button type="button" data-cs="add" title="이 폴더 안에 폴더 만들기">${CSI.add}</button><button type="button" data-cs="ren" title="폴더 이름">${CSI.pen}</button><button type="button" data-cs="del" title="폴더 지우기 (청크는 남아요)">${CSI.del}</button>`;
            h.style.flex = `0 0 calc(100% - ${depth * 14}px)`;
            h.style.marginLeft = depth * 14 + 'px';
          }
          setO(h, n++, hidden);
          const shut = hidden || x.open === false, own = inSub.get(x.id) || [];
          // 자기 청크를 먼저, 안쪽 폴더는 그 아래에 → 청크가 늘 자기 폴더 줄 바로 밑에 붙어 섞여 보이지 않음
          for (const k of own) setO(k.wrap, n++, shut);
          if (!shut && own.length) runs.push({ ind: (depth + 1) * 14, els: own.map((k) => k.wrap) });
          walk(x.id, depth + 1, shut);
        }
      };
      const any = csKids(c.id, '').length > 0, loose = c.chunks.filter((k) => !k.sub);
      for (const k of loose) setO(k.wrap, any ? n++ : '', false); // 폴더에 안 든 청크는 맨 위
      runs.push({ ind: 0, els: loose.map((k) => k.wrap) });
      walk('', 0, false);
      csIndent(c.box, runs);
      if (!csRO.has(c.box) && window.ResizeObserver) { csRO.add(c.box); new ResizeObserver(() => { if (c.box.isConnected && c.box.__nfRuns) csIndent(c.box, c.box.__nfRuns); }).observe(c.box); }
      const own = new Set(c.chunks.map((k) => k.wrap));
      for (const e of [...c.box.children]) {
        if (e.classList.contains('nf-csub')) { if (!live.has(e.dataset.sub)) e.remove(); }
        else if (!own.has(e)) { const v = any ? '9999' : ''; if (e.style.order !== v) e.style.order = v; } // NovelAI 의 맨 끝 놓는 자리
      }
    }
  }
  const CS_BTN = 'button[title="Edit Chunk"],button[title="Edit Category"]';
  const csTouched = (ms) => ms.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && !n.classList.contains('nf-csub') && n.querySelector(CS_BTN)));
  const csFind = (el) => { // 청크 요소 → { cat, id }
    const chip = el && el.closest && el.closest('[draggable="true"]');
    if (!chip || !chip.querySelector(':scope > button[title="Edit Chunk"]')) return null;
    for (const c of csScan() || []) { const k = c.chunks.find((x) => x.el === chip); if (k) return { cat: c.id, id: k.id, lab: k.lab }; }
    return null;
  };
  async function csAct(btn) {
    const a = btn.dataset.cs, h = btn.closest('.nf-csub'), x = h && CS.d && CS.d.subs.find((y) => y.id === h.dataset.sub);
    if (!CS.d) return;
    if (a === 'add') {
      const head = btn.closest('[data-nf-cat]'), cat = x ? x.cat : head && head.dataset.nfCat;
      if (!cat) return;
      const nm = await uiPrompt(x ? `'${x.name}' 안에 만들 폴더 이름` : '새 폴더 이름', '');
      if (!nm || !nm.trim()) return;
      const nw = { id: uid(), cat, parent: x ? x.id : '', name: nm.trim().slice(0, 40), open: true };
      CS.d.subs.push(nw);
      if (x) x.open = true;
      CS.pick = nw.id; // 만들자마자 골라 담을 수 있게
      await csSave();
      const c = (csScan() || []).find((y) => y.id === cat);
      if (c && (!c.box || !c.box.getClientRects().length) && c.head.getClientRects().length) c.head.click(); // 접힌 분류면 펼쳐서 보여 줌
      toast('폴더를 만들었어요 · 담을 청크를 누르세요 (✓ 를 다시 누르면 끝)', 'ok', 4000);
      return;
    }
    if (!x) return;
    if (a === 'pick') { CS.pick = CS.pick === x.id ? '' : x.id; if (CS.pick) { x.open = true; toast('담을 청크를 누르세요 · 다시 누르면 빠져요', 'info', 2200); } csSave(); return; }
    if (a === 'ren') { const nm = await uiPrompt('폴더 이름', x.name); const y = csUp(x.id); if (y && nm && nm.trim()) { y.name = nm.trim().slice(0, 40); csSave(); } return; } // 묻는 동안 다른 탭에서 바뀌었을 수 있어 다시 찾음
    if (a === 'del') {
      if (!await uiConfirm(`'${x.name}' 폴더를 지울까요?\n안에 든 청크와 폴더는 지워지지 않고 한 단계 위로 나와요`)) return;
      CS.d.subs.forEach((y) => { if (y.parent === x.id) y.parent = x.parent || ''; });
      for (const id of Object.keys(CS.d.at)) if (CS.d.at[id] === x.id) { if (x.parent) CS.d.at[id] = x.parent; else delete CS.d.at[id]; }
      CS.d.subs = CS.d.subs.filter((y) => y.id !== x.id);
      if (CS.pick === x.id) CS.pick = '';
      csSave();
    }
  }
  // NovelAI 보다 먼저 받아야 하므로 window 에서 잡음
  window.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest || !isActive()) return;
    const b = t.closest('.nf-csub button, .nf-csadd'), h = t.closest('.nf-csub');
    if (b || h) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (b) { csAct(b); return; }
      const x = CS.d && CS.d.subs.find((y) => y.id === h.dataset.sub);
      if (x) { x.open = x.open === false; csSave(); }
      return;
    }
    if (!CS.pick || t.closest('button[title="Edit Chunk"]')) return;
    const f = csFind(t), x = f && CS.d.subs.find((y) => y.id === CS.pick);
    if (!f || !x || x.cat !== f.cat) return;
    e.preventDefault(); e.stopImmediatePropagation(); // 고르는 중엔 프롬프트에 넣지 않음
    if (CS.d.at[f.id] === x.id) delete CS.d.at[f.id]; else CS.d.at[f.id] = x.id;
    csSave();
  }, true);
  // 고르기만 끝냄 — 같은 Esc 로 청크 탭까지 닫히지 않게 · 이름 묻는 창의 Esc 는 그 창 몫
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && CS.pick && isActive() && !document.getElementById('nai-folio-dialog')) { e.preventDefault(); e.stopImmediatePropagation(); CS.pick = ''; csApply(); } }, true);
  /* 끌어다 놓기: 폴더 줄이나 폴더 안에 놓으면 담고, 폴더 밖(분류 머리 · 밖의 청크 · 빈 자리)에 놓으면 뺌. 폴더 줄도 끌어서 옮길 수 있음.
   * 청크 자리에 놓으면 NovelAI 의 순서 바꾸기도 그대로 이어지게 막지 않음 → 놓은 자리로 감 */
  const csUp = (id) => CS.d.subs.find((y) => y.id === id) || null;
  const csMark = (h) => document.querySelectorAll('.nf-csub.over').forEach((x) => { if (x !== h) x.classList.remove('over'); });
  const csDragEnd = () => { CS.drag = null; csMark(null); document.querySelectorAll('[data-nf-out]').forEach((x) => x.removeAttribute('data-nf-out')); };
  window.addEventListener('dragstart', (e) => {
    csDragEnd();
    if (!isActive() || !CS.d || !e.target.closest) return;
    const h = e.target.closest('.nf-csub'), x = h && csUp(h.dataset.sub);
    if (x) {
      CS.drag = { cat: x.cat, sub: x.id, from: x.parent || '' };
      e.stopPropagation();
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-nai-folio-folder', x.id); } catch (err) { /* noop */ }
    } else {
      const f = csFind(e.target);
      if (!f) return;
      const sub = csUp(CS.d.at[f.id]);
      CS.drag = { ...f, from: sub && sub.cat === f.cat ? sub.id : '' };
    }
    const d = CS.drag;
    // 끌기 시작과 같은 순간에 화면을 바꾸면 크롬이 끌기를 취소할 수 있어 한 박자 뒤에
    if (d.from) setTimeout(() => { if (CS.drag === d) document.querySelectorAll('[data-nf-cat]').forEach((x) => { if (x.dataset.nfCat === d.cat) x.setAttribute('data-nf-out', ''); }); }, 0);
  }, true);
  window.addEventListener('dragend', csDragEnd, true);
  // 지금 가리키는 곳 → { to: 폴더 id | '' (폴더 밖), h: 강조할 폴더 줄, own: 확장이 처리할 자리 }
  const csDrop = (e) => {
    const g = CS.drag, t = e.target;
    if (!g || !t.closest) return null;
    let to = null, own = true;
    const h = t.closest('.nf-csub'), hd = t.closest('[data-nf-cat]');
    if (h) { const x = csUp(h.dataset.sub); if (x && x.cat === g.cat) to = x.id; }
    else if (hd) { if (hd.dataset.nfCat === g.cat) to = ''; }
    else {
      const c = (csScan() || []).find((y) => y.id === g.cat && y.box && y.box.contains(t));
      if (!c) return null;
      own = false;
      const k = c.chunks.find((y) => y.wrap.contains(t));
      let id = '';
      if (k) id = CS.d.at[k.id] || '';
      else for (const r of [...c.box.querySelectorAll(':scope > .nf-csub')].filter((y) => y.getClientRects().length).sort((a, b) => a.style.order - b.style.order)) if (r.getBoundingClientRect().top <= e.clientY) id = r.dataset.sub; // 빈 자리 → 바로 위 폴더
      const x = id && csUp(id);
      to = x && x.cat === g.cat ? x.id : '';
    }
    if (to === null || to === g.from) return null;
    if (g.sub) { own = true; for (let x = csUp(to); x; x = csUp(x.parent)) if (x.id === g.sub) return null; } // 자기 안으로는 못 들어감
    return { to, own, h: to ? [...document.querySelectorAll('.nf-csub')].find((y) => y.dataset.sub === to && y.getClientRects().length) : null };
  };
  window.addEventListener('dragover', (e) => {
    if (!CS.drag) return;
    const d = csDrop(e);
    csMark(d && d.h);
    if (!d) { if (CS.drag.sub) e.stopPropagation(); return; }
    e.preventDefault();
    if (d.own) { e.stopImmediatePropagation(); e.dataTransfer.dropEffect = 'move'; }
    if (d.h) d.h.classList.add('over');
  }, true);
  window.addEventListener('drop', (e) => {
    const g = CS.drag, d = g && csDrop(e);
    if (!d) { if (g && g.sub) { e.preventDefault(); e.stopPropagation(); } return; }
    e.preventDefault();
    if (d.own) e.stopImmediatePropagation();
    if (g.sub) {
      const x = csUp(g.sub);
      if (x) { x.parent = d.to; CS.d.subs = CS.d.subs.filter((y) => y !== x).concat(x); }
    } else if (d.to) CS.d.at[g.id] = d.to; else delete CS.d.at[g.id];
    csDragEnd();
    csSave();
  }, true);

  let barTimer = 0, pmPullT = 0;
  const OWN_UI = '#nai-studio-host,[id^="nai-folio"],.nf-ctabs,.nf-dock,.nf-acc,.nf-stabs,.nf-backdrop,.nf-bp-modewrap,.nais-save,.nf-ucre,.nf-csub';
  // 바뀐 곳이 전부 글자 칸(ProseMirror) 안이거나 확장 자체 화면이면 레이아웃 전체를 다시 돌리지 않음 (입력 · 생성 중 버벅임 줄이기)
  const mutRelevant = (ms) => {
    let pmOnly = true;
    for (const m of ms) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t || !t.closest) continue;
      if (t.closest(OWN_UI)) continue;
      if (t.closest('.ProseMirror')) continue;
      pmOnly = false;
      break;
    }
    return pmOnly ? 'pm' : 'all';
  };
  new MutationObserver((ms) => {
    if (!isActive()) return;
    if (mutRelevant(ms) === 'pm') {
      // 글자만 바뀜 → 2칸 편집칸만 NovelAI 쪽 바뀐 내용을 따라가게 (기록 불러오기 · 주사위 등)
      if (!pmPullT && S.compactUI !== false && typeof BPS !== 'undefined') pmPullT = setTimeout(() => { pmPullT = 0; for (const st of Object.values(BPS)) if (st.host && st.host.isConnected && !st.dirty) bpPullOne(st); }, 250);
      return;
    }
    if (csTouched(ms)) try { csApply(); } catch (e) { /* NovelAI 청크 창 모양이 바뀜 */ } // 그려지기 전에 바로 맞춤 (폴더가 늦게 나타나며 깜빡이지 않게)
    if (barTimer) return;
    barTimer = setTimeout(() => {
      barTimer = 0;
      if (!document.body) return;
      decorateBars();
      const det = ucDetached();
      if (det !== ucDetLast) { const first = ucDetLast === null; ucDetLast = det; if (!first || det) { if (det && typeof bpFlush === 'function') bpFlush(); applyCompact(); } }
    }, 300);
  }).observe(document.documentElement, { childList: true, subtree: true });
  // 일하는 쪽이 바뀌면: 넘겨받은 쪽은 패널 · 버튼 · 설정을 다시 붙이고, 넘겨준 쪽은 숨음
  onLeaderChange = (on) => {
    if (host) host.style.display = location.pathname.startsWith('/image') && showMine() ? '' : 'none';
    decorateBars();
    if (on) { postCfg(); loadRecent(); }
  };

  /* ---------- 골라서 저장 (폴더 · 이름 · 형식 정하기) ---------- */
  // 지난번에 고른 폴더: { dir, rule: 그때 규칙 폴더, t: 그 그림의 시각 } — 날짜가 바뀌면 그 안의 날짜도 오늘로 바꿔서 보여 줌
  // (예전엔 글자 그대로 기억해서, 자정이 지나도 어제 날짜 폴더가 나와 '규칙대로'를 매번 눌러야 했음)
  let lastPick = null, lastPickDir = null;
  function pickDirFor(rule, t) {
    const p = lastPick;
    if (!p) return null;
    if (p.dir === p.rule) return rule;
    if (p.rule && p.dir.startsWith(p.rule + '/')) return rule + p.dir.slice(p.rule.length);
    const f = (x) => { const d = new Date(x), z = (n) => String(n).padStart(2, '0'); return [`${d.getFullYear()}`, z(d.getMonth() + 1), z(d.getDate())]; };
    const [y0, m0, d0] = f(p.t), [y1, m1, d1] = f(t || Date.now());
    if (y0 + m0 + d0 === y1 + m1 + d1) return p.dir;
    return p.dir.split(`${y0}-${m0}-${d0}`).join(`${y1}-${m1}-${d1}`).split(`${y0}${m0}${d0}`).join(`${y1}${m1}${d1}`)
      .split('/').map((s, i, a) => (s === `${y0}-${m0}` ? `${y1}-${m1}` : s === d0 && (a[i - 1] === m0 || a[i - 1] === `${y0}-${m0}`) ? d1 : s === m0 && a[i - 1] === y0 ? m1 : s === y0 && a[i + 1] === m0 ? y1 : s)).join('/');
  }
  let cachedSaveDirs = [];
  try { const p = JSON.parse(sessionStorage.getItem('nai-studio-pickdir') || 'null'); if (p && typeof p.dir === 'string') lastPick = p; } catch (e) { /* 예전 형식 · 없음 */ }
  const FMT = { jpeg: ['JPG', 'jpg'], png: ['PNG', 'png'], webp: ['WebP', 'webp'] };
  async function openSaveSheet(it) {
    if (!it) { toast('아직 이번 접속에서 생성한 그림이 없어요', 'info'); return; }
    // 패널이 닫혀 있다가 이 창 때문에 열린 거면, 저장 · 닫기 때 패널도 같이 닫음
    const tdOpen = root.querySelector('.viewer.tidy:not(.cfg)');
    const autoOpened = !UI.open || !!(tdOpen && !tdOpen.__wasOpen); // 정리 창 때문에 열려 있던 패널도 끝나면 닫음
    if (!UI.open && tdOpen) tdOpen.remove();
    if (!UI.open) togglePanel(true);
    const pnl = root.querySelector('.panel');
    pnl.querySelectorAll('.viewer').forEach((v) => v.remove());
    const v = document.createElement('div');
    v.className = 'viewer savesheet';
    v.innerHTML = `<div class="vh"><span class="grow nm">골라서 저장</span><button class="ib" data-s="close" title="닫기 (Esc)">${icon('x')}</button></div><div class="vb"><div class="empty">불러오는 중…</div></div>`;
    pnl.appendChild(v);
    setupDrag(pnl, 'pos', null, v.querySelector('.vh'));
    const closeSheet = () => { v.remove(); if (autoOpened && UI.open) togglePanel(false); };
    let mode = S.saveMode === 'convert' ? 'convert' : 'original';
    // 폴더 목록 스캔을 기다리지 않고 저장 이름 · 규칙을 즉시 받아 창을 바로 띄움
    const tg = await send({ type: 'saveTarget', kind: it.kind, meta: it.meta, t: it.t, n: it.n, w: it.w, h: it.h, hash: it.hash, mode, skipDirs: true });
    if (!v.isConnected) return;
    if (!tg.ok) { closeSheet(); toast('저장 위치를 못 읽었어요', 'err'); return; }
    const conv = FMT[S.convFormat] || (S.convFormat === 'original' ? FMT[it.kind] : FMT.webp);
    const extOf = () => '.' + (mode === 'convert' ? conv[1] : FMT[it.kind] ? FMT[it.kind][1] : 'png');
    const base = S.saveDest === 'drive' ? '드라이브/NAI Folio/' : tg.folder ? tg.folder + '/' : `다운로드/${tg.dlFolder || 'NovelAI'}/`;
    let dirs = cachedSaveDirs.slice();
    lastPickDir = pickDirFor(tg.subdir, it.t);
    const startDir = lastPickDir != null ? lastPickDir : tg.subdir;
    v.querySelector('.vb').innerHTML = `<img class="vimg" src="${it.url}" alt="" style="max-height:210px;object-fit:contain">
      <div class="lbl" style="margin-top:12px">폴더 ${tip('비우면 맨 위에 저장해요. 없는 폴더는 새로 만들어요. / 로 나누면 폴더 안의 폴더')}<span class="grow"></span><button class="btn sm" data-s="newdir" title="지금 폴더 안에 새 폴더 만들기">${icon('plus')} 새 폴더</button></div>
      <div class="pathin"><span>${esc(base)}</span><input class="in" data-s="dir" value="${esc(startDir)}" placeholder="(맨 위)" spellcheck="false"></div>
      <div class="newhint" data-s="newhint" hidden></div>
      <div class="dchips" data-s="chips"></div>
      <div class="lbl" style="margin-top:10px">파일 이름</div>
      <div class="pathin"><input class="in" data-s="name" value="${esc(tg.name)}" spellcheck="false"><span data-s="ext">${extOf()}</span></div>
      <div class="lbl" style="margin-top:10px">형식</div>
      <div class="seg" data-s="mode"><button data-m="original" class="${mode === 'original' ? 'on' : ''}">원본 그대로</button><button data-m="convert" class="${mode === 'convert' ? 'on' : ''}">메타 제거 ${conv[0]}</button></div>`;
    const foot = document.createElement('div');
    foot.className = 'vf';
    foot.innerHTML = `<button class="btn sm" data-s="default" title="설정의 폴더 나누기 · 파일 이름 규칙으로">규칙대로</button><span class="grow"></span><button class="btn pri" data-s="save">${icon('download')} 저장 <kbd>Enter</kbd></button>`;
    v.appendChild(foot);
    const dirIn = v.querySelector('[data-s="dir"]'), nameIn = v.querySelector('[data-s="name"]'), chips = v.querySelector('[data-s="chips"]');
    let typed = false;
    const drawChips = () => {
      const q = typed ? dirIn.value.trim().toLowerCase() : '';
      const list = [...new Set([tg.subdir, lastPickDir, ...dirs].filter((d) => d != null && d !== ''))]
        .filter((d) => !q || d.toLowerCase().includes(q) && d.toLowerCase() !== q).slice(0, 12);
      chips.innerHTML = list.map((d) => `<button data-dir="${esc(d)}" title="${esc(d)}">${icon('folder')}${esc(d)}${d === tg.subdir ? ' <small>규칙</small>' : d === lastPickDir ? ' <small>지난번</small>' : ''}</button>`).join('');
    };
    // 아직 없는 폴더면 '새로 만들어요' 표시
    const hint = v.querySelector('[data-s="newhint"]');
    const updHint = () => {
      const d = dirIn.value.trim().replace(/^\/+|\/+$/g, '');
      const isNew = !!d && !dirs.includes(d);
      hint.hidden = !isNew;
      if (isNew) hint.innerHTML = `${icon('folder')} 새 폴더로 만들어요 · <b>${esc(d)}</b>`;
    };
    drawChips();
    updHint();
    nameIn.focus();
    nameIn.select();
    // 폴더 목록은 뒤에서 조용히 갱신 (UI 입력을 막지 않음)
    if (tg.folder) {
      send({ type: 'lib', op: 'dirs', fresh: false }).then((r) => {
        if (!v.isConnected || !r || !r.ok || !Array.isArray(r.dirs)) return;
        dirs = r.dirs;
        cachedSaveDirs = r.dirs;
        drawChips();
        updHint();
      });
    }
    const doSave = async () => {
      const subdir = dirIn.value.trim().replace(/^\/+|\/+$/g, '');
      const name = nameIn.value.trim();
      if (!name) { nameIn.focus(); return; }
      lastPickDir = subdir;
      lastPick = { dir: subdir, rule: tg.subdir, t: it.t || Date.now() };
      if (subdir && !cachedSaveDirs.includes(subdir)) { cachedSaveDirs.push(subdir); cachedSaveDirs.sort(); }
      try { sessionStorage.setItem('nai-studio-pickdir', JSON.stringify(lastPick)); } catch (e) { /* 없음 */ }
      closeSheet();
      await saveItem(it, true, { subdir, name, mode });
    };
    dirIn.addEventListener('input', () => { typed = true; drawChips(); updHint(); });
    v.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
      else if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') { e.preventDefault(); doSave(); }
    });
    v.addEventListener('click', (e) => {
      const c = e.target.closest('[data-dir]');
      if (c) { dirIn.value = c.dataset.dir; updHint(); nameIn.focus(); return; }
      const m = e.target.closest('[data-m]');
      if (m) {
        mode = m.dataset.m;
        v.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', x === m));
        v.querySelector('[data-s="ext"]').textContent = extOf();
        return;
      }
      const b = e.target.closest('[data-s]');
      if (!b) return;
      if (b.dataset.s === 'close') closeSheet();
      else if (b.dataset.s === 'save') doSave();
      else if (b.dataset.s === 'default') { dirIn.value = tg.subdir; nameIn.value = tg.name; drawChips(); updHint(); }
      else if (b.dataset.s === 'newdir') {
        // 지금 칸에 있는 폴더 안에 새 이름을 바로 이어 쓸 수 있게
        const cur = dirIn.value.trim().replace(/\/+$/, '');
        dirIn.value = cur ? cur + '/' : '';
        dirIn.placeholder = '새 폴더 이름';
        typed = true;
        drawChips();
        updHint();
        dirIn.focus();
        dirIn.setSelectionRange(dirIn.value.length, dirIn.value.length);
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 프롬프트 칸 다루기
   * ------------------------------------------------------------------ */
  let lastEditable = null, lastEditableAt = 0;
  function editableRoot(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === 'TEXTAREA') return el;
    if (el.tagName === 'INPUT' && /^(text|search|)$/i.test(el.type || '')) return el;
    if (el.isContentEditable) {
      let r = el;
      while (r.parentElement && r.parentElement.isContentEditable) r = r.parentElement;
      return r;
    }
    return null;
  }
  document.addEventListener('focusin', (e) => {
    if (!isActive()) return;
    const path = e.composedPath();
    if (host && path.includes(host)) return;
    if (path.some((n) => n.id && /^nai-folio-/.test(n.id))) return; // 캐릭터 · 조각 시트의 입력칸은 제외
    const r = editableRoot(path[0]);
    if (r) {
      lastEditable = r; lastEditableAt = Date.now();
      if (CM.lastTarget) { CM.lastTarget = null; ckRender(); }
      if (UI.open && UI.tab === 'translate') updateTargetLabel();
    }
  }, true);
  const findPromptTarget = () => (lastEditable && lastEditable.isConnected ? lastEditable : document.querySelector('.ProseMirror[contenteditable="true"]') || document.querySelector('[contenteditable="true"]'));
  const isTextField = (el) => el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
  function selectNodeContents(el, collapseEnd) {
    const r = document.createRange();
    r.selectNodeContents(el);
    if (collapseEnd) r.collapse(false);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
  function execInsert(el, text) {
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (ok) return true;
    if (isTextField(el)) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const v = el.value, a = el.selectionStart, b = el.selectionEnd;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v.slice(0, a) + text + v.slice(b));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    return false;
  }


  function insertIntoPage(text, mode) {
    const bpAct = typeof bpActivePane === 'function' ? bpActivePane() : null;
    if (bpAct) {
      if (mode === 'replace') {
        bpAct.pe.innerHTML = peHtml(text);
        bpAct.pe.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        // '끝에 추가'인데 커서가 앞에 있으면 쉼표 없이 맨 앞에 붙던 문제 → 늘 맨 끝으로
        const len = peSrc(bpAct.pe).length;
        bpAct.pe.focus({ preventScroll: true });
        peSetOffsets(bpAct.pe, len, len);
        peInsert(bpAct.pe, peHtml(text), true);
      }
      bpFlushOne(bpAct.st);
      toast(mode === 'replace' ? `${bpAct.title}을 교체했어요` : `${bpAct.title} 끝에 추가했어요`, 'ok');
      return;
    }
    const el = findPromptTarget();
    if (!el) { toast('NovelAI 프롬프트 칸을 한 번 클릭한 뒤 다시 눌러 주세요', 'err'); return; }
    el.focus();
    const tf = isTextField(el);
    const cur = tf ? el.value : el.innerText || '';
    if (mode === 'replace') {
      if (tf) el.select(); else selectNodeContents(el, false);
    } else {
      if (tf) el.setSelectionRange(el.value.length, el.value.length); else selectNodeContents(el, true);
      const trimmed = cur.replace(/\s+$/, '');
      if (trimmed && !/,$/.test(trimmed)) text = ', ' + text;
      else if (trimmed && !/\s$/.test(cur)) text = ' ' + text;
    }
    if (execInsert(el, text)) toast(mode === 'replace' ? '프롬프트를 교체했어요' : '프롬프트 끝에 추가했어요', 'ok');
    else { copyText(text, true); toast('직접 넣기 실패 → 클립보드에 복사했어요 (Ctrl+V)', 'err'); }
  }
  const readField = (el) => (isTextField(el) ? el.value : el.classList.contains('ProseMirror') ? srcPlain(pmToSrc(el)) : el.innerText || '');
  async function inlineTranslate(all) {
    let el = editableRoot(document.activeElement);
    if (!el && all) el = findPromptTarget();
    if (!el) { toast('프롬프트 칸에서 한글을 드래그하고 Alt+Q 를 눌러 주세요', 'info'); return; }
    const tf = isTextField(el);
    // 칸 전체 번역: 글자 조각마다 따로 → 청크 블록은 건드리지 않음
    if (all && !tf) {
      const todo = textNodesOf(el).map((n) => n.nodeValue).filter((t) => HANGUL.test(t) && t.trim());
      if (!todo.length) { toast('한글이 없어서 번역할 게 없어요', 'info'); return; }
      toast('번역 중…', 'info', 900);
      let jobs = 0;
      for (const src of todo) {
        const res = await send({ type: 'translate', text: src });
        if (!res.ok) { toast(res.error === 'invalidated' ? '확장 프로그램이 업데이트됐어요. 새로고침해 주세요' : '번역 실패: ' + res.error, 'err'); return; }
        const node = textNodesOf(el).find((n) => n.nodeValue === src);
        if (node && res.r.output !== src) { replaceText(el, node, 0, src.length, res.r.output); jobs += res.r.jobs.length; }
      }
      toast(`번역 완료 · ${jobs}개 조각`, 'ok');
      return;
    }
    let text, range = null, ss = 0, se = 0;
    if (all) text = el.value.replace(/\n+$/, '');
    else if (tf) { ss = el.selectionStart; se = el.selectionEnd; text = el.value.slice(ss, se); }
    else {
      const sel = window.getSelection();
      text = String(sel);
      if (sel.rangeCount) range = sel.getRangeAt(0).cloneRange();
    }
    if (!text.trim()) { toast(all ? '칸이 비어 있어요' : '번역할 부분을 드래그해서 선택해 주세요', 'info'); return; }
    if (!HANGUL.test(text)) { toast('한글이 없어서 번역할 게 없어요', 'info'); return; }
    toast('번역 중…', 'info', 900);
    const res = await send({ type: 'translate', text });
    if (!res.ok) { toast(res.error === 'invalidated' ? '확장 프로그램이 업데이트됐어요. 새로고침해 주세요' : '번역 실패: ' + res.error, 'err'); return; }
    el.focus();
    if (all) { if (tf) el.select(); else selectNodeContents(el, false); }
    else if (tf) el.setSelectionRange(ss, se);
    else if (range) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); }
    if (!execInsert(el, res.r.output)) { copyText(res.r.output, true); toast('직접 넣기 실패 → 클립보드에 복사했어요', 'err'); }
    else toast(`번역 완료 · ${res.r.jobs.length}개 조각`, 'ok');
  }

  /* ------------------------------------------------------------------ *
   * UI
   * ------------------------------------------------------------------ */
  const ICONS = {
    sparkle: '<path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6z"/><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    languages: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
    at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
    sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    checks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
    tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".6"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    replace: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  };
  const icon = (n, fill) => `<svg viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{--paper:#f4efe4;--paper-dk:#ebe4d4;--panel:#fbf8f1;--hover:#e9e1d0;--line:#e0d7c5;--line2:#cbbfa8;--fg:#2b2925;--mut:#645d52;--dim:#9a9182;--acc: #33598e;--acc-bg: rgba(51,89,142,.08);--bad-bg: rgba(184,67,47,.07);--bad-line: rgba(184,67,47,.45);--neg: #8a6a34;--acc-line: rgba(51,89,142,.42);--ok:#4c7a48;--bad:#b8432f;--on:#fbf8f1;--tape:rgba(222,199,128,.62);--note:#f7e9a6;--rule:rgba(160,140,105,.14);--sheet:#fffdf8;--sheet-a:rgba(255,253,248,.92);--wash:rgba(255,255,255,.45);--pri-hover:#3a3732;--on-line:rgba(251,248,241,.35);--margin:rgba(51,89,142,.2);--backdrop:rgba(236,229,214,.97);--blue:#4a5f86;--note-fg:#3b3524;--note-ic:#8a7b4a;--note-err:#f6d5c8;--scroll:#cfc4af;
  --serif:"Gowun Batang","Nanum Myeongjo","Noto Serif KR",Batang,"바탕",serif;--mono:"IBM Plex Mono",ui-monospace,Consolas,monospace;
  font-family:"Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;font-size:13px;line-height:1.5;color:var(--fg);color-scheme:light;-webkit-font-smoothing:antialiased}
.root.dark{--paper:#1c1a17;--paper-dk:#161512;--panel:#23211d;--panel2:#29261f;--hover:#302d26;--line:#36322b;--line2:#4b463c;--fg:#ebe4d4;--mut:#b3aa96;--dim:#7f7766;--acc:#8fb0e3;--acc-bg:rgba(143,176,227,.1);--acc-line:rgba(143,176,227,.5);--bad-bg:rgba(226,126,100,.1);--bad-line:rgba(226,126,100,.55);--neg:#cfae6e;--ok:#93c08a;--bad:#e27e64;--on:#1c1a17;--tape:rgba(196,172,104,.34);--note:#d8c673;--rule:rgba(235,228,212,.055);--sheet:#2a2722;--sheet-a:rgba(42,39,34,.94);--wash:rgba(255,255,255,.04);--pri-hover:#fff8ea;--on-line:rgba(28,26,23,.3);--margin:rgba(143,176,227,.22);--backdrop:rgba(18,17,15,.97);--blue:#8ea3cc;--note-fg:#2a2618;--note-ic:#5d5330;--note-err:#e3a594;--scroll:#4b463c;color-scheme:dark}
button,input,select,textarea{font-family:inherit}
svg{stroke-width:1.8}
.fab{all:unset;position:fixed;right:22px;bottom:22px;z-index:2147483600;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;color:var(--acc);touch-action:none;background:var(--panel);border:1.5px solid var(--fg);box-shadow:3px 3px 0 var(--fg);transform:rotate(-3deg);transition:transform .15s,box-shadow .15s}
.fab::before{content:"";position:absolute;top:-8px;left:50%;width:30px;height:12px;background:var(--tape);transform:translateX(-50%) rotate(6deg)}
.fab:hover{transform:rotate(0) translate(-1px,-1px);box-shadow:4px 4px 0 var(--fg)}
.fab.open{transform:rotate(0) translate(2px,2px);box-shadow:1px 1px 0 var(--fg)}
.fab svg{width:20px;height:20px}
.fab .badge{position:absolute;top:-9px;right:-10px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:var(--panel);color:var(--acc);border:1.5px solid var(--acc);font:700 11px/17px "IBM Plex Mono",Consolas,monospace;text-align:center;display:none;transform:rotate(8deg)}
.fab .dot{position:absolute;bottom:4px;right:4px;width:6px;height:6px;border-radius:50%;background:var(--ok);display:none}
.fab .dot.warn{background:var(--bad)}
.panel{position:fixed;right:22px;bottom:80px;z-index:2147483601;width:410px;max-width:calc(100vw - 24px);height:min(620px,calc(100vh - 104px));display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--line2);box-shadow:0 2px 4px rgba(60,40,10,.2),0 26px 50px -18px rgba(0,0,0,.55);animation:fade .15s}
.panel::before{content:"";position:absolute;z-index:3;top:-9px;left:50%;width:84px;height:18px;background:var(--tape);transform:translateX(-50%) rotate(-2deg);pointer-events:none}
.panel[hidden]{display:none}
@keyframes fade{from{opacity:0}}
.hd{display:flex;align-items:center;gap:9px;padding:14px 8px 11px 16px;cursor:move;user-select:none;border-bottom:1.5px solid var(--line2)}
.logo{width:24px;height:24px;display:grid;place-items:center;color:var(--acc);border:1.5px solid var(--acc);transform:rotate(-5deg)}
.logo svg{width:12px;height:12px}
.ttl{font-family:var(--serif);font-weight:700;font-size:15.5px;line-height:1.2}
.sub{font-size:11.5px;color:var(--mut);font-family:var(--serif);font-style:italic;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.grow{flex:1;min-width:0}
.ac{position:fixed;z-index:2147483603;width:340px;max-width:calc(100vw - 16px);padding:4px;background:var(--panel);border:1px solid var(--line2);box-shadow:0 2px 3px rgba(60,40,10,.18),0 14px 30px -12px rgba(0,0,0,.5);font-family:"Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif}
.ac[hidden]{display:none}
.aci{display:flex;flex-direction:column;gap:1px;padding:6px 9px;cursor:pointer;border-left:2px solid transparent}
.aci b{color:var(--fg);font-size:13px;font-family:var(--serif)}
.aci span{font-family:var(--mono);font-size:11px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci.on,.aci:hover{background:var(--paper);border-left-color:var(--acc)}
.aci.on b{color:var(--acc)}
.acf{font-size:11px;color:var(--dim);padding:6px 9px 3px;border-top:1px dashed var(--line2);margin-top:3px;font-family:var(--serif);font-style:italic}
.snt{display:inline-flex;align-items:center;height:32px;padding:0 2px 0 6px;color:var(--acc);font-weight:700;font-size:16px;font-family:var(--serif)}
.tabs{display:flex;gap:1px;padding:8px 10px 0;border-bottom:1px solid var(--line2);background:var(--paper-dk)}
.tab{all:unset;cursor:pointer;display:flex;align-items:center;gap:5px;padding:6px 8px;color:var(--mut);font-size:12.5px;font-family:var(--serif);border:1px solid transparent;border-bottom:0;border-radius:3px 3px 0 0;margin-bottom:-1px;position:relative;white-space:nowrap}
.tab:hover{color:var(--fg)}
.tab.on{color:var(--fg);background:var(--panel);border-color:var(--line2);font-weight:700}
.tab svg{width:13px;height:13px}
.tab.on svg{color:var(--acc)}
.tabs.many .tab:not(.on) span:not(.nb){display:none}.tabs .tabcfg{width:24px;height:24px;margin-bottom:3px;align-self:center}.tabs .tabcfg svg{width:14px;height:14px}
.tcf{display:flex;align-items:center;gap:9px;padding:8px 8px 8px 12px}.tcf>svg{width:15px;height:15px;flex:none;color:var(--acc)}.tcf b{display:block;font-family:var(--serif);font-size:13px;line-height:1.35}.tcf small{display:block;font-size:11.5px;color:var(--mut);line-height:1.35}.tcf.off>svg,.tcf.off .grow{opacity:.55}.tcf .ib[disabled]{opacity:.25;pointer-events:none}
.fv{all:unset;position:absolute;z-index:2;left:7px;top:7px;width:22px;height:22px;display:grid;place-items:center;cursor:pointer;color:var(--mut);background:var(--sheet-a);border-radius:50%;opacity:0;transition:opacity .12s}
.fv svg{width:13px;height:13px}.gi:hover .fv,.fv:focus-visible,.fv.on{opacity:1}.fv.on{color:var(--acc)}.fv:hover{color:var(--acc)}@media (hover:none){.fv{opacity:1}}
.tagc{display:flex;flex-wrap:wrap;gap:5px}.tagc .btn .n{font-family:var(--mono);font-size:10.5px;color:var(--dim)}
.tab .nb{font-family:var(--mono);font-size:10px;color:var(--acc)}
.bd{flex:1;overflow-y:auto;padding:14px 14px 20px 26px;display:flex;flex-direction:column;gap:12px;scrollbar-width:thin;scrollbar-color:var(--scroll) transparent;
  background-image:linear-gradient(90deg,transparent 15px,var(--margin) 15px,var(--margin) 16px,transparent 16px),repeating-linear-gradient(transparent 0 25px,var(--rule) 25px 26px);background-attachment:local}
.bd>div:empty{display:none}
.card{background:var(--sheet);border:1px solid var(--line);padding:12px;box-shadow:0 1px 2px rgba(80,60,20,.07)}
.lbl{display:flex;align-items:center;gap:6px;font-family:var(--serif);font-size:13px;font-weight:700;color:var(--mut);margin-bottom:8px}
.ta,.in{width:100%;background:var(--sheet);border:1px solid var(--line2);border-radius:2px;color:var(--fg);font-size:13px;outline:none}
.ta{min-height:92px;resize:vertical;padding:4px 10px;line-height:26px;background-image:repeating-linear-gradient(var(--sheet) 0 25px,var(--line) 25px 26px);background-attachment:local}
.ta.out{min-height:70px;font-family:var(--mono);font-size:12.5px}
.in{height:32px;padding:0 10px}
.ta:focus,.in:focus{border-color:var(--fg)}
.ta::placeholder,.in::placeholder{color:var(--dim);font-style:italic}
.row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ta+.row{margin-top:8px}
.btn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 11px;border-radius:3px;font-size:12.5px;color:var(--fg);background:var(--panel);border:1px solid var(--line2);white-space:nowrap}
.btn:hover{background:var(--sheet);border-color:var(--mut)}
.btn:active{transform:translateY(1px)}
.btn.pri{color:var(--on);background:var(--fg);border-color:var(--fg);box-shadow:2px 2px 0 var(--acc-line)}
.btn.pri:hover{background:var(--pri-hover)}
.btn.wide{width:100%;height:34px}
.btn.danger{color:var(--bad);border-color:var(--bad-line)}
.btn[disabled]{opacity:.4;pointer-events:none}
.btn svg{width:14px;height:14px}
.btn.sm{height:26px;padding:0 8px;font-size:12px}
.btn.sm svg{width:13px;height:13px}
kbd{font:500 10.5px/1 var(--mono);padding:2px 5px;border-radius:2px;background:var(--panel);border:1px solid var(--line2);border-bottom-width:2px;color:var(--mut)}
.btn.pri kbd{background:transparent;border-color:var(--on-line);color:var(--on)}
.ib{all:unset;cursor:pointer;width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:3px;color:var(--dim)}
.ib:hover{background:var(--hover);color:var(--fg)}
.ib svg{width:15px;height:15px}
.ib.on{color:var(--acc)}
.ib.del:hover{color:var(--bad)}
.sw{position:relative;width:34px;height:19px;flex:none;display:inline-block}
.sw input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer;z-index:1}
.sw span{position:absolute;inset:0;border-radius:10px;border:1.5px solid var(--mut);background:var(--panel)}
.sw span::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--mut);transition:transform .15s,background .15s}
.sw input:checked+span{background:var(--fg);border-color:var(--fg)}
.sw input:checked+span::after{transform:translateX(15px);background:var(--on)}
.mini{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;color:var(--mut);cursor:pointer;font-family:var(--serif)}
.seg{display:inline-flex;background:var(--panel);border:1px solid var(--line2);border-radius:3px;overflow:hidden}
.seg button{all:unset;cursor:pointer;padding:3px 9px;font-size:12px;color:var(--mut);border-right:1px solid var(--line)}
.seg button:last-child{border-right:0}
.seg button:hover{color:var(--fg);background:var(--sheet)}
.seg button.on{background:var(--fg);color:var(--on)}
.chips{display:flex;flex-direction:column;gap:5px}
.chip{display:flex;align-items:center;gap:8px;padding:2px 3px 2px 10px;background:var(--sheet);border:1px solid var(--line)}
.chip .src{flex:0 1 38%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--serif)}
.chip .arr{color:var(--dim);flex:none}.chip .arr svg{width:12px;height:12px;display:block}
.chip input{all:unset;flex:1;min-width:0;padding:5px 7px;color:var(--acc);font-family:var(--mono);font-size:12px;border-bottom:1px dashed transparent}
.chip input:focus{border-bottom-color:var(--acc-line)}
.k{font-size:10.5px;padding:0 5px;border-radius:2px;flex:none;border:1px solid currentColor;color:var(--mut);line-height:16px}
.k.dict{color:var(--ok)}.k.cache{color:var(--mut)}.k.mt{color:var(--dim)}
.k.gen{color:var(--acc);transform:rotate(-2deg)}.k.tr{color:var(--blue)}
.tip{font-size:12.5px;color:var(--mut);padding:2px 0 2px 12px;border-left:2px solid var(--acc-line);line-height:1.7;font-family:var(--serif)}
.tip b{color:var(--fg)}
.search{position:relative}
.search svg{position:absolute;left:10px;top:50%;width:14px;height:14px;transform:translateY(-50%);color:var(--dim)}
.search .in{padding-left:31px}
.list{display:flex;flex-direction:column;gap:8px}
.hi{padding:10px 12px;background:var(--sheet);border:1px solid var(--line);box-shadow:0 1px 2px rgba(80,60,20,.06)}
.hi.fav{border-left:2px solid var(--acc)}
.hi-top{display:flex;align-items:center;gap:7px;margin-bottom:5px}
.hi-top .time{font-size:12px;color:var(--mut);font-family:var(--serif);font-style:italic}
.hi-top .meta{font-size:11px;color:var(--dim);font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.txt{font-family:var(--mono);font-size:12px;color:var(--fg);word-break:break-word;white-space:pre-wrap;cursor:pointer;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.txt.open{display:block}
.txt.sm{font-size:11.5px;color:var(--mut);-webkit-line-clamp:2;margin-top:4px}
.txt .lab{color:var(--dim);font-family:var(--serif);font-style:italic}
.hi-act{display:flex;gap:4px;margin-top:8px;flex-wrap:wrap}
.sect{border-left:2px solid var(--line2);padding:1px 0 2px 8px;margin-top:6px}
.sect .sh{display:flex;align-items:center;justify-content:space-between;font-family:var(--serif);font-size:11.5px;font-weight:700;color:var(--mut);height:20px}
.sect .sh .ib{width:20px;height:20px}.sect .sh .ib svg{width:12px;height:12px}
.sect.base{--bc:var(--c-base)}.sect.char{--bc:var(--c-char)}.sect.neg{--bc:var(--c-neg)}
.sect.base,.sect.char,.sect.neg{border-left-color:var(--bc)}.sect.base .sh span,.sect.char .sh span,.sect.neg .sh span{color:var(--bc)}
.viewer .sect .txt{color:var(--bc)}
.empty{text-align:center;color:var(--mut);padding:30px 10px;font-size:13px;line-height:1.8;font-family:var(--serif)}
.empty svg{width:26px;height:26px;color:var(--dim);display:block;margin:0 auto 10px;stroke-width:1.5}
.hero{display:flex;align-items:center;gap:11px;padding:11px 12px;background:var(--sheet);border:1px solid var(--line);box-shadow:0 1px 2px rgba(80,60,20,.07)}
.hero .ic{color:var(--acc);flex:none}
.hero .ic svg{width:18px;height:18px}
.hero .t1{font-family:var(--serif);font-weight:700;font-size:14px}
.hero .t2{font-size:12px;color:var(--mut);margin-top:1px;overflow:hidden;text-overflow:ellipsis}
.hero.warn{border:1px dashed var(--bad)}.hero.warn .ic{color:var(--bad)}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px 10px;padding-top:4px}
.gi{position:relative;aspect-ratio:3/4.15;padding:4px 4px 18px;background:var(--sheet);cursor:pointer;box-shadow:0 1px 2px rgba(60,40,10,.2),0 4px 10px -6px rgba(60,40,10,.35)}
.gi:nth-child(3n+1){transform:rotate(-1.2deg)}.gi:nth-child(3n+2){transform:rotate(.9deg)}.gi:nth-child(3n){transform:rotate(-.5deg)}
.gi:hover{transform:rotate(0)}
.gi img{width:100%;height:100%;object-fit:cover;display:block;background:var(--paper-dk)}
.gi .st{position:absolute;top:8px;right:8px;font-size:9.5px;padding:0 4px;line-height:15px;background:var(--sheet-a);border:1px solid currentColor;transform:rotate(-4deg)}
.st.saved{color:var(--ok)}.st.saving{color:var(--mut)}.st.fail{color:var(--bad)}.st.idle{color:var(--mut)}
.gi .dim{position:absolute;bottom:0;left:0;right:0;height:18px;line-height:18px;padding:0 6px;font-size:10px;color:var(--mut);font-family:var(--serif);font-style:italic;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.opt{display:flex;align-items:center;gap:10px;padding:9px 0}
.opt+.opt{border-top:1px dashed var(--line2)}
.opt .t{flex:1;min-width:0}
.opt .t .a{font-weight:600;font-size:13px}
.opt .t .b{font-size:11.5px;color:var(--mut);margin-top:1px}
.info{display:inline-flex;vertical-align:-2px;margin-left:4px;color:var(--dim);cursor:help;outline:none}
.info svg{width:13px;height:13px}
.info:hover,.info:focus{color:var(--acc)}
.tipbox{position:fixed;z-index:2147483604;max-width:260px;padding:8px 11px;background:var(--note);color:var(--note-fg);font-family:var(--serif);font-size:12.5px;line-height:1.6;font-weight:400;box-shadow:0 1px 2px rgba(60,40,10,.25),0 10px 20px -10px rgba(0,0,0,.5);transform:rotate(-.6deg);pointer-events:none}
.tipbox[hidden]{display:none}
.tipbox{white-space:pre-wrap}
.snipbadge{position:fixed;z-index:2147483599;display:flex;align-items:center;gap:3px;height:18px;padding:0 6px 0 4px;font:600 10.5px/18px "IBM Plex Mono",Consolas,monospace;color:var(--fg);background:var(--panel);border:1px solid var(--line2);border-radius:9px;box-shadow:0 1px 3px rgba(0,0,0,.35);cursor:help;opacity:.92}
.snipbadge:hover{opacity:1}
.snipbadge[hidden]{display:none}
.snipbadge svg{width:11px;height:11px;color:var(--acc)}
.snipbadge b{color:var(--acc);font-weight:600}
.snipbadge.warn{border-color:var(--bad)}.snipbadge.warn svg,.snipbadge.warn b{color:var(--bad)}
.crumbs{display:flex;align-items:center;gap:2px;flex-wrap:wrap;font-family:var(--serif);font-size:13px}
.crumbs button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;padding:2px 5px;border-radius:3px;color:var(--mut)}
.crumbs button svg{width:13px;height:13px}
.crumbs button:hover{color:var(--fg);background:var(--hover)}
.crumbs button.cur{color:var(--fg);font-weight:700}
.crumbs .sl{color:var(--dim)}
.dirs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px}
.daynav{display:inline-flex;align-items:center;gap:1px}.daynav b{font-family:var(--serif);font-size:13px;padding:0 3px}.daynav small{font-size:10.5px;color:var(--acc);border:1px solid var(--acc-line);padding:0 4px;line-height:15px;transform:rotate(-3deg)}.daynav .ib[disabled]{opacity:.3;pointer-events:none}
.fgrid{--kraft:#d5ae7f;--kraft-dk:#b98f60;display:grid;grid-template-columns:repeat(3,1fr);gap:0;margin:0 -6px 6px}.root.dark .fgrid{--kraft:#9a7752;--kraft-dk:#7d5e3f}
.fcard{all:unset;cursor:pointer;display:flex;flex-direction:column;align-items:center;padding:12px 2px 8px;border:1px solid transparent;border-radius:10px;min-width:0;transition:background .15s,border-color .15s}
.fcard:hover{background:var(--sheet);border-color:var(--line)}
.fcard b{margin-top:8px;font-family:var(--serif);font-size:13.5px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fcard small{font-size:11px;color:var(--mut)}
.fold{position:relative;width:116px;height:96px}
.fold .back{position:absolute;left:0;right:0;bottom:0;height:58px;background:var(--kraft-dk);border-radius:3px}
.fold .back::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:15px;background:var(--kraft-dk);clip-path:polygon(0 100%,12% 0,88% 0,100% 100%);filter:brightness(.94)}
.fold .ph{position:absolute;bottom:22px;width:37px;height:48px;object-fit:cover;padding:2px 2px 7px;background:#fdfbf5;box-shadow:0 1px 3px rgba(60,40,10,.35);transition:transform .2s}
.fold .p0{left:6px;transform:rotate(-9deg)}.fold .p1{left:39px;bottom:27px;transform:rotate(2deg)}.fold .p2{left:72px;transform:rotate(10deg)}
.fcard:hover .p0{transform:rotate(-14deg) translateY(-5px)}.fcard:hover .p1{transform:translateY(-7px)}.fcard:hover .p2{transform:rotate(15deg) translateY(-5px)}
.fold .front{position:absolute;left:0;right:0;bottom:0;height:38px;border-radius:2px 2px 3px 3px;background:var(--kraft) repeating-linear-gradient(100deg,transparent 0 3px,rgba(255,255,255,.05) 3px 4px,transparent 4px 9px);box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 2px 4px -2px rgba(60,40,10,.45)}
.fold .front::before{content:"";position:absolute;left:50%;top:15px;width:50px;height:14px;transform:translateX(-50%) rotate(-2deg);background:#fbf7ec repeating-linear-gradient(transparent 0 4px,rgba(160,140,105,.25) 4px 5px);background-position:0 2px;box-shadow:0 1px 1px rgba(60,40,10,.2)}
.fold .front::after{content:"";position:absolute;left:50%;top:3px;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;background:var(--kraft-dk);box-shadow:0 0 0 1px rgba(60,40,10,.25),4px 7px 0 -2.5px rgba(120,30,20,.55)}
.dchip{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 9px;font-size:12px;font-family:var(--serif);color:var(--fg);background:var(--sheet);border:1px solid var(--line2);border-radius:3px}
.dchip:hover{border-color:var(--mut)}
.dchip svg{width:12px;height:12px;color:var(--dim)}
.dchip .c{font-family:var(--mono);font-size:10.5px;color:var(--dim)}
.viewer{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;background:var(--panel)}
.viewer .vh{cursor:move;user-select:none;touch-action:none;display:flex;align-items:center;gap:6px;padding:10px 8px 8px 14px;border-bottom:1.5px solid var(--line2)}
.viewer .nm{color:var(--c-title);font-family:var(--serif);font-weight:700;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.viewer .vb{flex:1;overflow-y:auto;padding:12px 14px 16px}
.viewer .vimg{display:block;width:100%;background:var(--sheet);padding:6px 6px 18px;box-shadow:0 1px 3px rgba(60,40,10,.25)}
.viewer .vmeta{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 2px}.viewer .vmeta span{font:11px/18px "IBM Plex Mono",Consolas,monospace;padding:0 6px;border:1px solid var(--line2);color:var(--mut);background:var(--sheet)}
.viewer .sect.sub{margin-left:12px}
.fab.unsaved::after{content:"";position:absolute;top:-5px;left:-5px;width:11px;height:11px;border-radius:50%;background:#e9c46a;box-shadow:0 0 0 2px var(--panel)}
.pathin{display:flex;align-items:center;gap:4px}.pathin span{flex:none;font:12px "IBM Plex Mono",Consolas,monospace;color:var(--mut);max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pathin .in{flex:1;min-width:0;height:30px}
.newhint{display:flex;align-items:center;gap:5px;margin-top:6px;font-size:12px;color:var(--acc);font-family:var(--serif)}.newhint[hidden]{display:none}.newhint svg{width:12px;height:12px}.newhint b{font-family:"IBM Plex Mono",Consolas,monospace;font-weight:500;font-size:11.5px}
.dchips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;max-height:84px;overflow-y:auto}.dchips:empty{display:none}.dchips button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;padding:2px 7px;font-size:11.5px;border:1px solid var(--line2);background:var(--sheet);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dchips button:hover{border-color:var(--acc);color:var(--acc)}.dchips svg{width:11px;height:11px;flex:none}.dchips small{color:var(--dim);font-size:10px}
.savesheet .vf kbd{font:500 10px/1 "IBM Plex Mono",Consolas,monospace;padding:1px 4px;border:1px solid var(--on-line);margin-left:2px}
.viewer.tidy .vb{display:flex;flex-direction:column;gap:8px;scrollbar-width:thin;scrollbar-color:var(--scroll) transparent}.viewer.tidy .lbl{margin:4px 0 0}
.tdo{display:block;cursor:pointer}.tdo:hover{border-color:var(--line2)}.tdo .hi-top{margin-bottom:0}.tdo .hi-top b{font-family:var(--serif);font-size:13px}
.tdo .txt{margin:6px 0 0 41px;cursor:pointer}.tdo s{color:var(--bad);text-decoration-color:var(--bad-line)}.tdo ins{color:var(--acc);text-decoration:none;font-weight:600}.clash{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.clash .btn{font-family:var(--mono)}.clash .btn.cut{color:var(--bad);border-color:var(--bad-line);text-decoration:line-through}
.viewer.tidy .arr{color:var(--dim);margin:0 6px}
.viewer.tidy .card .txt{cursor:text;user-select:text}
.viewer .vf{display:flex;gap:4px;padding:10px 12px;border-top:1.5px solid var(--line2);flex-wrap:wrap}
.dead{display:flex;align-items:center;gap:8px;padding:8px 10px 8px 14px;background:var(--bad-bg);border-bottom:1px dashed var(--bad);color:var(--bad);font-family:var(--serif);font-size:12.5px}
.sec{font-family:var(--serif);font-size:13px;font-weight:700;color:var(--fg);margin:4px 0 -4px;padding-bottom:2px;border-bottom:1.5px solid var(--fg);align-self:flex-start}
.cnt{font-size:12px;color:var(--mut);font-family:var(--serif);font-style:italic}
.spin{width:13px;height:13px;border-radius:50%;border:1.5px solid var(--on-line);border-top-color:var(--on);animation:sp .8s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}
.toasts{position:fixed;z-index:2147483606;right:24px;bottom:84px;display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none}
.toast{display:flex;align-items:center;gap:8px;padding:10px 14px;background:var(--note);color:var(--note-fg);font-size:13px;font-family:var(--serif);box-shadow:0 1px 2px rgba(60,40,10,.25),0 10px 20px -10px rgba(0,0,0,.5);transform:rotate(-.8deg);animation:stick .2s ease-out;max-width:min(420px,calc(100vw - 32px))}
.toast:nth-child(even){transform:rotate(.7deg)}
.toast svg{width:15px;height:15px;flex:none;color:var(--note-ic)}
.toast.ok svg{color:var(--ok)}.toast.err{background:var(--note-err)}.toast.err svg{color:var(--bad)}
.toast.out{opacity:0;transition:opacity .2s}
.toast span{white-space:pre-line;line-height:1.55}
@keyframes stick{from{opacity:0;transform:translateY(8px) rotate(-3deg)}}
@media (max-width:520px){.panel{right:12px!important;left:12px!important;width:auto;bottom:80px!important;top:auto!important}}
`;

  let host = null, root = null, fab = null, panel = null, bd = null, toastsEl = null;
  const UI = { open: false, tab: 'translate', pos: null, fabPos: null };
  // 패널에 넣을 수 있는 칸 전부. 어떤 걸 어떤 순서로 넣을지는 설정(panelTabs)에 저장. '설정'은 늘 있음
  const ALL_TABS = [['translate', 'languages', '번역', '한글로 적으면 태그로'], ['snip', 'at', '치환', '긴 프롬프트를 짧은 이름으로'], ['history', 'history', '기록', '생성 · 번역 기록'], ['dict', 'book', '사전', '나만의 번역 낱말'], ['recent', 'image', '사진', '이번 접속 · 내 폴더 · 즐겨찾기'], ['tidy', 'checks', '정리', '겹치는 태그 · 긴 문장 줄이기'], ['tags', 'tag', '태그', '자주 쓴 태그 보고 바로 넣기'], ['settings', 'sliders', '설정', '늘 있어요']];
  const DEF_TABS = ['translate', 'snip', 'history', 'dict', 'recent', 'settings'];
  const tabIds = () => { const l = (Array.isArray(S.panelTabs) ? S.panelTabs : DEF_TABS).filter((id, i, a) => ALL_TABS.some((t) => t[0] === id) && a.indexOf(id) === i); return l.includes('settings') ? l : l.concat('settings'); };
  try { Object.assign(UI, JSON.parse(localStorage.getItem('nai-studio-ui') || '{}'), { open: false }); } catch (e) { /* noop */ }
  const saveUI = () => { try { localStorage.setItem('nai-studio-ui', JSON.stringify({ tab: UI.tab, pos: UI.pos, fabPos: UI.fabPos })); } catch (e) { /* noop */ } };

  function toast(msg, type = 'info', ms = 2400) {
    if (!toastsEl) return;
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = icon(type === 'ok' ? 'check' : type === 'err' ? 'alert' : 'info') + `<span>${esc(msg)}</span>`;
    toastsEl.appendChild(el);
    while (toastsEl.children.length > 3) toastsEl.firstChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
  }

  function loadFonts() {
    // 글꼴은 문서 단위라 shadow DOM 안에서도 쓰임. 사이트가 막으면 시스템 명조(바탕)로 대체
    if (document.getElementById('nai-studio-fonts')) return;
    const l = document.createElement('link');
    l.id = 'nai-studio-fonts';
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&family=IBM+Plex+Mono:wght@400;500&display=swap';
    (document.head || document.documentElement).appendChild(l);
  }

  function buildUI() {
    loadFonts();
    host = document.createElement('div');
    host.id = 'nai-studio-host';
    host.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483600;';
    root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    const wrap = document.createElement('div');
    wrap.className = 'root';
    wrap.innerHTML = `
      <button class="fab" title="NAI Folio (Alt+N)">${icon('sparkle', true)}<span class="badge"></span><span class="dot"></span></button>
      <section class="panel" hidden>
        <header class="hd">
          <div class="logo">${icon('sparkle', true)}</div>
          <div class="grow"><div class="ttl">NAI Folio</div><div class="sub" data-r="sub"></div></div>
          <button class="ib" data-act="theme" title="밝은 노트 / 밤 노트"></button>
          <button class="btn sm" data-act="studio" title="큰 화면 스튜디오 열기 (Alt+Shift+S)">${icon('external')} 스튜디오</button>
          <button class="ib" data-act="close" title="닫기 (Alt+N)">${icon('x')}</button>
        </header>
        <nav class="tabs"></nav>
        <main class="bd"></main>
      </section>
      <div class="toasts"></div>`;
    root.appendChild(wrap);
    fab = wrap.querySelector('.fab');
    panel = wrap.querySelector('.panel');
    bd = wrap.querySelector('.bd');
    toastsEl = wrap.querySelector('.toasts');
    renderTabs();

    // NovelAI 단축키(Ctrl+Enter 생성 등)·드롭 업로드가 패널 입력에 반응하지 않도록
    ['keydown', 'keyup', 'keypress'].forEach((t) => host.addEventListener(t, (e) => {
      if (t === 'keydown' && e.altKey && (e.code === 'KeyN' || e.code === 'KeyQ')) return;
      e.stopPropagation();
    }));
    ['dragover', 'drop', 'paste'].forEach((t) => host.addEventListener(t, (e) => {
      if (t !== 'paste' && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); // 안 막으면 크롬이 그 그림을 이 탭에 열어 버려서 NovelAI 가 사라짐
      e.stopPropagation();
    }));
    host.addEventListener('paste', taPaste);

    const tipBox = document.createElement('div');
    tipBox.className = 'tipbox';
    tipBox.hidden = true;
    wrap.appendChild(tipBox);
    const showTip = (el) => {
      tipBox.textContent = el.dataset.tip;
      tipBox.hidden = false;
      const r = el.getBoundingClientRect();
      const w = tipBox.offsetWidth, h = tipBox.offsetHeight;
      tipBox.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
      tipBox.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + 'px';
    };
    root.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); else tipBox.hidden = true; });
    root.addEventListener('focusin', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
    root.addEventListener('focusout', () => { tipBox.hidden = true; });
    // 패널 밖(NovelAI 화면)으로 마우스가 나가면 바로 숨김
    root.addEventListener('mouseout', (e) => {
      const to = e.relatedTarget;
      if (!to || !root.contains(to) || !(to.closest && to.closest('[data-tip]'))) tipBox.hidden = true;
    });
    wrap.addEventListener('scroll', () => { tipBox.hidden = true; }, true);
    wrap.querySelector('.tabs').addEventListener('click', (e) => {
      if (e.target.closest('[data-tabcfg]')) { openTabCfg(); return; }
      const b = e.target.closest('[data-tab]');
      if (!b) return;
      UI.tab = b.dataset.tab;
      saveUI();
      renderTab();
    });
    wrap.querySelector('[data-act="close"]').addEventListener('click', () => togglePanel(false));
    wrap.querySelector('[data-act="studio"]').addEventListener('click', openStudio);
    wrap.querySelector('[data-act="theme"]').addEventListener('click', () => {
      const dark = wrap.classList.contains('dark');
      setS({ theme: dark ? 'light' : 'dark' });
      applyTheme();
      if (UI.open && UI.tab === 'settings') renderTab();
    });
    applyTheme();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.theme === 'auto') applyTheme(); });

    setupDrag(fab, 'fabPos', () => togglePanel());
    setupDrag(panel, 'pos', null, wrap.querySelector('.hd'));
    applyPos(fab, UI.fabPos);
    applyPos(panel, UI.pos);
    window.addEventListener('resize', () => { applyPos(fab, UI.fabPos); applyPos(panel, UI.pos); });

    document.documentElement.appendChild(host);
    updateChrome();
    const tick = () => {
      host.style.display = location.pathname.startsWith('/image') && showMine() ? '' : 'none';
      // NovelAI 가 지워도 다시 붙임 — 단, 끊긴 옛 패널은 새 패널에 자리를 넘겨줌
      if (!host.isConnected && isAlive()) document.documentElement.appendChild(host);
    };
    tick();
    setInterval(tick, 1000);
  }

  function applyTheme() {
    const wrap = root && root.querySelector('.root');
    if (!wrap) return;
    const t = S.theme === 'light' || S.theme === 'dark' ? S.theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    wrap.classList.toggle('dark', t === 'dark');
    // 색 꾸미기 (스튜디오 설정과 같은 값)
    const CD = { light: { acc: '#33598e', title: '#2b2925', base: '#2c6a55', char: '#6e3f86', neg: '#9a4a22' }, dark: { acc: '#8fb0e3', title: '#ebe4d4', base: '#86c4ad', char: '#c9a3dc', neg: '#e0a074' } };
    const c = Object.assign({}, CD[t], (S.colors && S.colors[t]) || {});
    const vars = { '--acc': c.acc, '--acc-bg': c.acc + (t === 'dark' ? '1a' : '14'), '--acc-line': c.acc + (t === 'dark' ? '80' : '6b'), '--c-title': c.title, '--c-base': c.base, '--c-char': c.char, '--c-neg': c.neg };
    for (const [k, v] of Object.entries(vars)) wrap.style.setProperty(k, v);
    const b = wrap.querySelector('[data-act="theme"]');
    if (b) b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
  }

  async function openStudio() {
    const r = await send({ type: 'openStudio' });
    if (!r.ok) deadToast();
  }

  function applyPos(el, pos) {
    if (!pos) return;
    const r = el.getBoundingClientRect();
    const w = r.width || 54, h = r.height || 54;
    const x = Math.min(Math.max(8, pos.x), window.innerWidth - Math.min(w, window.innerWidth - 16) - 8);
    const y = Math.min(Math.max(8, pos.y), window.innerHeight - Math.min(h, window.innerHeight - 16) - 8);
    Object.assign(el.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
  }
  function setupDrag(el, key, onClick, handle) {
    const h = handle || el;
    let st = null;
    h.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (handle && e.target.closest('button'))) return;
      const r = el.getBoundingClientRect();
      st = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, moved: false };
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!st) return;
      const dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!st.moved && Math.hypot(dx, dy) < 5) return;
      st.moved = true;
      UI[key] = { x: st.l + dx, y: st.t + dy };
      applyPos(el, UI[key]);
    });
    h.addEventListener('pointerup', () => {
      if (!st) return;
      const moved = st.moved;
      st = null;
      if (moved) saveUI();
      else if (onClick) onClick();
    });
    h.addEventListener('pointercancel', () => { st = null; });
  }
  function renderTabs() {
    const nav = root && root.querySelector('.tabs');
    if (!nav) return;
    const ids = tabIds(), sig = ids.join();
    if (!ids.includes(UI.tab)) { UI.tab = ids[0]; if (UI.open && bd) setTimeout(renderTab, 0); }
    if (nav.dataset.sig !== sig) {
      nav.dataset.sig = sig;
      nav.innerHTML = ids.map((id) => { const [, ic, label] = ALL_TABS.find((t) => t[0] === id); return `<button class="tab" data-tab="${id}" title="${label}">${icon(ic)}<span>${label}</span></button>`; }).join('')
        + `<span class="grow"></span><button class="ib tabcfg" data-tabcfg title="패널에 넣을 칸 고르기">${icon('plus')}</button>`;
    }
    nav.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === UI.tab));
    fitTabs();
  }
  // 칸이 많아 한 줄에 안 들어가면 지금 칸만 이름을 보이고 나머지는 그림만
  function fitTabs() {
    const nav = root && root.querySelector('.tabs');
    if (!nav || !UI.open) return;
    nav.classList.remove('many');
    if (nav.scrollWidth > nav.clientWidth + 1) nav.classList.add('many');
  }
  // 패널에 넣을 칸 고르기: 켜고 끄기 · 순서 바꾸기
  function openTabCfg() {
    if (root.querySelector('.viewer.savesheet')) { toast('저장하던 창을 먼저 닫아 주세요', 'info', 1800); return; }
    const pnl = root.querySelector('.panel');
    pnl.querySelectorAll('.viewer').forEach((x) => x.remove());
    const v = document.createElement('div');
    v.className = 'viewer tidy cfg';
    let on = tabIds(), list = on.concat(ALL_TABS.map((t) => t[0]).filter((id) => !on.includes(id)));
    const draw = () => {
      v.innerHTML = `<div class="vh"><span class="grow nm">패널에 넣을 칸</span><button class="ib" data-v="close" title="닫기">${icon('x')}</button></div>
        <div class="vb"><div class="list">${list.map((id, i) => { const [, ic, label, desc] = ALL_TABS.find((t) => t[0] === id), use = on.includes(id), n = on.length;
        return `<div class="hi tcf${use ? '' : ' off'}" data-id="${id}">${sw(id, use).replace('<input', id === 'settings' ? '<input disabled' : '<input')}${icon(ic)}<span class="grow"><b>${label}</b><small>${desc}</small></span>
          ${use ? `<button class="ib" data-mv="-1" title="앞으로"${i ? '' : ' disabled'}>${icon('up')}</button><button class="ib" data-mv="1" title="뒤로"${i < n - 1 ? '' : ' disabled'}>${icon('down')}</button>` : ''}</div>`; }).join('')}</div></div>
        <div class="vf"><button class="btn" data-v="reset">처음 상태로</button><span class="grow"></span><button class="btn pri" data-v="close">${icon('check')} 다 됐어요</button></div>`;
      setupDrag(pnl, 'pos', null, v.querySelector('.vh'));
    };
    const keep = () => { on = list.filter((id) => on.includes(id)); list = on.concat(list.filter((id) => !on.includes(id))); setS({ panelTabs: on }); renderTabs(); const y = v.querySelector('.vb').scrollTop; draw(); v.querySelector('.vb').scrollTop = y; };
    v.addEventListener('change', (e) => {
      const id = e.target.dataset.k;
      if (!id || id === 'settings') return;
      if (e.target.checked) { const at = on.indexOf('settings'); on.splice(at < 0 ? on.length : at, 0, id); list = on.concat(list.filter((x) => !on.includes(x))); } else on = on.filter((x) => x !== id);
      keep();
    });
    v.addEventListener('click', (e) => {
      const mv = e.target.closest('[data-mv]'), b = e.target.closest('[data-v]');
      if (mv) { const i = on.indexOf(mv.closest('[data-id]').dataset.id), j = i + +mv.dataset.mv; if (i >= 0 && on[j]) { [on[i], on[j]] = [on[j], on[i]]; list = on.concat(list.filter((x) => !on.includes(x))); keep(); } return; }
      if (!b) return;
      if (b.dataset.v === 'close') { v.remove(); renderTab(); } else if (b.dataset.v === 'reset') { on = DEF_TABS.slice(); list = on.concat(ALL_TABS.map((t) => t[0]).filter((id) => !on.includes(id))); keep(); }
    });
    pnl.appendChild(v);
    draw();
  }
  function togglePanel(force) {
    UI.open = force === undefined ? !UI.open : force;
    panel.hidden = !UI.open;
    fab.classList.toggle('open', UI.open);
    if (UI.open) {
      if (UI.pos) applyPos(panel, UI.pos);
      fitTabs();
      renderTab();
      if (!isAlive()) showDead(); // 열자마자 끊긴 걸 알려 줌
    }
  }
  function updateChrome() {
    if (!fab) return;
    const badge = fab.querySelector('.badge');
    badge.textContent = sessionSaved > 99 ? '99+' : String(sessionSaved);
    badge.style.display = sessionSaved ? 'block' : 'none';
    const dot = fab.querySelector('.dot');
    dot.style.display = S.autoSave ? 'block' : 'none';
    dot.classList.toggle('warn', folder.perm === 'prompt' || folder.perm === 'gone');
    const sub = root.querySelector('[data-r="sub"]');
    sub.textContent = S.autoSave ? `자동 저장 켜짐 · ${S.saveDest === 'drive' ? '구글 드라이브' : folder.name || '다운로드 폴더'}${S.project && String(S.subdirTpl || '').includes('{project}') ? ' › ' + S.project : ''}` : '자동 저장 꺼짐';
    const nb = root.querySelector('.tab[data-tab="recent"]');
    if (nb) {
      let b = nb.querySelector('.nb');
      if (R.items.length) { if (!b) { b = document.createElement('span'); b.className = 'nb'; nb.appendChild(b); } b.textContent = R.items.length; }
      else if (b) b.remove();
    }
    fitTabs();
  }
  let libDirty = false, libTimer = 0;
  function refreshTab(name) {
    updateChrome();
    if (!(UI.open && UI.tab === name && bd)) return;
    if (name !== 'recent') return renderTab();
    // 내 폴더 보기: 새로 저장된 게 있을 때만 목록만 조용히 다시 읽음 (스크롤 · 검색칸 그대로)
    if (LIB.mode === 'folder') {
      if (!libDirty) return;
      clearTimeout(libTimer);
      libTimer = setTimeout(() => { libDirty = false; loadLib(true, true, true); }, 500);
      return;
    }
    // 이번 접속 보기: 다시 그리되 스크롤 유지, 작업 이름 칸에 쓰는 중이면 잠깐 미룸
    const a = root.activeElement;
    if (a && a.tagName === 'INPUT' && bd.contains(a)) { clearTimeout(libTimer); libTimer = setTimeout(() => refreshTab(name), 800); return; }
    const y = bd.scrollTop;
    renderTab();
    bd.scrollTop = y;
  }
  function renderTab() {
    root.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === UI.tab));
    fitTabs();
    bd.onclick = bd.oninput = bd.onchange = bd.onkeydown = null;
    ({ translate: renderTranslate, snip: renderSnip, history: renderHistory, dict: renderDict, recent: renderRecent, tidy: renderTidyTab, tags: renderTagsTab, settings: renderSettings }[UI.tab] || renderTranslate)();
  }
  const tip = (t) => `<span class="info" tabindex="0" data-tip="${esc(t)}">${icon('info')}</span>`;
  const sw = (k, on) => `<label class="sw"><input type="checkbox" data-k="${k}" ${on ? 'checked' : ''}><span></span></label>`;

  /* ---------------- 번역 ---------------- */
  const T = { input: '', result: null, busy: false };
  function renderTranslate() {
    bd.innerHTML = `
      <div class="card">
        <div class="lbl">한글 입력 ${tip('쉼표로 나누면 태그별로 번역돼요. 한글이 없으면 영→한 풀이. 프롬프트 칸에서 한글을 드래그하고 Alt+Q, 칸 전체는 Alt+Shift+Q. 조각 옆 별을 누르면 사전에 저장돼요.')}</div>
        <textarea class="ta" data-r="in" placeholder="한글로 적어 보세요. 쉼표(,)로 나누면 태그별로 번역돼요.&#10;예) 1girl, 금발, 파란 눈, 1.2::미소::, 교복">${esc(T.input)}</textarea>
        <div class="row">
          <button class="btn pri" data-act="go" ${T.busy ? 'disabled' : ''}>${T.busy ? '<span class="spin"></span>' : icon('languages')} 번역 <kbd>Ctrl+Enter</kbd></button>
          <label class="mini">${sw('tagMode', S.tagMode)} 태그 모드</label>
          <span class="grow"></span>
          <button class="ib" data-act="clear" title="지우기">${icon('x')}</button>
        </div>
        <div class="row" style="margin-top:8px;flex-wrap:nowrap">
          <label class="mini" style="flex:none">${sw('autoIns', S.autoIns)} 번역하면 바로 칸에 추가</label>
          <span class="cnt grow" data-r="target" style="text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
        </div>
      </div>
      <div data-r="out"></div>`;
    updateTargetLabel();
    renderTrResult();
    const ta = bd.querySelector('[data-r="in"]');
    bd.oninput = (e) => {
      if (e.target === ta) T.input = ta.value;
      const j = e.target.dataset.job;
      if (j != null && T.result) {
        T.result.jobs[+j].dst = e.target.value;
        rebuildOutput(T.result);
        const out = bd.querySelector('[data-r="output"]');
        if (out) out.value = T.result.output;
      }
      if (e.target.dataset.r === 'output' && T.result) T.result.output = e.target.value;
    };
    bd.onchange = (e) => {
      const k = e.target.dataset.k;
      if (k === 'tagMode' || k === 'autoIns') setS({ [k]: e.target.checked });
    };
    bd.onkeydown = (e) => { if (e.target === ta && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doTranslate(); } };
    bd.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'go') doTranslate();
      else if (act === 'clear') { T.input = ''; T.result = null; renderTranslate(); bd.querySelector('[data-r="in"]').focus(); }
      else if (act === 'copy' && T.result) copyText(T.result.output);
      else if (act === 'append' && T.result) insertIntoPage(T.result.output, 'append');
      else if (act === 'replace' && T.result) insertIntoPage(T.result.output, 'replace');
      else if (act === 'star' && T.result) {
        const j = T.result.jobs[+b.dataset.i];
        if (!j || !j.dst.trim()) return;
        const { dict: cur = {} } = await sget('dict');
        if (cur[j.src] === j.dst.trim()) { delete cur[j.src]; j.kind = 'mt'; toast(`사전에서 뺐어요 · ${j.src}`, 'info'); }
        else { cur[j.src] = j.dst.trim(); j.kind = 'dict'; toast(`사전에 저장 · ${j.src} → ${j.dst.trim()}`, 'ok'); }
        dict = cur;
        await sset({ dict: cur });
        renderTrResult();
      }
    };
  }
  function renderTrResult() {
    const box = bd.querySelector('[data-r="out"]');
    if (!box) return;
    const r = T.result;
    if (!r) { box.innerHTML = ''; return; }
    const kl = { dict: '사전', cache: '기억', mt: '번역기' };
    box.innerHTML = `
      <div class="card">
        <div class="lbl">${r.dir === 'en2ko' ? '한국어 풀이' : '결과 프롬프트'} <span class="grow"></span>${r.jobs.length ? `<span class="cnt">${r.jobs.length}개 조각</span>` : ''}</div>
        <textarea class="ta out" data-r="output" spellcheck="false">${esc(r.output)}</textarea>
        <div class="row">
          <button class="btn sm" data-act="copy">${icon('copy')} 복사</button>
          ${r.dir === 'ko2en' ? `<button class="btn sm" data-act="append" title="마지막으로 클릭한 프롬프트 칸 끝에 추가">${icon('plus')} 프롬프트 끝에 추가</button>
          <button class="btn sm" data-act="replace" title="마지막으로 클릭한 프롬프트 칸 내용을 교체">${icon('replace')} 교체</button>` : ''}
        </div>
      </div>
      ${r.jobs.length ? `<div class="card"><div class="lbl">조각별로 다듬기  ${tip('고치면 위 결과에 바로 반영돼요')}<span class="grow"></span></div><div class="chips">
        ${r.jobs.map((j, i) => `<div class="chip"><span class="src" title="${esc(j.src)}">${esc(j.src)}</span><span class="arr">${icon('arrow')}</span>
          <input data-job="${i}" value="${esc(j.dst)}" spellcheck="false"><span class="k ${j.kind}">${kl[j.kind] || ''}</span>
          <button class="ib ${dict[j.src] ? 'on' : ''}" data-act="star" data-i="${i}" title="${dict[j.src] ? '사전에서 빼기' : '사전에 저장'}">${icon('star', !!dict[j.src])}</button></div>`).join('')}
      </div></div>` : ''}`;
  }
  async function doTranslate() {
    const text = T.input.trim();
    if (!text || T.busy) return;
    T.busy = true;
    renderTranslate();
    const res = await send({ type: 'translate', text });
    if (res.ok) T.result = res.r;
    else toast(res.error === 'invalidated' ? '확장 프로그램이 업데이트됐어요. 새로고침해 주세요' : '번역 실패: ' + res.error, 'err');
    T.busy = false;
    if (UI.tab === 'translate') renderTranslate();
    // 바로 칸에 추가 (한→영 번역일 때만)
    if (res.ok && S.autoIns && T.result.dir === 'ko2en' && T.result.output.trim()) insertIntoPage(T.result.output, 'append');
  }
  // 번역 결과가 들어갈 칸을 미리 보여줌 (마지막으로 클릭한 NovelAI 프롬프트 칸)
  function updateTargetLabel() {
    const lab = bd && bd.querySelector('[data-r="target"]');
    if (!lab) return;
    const bpAct = typeof bpActivePane === 'function' ? bpActivePane() : null;
    if (bpAct) {
      lab.textContent = `넣을 칸: ${bpAct.title}`;
      lab.title = `분할된 ${bpAct.title} 칸 끝에 들어가요.`;
      return;
    }
    const el = findPromptTarget();
    if (!el) { lab.textContent = '넣을 칸: 프롬프트 칸을 한 번 클릭해 주세요'; return; }
    const t = (isTextField(el) ? el.value : el.innerText || '').replace(/\s+/g, ' ').trim();
    lab.textContent = '넣을 칸: ' + (t ? '…' + t.slice(-22) : '(빈 칸)');
    lab.title = '마지막으로 클릭한 프롬프트 칸 끝에 들어가요. 다른 칸에 넣으려면 그 칸을 한 번 클릭하세요.';
  }

  /* ---------------- 치환 ---------------- */
  const SN = { q: '', name: '', text: '', editing: '' };
  function renderSnip() {
    bd.innerHTML = `
      <div class="row"><span class="cnt">앞에 붙일 기호</span><div class="seg" data-r="trig">${TRIGGERS.map((c) => `<button data-tg="${esc(c)}" class="${TG() === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div><span class="grow"></span><button class="btn sm" data-act="tidy" title="마지막으로 클릭한 프롬프트 칸에서 겹치는 태그 · 긴 표현 · 센 가중치를 찾아요">칸 정리</button></div>
      <div class="card">
        <div class="lbl"><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0">${SN.editing ? `${esc(TG() + SN.editing)} 고치기` : '새 치환어'}</span> ${tip(`프롬프트 칸에서 ${TG()} 를 치면 목록이 떠요. Enter 로 넣고 Shift+Enter 면 펼쳐서 넣어요. 칸엔 짧게 두면 생성 버튼을 누르는 순간 펼쳐져요. 미리 펼쳐 보려면 Alt+E. 치환어 안에 다른 치환어를 넣어도 돼요.`)}<span class="grow"></span>
          <button class="btn sm" data-act="grab" title="마지막으로 클릭한 프롬프트 칸 내용을 가져와요">${icon('download')} 칸 내용</button>
          <button class="btn sm" data-act="importChunks" title="지금 프롬프트 칸들에 들어 있는 NovelAI 청크를 이름 그대로 치환어로 가져와요. 폴더의 _백업/치환어.txt 에도 남아요.">${icon('download')} NovelAI 청크 가져오기</button></div>
        <div class="row" style="flex-wrap:nowrap;margin-bottom:8px"><span class="snt">${esc(TG())}</span><input class="in" data-r="name" placeholder="이름 (예: 미오)" value="${esc(SN.name)}"></div>
        <textarea class="ta" data-r="text" placeholder="펼쳐질 내용&#10;예) 1girl, silver hair, long hair, red eyes, gothic dress">${esc(SN.text)}</textarea>
        <div class="row">
          <button class="btn pri" data-act="save">${icon('check')} ${SN.editing ? '저장' : '추가'}</button>
          ${SN.editing ? `<button class="btn" data-act="cancel">취소</button>` : ''}
          <span class="grow"></span>
          <label class="mini">${sw('snipExpand', S.snipExpand)} 생성할 때 펼치기</label>
        </div>
      </div>
      <div class="search">${icon('search')}<input class="in" data-r="q" placeholder="치환어 검색" value="${esc(SN.q)}"></div>
      <div class="list" data-r="sl"></div>`;
    renderSnipList();
    bd.oninput = (e) => {
      const r = e.target.dataset.r;
      if (r === 'name') SN.name = e.target.value;
      else if (r === 'text') SN.text = e.target.value;
      else if (r === 'q') { SN.q = e.target.value; renderSnipList(); }
    };
    bd.onchange = (e) => { if (e.target.dataset.k === 'snipExpand') { setS({ snipExpand: e.target.checked }); setTimeout(postCfg, 50); } };
    // 이름 칸 Enter · 내용 칸 Ctrl+Enter 로 바로 저장
    bd.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
      const r = e.target.dataset.r;
      if (r === 'name' || (r === 'text' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        bd.querySelector('[data-act="save"]').click();
      }
    };
    bd.onclick = async (e) => {
      const tg = e.target.closest('[data-tg]');
      if (tg) { await changeTrigger(tg.dataset.tg); renderSnip(); return; }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      const item = b.closest('[data-sn]');
      const n = item ? item.dataset.sn : '';
      if (act === 'save') {
        const name = cleanSnipName(SN.name);
        if (!name || !SN.text.trim()) { toast('이름과 내용을 둘 다 적어 주세요', 'info'); return; }
        if (!SN.editing && snippets[name] != null && !await uiConfirm(`${TG()}${name} 이(가) 이미 있어요. 덮어쓸까요?`)) return;
        const next = Object.assign({}, snippets);
        if (SN.editing && SN.editing !== name) delete next[SN.editing];
        next[name] = SN.text.trim();
        if (!(await saveSnippets(next))) return; // 실패하면 쓴 내용 그대로 둠
        toast(`${TG()}${name} 저장했어요`, 'ok');
        SN.name = SN.text = SN.editing = '';
        renderSnip();
      } else if (act === 'importChunks') {
        // NovelAI 청크 블록엔 이름(data-macro-label)과 내용(data-macro-expansion)이 들어 있음
        const found = {};
        document.querySelectorAll('.macro-node[data-macro-label]').forEach((m) => {
          const name = cleanSnipName(m.dataset.macroLabel);
          const text = (m.dataset.macroExpansion || '').trim();
          if (name && text) found[name] = text;
        });
        const names = Object.keys(found);
        if (!names.length) { toast('프롬프트 칸에 NovelAI 청크가 없어요', 'info'); return; }
        const next = Object.assign({}, snippets);
        const conflicts = names.filter((n) => n in next && next[n] !== found[n]);
        const overwrite = conflicts.length ? await uiConfirm(`이름이 같은 치환어 ${conflicts.length}개(${conflicts.map((n) => TG() + n).join(' ')})를 청크 내용으로 바꿀까요?`) : false;
        let added = 0, updated = 0, same = 0;
        for (const n of names) {
          if (!(n in next)) { next[n] = found[n]; added++; }
          else if (next[n] === found[n]) same++;
          else if (overwrite) { next[n] = found[n]; updated++; }
        }
        if (!added && !updated) { toast(`청크 ${names.length}개 모두 이미 있어요`, 'info'); return; }
        if (!(await saveSnippets(next))) return;
        toast(`청크 ${added}개 추가${updated ? ` · ${updated}개 바꿈` : ''}${same ? ` · ${same}개는 이미 있음` : ''}`, 'ok', 2600);
        renderSnip();
      } else if (act === 'cancel') { SN.name = SN.text = SN.editing = ''; renderSnip(); }
      else if (act === 'tidy') {
        const bp = bpActivePane();
        if (bp) tidyPe(() => bp.st.pe[bp.idx], bp.title);
        else tidyField(findPromptTarget(), '프롬프트');
      }
      else if (act === 'grab') {
        const el = findPromptTarget();
        const t = el ? readField(el).trim() : ''; // (innerText 는 NovelAI 칸의 줄바꿈을 두 번으로 읽음)
        if (!t) { toast('프롬프트 칸을 한 번 클릭한 뒤 눌러 주세요', 'info'); return; }
        SN.text = t;
        renderSnip();
      } else if (act === 'edit') { SN.editing = n; SN.name = n; SN.text = snippets[n] || ''; renderSnip(); bd.scrollTop = 0; }
      else if (act === 'del') {
        if (!await uiConfirm(`${TG()}${n} 을(를) 지울까요?`)) return;
        const next = Object.assign({}, snippets);
        delete next[n];
        await saveSnippets(next);
        renderSnipList();
      } else if (act === 'ins') insertIntoPage(TG() + n, 'append');
      else if (act === 'insx') insertIntoPage(expandSnippets(snippets[n]), 'append');
      else if (act === 'copy') copyText(TG() + n);
    };
  }
  function renderSnipList() {
    const box = bd.querySelector('[data-r="sl"]');
    if (!box) return;
    const q = SN.q.trim().toLowerCase();
    const list = Object.keys(snippets).filter((n) => !q || n.toLowerCase().includes(q) || String(snippets[n]).toLowerCase().includes(q)).sort();
    box.innerHTML = list.length ? list.map((n) => `<div class="hi" data-sn="${esc(n)}">
        <div class="hi-top"><span class="k gen">${esc(TG() + n)}</span><span class="grow"></span>
          <button class="ib" data-act="edit" title="고치기">${icon('pencil')}</button><button class="ib del" data-act="del" title="삭제">${icon('trash')}</button></div>
        <div class="txt">${esc(snippets[n])}</div>
        <div class="hi-act"><button class="btn sm" data-act="ins" title="프롬프트 칸 끝에 ${esc(TG() + n)} 추가">${icon('plus')} ${esc(TG())}넣기</button>
          <button class="btn sm" data-act="insx" title="내용을 펼쳐서 추가">${icon('plus')} 펼쳐 넣기</button>
          <button class="btn sm" data-act="copy">${icon('copy')} 복사</button></div></div>`).join('')
      : `<div class="empty">${icon('at')}${Object.keys(snippets).length ? '검색 결과가 없어요' : '아직 치환어가 없어요.<br>캐릭터 외형 · 화풍 · 자주 쓰는 네거티브를<br>짧은 이름으로 저장해 보세요.'}</div>`;
  }

  /* ---------------- 기록 ---------------- */
  const H = { q: '', filter: 'all', limit: 50 };
  function renderHistory() {
    const seg = [['all', '전체'], ['gen', '생성'], ['tr', '번역'], ['fav', '즐겨찾기']];
    bd.innerHTML = `
      <div class="search">${icon('search')}<input class="in" data-r="q" placeholder="프롬프트·번역 검색" value="${esc(H.q)}"></div>
      <div class="row"><div class="seg">${seg.map(([k, l]) => `<button data-f="${k}" class="${H.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="grow"></span><span class="cnt" data-r="hc"></span></div>
      <div data-r="hl"></div>`;
    renderHistoryList();
    const qi = bd.querySelector('[data-r="q"]');
    bd.oninput = (e) => { if (e.target === qi) { H.q = qi.value; H.limit = 50; renderHistoryList(); } };
    bd.onclick = async (e) => {
      const f = e.target.closest('[data-f]');
      if (f) { H.filter = f.dataset.f; bd.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === f)); renderHistoryList(); return; }
      const t = e.target.closest('.txt');
      if (t && !e.target.closest('[data-act]')) { t.classList.toggle('open'); return; }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'more') { H.limit += 50; renderHistoryList(); return; }
      const h = history.find((x) => x.id === b.closest('[data-id]').dataset.id);
      if (!h) return;
      const main = h.type === 'gen' ? h.prompt : h.dst;
      if (act === 'fav' || act === 'del') {
        // 백그라운드에서 한 줄로 고침 (새 생성 기록이 들어오는 중에 덮어써서 사라지지 않게)
        const r = await send(act === 'del' ? { type: 'histOp', op: 'del', id: h.id } : { type: 'histOp', op: 'fav', id: h.id, fav: !h.fav });
        if (!r.ok) deadToast();
      }
      else if (act === 'cmp') {
        if (!H.cmpA || H.cmpA === h.id) { H.cmpA = H.cmpA === h.id ? '' : h.id; renderHistoryList(); return; }
        const a0 = history.find((x) => x.id === H.cmpA);
        H.cmpA = ''; renderHistoryList();
        if (a0) promptDiffShow(a0, h);
      }
      else if (act === 'copy') copyText(main);
      else if (act === 'copyNeg') copyText(h.neg || '');
      else if (act === 'copySec') {
        const k = b.dataset.sec;
        copyText(k === 'base' ? h.prompt : k === 'neg' ? h.neg || '' : (h.chars || [])[+k.slice(1)] || '');
      }
      else if (act === 'append') insertIntoPage(main, 'append');
      else if (act === 'replace') insertIntoPage(main, 'replace');
    };
  }
  function renderHistoryList() {
    const box = bd.querySelector('[data-r="hl"]');
    if (!box) return;
    const q = H.q.trim().toLowerCase();
    const list = history.filter((h) => {
      if (H.filter === 'gen' && h.type !== 'gen') return false;
      if (H.filter === 'tr' && h.type !== 'tr') return false;
      if (H.filter === 'fav' && !h.fav) return false;
      return !q || [h.prompt, h.neg, h.src, h.dst, (h.chars || []).join(' ')].some((s) => s && String(s).toLowerCase().includes(q));
    });
    bd.querySelector('[data-r="hc"]').textContent = `${list.length}개`;
    box.innerHTML = `<div class="list">${list.length ? list.slice(0, H.limit).map((h) => {
      const meta = h.type === 'gen' ? [h.w && h.h ? `${h.w}×${h.h}` : '', h.seed != null ? `seed ${h.seed}` : '', h.count > 1 ? `×${h.count}` : '', (h.snips || []).map((n) => TG() + n).join(' ')].filter(Boolean).join(' · ') : '';
      // 베이스 · 캐릭터 · 네거티브를 구역으로 나눠서 (각각 복사 버튼)
      const sec = (key, label, text, cls) => `<div class="sect ${cls}"><div class="sh"><span>${label}</span><button class="ib" data-act="copySec" data-sec="${key}" title="${label} 복사">${icon('copy')}</button></div><div class="txt${cls === 'base' ? '' : ' sm'}">${esc(text)}</div></div>`;
      const body = h.type === 'gen'
        ? sec('base', '베이스', h.prompt, 'base') + (h.chars || []).map((c, i) => sec('c' + i, `캐릭터 ${i + 1}`, c, 'char')).join('') + (h.neg ? sec('neg', '네거티브', h.neg, 'neg') : '')
        : `<div class="txt sm" style="margin:0 0 4px">${esc(h.src)}</div><div class="txt">${esc(h.dst)}</div>`;
      return `<div class="hi ${h.fav ? 'fav' : ''}" data-id="${h.id}">
        <div class="hi-top"><span class="k ${h.type}">${h.type === 'gen' ? '생성' : '번역'}</span><span class="time">${fmtTime(h.t)}</span><span class="meta grow">${esc(meta)}</span>
          <button class="ib ${h.fav ? 'on' : ''}" data-act="fav">${icon('star', h.fav)}</button><button class="ib del" data-act="del">${icon('trash')}</button></div>
        ${body}
        <div class="hi-act">${h.type === 'gen' ? `<button class="btn sm${H.cmpA === h.id ? ' pri' : ''}" data-act="cmp" title="${H.cmpA === h.id ? '비교할 다른 기록의 비교를 누르세요 · 다시 누르면 취소' : H.cmpA ? '먼저 고른 기록과 비교' : '다른 기록과 프롬프트 비교'}">${H.cmpA === h.id ? '비교 기준' : H.cmpA ? '이것과 비교' : '비교'}</button>` : `<button class="btn sm" data-act="copy">${icon('copy')} 복사</button>`}
          <button class="btn sm" data-act="append" title="${h.type === 'gen' ? '베이스 프롬프트를 ' : ''}프롬프트 칸 끝에 추가">${icon('plus')} 추가</button><button class="btn sm" data-act="replace" title="${h.type === 'gen' ? '베이스 프롬프트로 ' : ''}프롬프트 칸 교체">${icon('replace')} 교체</button></div></div>`;
    }).join('') : `<div class="empty">${icon('history')}${history.length ? '검색 결과가 없어요' : '아직 기록이 없어요.<br>생성하거나 번역하면 자동으로 쌓여요.'}</div>`}</div>
    ${list.length > H.limit ? `<button class="btn wide" data-act="more" style="margin-top:8px">더 보기 (${list.length - H.limit})</button>` : ''}`;
  }

  /* ---------------- 프롬프트 비교 (기록 두 개) ----------------
   * 쉼표로 나눈 태그 단위로: 빠진 것(빨강 줄긋기) · 새로 생긴 것(초록) · 같은 것(그대로) · 가중치만 바뀐 것(노랑) */
  const PD_CSS = `:host{all:initial}
.ov{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgba(10,8,12,.55);font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
.bx{width:min(720px,calc(100vw - 32px));max-height:calc(100vh - 48px);display:flex;flex-direction:column;background:#211d24;color:#f3eee6;border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.5)}
.hd{display:flex;align-items:center;gap:10px;padding:14px 16px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
.hd b{font-size:15px}.hd .g{flex:1}
.lg{display:flex;gap:10px;font-size:12px;opacity:.8}
.lg i{font-style:normal;padding:1px 6px;border-radius:5px}
.bdy{overflow:auto;padding:10px 16px 14px;display:flex;flex-direction:column;gap:12px}
.ab{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;opacity:.7}
.sc h4{margin:0 0 6px;font-size:12.5px;color:#e9c46a}
.tags{display:flex;flex-wrap:wrap;gap:5px;font-size:13px;line-height:1.5}
.t{padding:2px 7px;border-radius:6px;background:rgba(255,255,255,.06)}
.t.add,.lg .add{background:rgba(110,200,120,.2);color:#b6f0bd}
.t.del,.lg .del{background:rgba(230,100,100,.18);color:#f3b0b0;text-decoration:line-through}
.t.w,.lg .w{background:rgba(240,200,90,.18);color:#f5dc96}
.same{font-size:12px;opacity:.5}
button{all:unset;cursor:pointer;padding:6px 14px;border-radius:9px;font-size:13px;font-weight:700;background:rgba(255,255,255,.09)}
button:hover{background:rgba(255,255,255,.15)}`;
  function pdTags(txt) {
    return String(txt || '').replace(/\n/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
  }
  // 가중치 · 괄호를 뺀 '알맹이'로 같은 태그인지 판단
  const pdCore = (t) => t.replace(/^-?\d+(?:\.\d+)?::/, '').replace(/::$/, '').replace(/^[{\[(]+|[}\])]+$/g, '').trim().toLowerCase();
  function pdDiffHtml(aTxt, bTxt) {
    const A = pdTags(aTxt), B = pdTags(bTxt);
    const ac = new Map(); A.forEach((t) => { const k = pdCore(t); ac.set(k, (ac.get(k) || []).concat(t)); });
    const used = new Map();
    const out = [];
    B.forEach((t) => {
      const k = pdCore(t), cand = ac.get(k) || [], n = used.get(k) || 0;
      if (n < cand.length) { used.set(k, n + 1); out.push(cand[n] === t ? `<span class="t">${esc(t)}</span>` : `<span class="t w" title="이전: ${esc(cand[n])}">${esc(t)}</span>`); }
      else out.push(`<span class="t add">${esc(t)}</span>`);
    });
    A.forEach((t) => { const k = pdCore(t), n = used.get(k) || 0; if (n > 0) used.set(k, n - 1); else out.push(`<span class="t del">${esc(t)}</span>`); });
    const changed = out.some((x) => /class="t (add|del|w)"/.test(x));
    return { html: out.join(''), changed };
  }
  function promptDiffShow(a, b) {
    if (a.t > b.t) [a, b] = [b, a]; // 예전 것 → 나중 것
    const secs = [['베이스', a.prompt, b.prompt]];
    const n = Math.max((a.chars || []).length, (b.chars || []).length);
    for (let i = 0; i < n; i++) secs.push([`캐릭터 ${i + 1}`, (a.chars || [])[i] || '', (b.chars || [])[i] || '']);
    secs.push(['네거티브', a.neg || '', b.neg || '']);
    const meta = (h) => [fmtTime(h.t), h.seed != null ? `seed ${h.seed}` : '', h.w && h.h ? `${h.w}×${h.h}` : ''].filter(Boolean).join(' · ');
    const host = document.createElement('div');
    host.id = 'nai-folio-diff';
    const sr = host.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet(); sh.replaceSync(PD_CSS); sr.adoptedStyleSheets = [sh];
    const body = secs.filter(([, x, y]) => x || y).map(([lab, x, y]) => { const d = pdDiffHtml(x, y); return `<div class="sc"><h4>${esc(lab)}</h4>${d.changed ? `<div class="tags">${d.html}</div>` : '<div class="same">바뀐 것 없음</div>'}</div>`; }).join('');
    sr.innerHTML = `<div class="ov"><div class="bx" role="dialog" aria-modal="true" aria-label="프롬프트 비교"><div class="hd"><b>프롬프트 비교</b><span class="lg"><i class="del">빠짐</i><i class="add">새로 생김</i><i class="w">가중치 바뀜</i></span><span class="g"></span><button type="button" data-x>닫기</button></div>
      <div class="bdy"><div class="ab"><div>이전: ${esc(meta(a))}</div><div>나중: ${esc(meta(b))}</div></div>${body}</div></div></div>`;
    document.documentElement.appendChild(host);
    const close = () => { host.remove(); removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    sr.querySelector('[data-x]').addEventListener('click', close);
    sr.querySelector('.ov').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) close(); });
    addEventListener('keydown', onKey, true);
  }

  /* ---------------- 프롬프트 정리 ----------------
   * 규칙은 content/tidy.js. 여기는 고르는 창만. 고른 것만 바꾸고, 바뀐 뒤엔 Ctrl+Z 로 되돌릴 수 있음 */
  // 패널 안의 '크게 보기'(.viewer) 와 같은 틀 · 같은 카드 · 스위치 · 버튼을 씀
  function tidyShow(title, get, set, noUndo) { // noUndo: 편집칸이 아니라 Ctrl+Z 가 안 되는 곳
    const T = globalThis.__nfTidy;
    let src = get();
    if (!T || src == null) { toast('프롬프트 칸을 한 번 클릭한 뒤 눌러 주세요', 'info'); return; }
    if (!src.trim()) { toast('칸이 비어 있어요', 'info', 1400); return; }
    if (root.querySelector('.viewer.savesheet')) { toast('저장하던 창을 먼저 닫아 주세요', 'info', 1800); return; } // 적던 폴더 · 이름이 사라지지 않게
    const pnl = root.querySelector('.panel'), old = pnl.querySelector('.viewer.tidy:not(.cfg)');
    const wasOpen = old && UI.open ? old.__wasOpen : UI.open; // 정리 때문에 연 패널은 끝나면 다시 닫음
    if (!UI.open) togglePanel(true);
    pnl.querySelectorAll('.viewer').forEach((x) => x.remove());
    const v = document.createElement('div');
    v.className = 'viewer tidy';
    v.__wasOpen = wasOpen;
    v.setAttribute('role', 'dialog');
    v.setAttribute('aria-label', '프롬프트 정리');
    let A = T.analyze(src), on = new Set(A.list.filter((o) => o.on).map((o) => o.id));
    const drop = new Set(); // 반대되는 태그 중 빼기로 고른 쪽
    const show = (t) => esc(t).replace(/⟦([^⟦⟧]+)⟧/g, '$1');
    const cutHtml = (a, b) => { const keep = b.split(' '); let i = 0; return a.split(' ').map((w) => (keep[i] === w ? (i++, show(w)) : `<s>${show(w)}</s>`)).join(' '); };
    const row = (o) => `<label class="hi tdo"><div class="hi-top">${sw(o.id, on.has(o.id))}<b>${esc(o.title)}</b>${o.why ? tip(o.why) : ''}</div>${o.pairs ? `<div class="txt open">${o.pairs.map(([a, b]) => cutHtml(a, b)).join('<br>')}</div>` : ''}${o.from ? `<div class="txt open">${(o.from.some((t) => t !== o.to) ? o.from.filter((t) => t !== o.to) : o.from.slice(1)).map((t) => `<s>${show(t)}</s>`).join(', ')}${o.to ? `<span class="arr">→</span><ins>${show(o.to)}</ins>` : ''}</div>` : ''}</label>`;
    const draw = () => {
      const feel = A.list.filter((o) => o.kind === 'mood' || o.kind === 'trim'), rest = A.list.filter((o) => !feel.includes(o)), sure = rest.filter((o) => o.on), ask = rest.filter((o) => !o.on), clash = A.notes.filter((n) => n.kind !== 'neg'), neg = A.notes.filter((n) => n.kind === 'neg');
      const sec = (t, info, l) => (l.length ? `<div class="lbl">${t} ${tip(info)}</div><div class="list">${l.map(row).join('')}</div>` : '');
      v.innerHTML = `<div class="vh"><span class="grow nm">프롬프트 정리 · ${esc(title)}</span><button class="ib" data-v="close" title="닫기">${icon('x')}</button></div>
        <div class="vb">${A.list.length || A.notes.length ? '' : `<div class="empty">${icon('check')}정리할 게 없어요<br>조합해서 쓴 표현은 그대로 두는 게 좋아요</div>`}
          ${sec('그릴 수 없는 말', '듣고 바로 그릴 수 있는 말이면 두고, 느낌만 있는 말이면 빼는 게 좋아요', feel)}
          ${sec('뜻은 그대로인 정리', '글자가 달라지는 만큼 같은 시드라도 그림이 조금 달라질 수 있어요', sure)}
          ${sec('보고 고르세요', '표현이 바뀌어서 그림도 달라질 수 있어요.' + (noUndo ? '' : ' 바꾼 뒤에도 칸에서 Ctrl+Z 로 되돌릴 수 있어요'), ask)}
          ${clash.length ? `<div class="lbl">서로 반대되는 태그 ${tip('둘이 부딪쳐서 어느 쪽이 나올지 알 수 없어요. 뺄 쪽을 누르세요. 일부러 같이 쓴 거면 그대로 두세요')}</div><div class="list">${clash.map((n) => `<div class="hi clash">${n.from.map((t, k) => `<button type="button" class="btn sm${drop.has(n.ids[k]) ? ' cut' : ''}" data-drop="${n.ids[k]}"${n.lock[k] ? ' disabled' : ''} title="누르면 이쪽을 빼요">${show(t)}</button>`).join('<span class="arr">↔</span>')}</div>`).join('')}</div>` : ''}
          ${neg.length ? `<div class="lbl">없다고 쓴 말 ${tip('없다고 적어도 그 낱말 때문에 오히려 그려질 수 있어요. 네거티브 칸에 화살표 뒤의 말을 넣는 쪽이 확실한 편이에요. 알려만 드리고 바꾸지는 않아요')}</div><div class="list">${neg.map((n) => `<div class="hi"><div class="txt open">${show(n.from[0])}<span class="arr">→</span>네거티브에 <b>${show(n.word)}</b></div></div>`).join('')}</div>` : ''}
          ${A.unclosed ? '<div class="cnt">닫는 :: 가 없는 가중치가 있어요. 그 뒤의 태그까지 모두 강조돼요.</div>' : ''}
          ${A.list.length || clash.length ? '<div class="lbl">결과 <span class="grow"></span><span class="cnt" data-n></span></div><div class="card"><div class="txt open" data-pv></div></div>' : ''}</div>
        ${A.list.length || clash.length ? '<div class="vf"><button class="btn" data-v="all"></button><span class="grow"></span><button class="btn pri" data-v="ok"></button></div>' : ''}`;
      setupDrag(pnl, 'pos', null, v.querySelector('.vh')); // 이 화면이 패널 머리를 덮으므로 여기를 잡고 옮김
      update();
    };
    const out = () => T.apply(src, A.list.filter((o) => on.has(o.id)).concat(drop.size ? [{ remove: [...drop] }] : []));
    const update = () => {
      const pv = v.querySelector('[data-pv]');
      if (!pv) return;
      const t = out(), n = on.size + drop.size;
      pv.innerHTML = show(t) || '(비어 있음)';
      v.querySelector('[data-n]').textContent = `${src.length.toLocaleString()}자 → ${t.length.toLocaleString()}자`;
      v.querySelector('[data-v="all"]').textContent = on.size === A.list.length ? '모두 끄기' : '모두 켜기';
      const ok = v.querySelector('[data-v="ok"]');
      ok.innerHTML = `${icon('check')} ${n ? n + '개 ' : ''}적용`; ok.disabled = t === src;
    };
    const close = () => { v.remove(); removeEventListener('keydown', onKey, true); if (!wasOpen && UI.open) togglePanel(false); else if (UI.open && UI.tab === 'tidy') setTimeout(renderTidyTab, 0); };
    const onKey = (e) => {
      if (!v.isConnected) { removeEventListener('keydown', onKey, true); return; }
      if (e.key === 'Escape' && UI.open && !document.getElementById('nai-folio-dialog')) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    };
    const pickAll = () => { on = on.size === A.list.length ? new Set() : new Set(A.list.map((o) => o.id)); v.querySelectorAll('.tdo input').forEach((c) => { c.checked = on.has(c.dataset.k); }); update(); };
    v.addEventListener('change', (e) => { const id = e.target.dataset.k; if (!id) return; if (e.target.checked) on.add(id); else on.delete(id); update(); });
    v.addEventListener('click', (e) => {
      if (e.target.closest('.info')) { e.preventDefault(); return; } // 이유를 보려고 누른 것이 스위치를 바꾸지 않게
      const dp = e.target.closest('[data-drop]');
      if (dp) {
        const id = +dp.dataset.drop, pair = [...dp.parentElement.querySelectorAll('[data-drop]')].map((x) => +x.dataset.drop), was = drop.has(id);
        pair.forEach((x) => drop.delete(x)); // 둘 다 빠지지 않게 한쪽만
        if (!was) drop.add(id);
        v.querySelectorAll('[data-drop]').forEach((x) => x.classList.toggle('cut', drop.has(+x.dataset.drop)));
        update();
        return;
      }
      const b = e.target.closest('[data-v]');
      if (!b) return;
      if (b.dataset.v === 'close') { close(); return; }
      if (b.dataset.v === 'all') { pickAll(); return; }
      const now = get();
      if (now == null) { toast('칸이 닫혀서 바꾸지 못했어요', 'err'); close(); return; }
      if (now !== src) { // 창을 연 사이 내용이 바뀌었으면 덮어쓰지 않고 다시 찾음
        src = now; drop.clear(); A = T.analyze(src); on = new Set(A.list.filter((o) => o.on).map((o) => o.id)); draw();
        toast('그 사이 내용이 바뀌어서 다시 찾았어요', 'info'); return;
      }
      const t = out(), n = on.size + drop.size, more = A.list.some((o) => o.kind === 'sentence' && on.has(o.id)) ? T.analyze(t) : null;
      if (more && more.list.length) { // 문장을 줄이고 나면 태그 규칙이 새로 찾는 게 있음 → 창을 닫지 않고 이어서
        if (set(t) === false) { toast('칸에 넣지 못했어요', 'err'); close(); return; }
        src = get(); drop.clear(); A = T.analyze(src); on = new Set(A.list.filter((o) => o.on).map((o) => o.id)); draw(); v.querySelector('.vb').scrollTop = 0;
        toast('문장을 줄였어요 · 겹치는 표현을 이어서 찾았어요', 'ok'); return;
      }
      close();
      if (set(t) === false) toast('칸에 넣지 못했어요', 'err'); else toast(`${n}가지를 정리했어요${noUndo ? '' : ' · Ctrl+Z 로 되돌리기'}`, 'ok');
    });
    addEventListener('keydown', onKey, true);
    pnl.appendChild(v);
    draw();
  }
  // 확장 편집칸 (2칸 · 캐릭터). 목록이 다시 그려질 수 있어서 칸은 그때그때 다시 찾음
  function tidyPe(find, title) {
    tidyShow(title, () => { const pe = find(); return pe ? peSrc(pe) : null; }, (t) => {
      const pe = find();
      if (!pe) return false;
      peUndoState(pe, true);
      pe.innerHTML = peHtml(t);
      pe.focus({ preventScroll: true });
      peSetOffsets(pe, t.length, t.length);
      peUndoRecord(pe, true);
      pe.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    });
  }
  // NovelAI 칸을 바로 (1칸 · 스크롤 줄이기를 끈 화면)
  function tidyField(el, title) {
    const live = () => el && el.isConnected;
    tidyShow(title, () => (!live() ? null : isTextField(el) ? el.value : pmToSrc(el)), (t) => {
      if (!live()) return false;
      if (!isTextField(el)) return clWrite(el, srcToHtml(t), srcPlain(t), t);
      el.focus(); el.select();
      return execInsert(el, t);
    });
  }

  /* ---------- 정리 탭: 어느 칸을 정리할지 고르기 + 붙여넣은 글 정리 ---------- */
  const TDY = { text: '' };
  function tidyTargets() {
    const out = [];
    for (const k of ['bp', 'uc']) {
      const st = BPS[k], base = k === 'uc' ? '네거티브' : '프롬프트';
      if (bpIsTwo(k) && st.host && st.host.isConnected && st.inited) [0, 1].forEach((i) => out.push({ name: st.cfg.titles[i], src: i ? st.p2 : st.p1, open: () => tidyPe(() => st.pe[i], st.cfg.titles[i]) }));
      else { const pm = bpPmOf(k); if (pm) out.push({ name: base, src: pmToSrc(pm), open: () => tidyField(pm, base) }); }
    }
    if (CM.host && CM.host.isConnected) {
      const L = cmLib();
      L.active.map((id) => L.chars.find((c) => c.id === id)).filter(Boolean).forEach((c) => [['src', ''], ['ucSrc', ' 네거티브']].forEach(([f, t]) => {
        if (!String(c[f] || '').trim()) return;
        const name = (c.name || '캐릭터') + t;
        out.push({ name, src: c[f], open: () => tidyShow(name, () => (cmLib().chars.includes(c) ? c[f] || '' : null), (v) => { c[f] = v; delete c.html; delete c.ucHtml; c.t = Date.now(); clSave(); cmRender(); if (cmLib().active.includes(c.id)) cmSync(); return true; }, true) });
      }));
    } else (clBox() ? cardsOf(clBox()) : []).forEach((card, i) => {
      for (const uc of [false, true]) {
        const pm = clField(i + 1, uc, card);
        if (!pm || !pm.textContent.trim()) continue;
        const name = `캐릭터 ${i + 1}${uc ? ' 네거티브' : ''}`;
        out.push({ name, src: pmToSrc(pm), open: () => tidyField(pm, name) });
      }
    });
    return out.filter((x) => String(x.src || '').trim());
  }
  // 지금 칸 목록. 캐릭터를 켜고 끄거나 글을 고치면 저절로 다시 셈
  let tdyList = [], tdySig = '', tdyTimer = 0;
  function tidyList(force) {
    const box = bd.querySelector('[data-r="tg"]');
    if (!box) return;
    const list = tidyTargets(), sig = list.map((x) => x.name + '\u0001' + x.src).join('\u0002');
    if (!force && sig === tdySig) return;
    tdySig = sig; tdyList = list;
    const T = globalThis.__nfTidy;
    box.innerHTML = list.length ? list.map((x, i) => { const A = T.analyze(x.src), n = A.list.length + A.notes.length; return `<button class="btn wide" data-t="${i}" style="justify-content:flex-start"><span>${esc(x.name)}</span><span class="cnt">${x.src.length.toLocaleString()}자</span><span class="grow"></span><span class="cnt">${n ? `제안 ${n}개` : '깨끗해요'}</span></button>`; }).join('') : `<div class="empty">${icon('checks')}정리할 글이 있는 칸이 없어요</div>`;
  }
  function renderTidyTab() {
    clearInterval(tdyTimer);
    tdyTimer = setInterval(() => { if (!UI.open || UI.tab !== 'tidy' || !isActive()) { clearInterval(tdyTimer); return; } if (!document.hidden) tidyList(); }, 1200);
    bd.innerHTML = `
      <div class="lbl" style="margin:0">지금 칸 ${tip('누르면 제안을 보여 줘요. 고른 것만 바뀌어요. 캐릭터는 켜 둔 것만 나와요')}</div>
      <div class="list" data-r="tg"></div>
      <div class="card">
        <div class="lbl">붙여넣은 글 ${tip('GPT 가 써 준 문장이나 다른 사람 프롬프트를 칸에 넣기 전에 줄여 볼 수 있어요')}</div>
        <textarea class="ta" data-r="paste" placeholder="여기에 붙여넣고 정리를 눌러요">${esc(TDY.text)}</textarea>
        <div class="row"><button class="btn pri" data-act="go">${icon('checks')} 정리</button><button class="btn" data-act="ins">${icon('plus')} 칸에 넣기</button><button class="btn" data-act="copy">${icon('copy')} 복사</button></div>
      </div>`;
    tidyList(true);
    const ta = bd.querySelector('[data-r="paste"]');
    bd.oninput = (e) => { if (e.target === ta) TDY.text = ta.value; };
    bd.onclick = (e) => {
      const t = e.target.closest('[data-t]'), b = e.target.closest('[data-act]');
      if (t) { const x = tdyList[+t.dataset.t]; if (x) x.open(); return; }
      if (!b) return;
      if (!TDY.text.trim()) { toast('글을 먼저 붙여넣어 주세요', 'info', 1400); return; }
      if (b.dataset.act === 'go') tidyShow('붙여넣은 글', () => TDY.text, (v) => { TDY.text = v; return true; }, true);
      else if (b.dataset.act === 'ins') insertIntoPage(TDY.text.trim(), 'append');
      else if (b.dataset.act === 'copy') copyText(TDY.text);
    };
  }

  /* ---------- 태그 탭: 자주 쓴 태그 ---------- */
  const TGS = { scope: 'hist', kind: 'tag', q: '', limit: 80, data: {}, busy: false };
  function renderTagsTab() {
    const seg = (k, cur, l) => `<div class="seg">${l.map(([id, t]) => `<button data-${k}="${id}" class="${cur === id ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    bd.innerHTML = `
      <div class="row">${seg('sc', TGS.scope, [['hist', '기록'], ['folder', '내 폴더'], ['fav', '즐겨찾기 그림']])}<span class="grow"></span><button class="ib" data-act="re" title="다시 세기">${icon('replace')}</button></div>
      <div class="search">${icon('search')}<input class="in" data-r="q" placeholder="태그 찾기" value="${esc(TGS.q)}"></div>
      <div class="row">${seg('kd', TGS.kind, [['tag', '태그'], ['artist', '작가'], ['neg', '네거티브']])}<span class="grow"></span><span class="cnt" data-r="tn"></span></div>
      <div data-r="tl"></div>`;
    renderTagList();
    if (!TGS.data[TGS.scope]) loadTags();
    bd.oninput = (e) => { if (e.target.dataset.r === 'q') { TGS.q = e.target.value; TGS.limit = 80; renderTagList(); } };
    bd.onclick = (e) => {
      const sc = e.target.closest('[data-sc]'), kd = e.target.closest('[data-kd]'), t = e.target.closest('[data-tg]'), b = e.target.closest('[data-act]');
      if (sc) { TGS.scope = sc.dataset.sc; TGS.limit = 80; renderTagsTab(); } else if (kd) { TGS.kind = kd.dataset.kd; TGS.limit = 80; renderTagsTab(); } else if (t) insertIntoPage(t.dataset.tg, 'append');
      else if (b && b.dataset.act === 're') { TGS.data[TGS.scope] = null; renderTagsTab(); } else if (b && b.dataset.act === 'more') { TGS.limit += 120; renderTagList(); } else if (b && b.dataset.act === 'studio') openStudio();
    };
  }
  async function loadTags() {
    const sc = TGS.scope;
    if (sc === 'hist') {
      const gen = history.filter((h) => h.type === 'gen');
      TGS.data.hist = { tags: globalThis.__nfTidy.countTags(gen), read: gen.reduce((a, h) => a + (h.count || 1), 0), at: gen.length ? gen[0].t + '|' + gen.length + '|' + gen[0].count : '' };
    } else {
      if (TGS.busy) return;
      TGS.busy = true;
      renderTagList();
      const r = await send({ type: 'lib', op: 'tags', fav: sc === 'fav' });
      TGS.busy = false;
      TGS.data[sc] = r.ok ? r : { err: r.reason || r.error || '오류' };
    }
    if (UI.tab === 'tags') { renderTagList(); if (!TGS.data[TGS.scope]) loadTags(); }
  }
  function renderTagList() {
    const box = bd.querySelector('[data-r="tl"]'), tn = bd.querySelector('[data-r="tn"]');
    if (!box) return;
    const d = TGS.data[TGS.scope];
    if (!d) { tn.textContent = ''; box.innerHTML = `<div class="empty">${TGS.busy ? '세는 중…' : ''}</div>`; return; }
    if (d.err) { tn.textContent = ''; box.innerHTML = `<div class="empty">${icon('folder')}${d.err === 'nofolder' ? '아직 폴더를 연결하지 않았어요' : d.err === 'perm' ? '폴더 권한이 꺼져 있어요 · 스튜디오에서 다시 허용해 주세요' : d.err === 'rootgone' ? '연결한 폴더를 찾을 수 없어요' : '태그를 세지 못했어요'}<br><button class="btn sm" data-act="studio" style="margin-top:10px">스튜디오 열기</button></div>`; return; }
    const q = TGS.q.trim().toLowerCase(), all = d.tags[TGS.kind] || [], l = q ? all.filter(([k]) => k.includes(q)) : all;
    tn.innerHTML = `그림 ${d.read.toLocaleString()}장${d.total > d.read ? ` ${tip(`전체 ${d.total.toLocaleString()}장 중 생성 정보를 읽은 것만 세요. 스튜디오에서 라이브러리를 한 번 열어 두면 나머지도 읽혀요`)}` : ''}`;
    box.innerHTML = l.length ? `<div class="tagc">${l.slice(0, TGS.limit).map(([k, n]) => `<button class="btn sm" data-tg="${esc(k)}" title="누르면 칸 끝에 넣어요">${esc(k)} <span class="n">${n}</span></button>`).join('')}</div>${l.length > TGS.limit ? `<button class="btn wide" data-act="more" style="margin-top:10px">더 보기 (${l.length - TGS.limit})</button>` : ''}`
      : `<div class="empty">${icon('tag')}${q ? '찾는 태그가 없어요' : TGS.scope === 'fav' ? '즐겨찾기한 그림이 없거나 생성 정보가 없어요' : TGS.kind === 'artist' ? 'artist: 로 쓴 작가가 없어요' : '아직 센 태그가 없어요'}</div>`;
  }

  /* ---------------- 사전 ---------------- */
  const D = { q: '', ko: '', en: '' };
  function renderDict() {
    bd.innerHTML = `
      <div class="card">
        <div class="lbl">나만의 번역 사전 <span class="grow"></span><span class="cnt">${Object.keys(dict).length}개</span></div>
        <div class="row" style="flex-wrap:nowrap">
          <input class="in" data-r="ko" placeholder="한글 (예: 고양이귀)" value="${esc(D.ko)}">
          <input class="in" data-r="en" placeholder="태그 (예: cat ears)" value="${esc(D.en)}">
          <button class="btn pri" data-act="add">${icon('plus')}</button>
        </div>
      </div>
      <div class="search">${icon('search')}<input class="in" data-r="q" placeholder="사전 검색" value="${esc(D.q)}"></div>
      <div class="list" data-r="dl"></div>`;
    renderDictList();
    const add = async () => {
      const ko = D.ko.trim(), en = D.en.trim();
      if (!ko || !en) { toast('한글과 태그를 둘 다 적어 주세요', 'info'); return; }
      const { dict: cur = {} } = await sget('dict');
      cur[ko] = en;
      await sset({ dict: cur });
      D.ko = D.en = '';
      toast(`사전에 추가 · ${ko} → ${en}`, 'ok');
      renderDict();
      bd.querySelector('[data-r="ko"]').focus();
    };
    bd.oninput = (e) => {
      const r = e.target.dataset.r;
      if (r === 'ko') D.ko = e.target.value;
      else if (r === 'en') D.en = e.target.value;
      else if (r === 'q') { D.q = e.target.value; renderDictList(); }
    };
    bd.onchange = async (e) => {
      const k = e.target.dataset.edit;
      if (k == null || !e.target.value.trim()) return;
      const { dict: cur = {} } = await sget('dict');
      cur[k] = e.target.value.trim();
      await sset({ dict: cur });
      toast('수정했어요', 'ok', 1000);
    };
    bd.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && (e.target.dataset.r === 'ko' || e.target.dataset.r === 'en')) { e.preventDefault(); add(); }
    };
    bd.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'add') add();
      else if (b.dataset.act === 'del') {
        const { dict: cur = {} } = await sget('dict');
        delete cur[b.closest('[data-key]').dataset.key];
        await sset({ dict: cur });
      }
    };
  }
  function renderDictList() {
    const box = bd.querySelector('[data-r="dl"]');
    if (!box) return;
    const q = D.q.trim().toLowerCase();
    const entries = Object.entries(dict).filter(([k, v]) => !q || k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q)).reverse();
    box.innerHTML = entries.length ? entries.map(([k, v]) => `<div class="chip" data-key="${esc(k)}"><span class="src" title="${esc(k)}">${esc(k)}</span><span class="arr">${icon('arrow')}</span>
        <input data-edit="${esc(k)}" value="${esc(v)}" spellcheck="false"><button class="ib del" data-act="del" title="삭제">${icon('trash')}</button></div>`).join('')
      : `<div class="empty">${icon('book')}${Object.keys(dict).length ? '검색 결과가 없어요' : '사전이 비어 있어요.<br>번역 결과 옆 별 버튼을 누르거나 위에서 추가해 보세요.'}</div>`;
  }

  /* ---------------- 최근 ---------------- */
  const DIR_LABEL = { '{project}': '작업 이름', '{char}': '캐릭터', '{date}': '날짜', '{ym}': '연-월', '{year}': '연도', '{month}': '월', '{day}': '일', '{orient}': '방향', '{model}': '모델', '{tag}': '첫 태그' };
  function dirRuleLabel() {
    const segs = String(S.subdirTpl == null ? '{date}' : S.subdirTpl).split('/').filter(Boolean);
    if (!segs.length) return '나누지 않음 (맨 위에 저장)';
    return segs.map((s) => (s === '{project}' && S.project ? S.project : DIR_LABEL[s] || s)).join(' › ');
  }
  /* ---------- 사진 탭: [이번 접속 | 내 폴더] ---------- */
  let libScope = 'day';
  try { libScope = localStorage.getItem('nai-studio-libscope') || 'day'; } catch (e) { /* 없음 */ }
  const LIB = { scope: libScope, day: '', days: [], mode: 'session', dir: '', q: '', items: [], total: 0, dirs: [], loading: false, err: '', folder: '', qTimer: 0 };
  const modeSeg = () => `<div class="seg"><button data-m="session" class="${LIB.mode === 'session' ? 'on' : ''}">이번 접속</button><button data-m="folder" class="${LIB.mode === 'folder' && !LIB.fav ? 'on' : ''}">내 폴더</button><button data-m="fav" class="${LIB.mode === 'folder' && LIB.fav ? 'on' : ''}">즐겨찾기</button></div>`;
  // 그림 별표
  const favBtn = (key, extra) => (key ? `<button class="${extra || 'fv'}${favs[key] ? ' on' : ''}" data-fav="${esc(key)}" title="${favs[key] ? '즐겨찾기 빼기' : '즐겨찾기'}">${icon('star', !!favs[key])}</button>` : '');
  function favPaint() {
    if (!root) return;
    root.querySelectorAll('[data-fav]').forEach((b) => { const on = !!favs[b.dataset.fav]; b.classList.toggle('on', on); b.title = on ? '즐겨찾기 빼기' : '즐겨찾기'; b.innerHTML = icon('star', on); });
    if (TGS.scope === 'fav') TGS.data.fav = null;
  }
  async function favToggle(key) {
    const on = !favs[key];
    if (on) favs[key] = Date.now(); else delete favs[key];
    favPaint();
    const r = await send({ type: 'imgFav', keys: [key], on });
    if (!r.ok) { if (on) delete favs[key]; else favs[key] = Date.now(); favPaint(); toast('즐겨찾기를 저장하지 못했어요', 'err'); return; }
    toast(on ? '즐겨찾기에 넣었어요' : '즐겨찾기에서 뺐어요', 'ok', 1200);
  }
  function onModeClick(e) {
    const m = e.target.closest('[data-m]');
    if (!m) return false;
    const fav = m.dataset.m === 'fav';
    LIB.mode = fav ? 'folder' : m.dataset.m;
    if (LIB.mode === 'folder' && (fav !== !!LIB.fav || fav)) { LIB.gen = (LIB.gen || 0) + 1; Object.assign(LIB, { fav, dir: '', day: '', days: [], items: [], dirs: [], total: 0, err: '' }); }
    renderRecent();
    return true;
  }
  function renderFolder() {
    const segs = LIB.dir ? LIB.dir.split('/') : [];
    bd.innerHTML = `
      <div class="row">${modeSeg()}<span class="grow"></span><button class="ib" data-act="libReload" title="폴더 다시 읽기">${icon('replace')}</button></div>
      <div class="crumbs"><button data-dir="" class="${LIB.dir ? '' : 'cur'}">${icon('folder')}${esc(LIB.folder || folder.name || '내 폴더')}</button>${segs.map((s, i) => `<span class="sl">›</span><button data-dir="${esc(segs.slice(0, i + 1).join('/'))}" class="${i === segs.length - 1 ? 'cur' : ''}">${esc(s)}</button>`).join('')}</div>
      <div class="search">${icon('search')}<input class="in" data-r="libq" placeholder="프롬프트 · 파일 이름 검색 (쉼표로 여러 개)" value="${esc(LIB.q)}"></div>
      <div data-r="libbody"></div>`;
    renderLibBody();
    if (!LIB.items.length && !LIB.loading && !LIB.err) loadLib(true);
    else if (libDirty) { libDirty = false; loadLib(true, true, true); } // 다른 화면에 있는 동안 저장된 그림
    bd.onkeydown = null;
    bd.onchange = null;
    bd.oninput = (e) => {
      if (e.target.dataset.r !== 'libq') return;
      LIB.q = e.target.value;
      clearTimeout(LIB.qTimer);
      LIB.qTimer = setTimeout(() => loadLib(true), 350);
    };
    bd.onclick = async (e) => {
      if (onModeClick(e)) return;
      const fv = e.target.closest('[data-fav]');
      if (fv) { favToggle(fv.dataset.fav); return; }
      const d = e.target.closest('[data-dir]');
      if (d) { LIB.dir = d.dataset.dir; LIB.day = ''; LIB.items = []; LIB.err = ''; renderFolder(); return; }
      const dn = e.target.closest('[data-day]');
      if (dn) { const i = (LIB.days || []).indexOf(LIB.day) + +dn.dataset.day; if (LIB.days[i]) { LIB.day = LIB.days[i]; loadLib(true); } return; }
      const sc = e.target.closest('[data-scope]');
      if (sc) { LIB.scope = sc.dataset.scope; try { localStorage.setItem('nai-studio-libscope', LIB.scope); } catch (err) { /* 없음 */ } loadLib(true); return; }
      const b = e.target.closest('[data-act]');
      if (b) {
        if (b.dataset.act === 'libReload') { LIB.items = []; LIB.err = ''; loadLib(true, true); }
        else if (b.dataset.act === 'libMore') loadLib(false);
        else if (b.dataset.act === 'studio') openStudio();
        return;
      }
      const gi = e.target.closest('.gi[data-p]');
      if (gi) openViewer(gi.dataset.p);
    };
  }
  function dayNav() {
    const days = LIB.days || [];
    const canDay = !LIB.q.trim() && LIB.dirs.length;
    if (!canDay) return '';
    const i = days.indexOf(LIB.day);
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return `${days.length ? `<span class="daynav"><button class="ib" data-day="1" ${i >= days.length - 1 ? 'disabled' : ''} title="이전 날">${icon('left')}</button><b>${esc(LIB.day)}</b>${LIB.day === today ? '<small>오늘</small>' : ''}<button class="ib" data-day="-1" ${i <= 0 ? 'disabled' : ''} title="다음 날">${icon('right')}</button></span>` : ''}<span class="seg"><button data-scope="day" class="${LIB.scope !== 'all' ? 'on' : ''}">하루씩</button><button data-scope="all" class="${LIB.scope === 'all' ? 'on' : ''}">전체</button></span>`;
  }
  function renderLibBody() {
    const box = bd.querySelector('[data-r="libbody"]');
    if (!box) return;
    if (LIB.err) {
      const msg = { nofolder: S.saveDest === 'drive' ? '구글 드라이브에만 저장하고 있어서 여기엔 안 보여요 · 드라이브의 NAI Folio 폴더를 열어 주세요' : '아직 폴더를 연결하지 않았어요', rootgone: '연결한 폴더를 찾을 수 없어요 · 스튜디오에서 다시 연결해 주세요', perm: '폴더 권한이 꺼져 있어요 · 툴바의 NAI Folio 아이콘을 눌러 허용해 주세요', invalidated: '확장 프로그램이 업데이트됐어요 · 페이지를 새로고침해 주세요' }[LIB.err] || '폴더를 읽지 못했어요: ' + LIB.err;
      box.innerHTML = `<div class="empty">${icon('folder')}${esc(msg)}${(LIB.err === 'nofolder' && S.saveDest !== 'drive') || LIB.err === 'rootgone' ? `<br><button class="btn sm" data-act="studio" style="margin-top:10px">스튜디오에서 연결하기</button>` : ''}</div>`;
      return;
    }
    if (LIB.loading && !LIB.items.length) { box.innerHTML = `<div class="empty"><span class="spin" style="display:inline-block;border-color:var(--line2);border-top-color:var(--fg)"></span><br>폴더 읽는 중…</div>`; return; }
    box.innerHTML = `
      ${LIB.dirs.length ? `<div class="fgrid">${LIB.dirs.map((d) => `<button class="fcard" data-dir="${esc(d.path)}" title="${esc(d.path)}">
          <span class="fold"><span class="back"></span>${(d.thumbs || []).map((u, j) => `<img class="ph p${j}" src="${u}" alt="">`).join('')}<span class="front"></span></span>
          <b>${esc(d.path.split('/').pop())}</b><small>${d.count}장</small></button>`).join('')}</div>` : ''}
      <div class="row" style="margin:4px 0 8px;gap:6px">${dayNav()}<span class="cnt">${LIB.total}장</span></div>
      ${LIB.items.length ? `<div class="grid">${LIB.items.map((it) => `<div class="gi" data-p="${esc(it.path)}" title="${esc(it.name)}">
          ${favBtn(it.key)}${it.thumb ? `<img src="${it.thumb}" alt="">` : '<div style="width:100%;height:100%"></div>'}<span class="dim">${fmtTime(it.mtime).replace('오늘 ', '')}</span></div>`).join('')}</div>`
        : `<div class="empty">${icon('image')}${LIB.q ? '검색 결과가 없어요' : LIB.fav ? '아직 즐겨찾기한 그림이 없어요.<br>그림 왼쪽 위 별을 누르면 여기에 모여요.' : '이 폴더엔 사진이 없어요'}</div>`}
      ${LIB.items.length < LIB.total ? `<button class="btn wide" data-act="libMore" style="margin-top:10px" ${LIB.loading ? 'disabled' : ''}>${LIB.loading ? '불러오는 중…' : `더 보기 (${LIB.total - LIB.items.length})`}</button>` : ''}`;
  }
  // 스튜디오에서 다른 폴더를 연결함 → 예전 폴더에서 보던 자리 · 목록 · '지난번 폴더' 를 비움
  function folderChanged() {
    LIB.gen = (LIB.gen || 0) + 1;
    Object.assign(LIB, { dir: '', day: '', days: [], q: '', items: [], total: 0, dirs: [], err: '', folder: '' });
    cachedSaveDirs = []; lastPick = null; lastPickDir = null;
    try { sessionStorage.removeItem('nai-studio-pickdir'); } catch (e) { /* 없음 */ }
    libDirty = true;
  }
  async function loadLib(reset, fresh, keep) {
    if (LIB.loading) { if (keep) LIB.again = true; return; }
    LIB.loading = true;
    const gen = LIB.gen;
    const want = keep ? Math.max(24, LIB.items.length) : 24;
    if (reset && !keep) LIB.items = [];
    if (!keep) renderLibBody();
    const onLatest = keep && LIB.day && LIB.day === (LIB.days || [])[0];
    const r = await send({ type: 'lib', op: 'list', dir: LIB.dir, q: LIB.q.trim(), offset: reset ? 0 : LIB.items.length, limit: reset ? want : 24, fresh: !!fresh, day: onLatest ? '' : LIB.day, scope: LIB.scope, fav: !!LIB.fav });
    LIB.loading = false;
    if (gen !== LIB.gen) return loadLib(true, true); // 읽는 사이 폴더가 바뀜
    if (!r.ok) LIB.err = r.reason || r.error || '오류';
    else {
      LIB.err = '';
      LIB.folder = r.folder;
      LIB.total = r.total;
      LIB.dirs = r.dirs;
      LIB.days = r.days || [];
      LIB.day = r.day || '';
      LIB.items = reset ? r.items : LIB.items.concat(r.items);
    }
    if (UI.tab === 'recent' && LIB.mode === 'folder') { const y = bd.scrollTop; renderLibBody(); bd.scrollTop = y; } // 패널을 닫았다 열어도 결과가 보이게
    if (LIB.again) { LIB.again = false; loadLib(true, true, true); }
  }
  // 크게 보기 (패널 안에 겹쳐서)
  async function openViewer(p) {
    const pnl = root.querySelector('.panel');
    pnl.querySelectorAll('.viewer').forEach((v) => v.remove());
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<div class="vh"><span class="grow nm">${esc(p.split('/').pop())}</span><button class="ib" data-v="close" title="닫기">${icon('x')}</button></div><div class="vb"><div class="empty">불러오는 중…</div></div>`;
    pnl.appendChild(v);
    setupDrag(pnl, 'pos', null, v.querySelector('.vh'));
    v.addEventListener('click', (e) => {
      const fv = e.target.closest('[data-fav]');
      if (fv) { favToggle(fv.dataset.fav); return; }
      const b = e.target.closest('[data-v]');
      if (!b) return;
      const a = b.dataset.v, m = v.__meta || {};
      if (a === 'close') v.remove();
      else if (a === 'copy') { const k = b.dataset.sec; copyText(k === 'base' ? m.prompt : k === 'neg' ? m.neg : k.startsWith('n') ? (m.charNegs || [])[+k.slice(1)] || '' : (m.chars || [])[+k.slice(1)] || ''); }
      else if (a === 'add') insertIntoPage(m.prompt || '', 'append');
      else if (a === 'replace') insertIntoPage(m.prompt || '', 'replace');
      else if (a === 'studio') openStudio();
    });
    const r = await send({ type: 'lib', op: 'full', path: p });
    if (!v.isConnected) return;
    if (!r.ok) { v.querySelector('.vb').innerHTML = `<div class="empty">${icon('alert')}사진을 열지 못했어요</div>`; return; }
    const m = r.meta;
    v.__meta = m || {};
    v.querySelector('.vh .nm').insertAdjacentHTML('afterend', favBtn(r.key, 'ib'));
    const sec = (key, label, text, cls) => `<div class="sect ${cls}"><div class="sh"><span>${label}</span><button class="ib" data-v="copy" data-sec="${key}" title="${label} 복사">${icon('copy')}</button></div><div class="txt open${cls === 'base' ? '' : ' sm'}">${esc(text)}</div></div>`;
    v.querySelector('.vb').innerHTML = `<img class="vimg" src="${r.data}" alt="">
      <div class="cnt" style="margin:8px 0 2px">${esc(r.path)} · ${fmtTime(r.mtime)}</div>
      ${m && (m.prompt || m.neg) ? `<div class="vmeta">${[m.modelName, m.w && m.h ? `${m.w}×${m.h}` : '', m.seed != null ? `seed ${m.seed}` : '', m.steps ? `${m.steps} steps` : '', m.sampler ? m.sampler + (m.schedule ? ` (${m.schedule})` : '') : '', m.scale != null ? `CFG ${m.scale}` : '', m.rescale ? `rescale ${m.rescale}` : ''].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
      ${m && (m.prompt || m.neg) ? sec('base', '베이스', m.prompt, 'base') + (m.chars || []).map((c, i) => sec('c' + i, `캐릭터 ${i + 1}`, c, 'char') + ((m.charNegs || [])[i] ? sec('n' + i, `캐릭터 ${i + 1} 네거티브`, m.charNegs[i], 'neg sub') : '')).join('') + (m.neg ? sec('neg', '네거티브', m.neg, 'neg') : '')
        : `<div class="empty" style="padding:16px">이 사진엔 생성 정보가 없어요</div>`}`;
    if (m && m.prompt) {
      const f = document.createElement('div');
      f.className = 'vf';
      f.innerHTML = `<button class="btn sm" data-v="add" title="마지막으로 클릭한 프롬프트 칸 끝에">${icon('plus')} 베이스를 칸에 추가</button><button class="btn sm" data-v="replace" title="마지막으로 클릭한 프롬프트 칸을 이걸로">${icon('replace')} 교체</button><span class="grow"></span><button class="btn sm" data-v="studio">${icon('external')} 스튜디오</button>`;
      v.appendChild(f);
    }
  }

  function renderRecent() {
    if (LIB.mode === 'folder') return renderFolder();
    const goneF = S.saveDest !== 'drive' && S.autoSave && folder.perm === 'gone', warn = S.saveDest !== 'drive' && S.autoSave && (folder.perm === 'prompt' || goneF);
    const where = S.saveDest === 'drive' ? '구글 드라이브' : folder.name || '다운로드/NovelAI';
    bd.innerHTML = `
      <div class="row">${modeSeg()}</div>
      <div class="hero ${warn ? 'warn' : ''}">
        <div class="ic">${icon(warn ? 'alert' : 'folder')}</div>
        <div class="grow"><div class="t1">${warn ? '폴더 권한이 필요해요' : '자동 저장'}</div>
          <div class="t2">${goneF ? '연결한 폴더를 찾을 수 없어서 다운로드 폴더에 저장 중 · 스튜디오에서 다시 연결해 주세요' : warn ? '지금은 다운로드 폴더에 대신 저장 중 · 툴바의 NAI Folio 아이콘을 눌러 허용' : S.autoSave ? `${where} · ${S.saveMode === 'convert' ? '메타 제거 ' + ({ jpeg: 'JPG', webp: 'WebP' }[S.convFormat] || 'PNG') : '원본 PNG'}` : '꺼짐 · 아래 그림을 눌러 골라서 저장 (Alt+S 최근 그림)'}</div></div>
        ${sw('autoSave', S.autoSave)}
      </div>
      ${!folder.name && S.saveDest !== 'drive' ? `<button class="btn wide" data-act="studio">${icon('folder')} 내 폴더 연결하기 (스튜디오)</button>` : ''}
      <div class="card" style="padding:10px 12px">
        <div class="row" style="flex-wrap:nowrap"><span class="cnt" style="flex:none">폴더 나누기</span><span class="grow" style="font-family:var(--serif);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(dirRuleLabel())}</span>
          <button class="btn sm" data-act="studio" title="스튜디오 설정에서 바꾸기">바꾸기</button></div>
        <div class="row" style="flex-wrap:nowrap;margin-top:7px"><span class="cnt" style="flex:none">지금 작업 ${tip('폴더 나누기에 작업 이름 칸이 있으면 이 이름으로 폴더가 생겨요')}</span>
          <input class="in" data-r="project" placeholder="미분류 (예: 미오 표정 연습)" value="${esc(S.project || '')}" style="height:28px"></div>
      </div>
      <div class="row"><span class="cnt">${R.items.some((x) => x.restored) ? `최근 ${R.items.length}장 · 이번 접속에서 ${R.items.filter((x) => !x.restored).length}장` : `이번 접속에서 ${R.items.length}장`} · 저장 ${sessionSaved}장</span><span class="grow"></span>
        <button class="btn sm" data-act="scan" title="화면에 떠 있는 생성 이미지를 가져와요">${icon('scan')} 화면에서 가져오기</button></div>
      ${R.items.length ? `<div class="grid">${R.items.map((it) => `<div class="gi" data-id="${it.id}" title="${esc(it.meta ? it.meta.prompt : '')}${it.status !== 'saved' ? '\n클릭해서 저장' : ''}">
          ${favBtn(it.key)}<img src="${it.url}" alt=""><span class="st ${it.status}">${{ saved: it.via === 'folder' ? '저장됨' : '다운로드됨', saving: '저장 중', fail: '실패', idle: '저장 안 됨' }[it.status]}</span>
          <span class="dim">${it.restored ? '지난 · ' : ''}${fmtTime(it.t).replace('오늘 ', '')} · ${it.w}×${it.h}</span></div>`).join('')}</div>
        <button class="btn pri wide" data-act="studio">${icon('external')} 스튜디오에서 전체 보기</button>`
      : `<div class="empty">${icon('image')}아직 이번 접속에서 생성한 이미지가 없어요.<br>생성하면 여기에 바로 떠요.</div>`}`;
    bd.onkeydown = (e) => { if (e.target.dataset.r === 'project' && e.key === 'Enter' && !e.isComposing) e.target.blur(); };
    bd.onchange = (e) => {
      if (e.target.dataset.r === 'project') {
        const v = e.target.value.trim();
        setS({ project: v });
        toast(v ? `지금 작업: ${v}` : '작업 이름을 비웠어요 (미분류)', 'ok', 1500);
        return;
      }
      if (e.target.dataset.k === 'autoSave') {
        setS({ autoSave: e.target.checked });
        toast(e.target.checked ? '자동 저장을 켰어요' : '자동 저장을 껐어요', e.target.checked ? 'ok' : 'info');
        renderRecent();
      }
    };
    bd.oninput = null;
    bd.onclick = (e) => {
      if (onModeClick(e)) return;
      const fv = e.target.closest('[data-fav]');
      if (fv) { favToggle(fv.dataset.fav); return; }
      const b = e.target.closest('[data-act]');
      if (b) {
        if (b.dataset.act === 'studio') openStudio();
        else if (b.dataset.act === 'scan') window.postMessage({ __naiStudio: 1, from: 'panel', type: 'scan' }, location.origin);
        return;
      }
      const gi = e.target.closest('.gi');
      if (!gi) return;
      const it = R.items.find((x) => x.id === gi.dataset.id);
      if (it) openSaveSheet(it);
    };
  }

  /* ---------------- 설정 ---------------- */
  function renderSettings() {
    bd.innerHTML = `
      <div class="sec">저장</div>
      <div class="card">
        <div class="opt"><div class="t"><div class="a">자동 저장</div><div class="b">${S.saveDest === 'drive' ? '구글 드라이브에만 저장' : folder.name ? `${esc(folder.name)}${folder.perm === 'prompt' ? ' · 권한 필요' : folder.perm === 'gone' ? ' · 찾을 수 없음' : ''}` : '폴더 미연결 · 다운로드 폴더에 저장'}</div></div>${sw('autoSave', S.autoSave)}</div>
        <div class="opt"><div class="t"><div class="a">저장 방식</div></div>
          <div class="seg"><button data-sm="original" class="${S.saveMode === 'original' ? 'on' : ''}">원본 PNG</button><button data-sm="convert" class="${S.saveMode === 'convert' ? 'on' : ''}">메타 제거</button></div></div>
        <div class="opt"><div class="t"><div class="a">PNG 최종본만 잡기 ${tip(`생성 중 미리보기는 저장 안 해요`)}</div></div>${sw('pngOnly', S.pngOnly)}</div>
      </div>
      <div class="sec">화면</div>
      <div class="card">
        <div class="opt"><div class="t"><div class="a">노트 색 ${tip(`자동은 윈도우 · 브라우저 설정을 따라가요`)}</div></div>
          <div class="seg">${[['auto', '자동'], ['light', '밝게'], ['dark', '밤']].map(([k, l]) => `<button data-th="${k}" class="${S.theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="opt"><div class="t"><div class="a">NovelAI 왼쪽 줄 스크롤 줄이기 ${tip(`큰 칸을 줄이고, Reference Images · Image Settings 는 머리를 눌러 접고 펴요. 왼쪽 줄 오른쪽 가장자리를 끌면 폭이 바뀌어요 (두 번 누르면 원래 폭)`)}</div></div>${sw('compactUI', S.compactUI !== false)}</div>
      </div>
      <div class="sec">패널</div>
      <div class="card"><div class="opt"><div class="t"><div class="a">패널에 넣을 칸</div><div class="b">${tabIds().map((id) => ALL_TABS.find((t) => t[0] === id)[2]).join(' · ')}</div></div><button class="btn sm" data-act="tabcfg">고르기</button></div></div>
      <div class="sec">치환</div>
      <div class="card">
        <div class="opt"><div class="t"><div class="a">생성할 때 ${esc(TG())}이름 펼치기 ${tip(`끄면 자동완성만 쓰고, 보낼 땐 그대로 보내요`)}</div></div>${sw('snipExpand', S.snipExpand)}</div>
        <div class="opt"><div class="t"><div class="a">앞에 붙일 기호</div></div><div class="seg">${TRIGGERS.map((c) => `<button data-tg="${esc(c)}" class="${TG() === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div></div>
      </div>
      <div class="sec">번역</div>
      <div class="card">
        <div class="opt"><div class="t"><div class="a">태그 모드 ${tip(`쉼표 단위로 나눠서 번역`)}</div></div>${sw('tagMode', S.tagMode)}</div>
        <div class="opt"><div class="t"><div class="a">소문자로</div></div>${sw('lowercase', S.lowercase)}</div>
        <div class="opt"><div class="t"><div class="a">관사 빼기 ${tip(`a / an / the`)}</div></div>${sw('stripArticles', S.stripArticles)}</div>
      </div>
      <button class="btn wide" data-act="studio">${icon('sliders')} 폴더 · 파일 이름 · 변환 설정은 스튜디오에서</button>
      <div class="tip"><kbd>Alt</kbd>+<kbd>N</kbd> 패널 · <kbd>Alt</kbd>+<kbd>Q</kbd> 선택 번역 · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> 칸 전체 번역 · <kbd>${esc(TG())}</kbd> 치환어 목록 · <kbd>Alt</kbd>+<kbd>E</kbd> 치환어 펼쳐 보기 · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> 스튜디오</div>
      <div class="cnt" data-r="diag">마지막 생성 요청: ${lastGen ? `${esc(lastGen.url)} · ${esc(lastGen.kind)}` : '아직 없음'} ${tip('치환이 안 될 때 이 줄을 알려 주세요. 어떤 주소 · 형식으로 보내는지 보여줘요.')}</div>
      <div class="cnt" data-r="ver" style="text-align:right">NAI Folio v${esc(isAlive() ? chrome.runtime.getManifest().version : '?')}</div>`;
    bd.onchange = (e) => {
      const k = e.target.dataset.k;
      if (k) { setS({ [k]: e.target.checked }); if (k === 'snipExpand' || k === 'pngOnly') setTimeout(postCfg, 50); }
    };
    bd.onclick = async (e) => {
      const tg = e.target.closest('[data-tg]');
      if (tg) { await changeTrigger(tg.dataset.tg); renderSettings(); return; }
      const th = e.target.closest('[data-th]');
      if (th) { await setS({ theme: th.dataset.th }); applyTheme(); renderSettings(); return; }
      const sm = e.target.closest('[data-sm]');
      if (sm) { setS({ saveMode: sm.dataset.sm }); renderSettings(); return; }
      const b = e.target.closest('[data-act]');
      if (b && b.dataset.act === 'studio') openStudio();
      if (b && b.dataset.act === 'tabcfg') openTabCfg();
    };
  }

  /* ------------------------------------------------------------------ *
   * 단축키
   * ------------------------------------------------------------------ */
  window.addEventListener('keydown', (e) => {
    if (!isActive()) return;
    if (acKey(e)) return;
    if (onGenKey(e)) return;
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'KeyE' && !e.shiftKey) {
      if (host && e.composedPath().includes(host)) return;
      e.preventDefault();
      e.stopPropagation();
      expandInField();
    } else if (e.code === 'KeyS' && !e.shiftKey) {
      if (!host || host.style.display === 'none') return;
      e.preventDefault();
      e.stopPropagation();
      saveFromImg(mainImage()); // 지금 화면에 크게 보이는 그림 (기록에서 고른 예전 그림 포함)
    } else if (e.code === 'KeyN' && !e.shiftKey) {
      if (!host || host.style.display === 'none') return;
      e.preventDefault();
      e.stopPropagation();
      togglePanel();
    } else if (e.code === 'KeyQ') {
      e.preventDefault();
      e.stopPropagation();
      if (host && e.composedPath().includes(host)) { if (UI.tab === 'translate') doTranslate(); return; }
      inlineTranslate(e.shiftKey);
    }
  }, true);

  // 스튜디오 번역기의 "NovelAI 칸에 추가" → 이 탭의 프롬프트 칸에 넣음
  try {
    chrome.runtime.onMessage.addListener((m, _s, reply) => {
      if (!m || m.type !== 'insertPrompt') return false;
      insertIntoPage(m.text, m.mode || 'append');
      reply({ ok: true });
      return false;
    });
  } catch (e) { /* noop */ }

  async function init() {
    await loadStore();
    // 연결 끊김으로 새로고침했을 때 쓰던 내용 되살리기
    try {
      const d = JSON.parse(sessionStorage.getItem('nai-studio-draft') || 'null');
      if (d) {
        sessionStorage.removeItem('nai-studio-draft');
        Object.assign(SN, d.sn || {});
        T.input = d.tr || '';
        if (d.tab) { UI.tab = d.tab; setTimeout(() => togglePanel(true), 300); }
      }
    } catch (e) { /* noop */ }
    buildUI();
    // 일하는 쪽이 정해진 뒤(다른 벌과 겹치지 않게) 지난 그림을 불러옴
    setTimeout(loadRecent, 1200);
    if (reopenPanel) togglePanel(true); // 끊긴 옛 패널이 열려 있었으면 이어서
    setTimeout(whatsNew, 1800);
    // 폴더 _백업/캐릭터_목록.json 과 캐릭터 목록 맞추기 (파일이 더 최근이면 불러옴)
    setTimeout(() => { try { chrome.runtime.sendMessage({ type: 'charLibSync' }).catch(() => {}); } catch (e) { /* 연결 끊김 */ } }, 1200);
  }

  /* ---------- 새 기능 알림: 버전이 바뀐 뒤 처음 열면 한 번 토스트 ----------
   * 저장: chrome.storage.local 'seenVersion'. 다음 업데이트 때는 WHATS_NEW 의 버전 · 내용만 바꾸면 됨 */
  const WHATS_NEW = {
    ver: '1.14.5',
    sorryUntil: '1.10.13', // 이 버전보다 예전에서 올라온 사람에게만 사과문
    sorry: '사과드려요 🙇 제가 실수로 이 수정 사항을 고치지 않은 버전을 올려서 혼란을 드렸어요. 정말 죄송합니다. 이번 버전에서 바로잡았어요.',
    // 버전별 바뀐 점 — 사용자가 마지막으로 본 버전 이후 것만 모아서 보여 줌
    // 짧게: 버전마다 눈에 띄는 것만 한두 줄 (자잘한 수정은 '그 밖에 N가지'로 묶음)
    notes: [
      ['1.14.5', ['이제 캐릭터가 목록에 저절로 추가되지 않아요. 그림에서 불러온 캐릭터는 [목록에 담기]를 눌러야 담겨요']],
      ['1.14.4', ['캐릭터가 미분류에 자꾸 복제되던 문제 수정', '이미 복제된 건 미분류 옆 [복제 정리]로 한 번에 지워요']],
      ['1.14.3', ['프롬프트 정리: 서로 반대되는 태그는 뺄 쪽을 눌러 바로 고쳐요', '정리 · 저장 · 크게 보기 창이 서로 부딪치던 문제 수정']],
      ['1.14.2', ['프롬프트 정리: 느낌만 있고 그릴 수 없는 말과 뜻 없는 꾸밈말을 먼저 찾아 빼 줘요']],
      ['1.14.1', ['프롬프트 정리: 가중치를 낮출 때 센 순서가 뒤바뀌던 문제 수정', '정리 칸: 캐릭터를 켜거나 고치면 목록이 저절로 바뀌어요']],
      ['1.14.0', ['그림 즐겨찾기: 그림 왼쪽 위 별을 눌러 모아 보기', '패널에 넣을 칸 고르기: 탭 줄 끝 + 버튼 (새 칸: 정리 · 자주 쓴 태그)']],
      ['1.13.1', ['프롬프트 정리: GPT 가 써 준 긴 문장도 그릴 것만 남겨 짧게 줄여요']],
      ['1.13.0', ['프롬프트 정리: 겹치는 태그 · 긴 표현 · 센 가중치를 찾아서 이유와 함께 보여 주고, 고른 것만 바꿔요 (프롬프트 칸의 정리 버튼)', '치환어의 칸 내용 가져오기에서 줄바꿈이 두 번 들어가던 문제 수정']],
      ['1.12.1', ['NovelAI 칸에서 복사해 붙여넣으면 줄바꿈이 두 번 들어가던 문제 수정']],
      ['1.12.0', ['노션 꾸미기: 그림을 갤러리 메뉴판으로, 그림체 · 네거티브는 따로 두거나 빼고, 카드 고치기 · 지우기까지 (스튜디오 → 노션)', "확장을 새로고침할 때마다 '지금 크기 저장' 버튼이 늘어나던 문제 수정", '골라서 저장: 날짜가 바뀌면 폴더 날짜도 알아서 오늘로']],
      ['1.11.0', ['저장 폴더를 바꾸면 바로 새 폴더로 인식', '그림 설정을 불러온 뒤 캐릭터가 지워질 수 있던 문제 수정']],
      ['1.10.30', ['NovelAI 기본 청크 창: 폴더 밖으로 끌면 빠지게 · 폴더째 끌어 옮기기']],
      ['1.10.29', ['NovelAI 기본 청크 창: 분류 안에 폴더를 여러 단계로 만들고 접기']],
      ['1.10.28', ['캐릭터 탭 스크롤바를 끌면 탭 크기가 바뀌던 문제 수정', '캐릭터를 켜고 끌 때 성별 메뉴가 뜨던 문제 수정', '탭을 닫았다 열어도 스크롤 자리 유지']],
      ['1.10.27', ['Resolution 아래에서 자주 쓰는 크기를 저장하고 한 번에 바꿔요']],
      ['1.10.26', ['폴더 이름 옆 동그라미로 폴더 색 바꾸기', '폴더를 끌어서 순서 바꾸기']],
      ['1.10.25', ['캐릭터를 접었다 펼쳐도 커서가 마지막 자리(없으면 맨 끝)에 있어요']],
      ['1.10.24', ['Ctrl+Z 뒤 커서가 청크 칩 앞으로 가던 문제 수정']],
      ['1.10.23', ['청크 칩 뒤에 친 글자가 칩 앞으로 들어가던 문제 수정', '캐릭터를 더할 때 성별 메뉴가 깜빡이던 문제 수정', '캐릭터 탭: 폴더 · 캐릭터 색 지정', '캐릭터 세트(장면 프리셋) 저장 · 바꿔 끼우기', '기록 두 개 프롬프트 비교', 'NovelAI 화면이 바뀌면 깨지는 대신 그 기능만 잠시 꺼요']],
      ['1.10.22', ['확장 편집칸도 Enter 로 생성 · Shift+Enter 로 줄바꿈', '캐릭터마다 Ctrl+Z 기록이 따로 남아요 (다른 캐릭터를 고친 뒤 돌아와도 됨)', '청크 칩을 Backspace · Delete 한 번에 지워요']],
      ['1.10.21', ['켜 둔 스크롤 줄이기는 업데이트해도 그대로 켜져 있어요', '같은 캐릭터가 목록에 하나 더 생기던 문제 수정 (이미 생긴 중복도 정리)']],
      ['1.10.19', ['캐릭터 · 청크 검색에서 한글이 낱자로 쪼개지던 문제 수정']],
      ['1.10.18', ['Usage Boost 추가 사용량(+100%) 표시', '@ 청크 목록 깜빡임 수정']],
      ['1.10.17', ['캐릭터 + 누르면 NovelAI 칸에도 바로 추가']],
      ['1.10.16', ['스크롤 줄이기 켜고 끌 때 캐릭터 칸 보존', '입력 · 생성 중 버벅임 줄임']],
      ['1.10.15', ['캐릭터 목록을 _백업 폴더에도 저장', '프롬프트 2칸 오류 수정', '확인 창을 자체 팝업으로']],
      ['1.10.14', ['청크 한 번 누르면 내용 보기 · @ 로 청크 넣기', 'Ctrl+Z 되돌리기']],
      ['1.10.13', ['기록의 예전 그림 저장 오류 수정', '청크 두 번 누르면 풀기']],
    ],
  };
  const whatsNewMsg = (prev) => {
    const lines = [];
    WHATS_NEW.notes.forEach(([v, items]) => { if (!prev || verLt(prev, v)) items.forEach((t) => lines.push('· ' + t)); });
    const MAX = 4;
    return lines.length ? `NAI Folio ${WHATS_NEW.ver} ✦\n` + lines.slice(0, MAX).join('\n') + (lines.length > MAX ? `\n· 그 밖에 ${lines.length - MAX}가지` : '') : '';
  };
  let prevSeen = '';
  const verLt = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
  async function whatsNew() {
    if (!isActive() || !location.pathname.startsWith('/image')) return;
    let ver = '';
    try { ver = chrome.runtime.getManifest().version; } catch (e) { return; }
    try {
      const d = await sget('seenVersion');
      if (d && d.seenVersion === ver) return;
      prevSeen = (d && d.seenVersion) || '';
      await sset({ seenVersion: ver });
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
      const d2 = await sget('whatsNewShown');
      if (d2 && d2.whatsNewShown === ver) return; // 다른 탭이 이미 띄움
      await sset({ whatsNewShown: ver });
    } catch (e) { return; }
    if (ver !== WHATS_NEW.ver) return;
    // 처음 설치한 사람(예전 설정이 없음)에겐 사과문을 띄우지 않음
    let existing = !!prevSeen;
    if (!existing) { try { const d3 = await sget('settings'); existing = !!(d3 && d3.settings); } catch (e) { /* 모름 */ } }
    const sorry = existing && WHATS_NEW.sorry && (!prevSeen || verLt(prevSeen, WHATS_NEW.sorryUntil));
    const msg = whatsNewMsg(prevSeen);
    if (sorry) toast(WHATS_NEW.sorry, 'info', 9000);
    if (msg) setTimeout(() => toast(msg, 'info', 8000), sorry ? 900 : 0);
  }

  /* ---------- 자체 팝업 (브라우저 기본 prompt / confirm 대신) ----------
   * uiPrompt(문구, 기본값) → 입력한 글자 또는 null(취소) · uiConfirm(문구) → true / false
   * Enter = 확인, Esc · 바깥 누르기 = 취소. NovelAI 단축키로 새지 않게 키 입력은 팝업 안에서 멈춤 */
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
      host.id = 'nai-folio-dialog';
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

  /* ---------- 왼쪽 줄 스크롤 줄이기 첫 안내 (켤 때 한 번만) ----------
   * 작은 폴더 친구 '폴리'가 말풍선으로 하나씩 짚어 줌. 저장: chrome.storage.local 'compactGuideSeen' */
  let cgHost = null;
  async function compactGuideMaybe(force) {
    if (cgHost || !location.pathname.startsWith('/image')) return;
    if (!force) {
      try { const d = await sget('compactGuideSeen'); if (d && d.compactGuideSeen) return; } catch (e) { return; }
    }
    setTimeout(() => { if (isActive() && S.compactUI !== false) compactGuideShow(); }, 700);
  }
  const CG_SPRITE = `<svg class="sp" viewBox="0 0 64 64" aria-hidden="true">
    <ellipse class="sh" cx="32" cy="60" rx="16" ry="3"/>
    <g class="bd">
      <path d="M8 18a5 5 0 0 1 5-5h12l5 5h21a5 5 0 0 1 5 5v24a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#e9c46a"/>
      <path d="M8 26h48v21a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#f4d98b"/>
      <g class="ey"><ellipse cx="25" cy="37" rx="3" ry="3.6" fill="#2b2320"/><ellipse cx="39" cy="37" rx="3" ry="3.6" fill="#2b2320"/>
      <circle cx="26" cy="35.8" r="1" fill="#fff"/><circle cx="40" cy="35.8" r="1" fill="#fff"/></g>
      <path d="M29 43q3 3 6 0" stroke="#2b2320" stroke-width="2" fill="none" stroke-linecap="round"/>
      <circle cx="19" cy="42" r="2.6" fill="#f2a07b" opacity=".7"/><circle cx="45" cy="42" r="2.6" fill="#f2a07b" opacity=".7"/>
      <path class="ar" d="M56 34q6-2 6-8" stroke="#e9c46a" stroke-width="3" fill="none" stroke-linecap="round"/>
    </g></svg>`;
  const CG_CSS = `
:host{all:initial}
.ov{position:fixed;inset:0;z-index:2147483646;font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
.hole{position:fixed;border-radius:12px;box-shadow:0 0 0 9999px rgba(10,8,12,.58);outline:2px solid #e9c46a;outline-offset:2px;transition:all .28s cubic-bezier(.2,.8,.2,1);pointer-events:none}
.hole.none{left:50%!important;top:42%!important;width:0!important;height:0!important;outline:none}
.card{position:fixed;display:flex;align-items:flex-end;gap:6px;max-width:340px;transition:left .28s cubic-bezier(.2,.8,.2,1),top .28s cubic-bezier(.2,.8,.2,1)}
.sp{width:64px;height:64px;flex:none;overflow:visible}
.sp .bd{animation:bob 1.6s ease-in-out infinite;transform-origin:32px 56px}
.sp .sh{fill:rgba(0,0,0,.28);animation:shd 1.6s ease-in-out infinite;transform-origin:32px 60px}
.sp .ey{animation:blink 4s infinite;transform-origin:32px 37px}
.sp .ar{animation:wave 1.2s ease-in-out infinite;transform-origin:56px 34px}
@keyframes bob{50%{transform:translateY(-5px)}}
@keyframes shd{50%{transform:scaleX(.8)}}
@keyframes blink{0%,94%,100%{transform:scaleY(1)}97%{transform:scaleY(.1)}}
@keyframes wave{50%{transform:rotate(-18deg)}}
.bb{position:relative;background:#211d24;color:#f3eee6;border:1px solid rgba(233,196,106,.45);border-radius:14px;padding:12px 14px 10px;font-size:13.5px;line-height:1.6;box-shadow:0 10px 30px rgba(0,0,0,.4);animation:pop .22s ease-out}
.bb::before{content:"";position:absolute;left:-7px;bottom:18px;width:12px;height:12px;background:#211d24;border-left:1px solid rgba(233,196,106,.45);border-bottom:1px solid rgba(233,196,106,.45);transform:rotate(45deg)}
@keyframes pop{from{opacity:0;transform:translateY(4px) scale(.97)}}
.bb b{color:#e9c46a}
.tt{font-weight:700;font-size:14px;margin-bottom:4px}
.ft{display:flex;align-items:center;gap:6px;margin-top:10px}
.dots{flex:1;display:flex;gap:4px}
.dots i{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.22)}
.dots i.on{background:#e9c46a}
button{all:unset;cursor:pointer;font-size:12.5px;font-weight:600;padding:5px 11px;border-radius:8px}
.sk{opacity:.6}.sk:hover{opacity:1}
.nx{background:#e9c46a;color:#211d24}.nx:hover{filter:brightness(1.07)}
.pv{background:rgba(255,255,255,.08)}
@media (prefers-reduced-motion:reduce){.sp *,.bb,.hole,.card{animation:none!important;transition:none!important}}`;
  function compactGuideShow() {
    if (cgHost) return;
    const side = () => visSide();
    const steps = [
      { t: '안녕하세요, 폴리예요!', d: '<b>왼쪽 줄 스크롤 줄이기</b>가 켜졌어요. 바뀐 곳을 하나씩 짚어 드릴게요.', el: side },
      { t: '아래 탭 줄', d: '참조 이미지 · 캐릭터 · 청크 · 이미지 설정은 여기 탭으로 열어요. 같은 탭이나 바깥을 누르거나 <b>Esc</b>를 누르면 닫혀요.', el: () => document.querySelector('.nf-dock') },
      { t: '접고 펴기', d: '머리를 누르면 그 칸을 접었다 폈다 해요.', el: () => [...document.querySelectorAll('[data-nf-fold]')].find((x) => x.getClientRects().length) },
      { t: '폭 바꾸기', d: '왼쪽 줄 오른쪽 가장자리를 끌면 폭이 바뀌어요. <b>두 번 누르면</b> 원래 폭으로 돌아가요.', el: () => { const g = document.getElementById('nai-folio-grip'); return g && g.style.display !== 'none' ? g : null; } },
      { t: '캐릭터 탭', d: '탭을 끌면 옆으로 밀리고, <b>꾹 눌러 끌면</b> 순서가 바뀌어요. 탭을 두 번 누르면 이름을 바꿔요.<br>프롬프트 안 <b>청크 칩을 두 번 누르면</b> 청크가 풀리고 내용이 글자로 들어가요.', el: () => document.querySelector('.nf-ctabs') || document.querySelector('.nf-dock') },
      { t: '끝!', d: '설정 탭에서 언제든 끄고 켤 수 있어요. 즐겁게 그려요!', el: () => null },
    ];
    let i = 0;
    sset({ compactGuideSeen: true }).catch(() => {}); // 다른 탭에서 또 뜨지 않게 바로 표시
    cgHost = document.createElement('div');
    cgHost.id = 'nai-folio-guide';
    const sr = cgHost.attachShadow({ mode: 'open' });
    const sh = new CSSStyleSheet();
    sh.replaceSync(CG_CSS);
    sr.adoptedStyleSheets = [sh];
    sr.innerHTML = `<div class="ov"><div class="hole none"></div><div class="card">${CG_SPRITE}<div class="bb"></div></div></div>`;
    document.documentElement.appendChild(cgHost);
    const hole = sr.querySelector('.hole'), card = sr.querySelector('.card'), bb = sr.querySelector('.bb');
    const close = () => {
      if (!cgHost) return;
      cgHost.remove(); cgHost = null;
      removeEventListener('keydown', onKey, true);
      removeEventListener('resize', draw);
      sset({ compactGuideSeen: true }).catch(() => {});
    };
    const draw = () => {
      const st = steps[i];
      bb.innerHTML = `<div class="tt">${st.t}</div><div>${st.d}</div><div class="ft"><span class="dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</span>${i < steps.length - 1 ? '<button class="sk" data-g="skip">건너뛰기</button>' : ''}${i ? '<button class="pv" data-g="prev">이전</button>' : ''}<button class="nx" data-g="next">${i < steps.length - 1 ? '다음' : '시작하기'}</button></div>`;
      let el = null;
      try { el = st.el(); } catch (e) { el = null; }
      const r = el && el.getClientRects().length ? el.getBoundingClientRect() : null;
      const cw = Math.min(340, innerWidth - 24), ch = card.offsetHeight || 150;
      if (r) {
        hole.classList.remove('none');
        Object.assign(hole.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
        let x = r.right + 14, y = Math.min(innerHeight - ch - 12, Math.max(12, r.top + r.height / 2 - ch / 2));
        if (x + cw > innerWidth - 12) { x = Math.max(12, Math.min(innerWidth - cw - 12, r.left)); y = r.top > ch + 24 ? r.top - ch - 14 : Math.min(innerHeight - ch - 12, r.bottom + 14); }
        card.style.left = x + 'px'; card.style.top = y + 'px';
      } else {
        hole.classList.add('none');
        card.style.left = Math.max(12, innerWidth / 2 - cw / 2) + 'px'; card.style.top = Math.max(12, innerHeight * 0.42 - ch / 2) + 'px';
      }
    };
    const go = (d) => { i += d; if (i >= steps.length) return close(); i = Math.max(0, i); draw(); };
    const onKey = (e) => {
      if (e.key !== 'Escape' && editableRoot(e.composedPath()[0])) return; // 글 쓰는 중엔 Enter · 화살표를 뺏지 않음
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
      else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); go(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); go(-1); }
    };
    sr.addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b) return;
      if (b.dataset.g === 'skip') close(); else go(b.dataset.g === 'prev' ? -1 : 1);
    });
    addEventListener('keydown', onKey, true);
    addEventListener('resize', draw);
    draw();
    requestAnimationFrame(draw); // 말풍선 높이를 잰 뒤 자리 다시 맞춤
  }
  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
