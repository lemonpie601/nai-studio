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
  function spans(s, qs) { // ||a|b|| (무작위 고르기) 도 통째로 둠
    const out = qs.slice(), inQ = (i) => qs.some(([a, b]) => i >= a && i < b);
    for (let i = s.indexOf('||'); i >= 0; i = s.indexOf('||', i)) {
      const e = inQ(i) ? -1 : s.indexOf('||', i + 2);
      if (e < 0) i += 2; else { if (!qs.some(([a, b]) => a < e + 2 && b > i)) out.push([i, e + 2]); i = e + 2; }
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
    const qEnd = new Map(spans(s, qs)), glued = [];
    const items = [], groups = [], stray = [];
    let g = null, from = 0, br = 0, seg = 0;
    const flush = (to) => {
      let a = from, b = to;
      while (a < b && /\s/.test(s[a])) a++;
      while (b > a && /\s/.test(s[b - 1])) b--;
      if (b > a) { const it = { i: items.length, from: a, to: b, text: s.slice(a, b), g, seg }; items.push(it); if (g) g.items.push(it); }
    };
    const close = (a, b) => { g.closeFrom = a; g.closeTo = b; g = null; };
    for (let i = 0; i < end; i++) {
      const c = s[i];
      if ((c === '"' || c === '|') && qEnd.has(i)) { i = Math.min(end, qEnd.get(i)) - 1; continue; }
      if (c === ':' && s[i + 1] === ':') {
        let m = s.slice(Math.max(from, i - 10), i).match(/(-?(?:\d+\.?\d*|\.\d+))$/);
        // '0.8::artist:as109::' → 닫으려던 것. (NovelAI 는 109:: 로 읽을 수 있어서 따로 알려 줌)
        if (m && g && !br && (/[A-Za-z_]/.test(s[i - m[1].length - 1] || '') || Math.abs(parseFloat(m[1])) > 20)) { glued.push(i); m = null; }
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
      else if (c === '|' && !br) { flush(i); from = i + 1; seg++; if (g) g.span = true; }
      else if ((c === ',' && !br) || c === '\n') { flush(i); from = i + 1; br = 0; }
    }
    flush(end);
    const sents = sentences(s, end);
    let unclosed = false;
    if (g) { unclosed = true; close(end, end); }
    for (const it of items) { it.key = /["⟦%]/.test(it.text) ? it.text : norm(it.text); it.lock = !!(it.g && (it.g.lock || it.g.span)) || /^(?:source|target|mutual)#/.test(it.key) || sents.some(([a, b]) => it.from < b && it.to > a); it.w = it.g ? it.g.w : 1; it.words = it.key.split(' ').filter(Boolean); it.raw = /[⟦⟧"{}[\]()%:|]/.test(it.text) || /[^\x00-\x7f]/.test(it.text) || it.text.length > 200 || NEG.test(it.key) || it.lock; }
    // '… across neck, collarbones, shoulders and arms' 처럼 쉼표로 이어진 한 문장은 잘라서 건드리지 않음
    items.forEach((it, n) => {
      if (!/^(?:[\w-]+ ){0,2}and [\w-]+(?: [\w-]+)?$/.test(it.key) || !n) return;
      it.raw = true;
      for (let j = n - 1; j >= 0 && items[j].g === it.g && !s.slice(items[j].to, items[j + 1].from).includes('\n'); j--) { items[j].raw = true; if (items[j].words.length > 2) break; }
    });
    return { src: s, end, items, groups: groups.filter((x) => x.items.length), stray, unclosed, glued, sents, segs: seg + 1 };
  }
  const NEG = /\b(?:no|not|without|never|non)\b/; // 'no bangs' 를 'bangs' 로 바꾸면 안 됨
  const norm = (t) => String(t).toLowerCase().replace(/_/g, ' ').replace(/[’]/g, "'").replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');

  /* ---------- 낱말 ---------- */
  const COLOR = '(?:(?:light|dark|pale|deep|icy|pastel|bright|vivid|soft|faint|mint|neon|platinum|ash|snow|silver|ruby|cherry|milky|rose|sky|navy)[- ])*(?:mint-blue|mint-cyan|cyan-blue|snow-white|milky pink|ruby-red|crimson-red|rose-pink|white|black|red|crimson|scarlet|ruby|pink|magenta|orange|yellow|blonde|gold(?:en)?|green|mint|aqua|cyan|teal|turquoise|blue|navy|purple|violet|lavender|brown|gr[ae]y|silver|beige)';
  const re = (x) => new RegExp(x.replace(/<C>/g, '(' + COLOR + ')'), 'i');
  // 단부루 태그에서 쓰는 색으로 (mint → aqua 처럼 태그가 없는 색은 가까운 색)
  const baseColor = (c) => {
    const t = String(c || '').toLowerCase();
    const L = [[/mint|cyan|turquoise|aqua|teal/, 'aqua'], [/crimson|scarlet|ruby|red/, 'red'], [/snow|white/, 'white'], [/milky pink|rose|magenta|pink/, 'pink'], [/navy|blue/, 'blue'], [/gold|yellow|blonde/, 'blonde'], [/violet|lavender|purple/, 'purple'], [/silver/, 'silver'], [/gr[ae]y/, 'grey'], [/green/, 'green'], [/orange/, 'orange'], [/brown|beige/, 'brown'], [/black/, 'black']];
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
  function longHair(m) { // 색 · 물결은 같이 살림. 땋거나 묶은 머리는 정보가 빠지므로 제안하지 않음
    const t = m.input;
    if (/braid|ponytail|twintail|tied|\bbun\b|\bbob\b/.test(t)) return '';
    const col = t.match(re('(?<![a-z-])<C>(?: [a-z-]+){0,2} hair')), out = [/^(knee|ankle|floor)/.test(m[1] || '') ? 'absurdly long hair' : 'very long hair'];
    if (col) out.push(baseColor(col[1]) + ' hair');
    if (/\bwav(?:y|es)\b/.test(t)) out.push('wavy hair'); else if (/\bcurl(?:y|s)\b/.test(t)) out.push('curly hair'); else if (/\bstraight\b/.test(t)) out.push('straight hair');
    return out.join(', ');
  }
  const keepColor = (tag) => (m) => (m[1] ? m[1].trim() + ' ' : '') + tag;
  const TAGS = [
    // 시점 · 시선 · 자세
    [/^(?:(?:viewed|seen|shot|view) )?from (above|below|behind)(?: view| angle| shot)?$/, (m) => 'from ' + m[1], 1],
    [/^(low|high)[- ]angle(?: shot| view)?$/, (m) => (m[1] === 'low' ? 'from below' : 'from above'), 1],
    [/^overhead (?:shot|view)$/, 'from above', 1],
    [/^looking (?:directly |straight )?(?:at|into) (?:the )?(?:viewer|camera)$/, 'looking at viewer', 1],
    [/^looking (?:back )?over (?:her|his|their) shoulder$/, 'looking back', 1],
    [/^(?:making|doing|flashing) a (?:peace|v) sign(?: with (?:her|his|one) hand)?$/, 'v', 1],
    [/^(?:sitting |standing )?back to back$/, 'back-to-back', 1],
    [/^fingers interlocked$/, 'interlocked fingers', 1],
    [/^eyes closed$/, 'closed eyes', 1], [/^mouth open$/, 'open mouth', 1], [/^smiling$/, 'smile', 1], [/^blushing$/, 'blush', 1],
    // 빛
    [/^sunlight (?:filtering|streaming|shining) through (?:the )?(?:leaves|trees)$/, 'dappled sunlight', 1],
    [/^(?:god rays|sun rays|rays of (?:[a-z]+ )?light)$/, 'light rays', 1],
    // 머리 모양
    [/^(?:long )?hair (?:tied|pulled) (?:up |back )?(?:in|into) an? (?:neat |loose )?(high |low |side )?(ponytail|bun)$/, (m) => (m[2] === 'bun' ? 'hair bun' : (m[1] || '') + 'ponytail'), 1],
    [/^(?:straight )?blunt(?:[- ]cut)? bangs(?: across (?:the |her |his )?forehead)?$/, 'blunt bangs', 1],
    [/^hime[- ]cut(?: hair(?:style)?)?$/, 'hime cut', 1], [/^(?:short )?bob[- ](?:cut|hair)(?: hair(?:style)?)?$/, 'bob cut', 1],
    [/^(?:single )?ahoge (?:sticking up(?: on top)?|on top(?: of (?:her|his) head)?)$/, 'ahoge', 1],
    // 얼굴
    [/^(?:light )?freckles (?:across|on|over) (?:her |his |the )?(?:nose|cheeks|face)(?: and cheeks)?$/, 'freckles', 1],
    [/^(?:(?:soft|rosy|light|faint) ){0,2}blush on (?:her |his |the )?cheeks$/, 'blush', 1],
    [/^(?:tired eyes with )?dark circles under (?:them|(?:her |his |the )?eyes)$/, 'bags under eyes', 1],
    [/^(?:a )?(?:small |tiny )?(?:beauty mark|mole) under (?:her |his |the )?(eye|mouth)$/, (m) => 'mole under ' + m[1], 1],
    [/^(?:(?:healthy|lightly|sun-kissed) )?(?:tanned|bronzed?) (?:skin|complexion)$/, 'tan', 1],
    // 옷
    [/^(?:sweater |long )?sleeves (?:past|covering) (?:her |his |the )?(?:fingers|hands)$/, 'sleeves past fingers', 1],
    [re('^(<C> )?thigh[- ]high (?:socks|stockings)$'), keepColor('thighhighs'), 1],
    [re('^(<C> )?mary jane shoes$'), (m) => (m[1] ? m[1].trim() + ' footwear, ' : '') + 'mary janes', 1],
    // 띄어쓰기 · 철자
    ...Object.entries({ 'side locks': 'sidelocks', 'twin tails': 'twintails', 'twin tail': 'twintails', 'pony tail': 'ponytail', 'hair clip': 'hairclip', 'hair band': 'hairband', 'back lighting': 'backlighting', 'thigh highs': 'thighhighs', 'thigh-highs': 'thighhighs', 'eye patch': 'eyepatch', 'neck tie': 'necktie', 'bow tie': 'bowtie', 'collar bone': 'collarbone', 'gray hair': 'grey hair', 'gray eyes': 'grey eyes', 'cat ear': 'cat ears', 'fox ear': 'fox ears', 'animal ear': 'animal ears', 'rabbit ear': 'rabbit ears' }).map(([a, b]) => [new RegExp('^' + a + '$'), b, 1]),
    [re('^(?:[a-z-]+ ){0,4}?<C> inner hair(?: layers?| strands?| colou?r)?$'), (m) => `colored inner hair, ${baseColor(m[1])} inner hair`, 1],
    [/^(?:[a-z-]+ ){0,5}(?:cross-?(?:shaped)?|cruciform)(?: [a-z-]+){0,2} pupils?$/, 'cross-shaped pupils', 1],
    [/^(?:[a-z-]+ ){0,3}heart-?(?:shaped)? pupils?$/, 'heart-shaped pupils', 1],
    [/^(?:[a-z-]+ ){0,3}(?:vertical|slitted|slit|cat-like|catlike)(?: [a-z-]+)? pupils?$/, 'slit pupils', 1],
    [/^(?:[a-z-]+ ){0,3}(?:concentric|ringed|ring-shaped)(?: [a-z-]+){0,2}(?: rings? (?:in|inside))? (?:irises|iris|eyes|pupils?)$/, 'ringed eyes', 1],
[new RegExp('^(?:[a-z-]+ ){0,6}' + HAIR + '(?: [a-z-]+){0,3} (?:to|past|below|reaching|reaches)(?: [a-z-]+){0,2} (waist|hips?|thighs?|mid-thigh|knees?|ankles?|floor)$|^(?:[a-z-]+ ){0,2}(?:extremely|super|incredibly) long(?: [a-z-]+){0,2} ' + HAIR + '$|^(?:[a-z-]+ ){0,2}waist-length hair$|^(?:[a-z-]+ ){0,3}waves flowing (?:far )?past hips$'), longHair, 1],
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

  /* ---------- 문장 → 짧은 표현 ----------
   * GPT 가 써 준 'She has long, flowing silver hair that cascades down her back.' 같은 문장.
   * 머리말(This is an illustration of) · 주어(She has / Her eyes are) · 분위기 꼬리(creating a dreamy atmosphere)를 걷고 그릴 것만 남김.
   * 모르는 모양의 문장은 그대로 둠. 두 사람이 나오면 누구 이야기인지 사라지므로 주어는 안 걷음 */
  const VERBS = { stands: 'standing', sits: 'sitting', kneels: 'kneeling', lies: 'lying', leans: 'leaning', walks: 'walking', runs: 'running', holds: 'holding', gazes: 'gazing', smiles: 'smiling', stares: 'staring', wears: 'wearing', raises: 'raising', rests: 'resting', floats: 'floating', poses: 'posing', performs: 'performing', dances: 'dancing', carries: 'carrying', rides: 'riding', sleeps: 'sleeping', reads: 'reading', wields: 'wielding', grips: 'gripping', extends: 'extending', crouches: 'crouching', cascades: 'cascading', flows: 'flowing', falls: 'falling', spills: 'spilling', drapes: 'draping', reaches: 'reaching', glows: 'glowing', stretches: 'stretching', clings: 'clinging', peeks: 'peeking', hangs: 'hanging', draws: 'drawing', descends: 'descending', flies: 'flying', jumps: 'jumping', swims: 'swimming', plays: 'playing', drinks: 'drinking', eats: 'eating', hovers: 'hovering' };
  const PRON = Object.assign({ looks: 'looking', faces: 'facing', points: 'pointing', frames: 'framing', trails: 'trailing' }, VERBS); // 명사로도 쓰이는 것 (주어가 분명할 때만)
  const V = '(' + Object.keys(VERBS).join('|') + ')', VP = '(' + Object.keys(PRON).join('|') + ')';
  const WHO = '(?:she|he|they|it|the (?:(?:young|adult|beautiful|cheerful) )?(?:girl|boy|woman|man|lady|character|figure|subject|idol|protagonist))';
  const MOODN = "(?:sense|feeling|air|aura|atmosphere|mood|vibe|impression|presence|elegance|beauty|charm|grace|mystery|mystique|personality|confidence|energy|ambiance|ambience|serenity|tranquility|nostalgia|warmth|drama|emotions?|tone|allure|sophistication|innocence|intensity|quality|scene|composition|overall look|dreaminess|depth|realism|determination|majesty|sorrow|story|narrative)";
  const MAKING = '(?:creating|evoking|conveying|exuding|radiating|enhancing|emphasizing|suggesting|giving|lending|adding|capturing|hinting at|contributing to|reinforcing|highlighting|making|showing|reflecting (?!off|in|on|from|across)|embodying|complementing|symbolizing|expressing|bringing|completing|accentuating)';
  const TAILB = '\\b(?:(?! and [a-z]+ing\\b)[^,;])*?\\b' + MOODN + '\\b(?: (?:of|to|and|in|for) [^,;]{0,45})?(?=,|;|$)';
  const TAIL = new RegExp('(?:, and|,| and) (?:thereby |further |subtly |perfectly )?' + MAKING + TAILB, 'i');
  const TAILX = new RegExp(' (?:exuding|radiating|evoking|conveying)' + TAILB, 'i'); // 분위기에만 쓰는 말은 쉼표가 없어도
  const TAIL0 = /,? (?:filled with|with|carrying) an? (?:quiet |deep |subtle |gentle |strong )?(?:sense|air|aura|feeling) of [^,;]*(?=,|;|$)/i;
  const TAIL2 = new RegExp(',? (?:that|which) (?:lights? up the (?:entire |whole )?(?:scene|room)|(?:adds?|creates?|gives?|enhances?|complements?|exudes?|conveys?|evokes?|brings?|captures?)' + TAILB + ')', 'i');
  // 비유는 머리카락 · 빛의 움직임을 꾸밀 때만 뺌 (tattoo that looks like a moon · mask like a fox 는 모양이므로 둠)
  const SIMILE = /\b((?:cascad|flow|fall|spill|shin|glow|glint|shimmer|sparkl|gleam|billow|trail|drift)(?:e?s|ing)?(?: [a-z]+){0,5}?) like (?:an? |the )?[a-z-]+(?: [a-z-]+){0,3}?(?=,|;|$| with | and | as )/i;
  const ADJW = '(?:long|short|soft|bright|dark|deep|sharp|large|big|small|messy|silky|flowing|wavy|straight|elegant|delicate|gentle|warm|cool|cold|calm|sleek|thick|thin|pale|smooth|sparkling|piercing|expressive|glossy|shiny|loose|tight|heavy|light|vivid|rich|beautiful|slender|tall|graceful|ornate|intricate|luxurious|fluffy|worn|tattered|simple|clean)';
  const BODY = '(?:[a-z-]+ ){0,2}(?:hair|eyes|skin|lips|expression|face|gaze|smile|cheeks|nose|hands|legs|nails|beard|build|posture|pose|dress|gown|armor|coat|cloak|cape|shirt|skirt|jacket|kimono|uniform|boots|shoes|wings|tail|ears|horns|makeup|bangs)';
  const PIECE = '(?:smile|necklace|pendant|expression|earrings?|bracelet|choker|ribbon|hat|belt|cape|scarf|sword|staff|crown|tiara|jacket|coat|skirt|boots|gloves|stockings|ring|bag|umbrella|bow)';
  const PART2 = '(?:up|down|pinned|cropped|layered|tucked|draped|wrapped|tied|styled|pulled|braided|framed|adorned|decorated|arranged|gathered|closed|open|half-open|half|hidden|covered|fixed|locked|focused|painted|parted|slicked|streaked|swept|dyed|crossed|folded|filled|made|lined|surrounded|illuminated|lit|spread|curled|cut|trimmed|embroidered)';
  const strip = (x) => x.replace(/^(?:and |but |while |as |with )+/i, '').replace(/^(?:an? |the )/i, '');
  const adjs = (x) => x.replace(/,? and |, /g, ' ');
  // 두 사람 이상: 그 / 그녀가 같이 나오거나, 사람이 여럿이라고 적힌 글
  const isMulti = (t) => (/\b(?:she|her|girl|woman|lady)\b/i.test(t) && /\b(?:he|his|him|boy|man)\b/i.test(t)) || /\b(?:two|three|four|both|several|other|another|second) (?:[a-z-]+ ){0,2}(?:girls?|boys?|wom[ae]n|m[ae]n|characters?|people|person|friends|figures?|siblings|sisters|brothers|one)\b/i.test(t) || /\bon the left\b[\s\S]*\bon the right\b/i.test(t);
  function prose(sentence, multi) {
    let t = sentence.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
    const src = t, name = /^[A-Z][a-z]*\.? [A-Z]/.test(t);
    let m;
    // 머리말
    t = t.replace(/^(?:please )?(?:create|generate|draw|make|design|imagine|depict) (?:me )?(?:an? |the )?(?:[\w-]+ ){0,4}(?:image|illustration|picture|scene|portrait|artwork) (?:of|with|where|showing|depicting|featuring|that shows) /i, '')
      .replace(/^(?:this|the) (?:image|scene|picture|artwork|illustration|portrait|piece|story) (?:is set|takes place) (?=in |at |on |during |inside |under )/i, '')
      .replace(/^(?:this|the) (?:image|picture|artwork|illustration|portrait|piece|scene) (?:shows|depicts|features|portrays|presents|showcases) /i, '')
      .replace(/^(?:this|the) (?:overall )?(?:image|picture|artwork|illustration|art) (?:is|should be) (?:rendered|drawn|done|created) in (?=an? |the )/i, '')
      .replace(/^the (?:overall )?(?:art )?style is (?=[a-z])/i, '')
      .replace(/^the composition is (?=an? (?:[a-z-]+ ){0,2}(?:close-up|shot|portrait|view))/i, '')
      .replace(/^the (?:photo|shot|image|scene) is (?:taken|viewed|seen|shown) (?=from )/i, '')
      .replace(/^this is (?=an? |the )/i, '')
      .replace(/^(?:an? |the )?(?:(?:highly|very|incredibly|beautifully) )?(?:(?:detailed|beautiful|stunning|high-quality|anime-style|anime|digital|vibrant|breathtaking|gorgeous|striking|captivating),? )*(?:illustration|image|picture|artwork|drawing|painting|rendering) (?:of|depicting|showing|featuring) /i, '');
    // 문장 전체가 분위기: 'is + 느낌말' 이거나 'evokes a sense of …' 일 때만 (at · by · of · with 처럼 실제 내용이 이어지면 둠)
    if (/^(?:the |her |his |their |an? )?(?:overall |general |entire |whole )?(?:mood|atmosphere|ambiance|ambience|aura|presence|aesthetic|tone|vibe|feeling|demeanor|energy)(?: of (?:the|this) (?:image|scene|picture))? (?:is|are|feels?|remains?|should be|should feel) (?:one of )?(?:[a-z-]+(?:,? and |,? yet |,? but |, | )){0,5}[a-z-]+$/i.test(t) && !/ (?:at|by|with|in|on|set|from|under) /i.test(t)) return '';
    if (new RegExp('^(?:the |her |his |their |an? )?(?:overall |general |entire |whole )?(?:mood|atmosphere|ambiance|ambience|aura|presence|aesthetic|tone|vibe|demeanor|energy|scene|composition|image|artwork|picture|colou?r palette|colou?rs?) (?:exudes?|evokes?|conveys?|radiates?|captures?|emphasizes?|enhances?|creates?|adds?)\\b[^,;]*\\b(?:' + MOODN + '|moment)\\b(?: of [a-z ,]{3,60}| and [a-z ]{3,30})?$', 'i').test(t)) return '';
    if (/^(?:the |this )(?:whole |entire )?(?:scene|image|place) feels (?:[a-z-]+(?:,? and |,? yet |, )){0,3}[a-z-]+$/i.test(t)) return '';
    for (let n = 0; n < 6; n++) { const b0 = t; t = t.replace(TAIL0, '').replace(TAIL, '').replace(TAILX, '').replace(TAIL2, ''); if (t === b0) break; }
    t = t.replace(SIMILE, '$1');
    t = t.replace(/\b(?:gracefully|gently|softly|elegantly|delicately|beautifully|effortlessly|subtly|perfectly|proudly|quietly|confidently) /gi, '').replace(/ (?:gracefully|gently|softly|elegantly|delicately|beautifully|effortlessly|subtly|perfectly|proudly|quietly|confidently)(?=,|$)/gi, '');
    t = t.replace(/\b(?:an? )?(?:(?:striking|vivid|deep|brilliant|beautiful|rich|soft|captivating|mesmerizing|stunning|bright) )?(?:shade|hue|tone)s? of /gi, '');
    for (let n = 0; n < 3; n++) t = t.replace(new RegExp('\\b(' + ADJW + '), (?=(?:[a-z-]+ ){1,4}(?:hair|eyes|skin|bangs|dress|lashes|eyelashes|lips|smile|gown|coat|jacket|hands|legs|light|lighting))', 'gi'), '$1 ');
    t = t.replace(new RegExp(',? (?:that|which) ' + VP + '\\b', 'gi'), (x, v) => ' ' + PRON[v.toLowerCase()]).replace(/,? (?:along with|as well as|paired with|together with|combined with|complemented by|accompanied by) /gi, ', ');
    // 배경 · 빛 · 시점
    if ((m = t.match(/^(?:the )?background (?:is|shows|features|depicts|includes|contains|consists of|reveals) (?!not\b)(?:filled with |set in )?(.+)$/i))) {
      const k = m[1].indexOf(','), h = strip(k < 0 ? m[1] : m[1].slice(0, k)), more = k < 0 ? '' : m[1].slice(k);
      t = (/^(?:(?:very|slightly|softly) )?(?:simple|plain|blurred|blurry|white|black|dark|grey|gray|bright|solid|minimal|minimalist)(?:(?: and)? [a-z-]+){0,2}$/i.test(h) && !/ (?:in|on|of|with|to) /.test(h) ? adjs(h) + ' background' : h + ' in the background') + more;
    } else if ((m = t.match(/^in the background,? (?:there (?:is|are) )?(.+)$/i))) t = strip(m[1]) + (/ (?:is|are|stands?|glows?|rises?) /.test(m[1]) ? '' : ' in the background');
    else if ((m = t.match(/^(.+?) fills? the background\b(.*)$/i))) t = strip(m[1]) + ' in the background' + m[2];
    else if ((m = t.match(/^(?:the )?(?:lighting|light) is ([a-z-]+(?:(?:, and| and|,) [a-z-]+){0,3})(?=,|$)(.*)$/i)) && !/ing\b/.test(m[1])) t = adjs(m[1]) + ' lighting' + m[2];
    else if ((m = t.match(/^(?:the )?(?:camera|shot|view|perspective|viewpoint)(?: angle)? is (?:taken |shown |set )?(?:slightly |from )*(?:an? )?(?:slightly )?(low|high|above|below|behind)\b(?: angle)?(.*)$/i))) t = ({ low: 'from below', high: 'from above' }[m[1].toLowerCase()] || 'from ' + m[1].toLowerCase()) + m[2];
    else if (multi) { /* 누구 이야기인지 남겨야 함 */ }
    else if ((m = t.match(/^(?:her|his|their) (?:outfit|attire|clothing|clothes|ensemble|costume|look) (?:consists? of|includes?|features?|is) (?=an? )(.+)$/i))) t = strip(m[1]);
    else if ((m = t.match(new RegExp('^(?:her|his|their|the) (' + BODY + ') (?:is|are|appears?|looks?) (?!not\\b)(.+)$', 'i')))) {
      const k = m[2].search(/, | with /), head = k < 0 ? m[2] : m[2].slice(0, k), left = k < 0 ? '' : m[2].slice(k);
      // 꾸밈말뿐일 때만 앞으로 옮김: 'long and red' → long red hair.  'hidden behind …' · 'full of …' 는 is 만 뺌
      if (/^(?:(?!a\b|an\b|the\b|not\b|full\b)[a-z-]+)(?:(?:, and| and|,)? (?!of\b|in\b|on\b|to\b|by\b|as\b|behind\b|hair\b|eyes\b)[a-z-]+){0,3}$/i.test(head) && !new RegExp('\\b' + PART2 + '\\b', 'i').test(head)) t = adjs(head) + ' ' + m[1] + left;
      else if (new RegExp('^(?:(?:slightly|partially|neatly|loosely|half) )?' + PART2 + '\\b', 'i').test(head)) t = m[1] + ' ' + m[2];
    } else {
      const own = new RegExp('^' + WHO + ' (?:has|have) (?:no|her|his|their)\\b', 'i').test(t); // 'has no hat' · 'has her back to the viewer'
      if (!own) t = t.replace(new RegExp('^' + WHO + ' (?:also )?(?:has|have|possesses|sports) ', 'i'), '');
      t = t.replace(new RegExp('^' + WHO + ' (?:is |are )?(?:also )?(?:wearing|wears|dressed in|clad in|attired in) ', 'i'), '')
        .replace(new RegExp('^' + WHO + ' (?:is|are) (?=[a-z]+ing\\b)', 'i'), '')
        .replace(new RegExp('^' + WHO + ' ' + VP + '\\b', 'i'), (x, v) => PRON[v.toLowerCase()])
        .replace(new RegExp('^((?:an? |the )(?:(?!(?:has|have|is|are|and|that|which|who|wears) )[a-z-]+,? ){0,7}?(?!(?:has|have|is|are|and|that|which|who|wears) )[a-z-]+) (?:is )?' + V + '\\b', 'i'), (x, w, v) => w + ' ' + VERBS[v.toLowerCase()])
        .replace(/^(the (?:[a-z-]+ ){0,2}[a-z]{2,15}) (?:is|are) (?=(?:wearing|sitting|standing|holding|lying|running|sleeping|painted|lined|covered|made|filled|surrounded|illuminated|lit)\b)/i, '$1 ');
    }
    if (!multi) { // 뒤 절의 주어도 걷음
      t = t.replace(new RegExp(',? and (?:she |he |they )?(?:is |are )?(?:has |have |wears |wearing )?(?:an? |her |his )(?=(?:[a-z-]+ ){0,4}' + PIECE + '\\b)', 'gi'), ', ')
        .replace(new RegExp(',? (?:and )?(?:her|his) (' + BODY + ') (?:is|are) (?=(?:slightly |partially )?' + PART2 + '\\b)', 'gi'), ', $1 ')
        .replace(/, (?:and )?(?:she|he) (?:is|are) (?=[a-z]+ing\b)/gi, ', ').replace(/,? while (?=[a-z]+ing\b)/gi, ', ')
        .replace(new RegExp('\\b(' + PIECE + ') (?:rests?|sits?|hangs?|lies) (?=around|on|at|across|against)', 'gi'), '$1 ');
    }
    t = t.replace(/ in (?:the )?center of the (?:image|frame|composition)/gi, '').replace(/ to the scene\b/gi, '');
    if (t === src) return src;
    t = t.split(/,+ */).map((x) => (multi ? x.trim().replace(/^and /i, '') : strip(x.trim()))).filter(Boolean).join(', ').replace(/\s+/g, ' ');
    if (!name) t = t.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
    t = t.replace(/[\s,;]+$/, '');
    // 말이 잘려 어색해진 결과는 버림
    if (!t || /\b(?:is|are|a|an|the|of|with|and|to|in|her|his)$/i.test(t) || t.split(' ').length < 2) return src;
    return t;
  }
  // 문장 찾기: 마침표로 끝나고, 낱말이 5개 넘고, 문장다운 말이 있는 것만
  const ISSENT = /\b(?:is|are|was|has|have|this|she|he|they|her|his|wears?|wearing|stands?|sits?|holds?|features?|shows?|depicts?|gazes?|looks?|smiles?|fills?|creates?|creating|frames?|glows?|the|with)\b/i;
  function sentences(s, end) {
    const out = [];
    let at = 0;
    for (const line of s.slice(0, end).split('\n')) {
      if (!/::|\|/.test(line)) {
        // 줄임말 · 소수점 · 따옴표 안의 마침표에서는 안 자름
        const flat = line.replace(/\b(?:Mr|Mrs|Ms|Dr|St|vs|etc|e\.g|i\.e)\./gi, (x) => x.replace(/\./g, '_')).replace(/\d\.\d/g, (x) => x.replace('.', '_')).replace(/["“][^"”]*["”]/g, (x) => x.replace(/[.!?]/g, '_'));
        const re1 = /[^.!?]+[.!?]+(?=\s|$)/g;
        for (let m; (m = re1.exec(flat));) {
          const lead = m[0].match(/^\s*(?:[-*•] |\d+[.)] )?(?:\*\*[^*]{2,24}\*\*:? ?)?/)[0].length, from = at + m.index + lead, to = at + m.index + m[0].length, text = s.slice(from, to);
          if (/["“”⟦⟧{}[\]%*]/.test(text) || /[^\x00-\x7f‘’–—]/.test(text)) continue;
          if (text.length < 700 && text.split(/\s+/).length >= (/^(?:she|he|they|her|his|their)\b/i.test(text) ? 4 : 5) && ISSENT.test(text) && /[a-z]{2}[.!?]+$/i.test(text)) out.push([from, to, text]);
        }
      }
      at += line.length + 1;
    }
    return out;
  }

  /* ---------- 분위기만 말하는 표현 ---------- */
  // 끝 낱말이 이것이면 '무엇'이 아니라 '느낌'
  const MOOD = /\b(beauty|elegance|charm|aura|presence|purity|sanctity|grace|divinity|allure|femininity|majesty|perfection|aesthetics?|atmosphere|ambiance|ambience|vibes?|mood|essence|feeling|impression|serenity|tranquility|mystique|demeanor|personality|harmony|proportions|contours|existence|sophistication|refinement|innocence|nostalgia|melancholy|depth|realism|storytelling|narrative|symbolism)$/;
  const REAL = /\b(foggy|misty|smoky|hazy|dusty|rainy|snowy|stormy|summer|winter|autumn|spring|night|moonlit|sunset|sunrise|christmas|halloween|festive|warm|cold|cool|underwater|evil|black|sleeping|american|sign|reads?|magic|energy|cloth|field|a|an|the)\b/; // 실제로 그려지는 것일 수 있음 (black aura · depth of field)
  // 화풍 · 시대 · 재료 이름이 든 것은 그림체를 정하는 말이므로 둠 (cyberpunk aesthetic · 90s anime aesthetic)
  const STYLE = /\b(?:gothic|goth|cyberpunk|steampunk|solarpunk|vaporwave|synthwave|y2k|retro|vintage|anime|manga|comic|noir|horror|fantasy|sci-fi|punk|kawaii|pastel|deco|nouveau|baroque|rococo|victorian|medieval|pixel|watercolou?r|sketch|film|cinematic|minimalist|monochrome|surreal|surrealism|grunge|lolita|academia|cottagecore|street|sports?|\d+s|\d{4}s?|dark|dim)\b/;
  const MOOD2 = /^(?:breathtakingly|unnaturally|incredibly|absolutely|stunningly|impossibly)\b.*\b(?:beautiful|perfect|gorgeous|features)$/;
  const FACE = /^(?:(?:very|extremely|stunningly|breathtakingly|incredibly) )?(?:gorgeous|beautiful|perfect|pretty) face$/;
  // 사이 · 관계를 설명하는 말 · 윤곽이 온전하다는 말
  const RELATION = /^(?:[a-z-]+ ){0,2}(?:separation|relationship|connection|harmony|balance|transition|interplay|tension|distinction) (?:between|with|of)\b|^(?:intact|clean|clear|balanced|recognizable|well-defined|elegant|refined|harmonious) (?:[a-z-]+ )?silhouette$/;
  // 빼도 그릴 것이 안 바뀌는 꾸밈말
  const HOLLOW = new Set('breathtaking breathtakingly stunning stunningly gorgeous ethereal otherworldly mesmerizing captivating enchanting alluring exquisite exquisitely independent extradimensional infinite infinitely timeless transcendent transcendental sublime flawless flawlessly perfect perfectly unnaturally seamlessly intact impossibly incredibly elegant elegantly graceful gracefully beautifully subtly organically refined sophisticated enigmatic mysterious melancholic nostalgic majestic pristine harmonious harmoniously balanced precise precisely stable profound soulful poetic lyrical emotional evocative immersive captivatingly hauntingly remarkably exceptionally extraordinarily absolute absolutely truly deeply spatial conceptual symbolic distinct distinctly unique'.split(' '));
  const ONLYFEEL = new Set('beautiful elegance beauty serene tranquil dreamy dreamlike feminine masculine fluid organic spatial depth quality conceptual surreal abstract and yet very so quietly compassionate authoritative intelligent'.split(' '));
  // 낱말 하나 · 둘짜리는 태그일 수 있어서(absolute territory · sacred tree) 확실한 꾸밈말만
  const PLAINFEEL = new Set('breathtaking stunning gorgeous ethereal otherworldly mesmerizing captivating enchanting alluring exquisite elegant graceful refined flawless melancholic nostalgic enigmatic majestic sophisticated'.split(' '));
  const hollow = (w) => HOLLOW.has(w);
  // 모든 낱말이 느낌말이면 통째로 뺄 것
  const allFeel = (it) => (it.words.length > 1 || PLAINFEEL.has(it.key)) && it.words.every((w) => hollow(w) || ONLYFEEL.has(w)) && it.words.some((w) => hollow(w) || w === 'beautiful' || w === 'dreamy');
  // 꾸밈말만 떼어 낸 글. 뗄 게 없거나 남는 게 없으면 ''
  function trimHollow(it) {
    if (it.words.length < 2 || (it.words.length === 2 && !PLAINFEEL.has(it.words[0])) || /^balanced on\b/.test(it.key)) return '';
    const left = it.text.split(/\s+/).filter((w) => !hollow(w.toLowerCase().replace(/[^a-z-]/g, '')));
    if (!left.length || left.length === it.text.split(/\s+/).length) return '';
    const t = left.join(' ').replace(/^(?:and|yet|but) /i, '').replace(/ (?:and|yet|but)$/i, '').replace(/\b(and|yet|but) (?:and|yet|but)\b/gi, '$1');
    return / and | yet | but /i.test(it.text) && it.text.split(/\s+/).length - left.length > 0 && /^(?:of|in|on|with|from)\b/i.test(t) ? '' : t;
  }

  /* ---------- 하나로 묶기 ---------- */
  // 끝 낱말이 같은 옷 · 소품 · 귀 · 꼬리: 'black boots, leather boots, high boots' → 'black leather high boots'
  const NOUN = /^(shirt|t-shirt|blouse|jacket|coat|hoodie|sweater|cardigan|vest|dress|skirt|pants|shorts|jeans|jumpsuit|bodysuit|leotard|swimsuit|kimono|robe|cape|cloak|uniform|apron|corset|shoes|boots|sneakers|heels|sandals|socks|thighhighs|pantyhose|stockings|gloves|gauntlets|belt|collar|choker|necklace|bracelet|earrings|ring|cuffs|shackles|chain|hat|cap|hood|crown|headband|hairband|hairclip|ribbon|bow|scarf|necktie|bowtie|glasses|eyepatch|mask|bag|backpack|umbrella|sword|katana|gun|wings|tail|horns|ears|armor)$/;
  const SIZE = /^(large|big|huge|small|tiny|oversized|long|short|high|low|wide|thin|thick|loose|tight|mini|cropped)$/;
  const HARD = /^(leather|velvet|silk|lace|denim|wool|cotton|satin|latex|metal|gold|silver|slime|gelatinous)$/;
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

  const CLASH = [[/^open mouth$/, /^closed mouth$/], [/^(?:day|daytime)$/, /^(?:night|night time|nighttime)$/], [/^indoors$/, /^outdoors$/], [/^sitting$/, /^standing$/], [/^full body$/, /^(?:upper body|portrait|cowboy shot|close-up)$/], [/^short hair$/, /^(?:very |absurdly )?long hair$/], [/^barefoot$/, /\b(?:shoes|boots|sneakers|heels|sandals|socks)$/], [/^from above$/, /^from below$/], [/^smile$/, /^(?:expressionless|frown|crying)$/]];

  /* ---------- 이유 (툴팁) ---------- */
  const TAGWHY = {
    'from above': '위에서 내려다보는 시점 태그예요', 'from below': '아래에서 올려다보는 시점 태그예요', 'from behind': '뒤에서 보는 시점 태그예요', 'looking at viewer': '보는 사람 쪽을 보는 시선 태그예요', 'looking back': '뒤돌아보는 모습의 태그예요',
    v: '브이 포즈 태그예요. 단부루에서는 v 한 글자로 써요', 'light rays': '빛줄기를 뜻하는 태그예요', 'dappled sunlight': '나뭇잎 사이로 든 햇빛을 뜻하는 태그예요', 'absurdly long hair': '무릎보다 길게 내려오는 머리를 뜻하는 태그예요', 'bags under eyes': '눈 밑 그늘을 뜻하는 태그예요',
    'mary janes': '끈 달린 구두 태그예요', tan: '햇볕에 탄 피부를 뜻하는 태그예요', 'sleeves past fingers': '손가락을 덮는 긴 소매를 뜻하는 태그예요', 'hime cut': '히메컷 태그예요',
    'colored inner hair': '안쪽 머리색은 colored inner hair 라는 태그가 따로 있어요. 색은 옆에 적어요', 'cross-shaped pupils': '십자 모양 동공을 뜻하는 태그예요', 'heart-shaped pupils': '하트 모양 동공을 뜻하는 태그예요',
    'slit pupils': '고양이처럼 세로로 긴 동공을 뜻하는 태그예요', 'ringed eyes': '눈동자 안에 고리가 겹친 눈을 뜻하는 태그예요', 'very long hair': '허리 아래로 내려오는 머리를 뜻하는 태그예요', 'wavy hair': '물결 모양 머리를 뜻하는 태그예요',
    'parted bangs': '갈라진 앞머리를 뜻하는 태그예요', 'eyebrows hidden by hair': '앞머리가 눈썹을 덮은 모습을 뜻하는 태그예요', sidelocks: '얼굴 옆으로 내려온 머리를 뜻하는 태그예요', 'half updo': '윗머리만 묶은 반묶음을 뜻하는 태그예요',
    tsurime: '눈꼬리가 올라간 눈을 뜻하는 태그예요', tareme: '눈꼬리가 내려간 눈을 뜻하는 태그예요', 'long eyelashes': '긴 속눈썹을 뜻하는 태그예요', 'pale skin': '창백한 피부를 뜻하는 태그예요', 'narrow waist': '가는 허리를 뜻하는 태그예요', 'animal ear fluff': '동물 귀 안쪽 털을 뜻하는 태그예요',
  };
  const lostWords = (its, to) => { const t = new Set(norm(to).replace(/,/g, ' ').split(' ')); return [...new Set(its.flatMap((it) => it.words))].filter((w) => !t.has(w) && w.length > 2 && !/^(the|and|with|from|for|down|into|extending|flowing|hair|hairstyle|eyes?|waist|slim|slender|thin|face-?framing|strands?|locks?|wisps?|layers?|bangs|covering|corners?|outer|upturned|raised|droopy|downturned|fluffy|inner|fur|half-?up|upper|gathered|back|waves|past|far|hips?|thighs?|mid-thigh|knees?|waist-length|pupils?|irises|iris|cruciform|vertical|slitted|cat-like|rings?|concentric)$/.test(w)).slice(0, 8); };
  const tagWhy = (its, tag) => { const l = lostWords(its, tag); return `${TAGWHY[tag.split(', ')[0]] || '단부루에 있는 태그예요'}. 모델이 아는 말일 가능성이 크고 글자도 줄어요.${l.length ? `\n빠지는 말: ${l.join(', ')}` : ''}`; };

  /* ---------- 제안 만들기 ----------
   * { id, kind, on(처음부터 고름), title, from[], to, remove[조각], replace{조각: 글}, weight{묶음: 값}, stray } */
  function analyze(src) {
    if (String(src || '').length > 20000) return { list: [], notes: [], unclosed: false, groups: 0, strong: 0, chars: src.length }; // NovelAI 한도보다 훨씬 긺
    const P = parse(src), out = [], taken = new Set();
    const free = (it) => !taken.has(it.i);
    const gone = new Set(); // 어떤 제안에서든 빠지거나 바뀔 조각
    const add = (o) => { o.id = o.kind + ':' + out.length; o.remove = o.remove || []; o.replace = o.replace || {}; o.weight = o.weight || {}; o.remove.forEach((i) => gone.add(i)); Object.keys(o.replace).forEach((i) => gone.add(+i)); out.push(o); return o; };
    const claim = (its) => its.forEach((it) => taken.add(it.i));
    const show = (it) => (it.g && it.g.items.length === 1 ? `${it.g.w}::${it.text}::` : it.text);
    const best = (its) => its.slice().sort((a, b) => Math.abs(b.w) - Math.abs(a.w) || /_/.test(a.text) - /_/.test(b.text) || a.i - b.i)[0];

    // 1) 모양: 쉼표 · 띄어쓰기 / 빈 줄
    const commaFixed = fixCommas(P.src);
    if (commaFixed !== P.src) add({ kind: 'comma', on: true, why: '쉼표가 겹치거나 띄어쓰기가 들쭉날쭉한 곳만 고쳐요. 태그는 그대로예요', title: '겹친 쉼표 · 띄어쓰기 다듬기' });
    const blanks = (P.src.slice(0, P.end).replace(/\s+$/, '').match(/\n[ \t]*(?=\n)/g) || []).length;
    if (blanks) add({ kind: 'blank', on: false, why: '빈 줄은 NovelAI 에 줄바꿈 두 번(\\n\\n)으로 들어가요. 보기 좋게 나눠 둔 거면 그대로 둬도 괜찮아요', title: `빈 줄 ${blanks}개 없애기`, n: blanks });

    // 문장으로 쓴 것
    const multi = P.sents.length > 0 && isMulti(P.src);
    for (const [a, b, text] of P.sents) {
      const t = prose(text, multi);
      if (t.length >= text.length - 1) continue; // 마침표만 빠진 것은 줄인 게 아님
      const cutw = t ? '' : '분위기만 말하는 문장이라 무엇을 그릴지는 안 나와 있어요. ';
      add({ kind: 'sentence', on: false, title: t ? '문장 → 짧은 표현' : '분위기만 말하는 문장 빼기', why: t ? 'V5 는 문장도 알아들어요. 다만 주어 · 머리말 · 분위기 꼬리말은 토큰만 쓰는 편이라, 그릴 것만 남겨요. 문장이 알려 주던 관계가 빠지지 않았는지 보고 고르세요' : cutw + '효과가 없다고 확인된 건 아니니, 같은 시드로 비교해 보세요', from: [text], to: t, span: [a, b, t] });
    }

    // 2) 숫자 없는 ::태그:: → 강조가 안 걸림
    if (P.stray.length) {
      const near = P.items.filter((it) => !it.g && P.stray.some(([a, b]) => it.from - b >= 0 && it.from - b < 3) && P.stray.some(([a]) => a - it.to >= 0 && a - it.to < 3));
      add({ kind: 'stray', on: true, why: '강조는 1.2::태그:: 처럼 앞에 숫자가 있어야 걸려요. 강조하려던 거면 지우지 말고 숫자를 붙여 주세요', title: '숫자가 없어 효과 없는 :: 지우기', from: near.map((it) => `::${it.text}::`), to: near.map((it) => it.text).join(', '), stray: true });
    }

    // 3) 똑같은 태그
    for (let sg = 0; sg < P.segs; sg++) { // '|' 로 나눈 캐릭터는 서로 다른 사람 → 태그가 같아도 겹친 게 아님
    const S = P.items.filter((it) => it.seg === sg), pos = S.filter((it) => it.w > 0);
    // 그릴 수 없는 말: 느낌 · 개념 · 관계만 말하는 표현 (정리에서 가장 먼저 볼 것)
    const calm = (it) => free(it) && !it.raw && it.w > 0 && !STYLE.test(it.key) && !/^(?:aesthetic|displeasing|very aesthetic)$/.test(it.key);
    const mood = S.filter((it) => calm(it) && ((it.words.length >= 2 && !REAL.test(it.key) && !COMBO.test(it.key) && !HASCOLOR.test(it.key) && (MOOD.test(it.key) || MOOD2.test(it.key))) || RELATION.test(it.key) || allFeel(it)));
    if (mood.length) { claim(mood); add({ kind: 'mood', on: true, title: `그릴 수 없는 말 ${mood.length}개 빼기`, why: '느낌이나 개념만 말해서, 화면에 무엇을 그릴지는 안 나와 있어요. 토큰을 쓰고 다른 태그를 흐리게 할 수 있어요. 원하는 분위기가 있으면 빛 · 색 · 표정처럼 보이는 말로 바꿔 적는 게 확실해요', from: mood.map(show), to: '', remove: mood.map((x) => x.i) }); }
    const face = S.filter((it) => calm(it) && FACE.test(it.key));
    if (face.length) { claim(face); add({ kind: 'mood', on: false, title: '예쁜 얼굴이라는 말 빼기', why: '어떻게 예쁜지는 안 나와 있어요. 다만 얼굴 그림체에 영향이 있을 수도 있으니, 같은 시드로 비교해 보고 정하세요', from: face.map(show), to: '', remove: face.map((x) => x.i) }); }

    const same = new Map();
    for (const it of S) { if (it.lock || !free(it)) continue; const k = (it.w > 0 ? '+' : '-') + it.key; if (it.key) same.set(k, (same.get(k) || []).concat(it)); }
    for (const its of same.values()) {
      if (its.length < 2) continue;
      const keep = best(its), rm = its.filter((x) => x !== keep);
      claim(its);
      add({ kind: 'dup', on: true, why: '같은 태그를 두 번 쓰면 토큰을 더 써요. 강조하려던 거면 1.2::태그:: 로 쓰는 게 분명해요. 가중치가 센 쪽을 남겨요', title: `똑같은 태그 ${its.length}개`, from: its.map(show), to: show(keep), remove: rm.map((x) => x.i) });
    }

    // {masterpiece}, masterpiece
    for (const it of S) {
      const m = !it.lock && free(it) && it.text.match(/^\{+([^{}\[\],]+)\}+$/), o = m && S.find((x) => x !== it && free(x) && !x.lock && x.key === norm(m[1]));
      if (o) { claim([it, o]); add({ kind: 'like', on: false, title: '괄호로 강조한 태그가 또 있음', why: '강조한 쪽만 남겨요. 두 번 써서 더 세게 하려던 거면 끄고 두세요', from: [show(it), show(o)], to: show(it), remove: [o.i] }); }
    }
    // Stable Diffusion 문법 · 콜론이 하나 빠진 가중치
    for (const it of S) {
      if (it.g || !free(it)) continue;
      let m, to = null, why = '';
      if ((m = it.text.match(/^\(([^():]+):(\d*\.?\d+)\)$/))) { to = `${m[2]}::${m[1].trim()}::`; why = '(태그:1.2) 는 Stable Diffusion 문법이에요. NovelAI 에서는 1.2::태그:: 로 써야 강조가 걸려요. 세기는 똑같지 않을 수 있어요'; }
      else if ((m = it.text.match(/^\(\(+([^()]+)\)+\)$/))) { to = m[1].trim(); why = '소괄호 강조는 Stable Diffusion 문법이에요. NovelAI 에서는 {태그} 나 1.2::태그:: 로 써요'; }
      else if (/^<(?:lora|lyco|hypernet):[^<>]*>$/i.test(it.text)) { to = ''; why = 'LoRA 는 NovelAI 에서 쓸 수 없어서 글자만 들어가요'; }
      else if ((m = it.text.match(/^(-?\d*\.?\d+):([^:]+):$/))) { to = `${m[1]}::${m[2].trim()}::`; why = '콜론이 하나씩 빠졌어요. 1.2::태그:: 처럼 두 개여야 강조가 걸려요'; }
      if (to == null) continue;
      claim([it]);
      add({ kind: 'syntax', on: false, title: to ? 'NovelAI 강조 문법으로' : 'NovelAI 에 없는 문법 빼기', why, from: [it.text], to, ...(to ? { replace: { [it.i]: to } } : { remove: [it.i] }) });
    }
    if (pos.some((it) => it.key === '1girl' || it.key === '1boy')) {
      for (const it of pos) if (free(it) && (it.key === 'girl' || it.key === 'boy') && pos.some((o) => o.key === '1' + it.key)) { claim([it]); add({ kind: 'inside', on: false, title: '인원수 태그에 이미 들어 있음', why: `1${it.key} 가 이미 ${it.key === 'girl' ? '여자' : '남자'} 한 명을 뜻해요`, from: [show(it)], to: '1' + it.key, remove: [it.i] }); }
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
        mergeInto(used, text, '흩어진 머리색을 한 표현으로', 'merge', '따로 쓰면 색이 서로 섞이거나 머리 전체에 번질 수 있어요. with 로 묶으면 어디가 무슨 색인지 분명해요');
      }
    }
    function mergeInto(its, text, title, kind, why) {
      const have = pos.find((o) => o.key === norm(text) && !gone.has(o.i) && !its.includes(o)); // 이미 묶어 쓴 표현이 있으면 조각만 뺌
      if (have) { claim(its.concat(have)); return add({ kind: 'inside', on: false, title: '이미 묶어 쓴 표현이 있음', why: '아래 표현에 같은 말이 이미 들어 있어요', from: its.map(show), to: show(have), remove: its.map((x) => x.i) }); }
      const keep = best(its);
      claim(its);
      return add({ kind, on: false, title, why, from: its.map(show), to: keep.g && keep.g.items.length === 1 ? `${keep.g.w}::${text}::` : text, replace: { [keep.i]: text }, remove: its.filter((x) => x !== keep).map((x) => x.i) });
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
      if (col.length > 1 || its.some((it) => it.w !== its[0].w) || mat.filter((w) => HARD.test(w)).length > 1 || OPP.some(([a, b]) => size.some((w) => a.test(w)) && size.some((w) => b.test(w)))) continue; // 색이 다르면 다른 물건일 수 있음
      mergeInto(its, [...size, ...col, ...mat, h].join(' '), `같은 물건(${h})을 한 표현으로`, 'merge', '따로 쓰면 물건이 여러 개인지 하나인지 헷갈릴 수 있어요. 정말 다른 물건이면 끄고 두세요');
    }

    // 같은 머리색 · 눈색을 말만 바꿔 여러 번
    const hue = new Map(), HUE = re('^(?:[a-z-]+ )*?<C> (hair|eyes|irises|iris|iris colou?r)$');
    for (const it of plain) {
      const m = free(it) && !SIDE.test(it.key) && !/\b(?:long|short|medium|braided|curly|wavy|straight|messy|two-tone|gradient|streaked|multicolored)\b/.test(it.key) && it.key.match(HUE);
      if (m) { const k = (m[2] === 'hair' ? 'hair' : 'eyes') + baseColor(m[1]); hue.set(k, (hue.get(k) || []).concat(it)); }
    }
    for (const [k, its] of hue) {
      if (its.length < 2 || (its.some((it) => /\b(?:light|pale|pastel)\b/.test(it.key)) && its.some((it) => /\b(?:dark|deep)\b/.test(it.key)))) continue;
      const top = best(its), keep = its.find((it) => it.words.length === 2 && it.w === top.w && /(?:hair|eyes)$/.test(it.key)) || top;
      claim(its);
      add({ kind: 'like', on: false, why: '같은 색을 말만 바꿔 여러 번 적었어요. 토큰을 더 쓰고 색이 섞일 수도 있어요. 미묘한 색감을 노린 거면 끄고 두세요', title: `같은 ${k.startsWith('hair') ? '머리색' : '눈색'} ${its.length}번 → 한 번만`, from: its.map(show), to: show(keep), remove: its.filter((x) => x !== keep).map((x) => x.i) });
    }

    // 5) 더 자세한 표현 안에 이미 들어 있는 태그 ('pink hair' ⊂ 'pink hair with blue streaks')
    for (const it of plain) {
      if (!free(it) || (it.words.length < 2 && !NOUN.test(it.key))) continue;
      const host = plain.find((o) => o !== it && free(o) && o.words.length > it.words.length && (o.key.endsWith(' ' + it.key) || [' with ', ' mixed ', ' over ', ' under ', ' on ', ' in ', ' at ', ' around '].some((w) => ` ${o.key}`.includes(` ${it.key}${w}`)) || (it.words.length > 1 && (/^(?:hair|eyes|skin|bangs|eyelashes|lips)$/.test(it.words[it.words.length - 1]) || NOUN.test(it.words[it.words.length - 1])) && !/ and /.test(o.key) && o.words[o.words.length - 1] === it.words[it.words.length - 1] && it.words.every((w) => o.words.includes(w)) && o.words.some((w) => !it.words.includes(w) && !/^(?:the|a|an|her|his)$/.test(w)))));
      if (!host) continue;
      claim([it, host]);
      add({ kind: 'inside', on: false, why: '아래 긴 표현에 같은 말이 이미 들어 있어요. 일부러 한 번 더 강조한 거면 끄고 두세요', title: '더 자세한 표현에 이미 들어 있음', from: [show(it)], to: show(host), remove: [it.i] });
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
        if (!tag) break;
        if (SIDE.test(it.key) || (oneEye && /pupils|eyes/.test(tag))) break;
        if (typeof to !== 'function' && !/^(?:pale skin|tan|grey (?:hair|eyes)|blush)$/.test(tag) && HASCOLOR.test(it.key)) break; // 색이 사라지는 제안은 안 함
        if (/ and /.test(` ${it.key} `) || (/pupils|eyes/.test(tag) && /glow|lumin|shin|spark/.test(it.key))) break;
        if (!tag || tag === it.key || (COMBO.test(it.key) && !strict) || / with | mixed /.test(` ${it.key} `)) break;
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
      if (has) { claim(its); add({ kind: 'tag', on: false, title: '이미 있는 태그와 같은 뜻', why: tagWhy(its, tag.slice(1)), from: its.map(show), to: tag.slice(1), remove: its.map((x) => x.i) }); } else mergeInto(its, tag, its.length > 1 ? `같은 뜻 ${its.length}개 → 태그로` : '긴 말 → 태그로', 'tag', tagWhy(its, tag));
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
      add({ kind: 'like', on: false, why: `겹치는 말: ${like[0].words.filter((w) => cs.get(like[0]).has(stem(w)) && like.every((o) => cs.get(o).has(stem(w)))).join(', ') || '여럿'}\n가중치가 센 쪽을 남겨요. 서로 다른 장식이면 끄고 두세요`, title: `비슷한 말 ${like.length}개 → 하나만`, from: like.map(show), to: show(keep), remove: like.filter((x) => x !== keep).map((x) => x.i) });
    }

    // (분위기만 말하는 표현은 맨 앞에서 먼저 찾음)

    // 남은 표현에서 뜻 없는 꾸밈말만 떼기: 'independent extradimensional cosmic void' → 'cosmic void'
    const cutw = S.filter((it) => calm(it)).map((it) => [it, trimHollow(it)]).filter(([, t]) => t);
    if (cutw.length) {
      claim(cutw.map(([it]) => it));
      add({ kind: 'trim', on: true, title: `뜻 없는 꾸밈말 떼기 ${cutw.length}곳`, why: '있으나 없으나 그릴 것이 같은 꾸밈말이에요. 남은 말은 그대로예요', pairs: cutw.map(([it, t]) => [it.text, t]), replace: Object.fromEntries(cutw.map(([it, t]) => [it.i, t])) });
    }
    }

    // 9) 센 가중치가 너무 많음 → 순서는 지키면서 1.1 ~ 1.5 로
    const strong = P.groups.filter((g) => g.w > 1.5);
    const huge = P.groups.filter((g) => g.w >= 3);
    if (strong.length < 4 && huge.length) add({ kind: 'weight', on: false, title: `3 이상인 가중치 ${huge.length}개를 1.5 로`, why: '너무 세면 그 태그만 튀거나 그림이 깨질 수 있어요. 일부러 세게 준 거면 끄고 두세요', from: huge.map((g) => `${g.w}::${g.items[0].text}${g.items.length > 1 ? ' …' : ''}::`), to: '1.5', weight: Object.fromEntries(huge.map((g) => [g.id, 1.5])) });
    if (P.glued.length) add({ kind: 'glued', on: false, title: '숫자로 끝나는 이름 뒤에 띄어쓰기 넣기', why: "as109:: 처럼 붙여 쓰면 109:: 가 가중치로 읽힐 수 있어요. 한 칸 띄우면 헷갈리지 않아요", from: P.glued.map((i) => P.src.slice(0, i).split(/[,\n]|::/).pop().trim() + '::'), to: P.glued.map((i) => P.src.slice(0, i).split(/[,\n]|::/).pop().trim() + ' ::').join(', '), glued: true });
    if (strong.length >= 4) {
      const lo = Math.min(...strong.map((g) => g.w)), hi = Math.max(...strong.map((g) => g.w)), weight = {};
      // 1 보다 큰 것은 모두 같은 비율로 줄임 (센 것만 줄이면 원래 약하던 1.5 가 1.6 이던 것보다 세지는 역전이 생김)
      const down = (w) => Math.round((1 + (w - 1) * 0.5 / (hi - 1)) * 20) / 20;
      for (const g of P.groups) if (g.w > 1) weight[g.id] = down(g.w);
      add({ kind: 'weight', on: false, why: '여러 개를 다 세게 하면 뭐가 중요한지 흐려져요. 센 순서는 그대로 두고, 가장 센 것이 1.5 가 되게 모두 같은 비율로 낮춰요. 꼭 나와야 하는 것만 나중에 다시 올려 보세요', title: `1.5 넘는 가중치 ${strong.length}개 낮추기`, from: [hi === lo ? `${hi}` : `${lo} ~ ${hi}`], to: hi === lo ? '1.5' : `${down(lo)} ~ 1.5`, weight });
    }
    const notes = [];
    for (let sg = 0; sg < P.segs; sg++) {
      const removed = new Set(out.flatMap((o) => o.remove)), S = P.items.filter((it) => it.seg === sg && it.w > 0 && !removed.has(it.i));
      for (const [a, b] of CLASH) { const x = S.find((it) => a.test(it.key)), y = S.find((it) => b.test(it.key)); if (x && y && x !== y) notes.push({ from: [x.text, y.text], ids: [x.i, y.i], lock: [x.lock, y.lock] }); }
      for (const it of S) { const m = it.key.match(/\b(?:no visible|absence of|devoid of|without any|lack of) ([a-z -]{3,30})$/); if (m && !it.lock) notes.push({ kind: 'neg', from: [it.text], word: m[1].trim() }); }
      for (const it of S) { const m = it.key.match(/^no (.+)$/), y = m && S.find((o) => o.key === m[1]); if (y) notes.push({ from: [it.text, y.text], ids: [it.i, y.i], lock: [it.lock, y.lock] }); }
    }
    return { list: out, notes, unclosed: P.unclosed, groups: P.groups.length, strong: strong.length, chars: P.src.length };
  }

  /* ---------- 고른 제안만 적용 ---------- */
  // picked 말고 조각 번호로 바로 뺄 것: { remove: [번호] } 만 있어도 됨 (반대되는 태그에서 고른 쪽)
  function apply(src, picked) {
    const P = parse(src), MARK = '\u0001';
    const rm = new Set(), rep = {}, wt = {};
    let stray = false, comma = false, blank = false;
    const ed = [];
    for (const o of picked) {
      o.remove.forEach((i) => rm.add(i));
      Object.assign(rep, o.replace || {}); Object.assign(wt, o.weight || {});
      if (o.span) { const [a, b, t] = o.span, m = P.src.slice(b).match(/^[ \t]*/)[0].length; ed.push([a, b + m, t ? t + (/^[ \t]*\S/.test(P.src.slice(b).split('\n')[0]) ? ', ' : P.src.slice(b).trim() ? ',' : '') : MARK]); }
      if (o.stray) stray = true;
      if (o.glued) for (const i of P.glued) ed.push([i, i, ' ']);
      if (o.kind === 'comma') comma = true;
      if (o.kind === 'blank') blank = true;
    }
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
        .replace(/[ \t]*,[ \t]*\u0001+(?=[ \t]*::)/g, '').replace(/[ \t]+\u0001+(?=\n|$)/g, '').replace(/,[ \t]*\u0001+[ \t]*(?=\|(?!\|))/g, ' ').replace(/([ \t])\u0001+[ \t]+/g, '$1').replace(/\u0001/g, '');
      if (!/[\s,]$/.test(P.src)) s = s.replace(/[\s,]+$/, '');
    }
    // 빼고 나서 새로 생긴 겹친 쉼표 · 줄 앞 쉼표만 치움 (원래 있던 것은 '쉼표 다듬기'를 골랐을 때만)
    if (ed.length && !/,\s*,|(?:^|\n)[ \t]*,/.test(P.src)) s = outside(s, (t) => t.replace(/,(?:[ \t]*,)+/g, ',').replace(/,([ \t]*\n\s*),[ \t]*/g, ',$1').replace(/(^|\n)[ \t]*,[ \t]*/g, '$1'));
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

  // 프롬프트 하나에 든 태그들 (가중치 · 중괄호를 뺀 알맹이, 한 번씩만). 문장 · 청크 · 너무 긴 표현은 뺌
  function tagsOf(text) {
    const P = parse(text), out = new Set();
    for (const it of P.items) {
      if (P.sents.some(([a, b]) => it.from < b && it.to > a)) continue;
      const k = norm(it.text.replace(/^[{\[]+|[}\]]+$/g, '')).replace(/^artist ?: ?/, 'artist:');
      if (k && k.length <= 60 && k.split(' ').length <= 7 && !/["⟦⟧%|<>]|::/.test(k) && /[a-z\u3131-\ud7a3\u3040-\u30ff]/.test(k)) out.add(k);
    }
    return out;
  }
  // 여러 그림에서 많이 쓴 순서로. metas: [{ prompt, chars, neg, charNegs, count }]
  function countTags(metas) {
    const pos = new Map(), neg = new Map();
    const add = (map, texts, n) => { const once = new Set(); for (const t of texts) if (t) for (const k of tagsOf(t)) once.add(k); for (const k of once) map.set(k, (map.get(k) || 0) + n); };
    for (const m of metas) { add(pos, [m.prompt, ...(m.chars || [])], m.count || 1); add(neg, [m.neg, ...(m.charNegs || [])], m.count || 1); }
    const top = (m) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const all = top(pos), art = (x) => /^artist:/.test(x[0]);
    return { tag: all.filter((x) => !art(x)).slice(0, 600), artist: all.filter(art).slice(0, 300), neg: top(neg).slice(0, 300) };
  }

  globalThis.__nfTidy = { parse, analyze, apply, tagsOf, countTags };
})();
