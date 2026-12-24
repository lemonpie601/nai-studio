// 프롬프트 정리 규칙 — 화면과 상관없는 순수한 글 처리만 (panel.js 가 globalThis.__nfTidy 로 씀)
// 원칙: 고르지 않은 것은 한 글자도 안 바꿈. 원래 글에서 '고른 자리'만 고침 (통째로 다시 쓰지 않음)
// "pink hair with blue streaks" 처럼 묶어 쓴 조합 표현은 V5 가 알아들으므로 그대로 둠. 흩어진 태그는 거꾸로 묶자고 제안함
(() => {
  /* ---------- 읽기: 글 → 조각(items) + 가중치 묶음(groups) ---------- */
  // 큰따옴표 안(그림에 쓸 글자) · 괄호 묶음은 통째로 한 조각. 'Text:' 뒤는 아예 안 봄
  // 따옴표로 묶인 자리들 [시작, 끝). 5" 처럼 숫자 뒤는 단위로 봄
  function quoted(s) {
    const out = [];
    for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i)) {
      const e = /\d/.test(s[i - 1] || '') ? -1 : s.indexOf('"', i + 1);
      if (e < 0) i++; else { out.push([i, e + 1]); i = e + 1; }
    }
    return out;
  }
  function textCut(s, qs) {
    for (const m of s.matchAll(/(?:^|[^A-Za-z])Text\s*:/g)) if (!qs.some(([a, b]) => m.index >= a && m.index < b)) return m.index;
    return -1;
  }
  function parse(src) {
    const s = String(src || '');
    const qs = quoted(s), cut = textCut(s, qs), end = cut < 0 ? s.length : cut;
    const qEnd = new Map(qs);
    const items = [], groups = [], stray = [];
    let g = null, from = 0, br = 0;
    const flush = (to) => {
      let a = from, b = to;
      while (a < b && /\s/.test(s[a])) a++;
      while (b > a && /\s/.test(s[b - 1])) b--;
      if (b > a) { const it = { i: items.length, from: a, to: b, text: s.slice(a, b), g }; items.push(it); if (g) g.items.push(it); }
    };
    const close = (a, b) => { g.closeFrom = a; g.closeTo = b; g = null; };
    for (let i = 0; i < end; i++) {
      const c = s[i];
      if (c === '"' && qEnd.has(i)) { i = Math.min(end, qEnd.get(i)) - 1; continue; }
      if (c === ':' && s[i + 1] === ':') {
        const m = s.slice(Math.max(from, i - 10), i).match(/(-?(?:\d+\.?\d*|\.\d+))$/);
        if (br) { i++; continue; } // 괄호 안의 가중치는 건드리지 않음
        if (m) { // 숫자:: = 새 묶음 (앞 묶음은 저절로 끝남)
          const ns = i - m[1].length;
          flush(ns);
          const lock = !!g; // 앞 묶음이 :: 로 안 닫히고 이 숫자에서 끝남 → 이 묶음을 빼면 앞 가중치가 뒤 태그로 샘. 건드리지 않음
          if (g) close(ns, ns);
          g = { lock, id: groups.length, w: parseFloat(m[1]), numFrom: ns, numTo: i, open: i + 2, items: [], closeFrom: -1, closeTo: -1 };
          groups.push(g);
        } else { flush(i); if (g) close(i, i + 2); else if (stray.length && stray[stray.length - 1][1] === i) stray[stray.length - 1][1] = i + 2; else stray.push([i, i + 2]); }
        i++; from = i + 1;
      } else if (c === '{' || c === '[' || c === '(') br++;
      else if (c === '}' || c === ']' || c === ')') br = Math.max(0, br - 1);
      else if ((c === ',' && !br) || c === '\n') { flush(i); from = i + 1; br = 0; }
    }
    flush(end);
    let unclosed = false;
    if (g) { unclosed = true; close(end, end); }
    for (const it of items) { it.key = /["⟦%]/.test(it.text) ? it.text : norm(it.text); it.lock = !!(it.g && it.g.lock); it.w = it.g ? it.g.w : 1; it.words = it.key.split(' ').filter(Boolean); it.raw = /[⟦⟧"{}[\]()%:|]/.test(it.text) || /[^\x00-\x7f]/.test(it.text) || it.text.length > 200 || NEG.test(it.key) || it.lock; }
    // '… across neck, collarbones, shoulders and arms' 처럼 쉼표로 이어진 한 문장은 잘라서 건드리지 않음
    items.forEach((it, n) => {
      if (!/^(?:[\w-]+ ){0,2}and [\w-]+(?: [\w-]+)?$/.test(it.key) || !n) return;
      it.raw = true;
      for (let j = n - 1; j >= 0 && items[j].g === it.g && !s.slice(items[j].to, items[j + 1].from).includes('\n'); j--) { items[j].raw = true; if (items[j].words.length > 2) break; }
    });
    return { src: s, end, items, groups: groups.filter((x) => x.items.length), stray, unclosed };
  }
  const NEG = /\b(?:no|not|without|never|non)\b/; // 'no bangs' 를 'bangs' 로 바꾸면 안 됨
  const norm = (t) => String(t).toLowerCase().replace(/_/g, ' ').replace(/[’]/g, "'").replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');

  /* ---------- 낱말 ---------- */
  const COLOR = '(?:(?:light|dark|pale|deep|icy|pastel|bright|vivid|soft|faint|mint|snow|silver|ruby|cherry|milky|rose|sky|navy)[- ])*(?:mint-blue|mint-cyan|cyan-blue|snow-white|milky pink|ruby-red|crimson-red|rose-pink|white|black|red|crimson|scarlet|ruby|pink|magenta|orange|yellow|blonde|gold(?:en)?|green|mint|aqua|cyan|teal|turquoise|blue|navy|purple|violet|lavender|brown|gr[ae]y|silver|beige)';
  const re = (x) => new RegExp(x.replace(/<C>/g, '(' + COLOR + ')'), 'i');
  // 단부루 태그에서 쓰는 색으로 (mint → aqua 처럼 태그가 없는 색은 가까운 색)
  const baseColor = (c) => {
    const t = String(c || '').toLowerCase();
    const L = [[/mint|cyan|turquoise|aqua|teal/, 'aqua'], [/crimson|scarlet|ruby|red/, 'red'], [/snow|white/, 'white'], [/milky pink|rose|magenta|pink/, 'pink'], [/navy|blue/, 'blue'], [/gold|yellow|blonde/, 'blonde'], [/violet|lavender|purple/, 'purple'], [/silver|gr[ae]y/, 'grey'], [/green/, 'green'], [/orange/, 'orange'], [/brown|beige/, 'brown'], [/black/, 'black']];
    if (/mint-blue|icy blue/.test(t)) return t.includes('mint') ? 'aqua' : 'blue';
    for (const [r, v] of L) if (r.test(t)) return v;
    return t;
  };

  /* ---------- 긴 말 → 태그 ----------
   * 뜻이 거의 다 살아 있는 것만. 조합 표현(with · mixed with · over shoulder …)은 정보가 빠지므로 제안하지 않음 */
  const COMBO = /\b(with|mixed|over|under|between|behind|beside|around|on|in one|holding|covering|from)\b/;
  // 꾸밈말만 앞에 붙은 것 · 끝 낱말이 맞는 것만 (hair ribbon · waist bag · ocean waves 같은 다른 물건을 피함)
  const ADJ = '(?:(?:very|extremely|slightly|subtly|soft|softly|airy|light|wispy|natural|delicate|delicately|curled|curly|fine|thin|long|silky|loose|large|gentle|flowing|cascading|elegant|beautiful|refined|thick|smooth|precise|intricate|detailed|voluminous|fluffy|narrow) ){0,5}';
  const HAIR = '(?<!in )hair(?! (?:ribbon|ornament|clip|pin|bow|tie|band|stick|flower|accessor))';
  const TAGS = [
    [re('^(?:[a-z-]+ ){0,4}?<C> inner hair(?: layers?| strands?| colou?r)?$'), (m) => `colored inner hair, ${baseColor(m[1])} inner hair`, 1],
    [/^(?:[a-z-]+ ){0,5}(?:cross-?(?:shaped)?|cruciform)(?: [a-z-]+){0,2} pupils?$/, 'cross-shaped pupils', 1],
    [/^(?:[a-z-]+ ){0,3}heart-?(?:shaped)? pupils?$/, 'heart-shaped pupils', 1],
    [/^(?:[a-z-]+ ){0,3}(?:vertical|slitted|slit|cat-like|catlike)(?: [a-z-]+)? pupils?$/, 'slit pupils', 1],
    [/^(?:[a-z-]+ ){0,3}(?:concentric|ringed|ring-shaped)(?: [a-z-]+){0,2}(?: rings? (?:in|inside))? (?:irises|iris|eyes|pupils?)$/, 'ringed eyes', 1],
    [new RegExp('^(?:[a-z-]+ ){0,6}' + HAIR + '(?: [a-z-]+){0,3} (?:to|past|below|reaching)(?: [a-z-]+){0,2} (?:waist|hips?|thighs?|mid-thigh|knees?)$|^(?:[a-z-]+ ){0,2}(?:extremely|super|incredibly) long(?: [a-z-]+){0,2} ' + HAIR + '$|^(?:[a-z-]+ ){0,2}waist-length hair$|^(?:[a-z-]+ ){0,3}waves flowing (?:far )?past hips$'), (m) => { const t = m.input, x = /\bwav(?:y|es)\b/.test(t) ? ', wavy hair' : /\bcurl(?:y|s)\b/.test(t) ? ', curly hair' : /\bstraight\b/.test(t) ? ', straight hair' : ''; return 'very long hair' + x; }, 1],
    [new RegExp('^' + ADJ + '(?:s-shaped|silky|loose) (?:[a-z-]+ ){0,2}waves$'), 'wavy hair', 0],
    [/^(?:(?:airy|soft|light|wispy|natural|delicate|thin|loose|gentle) ){1,3}parted bangs$/, 'parted bangs', 1],
    [/^(?:[a-z-]+ ){0,3}bangs covering (?:the )?eyebrows$/, 'eyebrows hidden by hair', 1],
    [new RegExp('^' + ADJ + 'face-?framing (?:[a-z-]+ ){0,1}(?:strands?|locks?|hair|layers?|wisps?)$'), 'sidelocks', 0],
    [new RegExp('^' + ADJ + 'half-?up hair(?:style)?$|^upper hair gathered(?: at the back)?$'), 'half updo', 1],
    [/^(?:slightly |sharply )?(?:upturned|raised) (?:outer )?eye corners?$|^(?:sharp )?upturned eyes$/, 'tsurime', 0],
    [/^(?:slightly |softly )?(?:droopy|downturned) (?:outer )?(?:eyes|eye corners?)$/, 'tareme', 0],
    [new RegExp('^(?=.*\\blong\\b)(?!long eyelashes$)' + ADJ + 'eyelashes$'), 'long eyelashes', 1],
    [/^(?=.*\b(?:pale|porcelain)\b)(?!pale skin$)(?:(?:very|extremely|soft|smooth|cool-toned|porcelain|porcelain-ivory|ivory|milky|translucent|pale|fair|white|flawless) ){1,5}skin$/, 'pale skin', 1],
    [/^(?:(?:very|elegantly) )?(?:slim|slender|thin|small|tiny) waist$/, 'narrow waist', 1],
    [/^(?:(?:soft|delicate|white) )*fluffy (?:inner )?ear fur$/, 'animal ear fluff', 0],
  ];

  const SIDE = /\b(left|right|one eye)\b/, HASCOLOR = re('(?:^|[ -])<C>(?:$|[ -])');

  /* ---------- 분위기만 말하는 표현 ---------- */
  const MOOD = /\b(beauty|elegance|charm|aura|presence|purity|sanctity|grace|divinity|allure|femininity|majesty|perfection)$/;
  const REAL = /\b(dark|evil|black|sleeping|american|sign|reads?|magic|energy|cloth|a|an|the)\b/; // 실제로 그려지는 것일 수 있음
  const MOOD2 = /^(?:breathtakingly|unnaturally|incredibly|absolutely|stunningly|impossibly)\b.*\b(?:beautiful|perfect|gorgeous|features)$/;

  /* ---------- 하나로 묶기 ---------- */
  // 끝 낱말이 같은 옷 · 소품 · 귀 · 꼬리: 'black boots, leather boots, high boots' → 'black leather high boots'
  const NOUN = /^(shirt|t-shirt|blouse|jacket|coat|hoodie|sweater|cardigan|vest|dress|skirt|pants|shorts|jeans|jumpsuit|bodysuit|leotard|swimsuit|kimono|robe|cape|cloak|uniform|apron|corset|shoes|boots|sneakers|heels|sandals|socks|thighhighs|pantyhose|stockings|gloves|gauntlets|belt|collar|choker|necklace|bracelet|earrings|ring|cuffs|shackles|chain|hat|cap|hood|crown|headband|hairband|hairclip|ribbon|bow|scarf|necktie|bowtie|glasses|eyepatch|mask|bag|backpack|umbrella|sword|katana|gun|wings|tail|horns|ears|armor)$/;
  const SIZE = /^(large|big|huge|small|tiny|oversized|long|short|high|low|wide|thin|thick|loose|tight|mini|cropped)$/;
  const OPP = [[/^(large|big|huge|oversized|long)$/, /^(small|tiny|mini|short|cropped)$/], [/^high$/, /^low$/], [/^thin$/, /^thick$/], [/^loose$/, /^tight$/]];
  const COLORW = new RegExp('^' + COLOR + '$', 'i');
  const MATERIAL = /^(leather|velvet|silk|lace|denim|wool|knit|cotton|satin|latex|metal|gold|silver|plaid|striped|frilled|slime|fluffy|velcro|platform|pleated|ribbed|sheer|floral|studded|transparent|gelatinous|mechanical)$/;

  const SKIPW = new Set('a an the of and or to in on at with into from by for as its his her their very slightly subtly subtle delicate delicately soft softly fine thin small tiny large elegant elegantly precise precisely luminous translucent transparent smooth gentle pure clean minimal beautiful refined detailed intricate complete perfectly perfect evenly spaced along across around within between behind near above below beside over under through throughout one two three both multiple several single long short light dark pale icy cool-toned natural symmetrical geometric hair strand strands holographic digital cybernetic futuristic milky extremely gradually'.split(' '));
  const stem = (w) => w.replace(/ies$/, 'y').replace(/(?:s|es)$/, (x) => (w.length > 4 && !/ss$/.test(w) ? '' : x)).replace(/(?:ry|ed|ing)$/, (x) => (w.length > 6 ? '' : x));
  const content = (it) => new Set(it.words.map((w) => w.replace(/[^a-z-]/g, '')).filter((w) => w.length > 2 && !SKIPW.has(w) && !new RegExp('^' + COLOR + '$', 'i').test(w)).map(stem));

  const PART = /\b(face|temple|cheek|jawline|neck|collarbone|shoulder|arm|hand|finger|fingertip|palm|chest|waist|thigh|leg|calves|instep|ankle|feet|foot|hair|bangs|eye|iris|irises|pupil|ear|tail|head|halo|wing|back)(?:s)?\b/g;
  const parts = (it) => [...new Set((it.key.match(PART) || []).map((w) => w.replace(/s$/, '')))].sort().join(); // 어디에 있는 것인지 — 자리가 다르면 다른 물건

  const side = (it) => (it.key.match(/\b(?:left|right|upper|lower|front|back)\b/g) || []).sort().join();
  const hues = (it) => [...new Set((it.key.match(new RegExp('(?<![a-z])' + COLOR + '(?![a-z])', 'gi')) || []).map(baseColor))].sort().join();

  /* ---------- 제안 만들기 ----------
   * { id, kind, on(처음부터 고름), title, from[], to, remove[조각], replace{조각: 글}, weight{묶음: 값}, stray } */
  function analyze(src) {
    if (String(src || '').length > 20000) return { list: [], unclosed: false, groups: 0, strong: 0, chars: src.length }; // NovelAI 한도보다 훨씬 긺
    const P = parse(src), out = [], taken = new Set();
    const free = (it) => !taken.has(it.i);
    const gone = new Set(); // 어떤 제안에서든 빠지거나 바뀔 조각
    const add = (o) => { o.id = o.kind + ':' + out.length; o.remove = o.remove || []; o.replace = o.replace || {}; o.weight = o.weight || {}; o.remove.forEach((i) => gone.add(i)); Object.keys(o.replace).forEach((i) => gone.add(+i)); out.push(o); return o; };
    const claim = (its) => its.forEach((it) => taken.add(it.i));
    const show = (it) => (it.g && it.g.items.length === 1 ? `${it.g.w}::${it.text}::` : it.text);
    const best = (its) => its.slice().sort((a, b) => Math.abs(b.w) - Math.abs(a.w) || a.i - b.i)[0];
    const pos = P.items.filter((it) => it.w > 0);

    // 1) 모양: 쉼표 · 띄어쓰기 / 빈 줄
    const commaFixed = fixCommas(P.src);
    if (commaFixed !== P.src) add({ kind: 'comma', on: true, title: '겹친 쉼표 · 띄어쓰기 다듬기' });
    const blanks = (P.src.slice(0, P.end).replace(/\s+$/, '').match(/\n[ \t]*(?=\n)/g) || []).length;
    if (blanks) add({ kind: 'blank', on: false, title: `빈 줄 ${blanks}개 없애기`, n: blanks });

    // 2) 숫자 없는 ::태그:: → 강조가 안 걸림
    if (P.stray.length) {
      const near = P.items.filter((it) => !it.g && P.stray.some(([a, b]) => it.from - b >= 0 && it.from - b < 3) && P.stray.some(([a]) => a - it.to >= 0 && a - it.to < 3));
      add({ kind: 'stray', on: true, title: '숫자가 없어 효과 없는 :: 지우기', from: near.map((it) => `::${it.text}::`), to: near.map((it) => it.text).join(', '), stray: true });
    }

    // 3) 똑같은 태그
    const same = new Map();
    for (const it of P.items) { if (it.lock) continue; const k = (it.w > 0 ? '+' : '-') + it.key; if (it.key) same.set(k, (same.get(k) || []).concat(it)); }
    for (const its of same.values()) {
      if (its.length < 2) continue;
      const keep = best(its), rm = its.filter((x) => x !== keep);
      claim(its);
      add({ kind: 'dup', on: true, title: `똑같은 태그 ${its.length}개`, from: its.map(show), to: show(keep), remove: rm.map((x) => x.i) });
    }

    // 4) 하나로 묶기 — 머리색 + 브릿지 · 안쪽 머리 · 끝색
    const plain = pos.filter((it) => !it.raw);
    const hair = plain.filter((it) => free(it) && re('^<C> hair$').test(it.key));
    if (hair.length === 1) {
      const adds = [], used = [hair[0]];
      const grab = (r, f) => { for (const it of plain) { if (!free(it) || used.includes(it)) continue; const m = it.key.match(r); if (m && it.w === hair[0].w) { used.push(it); const t = f(m); if (t && !adds.includes(t)) adds.push(t); } } };
      grab(re('^<C> (?:hair )?streaks?(?: in hair)?$'), (m) => m[1] + ' streaks');
      grab(re('^<C> inner hair$'), (m) => m[1] + ' inner hair');
      grab(re('^<C> (?:hair )?tips$'), (m) => m[1] + ' tips');
      if (adds.length) {
        if (adds.some((x) => /streaks/.test(x))) grab(/^streaked hair$/, () => '');
        if (adds.some((x) => /inner hair/.test(x))) grab(/^colored inner hair$/, () => '');
        const text = `${hair[0].text} with ${adds.join(' and ')}`;
        mergeInto(used, text, '흩어진 머리색을 한 표현으로');
      }
    }
    function mergeInto(its, text, title, kind = 'merge') {
      const keep = best(its);
      claim(its);
      return add({ kind, on: false, title, from: its.map(show), to: keep.g && keep.g.items.length === 1 ? `${keep.g.w}::${text}::` : text, replace: { [keep.i]: text }, remove: its.filter((x) => x !== keep).map((x) => x.i) });
    }
    const heads = new Map();
    for (const it of plain) {
      if (!free(it) || it.words.length < 2 || it.words.length > 3) continue;
      const h = it.words[it.words.length - 1], mods = it.words.slice(0, -1);
      if (!NOUN.test(h) || !mods.every((w) => SIZE.test(w) || COLORW.test(w) || MATERIAL.test(w))) continue;
      heads.set(h, (heads.get(h) || []).concat(it));
    }
    for (const [h, its] of heads) {
      if (its.length < 2) continue;
      const mods = [...new Set(its.flatMap((it) => it.words.slice(0, -1)))];
      const col = mods.filter((w) => COLORW.test(w) && !MATERIAL.test(w)), size = mods.filter((w) => SIZE.test(w)), mat = mods.filter((w) => !col.includes(w) && !size.includes(w));
      if (col.length > 1 || its.some((it) => it.w !== its[0].w) || OPP.some(([a, b]) => size.some((w) => a.test(w)) && size.some((w) => b.test(w)))) continue; // 색이 다르면 다른 물건일 수 있음
      mergeInto(its, [...size, ...col, ...mat, h].join(' '), `같은 물건(${h})을 한 표현으로`);
    }

    // 같은 머리색 · 눈색을 말만 바꿔 여러 번
    const hue = new Map(), HUE = re('^(?:[a-z-]+ )*?<C> (hair|eyes|irises|iris|iris colou?r)$');
    for (const it of plain) {
      const m = free(it) && !SIDE.test(it.key) && it.key.match(HUE);
      if (m) { const k = (m[2] === 'hair' ? 'hair' : 'eyes') + baseColor(m[1]); hue.set(k, (hue.get(k) || []).concat(it)); }
    }
    for (const [k, its] of hue) {
      if (its.length < 2) continue;
      const top = best(its), keep = its.find((it) => it.words.length === 2 && it.w === top.w && /(?:hair|eyes)$/.test(it.key)) || top;
      claim(its);
      add({ kind: 'like', on: false, title: `같은 ${k.startsWith('hair') ? '머리색' : '눈색'} ${its.length}번 → 한 번만`, from: its.map(show), to: show(keep), remove: its.filter((x) => x !== keep).map((x) => x.i) });
    }

    // 5) 더 자세한 표현 안에 이미 들어 있는 태그 ('pink hair' ⊂ 'pink hair with blue streaks')
    for (const it of plain) {
      if (!free(it) || it.words.length < 2) continue;
      const host = plain.find((o) => o !== it && free(o) && o.words.length > it.words.length && (o.key.endsWith(' ' + it.key) || [' with ', ' mixed ', ' over ', ' under '].some((w) => ` ${o.key}`.includes(` ${it.key}${w}`))));
      if (!host) continue;
      claim([it, host]);
      add({ kind: 'inside', on: false, title: '더 자세한 표현에 이미 들어 있음', from: [show(it)], to: show(host), remove: [it.i] });
    }

    // 6) 긴 말 → 태그 (여러 개가 같은 태그가 되면 하나로)
    const oneEye = plain.some((it) => SIDE.test(it.key) && /\b(eye|pupil|iris)\b/.test(it.key)); // 한쪽 눈만 다른 설정이면 눈 태그로 못 바꿈
    let byTag = new Map();
    for (const it of plain) {
      if (!free(it)) continue;
      for (const [r, to, strict] of TAGS) {
        const m = it.key.match(r);
        if (!m) continue;
        const tag = typeof to === 'function' ? to(m) : to;
        if (SIDE.test(it.key) || (oneEye && /pupils|eyes/.test(tag))) break;
        if (typeof to !== 'function' && tag !== 'pale skin' && HASCOLOR.test(it.key)) break; // 색이 사라지는 제안은 안 함
        if (/ and /.test(` ${it.key} `) || (/pupils|eyes/.test(tag) && /glow|lumin|shin|spark/.test(it.key))) break;
        if (tag === it.key || (COMBO.test(it.key) && !strict) || / with | mixed /.test(` ${it.key} `)) break;
        byTag.set(tag, (byTag.get(tag) || []).concat(it));
        break;
      }
    }
    // 'very long hair, wavy hair' 가 있으면 'wavy hair' 로 가는 것도 거기로
    for (const [t, its] of [...byTag]) for (const [t2, its2] of byTag) if (t2 !== t && t2.split(', ').includes(t)) { its2.push(...its); byTag.delete(t); break; }
    byTag = new Map([...byTag].map(([t, its]) => { const left = t.split(', ').filter((x) => !pos.some((o) => o.key === x && !gone.has(o.i) && !its.includes(o))); return [left.length ? left.join(', ') : '=' + t, its]; }));
    for (const [tag, its] of byTag) {
      its.sort((a, b) => a.i - b.i);
      const has = tag[0] === '=';
      if (has) { claim(its); add({ kind: 'tag', on: false, title: '이미 있는 태그와 같은 뜻', from: its.map(show), to: tag.slice(1), remove: its.map((x) => x.i) }); } else mergeInto(its, tag, its.length > 1 ? `같은 뜻 ${its.length}개 → 태그로` : '긴 말 → 태그로', 'tag');
    }

    // 7) 비슷한 말이 이어짐 → 하나만 (긴 표현끼리만)
    const long = plain.filter((it) => free(it) && it.words.length >= 4 && !MOOD.test(it.key));
    const cs = new Map(long.map((it) => [it, content(it)]));
    for (const it of long) {
      if (!free(it)) continue;
      const a = cs.get(it), like = [it];
      for (const o of long) {
        if (o === it || !free(o)) continue;
        if (parts(it) !== parts(o) || hues(it) !== hues(o) || side(it) !== side(o)) continue;
        const b = cs.get(o), hit = [...a].filter((w) => b.has(w)).length;
        if (hit >= 2 && hit / Math.max(a.size, b.size) >= 0.5) like.push(o);
      }
      if (like.length < 2) continue;
      const keep = best(like);
      claim(like);
      add({ kind: 'like', on: false, title: `비슷한 말 ${like.length}개 → 하나만`, from: like.map(show), to: show(keep), remove: like.filter((x) => x !== keep).map((x) => x.i) });
    }

    // 8) 분위기만 말하는 표현
    const mood = plain.filter((it) => free(it) && it.words.length >= 2 && !REAL.test(it.key) && !COMBO.test(it.key) && !HASCOLOR.test(it.key) && (MOOD.test(it.key) || MOOD2.test(it.key)));
    if (mood.length) { claim(mood); add({ kind: 'mood', on: false, title: `분위기만 말하는 표현 ${mood.length}개 빼기`, from: mood.map(show), to: '', remove: mood.map((x) => x.i) }); }

    // 9) 센 가중치가 너무 많음 → 순서는 지키면서 1.1 ~ 1.5 로
    const strong = P.groups.filter((g) => g.w > 1.5);
    if (strong.length >= 4) {
      const lo = Math.min(...strong.map((g) => g.w)), hi = Math.max(...strong.map((g) => g.w)), weight = {};
      for (const g of strong) weight[g.id] = hi === lo ? 1.3 : Math.round((1.1 + 0.4 * (g.w - lo) / (hi - lo)) * 10) / 10;
      add({ kind: 'weight', on: false, title: `1.5 넘는 가중치 ${strong.length}개 낮추기`, from: [`${lo} ~ ${hi}`], to: hi === lo ? '1.3' : '1.1 ~ 1.5', weight });
    }
    return { list: out, unclosed: P.unclosed, groups: P.groups.length, strong: strong.length, chars: P.src.length };
  }

  /* ---------- 고른 제안만 적용 ---------- */
  function apply(src, picked) {
    const P = parse(src), MARK = '\u0001';
    const rm = new Set(), rep = {}, wt = {};
    let stray = false, comma = false, blank = false;
    for (const o of picked) {
      o.remove.forEach((i) => rm.add(i));
      Object.assign(rep, o.replace); Object.assign(wt, o.weight);
      if (o.stray) stray = true;
      if (o.kind === 'comma') comma = true;
      if (o.kind === 'blank') blank = true;
    }
    const ed = [];
    const after = (to) => { const m = P.src.slice(to, P.end).match(/^[ \t]*,[ \t]*/); return to + (m ? m[0].length : 0); };
    const gone = new Set();
    for (const g of P.groups) {
      if (g.items.every((it) => rm.has(it.i))) { gone.add(g.id); ed.push([g.numFrom, after(g.closeTo), MARK]); } else if (wt[g.id] != null) ed.push([g.numFrom, g.numTo, String(wt[g.id])]);
    }
    for (const it of P.items) {
      if (it.g && gone.has(it.g.id)) continue;
      if (rm.has(it.i)) ed.push([it.from, Math.min(after(it.to), it.g ? it.g.closeFrom : Infinity), MARK]);
      else if (rep[it.i] != null) ed.push([it.from, it.to, rep[it.i]]);
    }
    if (stray) {
      for (const [a, b] of P.stray) {
        const l = P.src.slice(0, a).match(/(\S?)([ \t]*)$/), n = P.src.slice(b).match(/^([ \t]*)(\S?)/);
        const solid = (c) => c && c !== ',';
        if (!solid(l[1]) && n[2] === ',') ed.push([a, after(b), MARK]); // 'girl, ::, boy'
        else ed.push([a, b, solid(l[1]) && solid(n[2]) && !l[2] && !n[1] ? ', ' : '']); // 'a::b' 는 붙지 않게
      }
    }
    ed.sort((x, y) => x[0] - y[0]);
    let s = '', p = 0;
    for (const [a, b, t] of ed) { if (a < p) continue; s += P.src.slice(p, a) + t; p = b; }
    s += P.src.slice(p);
    if (s.includes(MARK)) {
      s = s.split('\n').map((l) => (l.includes(MARK) && !l.replace(/[\s,\u0001]/g, '') ? '\u0004' : l)).join('\n') // 다 빠진 줄은 줄째 없앰
        .replace(/(^|\n[ \t]*\n)(?:\u0004(?:\n|$))+\n*/g, '$1').replace(/\u0004(?:\n|$)/g, '')
        .replace(/[ \t]*,[ \t]*\u0001+(?=[ \t]*::)/g, '').replace(/[ \t]+\u0001+(?=\n|$)/g, '').replace(/([ \t])\u0001+[ \t]+/g, '$1').replace(/\u0001/g, '');
      if (!/[\s,]$/.test(P.src)) s = s.replace(/[\s,]+$/, '');
    }
    if (comma) s = fixCommas(s);
    if (blank) s = noBlank(s);
    return s;
  }
  // 글자로 그릴 내용(따옴표 · Text: 뒤)은 빼고 다듬음
  function outside(s, fn) {
    const qs = quoted(s), cut = textCut(s, qs), end = cut < 0 ? s.length : cut, keep = [];
    let head = '', p = 0;
    for (const [a, b] of qs) { if (b > end) break; head += s.slice(p, a) + '\u0002' + (keep.push(s.slice(a, b)) - 1) + '\u0003'; p = b; }
    return fn(head + s.slice(p, end)).replace(/\u0002(\d+)\u0003/g, (a, i) => keep[+i]) + s.slice(end);
  }
  const fixCommas = (s) => outside(s, (t) => t.replace(/[ \t]+/g, ' ').replace(/ +(?=\n|$)/g, '').replace(/ +,/g, ',').replace(/,(?: ?,)+/g, ',').replace(/,(?=[^\s,])/g, ', ').replace(/(^|\n)[ ,]+(?=\S)/g, '$1'));
  const noBlank = (s) => outside(s, (t) => t.replace(/\n(?:[ \t]*\n)+/g, '\n'));

  globalThis.__nfTidy = { parse, analyze, apply };
})();
