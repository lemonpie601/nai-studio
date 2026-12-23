// 프롬프트를 '그림체(작가 조합 · 퀄리티 · 채색)' 와 '장면' 으로 나누기 — 노션에 올릴 때 따로 두거나 뺄 수 있게
// 1) 가중치 묶음(1.2::…::) · 괄호를 깨지 않게 조각으로 자름  2) 앞에서부터 그림체 낱말이 가장 몰려 있는 곳까지를 그림체로
// 3) 맨 뒤에 붙은 퀄리티 태그, 어디에 있든 artist: 는 그림체로.  틀릴 수 있어서 화면에서 경계를 눌러 고칠 수 있음

// 쉼표 · 줄바꿈에서 자르되 묶음 안에서는 자르지 않음. 이어 붙이면 원래 글과 똑같음
export function units(text) {
  const s = String(text || ''), out = [];
  let from = 0, br = 0, open = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{' || c === '[') br++;
    else if (c === '}' || c === ']') br = Math.max(0, br - 1);
    else if (c === ':' && s[i + 1] === ':') {
      const num = /(?:^|[\s,{[:])-?\d*\.?\d+$/.test(s.slice(Math.max(0, i - 8), i));
      open = num ? true : !open; // 숫자:: 는 늘 새 묶음 시작 (앞 묶음은 저절로 닫힘)
      i++;
    } else if ((c === ',' || c === '\n') && !br && !open) {
      let j = i + 1;
      while (j < s.length && /[\s,]/.test(s[j])) j++;
      out.push(s.slice(from, j));
      from = j;
      i = j - 1;
    }
  }
  if (from < s.length) out.push(s.slice(from));
  return out.length ? out : s ? [s] : [];
}
const ARTIST = /\bartist\s*:|\bart by\b|\bstyle of\b/i;
const QUALITY = /\b(masterpiece|(?:best|amazing|great|high|good|normal) quality|very aesthetic|aesthetic|absurdres|highres|high detail|year \d{4}|newest|recent|official art|game cg|rating:\w+|location|very detailed|no text|incredibly absurdres)\b/i;
const LOOK = /\b(line ?art|lines?|shad(?:ing|ows?)|lighting|directional light|backlighting|lit areas|highlights?|contrast|render(?:ing|ed)?|colou?r(?:s|ing|ed)?|cel|painterly|brush(?:work|strokes?)?|texture|stitching|seams|fabric (?:folds|weave)|crisp|photorealistic|realistic|value separation|sketch|watercolor|oil painting|impasto|flat color|gradient|grain|halftone|screentone|saturat\w+|palette|chibi style|anime style|illustration style|2\.5d|3d|cinematic)\b/i;
const kind = (u) => (ARTIST.test(u) ? 3 : QUALITY.test(u) ? 2 : LOOK.test(u) ? 1 : u.replace(/[\s,]/g, '') ? -1 : 0);
export const squash = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
const tidy = (s) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^[\s,]+/, '').replace(/[\s,]+$/, '');

// chunks: [{ label, text }] 청크 목록(이름 붙이기 · 경계 맞추기) · known: 전에 직접 고친 그림체 글들 · cut: 직접 고른 경계(앞에서 몇 조각까지)
export function splitPrompt(text, { chunks = [], known = [], cut = null } = {}) {
  const us = units(text), k = us.map(kind), n = us.length;
  const ends = []; // 조각마다 원래 글에서 끝나는 자리
  us.reduce((p, u, i) => (ends[i] = p + u.length), 0);
  let b = 0;
  if (cut != null) b = Math.max(0, Math.min(n, cut));
  else {
    const flat = squash(text), hit = known.filter((x) => x.length > 20 && flat.startsWith(x)).sort((x, y) => y.length - x.length)[0];
    if (hit) { let p = ''; for (let i = 0; i < n; i++) { p += us[i]; if (squash(p).length >= hit.length) { b = i + 1; break; } } } else {
      // 앞에서부터 더해 가장 높아지는 곳. 문단이 나뉜 글이면 문단 끝에서만
      const paras = us.filter((u) => /\n\s*\n/.test(u)).length >= 2;
      let sum = 0, best = 0;
      for (let i = 0; i < n; i++) {
        sum += Math.min(1, k[i]); // 작가 태그 하나가 앞의 인물 태그까지 끌고 오지 않게 모두 같은 무게로
        if (sum > best && (!paras || /\n\s*\n/.test(us[i]) || i === n - 1)) { best = sum; b = i + 1; }
      }
      // 그림체 청크가 맨 앞에 통째로 들어 있으면 그 끝까지
      for (const c of chunks) {
        const t = String(c.text || '').trim();
        if (t.length < 20 || units(t).reduce((a, u) => a + kind(u), 0) <= 0) continue;
        const at = String(text).indexOf(t);
        if (at >= 0 && squash(text.slice(0, at)).length <= (b ? ends[b - 1] : 0)) { const e = at + t.length, i = ends.findIndex((x) => x >= e); if (i + 1 > b) b = i + 1; }
      }
    }
  }
  const mark = us.map((u, i) => i < b);
  if (cut == null || cut < n) {
    for (let i = n - 1; i >= b && (k[i] >= 2 || k[i] === 0); i--) mark[i] = k[i] >= 2 || mark[i + 1] === true; // 맨 뒤 퀄리티 태그
    for (let i = b; i < n; i++) if (k[i] === 3) mark[i] = true; // 가운데 낀 작가 태그
  }
  const style = tidy(us.filter((u, i) => mark[i]).join('')), scene = tidy(us.filter((u, i) => !mark[i]).join(''));
  return { units: us, mark, cut: b, style, scene, name: style ? styleName(style, chunks) : '' };
}
function styleName(style, chunks) {
  const f = squash(style), c = chunks.filter((x) => squash(x.text).length >= 12 && f.includes(squash(x.text))).sort((a, b) => b.text.length - a.text.length)[0];
  if (c && squash(c.text).length >= f.length * 0.4) return c.label; // 'best quality' 한 줄짜리 청크가 전체 이름이 되지 않게
  const who = [...style.matchAll(/artist\s*:\s*([^,:{}\[\]\n]+)/gi)].map((m) => m[1].trim()).filter((x) => x && !/^collaboration$/i.test(x));
  return who.length ? who[0] + (who.length > 1 ? ` 외 ${who.length - 1}` : '') : c ? c.label : '';
}
// 캐릭터 프롬프트처럼 짧은 글에서 작가 태그만 뺌
export const dropArtists = (text) => tidy(units(text).filter((u) => !ARTIST.test(u)).join(''));
