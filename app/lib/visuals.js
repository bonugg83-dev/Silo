// 시각자료(그림/사진/그래프/도표/지도) 블록 처리와 이미지 자르기.
import { parseTables, tableHtml } from './tables.js';

export const IMAGE_KINDS = ['그림', '사진', '그래프', '도표', '지도'];
const START_RE = /^\[(그림|사진|그래프|도표|지도)(?![ ]*끝\])[^\]\n]*\](.*)$/; // [그림] 제목, [그림 2-4], [그림 제목] 모두

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * 텍스트에서 "@@i"가 있는 시각자료 블록을 순서대로 찾는다.
 * @returns {{start: number, end: number, kind: string, headLine: string, captionLines: string[]}[]}
 */
export function parseVisualBlocks(text) {
  const lines = String(text ?? '').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(START_RE);
    if (!m) continue;
    const kind = m[1];
    const endIdx = lines.findIndex((l, j) => j > i && l.trim() === `[${kind} 끝]`);
    if (endIdx === -1) continue;
    const inner = lines.slice(i + 1, endIdx);
    const at = inner.findIndex((l) => l.trim() === '@@i');
    if (at === -1) continue;
    blocks.push({ start: i, end: endIdx, kind, headLine: lines[i], captionLines: inner.slice(at + 1) });
    i = endIdx;
  }
  return blocks;
}

/** 사이트의 이미지 자르기 창이 넣는 것과 같은 모양의 HTML */
export function figureHtml(block, fig) {
  let html = `<p>${esc(block.headLine)}</p><p>@@i</p><figure class="image">`;
  html += fig.width > 500 ? `<img src="${esc(fig.src)}" style="max-width:500px;">` : `<img src="${esc(fig.src)}">`;
  const cap = block.captionLines.filter((l) => l.trim() !== '');
  if (cap.length) html += `<figcaption>${cap.map(esc).join('<br>')}</figcaption>`;
  html += `</figure><p>[${block.kind} 끝]</p>`;
  return html;
}

/**
 * 텍스트 → 편집기 데이터. 일반 줄은 사이트 형식대로 <br>로 잇고,
 * 이미지가 준비된 시각자료 블록은 <figure> HTML로, 칸을 " | "로 나눈 표(@@t … t@@)는 편집기 표로 바꾼다.
 * @param {(null|{src: string, width: number})[]} figures 블록 순서대로
 */
export function buildEditorData(text, figures = []) {
  const lines = String(text ?? '').split('\n');
  const blocks = parseVisualBlocks(text);
  const tables = new Map(parseTables(text).filter((t) => t.ok).map((t) => [t.start, t]));
  const parts = [];
  let buf = [];
  const flush = () => {
    if (buf.length) parts.push(buf.map(esc).join('<br>\n'));
    buf = [];
  };
  let b = 0;
  for (let i = 0; i < lines.length; i++) {
    const block = blocks[b];
    if (block && i === block.start) {
      const fig = figures[b];
      if (fig && fig.src) {
        flush();
        parts.push(figureHtml(block, fig));
        i = block.end;
        b++;
        continue;
      }
      b++;
    }
    const table = tables.get(i);
    if (table) {
      flush();
      parts.push(tableHtml(table.rows));
      i = table.end;
      continue;
    }
    buf.push(lines[i]);
  }
  flush();
  return parts.join('\n');
}

/** 편집기에 이미 들어 있는 그림들: 주소와, 넓은 그림(max-width:500px)인지 */
export function existingFigures(html) {
  return Array.from(String(html ?? '').matchAll(/<figure[^>]*>[\s\S]*?(<img[^>]*>)[\s\S]*?<\/figure>/gi)).map((m) => {
    const src = (m[1].match(/\ssrc=["']([^"']+)["']/i) || [])[1] || '';
    return { src: src.replace(/&amp;/g, '&'), width: /max-width\s*:\s*500px/i.test(m[1]) ? 501 : 0 };
  });
}

/** 편집기에 이미 들어 있는 그림(<figure>)의 이미지 주소들 */
export function existingFigureSrcs(html) {
  return Array.from(String(html ?? '').matchAll(/<figure[^>]*>[\s\S]*?<img[^>]*\ssrc=["']([^"']+)["'][\s\S]*?<\/figure>/gi)).map((m) => m[1]);
}

/**
 * 그림 주소가 가리키는 파일 (두 그림이 같은 파일인지 비교용).
 * 사이트 안 주소는 앞부분을 붙여 맞춘다(/upload/a.png 와 https://www.mypickebook.org/upload/a.png 는 같은 파일).
 * data: 주소(테스트 화면은 잘린 그림 자체를 주소로 씀)는 덮어쓸 파일이 없으므로 ''.
 */
export function figureFileKey(src) {
  const s = String(src ?? '').replace(/&amp;/g, '&').trim();
  if (!s || /^data:/i.test(s)) return '';
  try {
    return new URL(s, 'https://www.mypickebook.org/').href;
  } catch {
    return s;
  }
}

/**
 * 한 쪽에서 둘 이상이 같은 파일을 가리키는 그림 무리들 (무리마다 블록 순서대로 그림 번호).
 * 사이트는 같은 이름으로 다시 올린 그림이 앞 그림 파일을 덮어쓰므로, 무리에서 마지막으로 올린 그림 말고는
 * 모두 그 그림의 사진을 대신 보여 준다.
 * @param {(null|{src: string})[]} figures 블록 순서대로
 * @returns {number[][]}
 */
export function sharedFileGroups(figures) {
  const byFile = new Map();
  (figures || []).forEach((f, i) => {
    const key = figureFileKey(f?.src);
    if (!key) return;
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(i);
  });
  return [...byFile.values()].filter((g) => g.length > 1);
}

/**
 * 편집기에 있던 그림 가운데 뒤 그림과 같은 파일을 가리키는 것 (그 파일엔 뒤 그림이 남아 있어 틀린 사진이 보임).
 * 예전 버전은 한 쪽 그림들을 블록 순서대로 잇달아 올렸고, 사이트는 같은 순간에 받은 같은 쪽 그림을 한 파일에 덮어써서
 * 무리의 마지막 그림만 맞다.
 * @param {(null|{src: string})[]} figures 블록 순서대로
 * @returns {number[]} 틀린 사진이 보이는 그림 번호
 */
export function overwrittenFigures(figures) {
  return sharedFileGroups(figures).flatMap((g) => g.slice(0, -1)).sort((a, b) => a - b);
}

/**
 * AI가 준 시각자료 영역(box) → 0~1 비율 영역. 쓸 수 없으면 null.
 * 모델에 따라 픽셀 대신 0~1 비율이나 0~1000 비율로 답하는 일이 있어 같이 받아 준다
 * (0~1 비율을 픽셀로 나누면 몇 픽셀짜리 영역이 되어 "잘라낼 영역이 너무 작아요"로 그림이 빠졌다).
 * @param {{x:number,y:number,width:number,height:number}} box
 * @param {number} W 보낸 이미지 가로(px)
 * @param {number} H 보낸 이미지 세로(px)
 */
export function boxToFraction(box, W, H) {
  if (!box || !(W > 0) || !(H > 0)) return null;
  const v = [box.x, box.y, box.width, box.height].map(Number);
  if (v.some((n) => !Number.isFinite(n) || n < 0)) return null;
  let [x, y, w, h] = v;
  let scaleX = W;
  let scaleY = H;
  const fits = (sx, sy) => (x + w) / sx <= 1.02 && (y + h) / sy <= 1.02;
  if (x + w <= 1.0001 && y + h <= 1.0001) { scaleX = 1; scaleY = 1; } // 0~1 비율
  else if (!fits(W, H) && fits(1000, 1000)) { scaleX = 1000; scaleY = 1000; } // 0~1000 비율
  const c = (n) => Math.max(0, Math.min(1, n));
  const fx = c(x / scaleX);
  const fy = c(y / scaleY);
  const fw = c(Math.min(w / scaleX, 1 - fx));
  const fh = c(Math.min(h / scaleY, 1 - fy));
  if (fw < 0.01 || fh < 0.01) return null;
  return { x: fx, y: fy, w: fw, h: fh };
}

/**
 * Gemini가 준 영역(box_2d: 0~1000 눈금의 [ymin, xmin, ymax, xmax]) → 0~1 비율 영역. 쓸 수 없으면 null.
 * 1000을 넘는 값이 있으면 눈금이 아니라 픽셀로 답한 것이다.
 */
export function box2dToFraction(b, W, H) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const [y0, x0, y1, x1] = b.map(Number);
  const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  return Math.max(y0, x0, y1, x1) > 1000 ? boxToFraction(box, W, H) : boxToFraction(box, 1000, 1000);
}

/**
 * 원본 이미지에서 영역을 잘라 PNG data URL로 만든다.
 * @param {string} dataUrl 원본 이미지
 * @param {{x:number,y:number,w:number,h:number}} box 0~1 비율
 */
export async function cropImage(dataUrl, box, { pad = 0.01, trim = true } = {}) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const W = bmp.width;
  const H = bmp.height;
  let x0 = Math.max(0, Math.floor((box.x - pad) * W));
  let y0 = Math.max(0, Math.floor((box.y - pad) * H));
  let x1 = Math.min(W, Math.ceil((box.x + box.w + pad) * W));
  let y1 = Math.min(H, Math.ceil((box.y + box.h + pad) * H));
  if (x1 - x0 < 4 || y1 - y0 < 4) { bmp.close?.(); throw new Error('잘라낼 영역이 너무 작아요.'); }
  let canvas = new OffscreenCanvas(x1 - x0, y1 - y0);
  let ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  bmp.close?.(); // 풀어 둔 원본 이미지를 바로 메모리에서 내림
  if (trim) {
    // 가장자리의 흰 여백을 다듬되 4px은 남긴다
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const isInk = (px, py) => {
      const k = (py * width + px) * 4;
      return data[k] < 225 || data[k + 1] < 225 || data[k + 2] < 225;
    };
    const rowInk = (py) => { let n = 0; for (let px = 0; px < width; px += 2) if (isInk(px, py)) n++; return n > 1; };
    const colInk = (px) => { let n = 0; for (let py = 0; py < height; py += 2) if (isInk(px, py)) n++; return n > 1; };
    let t = 0; while (t < height - 1 && !rowInk(t)) t++;
    let bt = height - 1; while (bt > t && !rowInk(bt)) bt--;
    let l = 0; while (l < width - 1 && !colInk(l)) l++;
    let r = width - 1; while (r > l && !colInk(r)) r--;
    const m = 4;
    t = Math.max(0, t - m); l = Math.max(0, l - m);
    bt = Math.min(height - 1, bt + m); r = Math.min(width - 1, r + m);
    if (r - l > 10 && bt - t > 10 && (r - l < width - 2 || bt - t < height - 2)) {
      const c2 = new OffscreenCanvas(r - l + 1, bt - t + 1);
      c2.getContext('2d').drawImage(canvas, l, t, r - l + 1, bt - t + 1, 0, 0, r - l + 1, bt - t + 1);
      canvas = c2;
      ctx = c2.getContext('2d');
    }
  }
  const out = await canvas.convertToBlob({ type: 'image/png' });
  const url = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(out);
  });
  return { dataUrl: url, width: canvas.width, height: canvas.height };
}
