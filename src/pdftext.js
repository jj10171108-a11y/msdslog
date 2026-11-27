// pdf.js 기반 텍스트 추출 (서버 없음, 워커에서 파싱)
import * as pdfjsLib from '../vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;

const LOAD_OPTS = {
  isEvalSupported: false,
  cMapUrl: new URL('../vendor/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('../vendor/standard_fonts/', import.meta.url).href,
};

export class PdfError extends Error {
  constructor(kind, message){ super(message || kind); this.kind = kind; }
}

function classifyError(e){
  const name = e && (e.name || '');
  if (name === 'PasswordException') return new PdfError('encrypted', 'encrypted');
  if (name === 'InvalidPDFException') return new PdfError('invalid', 'invalid');
  return new PdfError('unknown', (e && e.message) || 'unknown');
}

async function openDoc(bytes){
  const data = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes);
  try {
    return await pdfjsLib.getDocument({ ...LOAD_OPTS, data }).promise;
  } catch(e){
    throw classifyError(e);
  }
}

/** 첫 12쪽까지의 텍스트를 줄 단위로 묶어 돌려준다. 좌표는 '보이는 화면' 기준(좌상단 원점). */
export async function extractPages(bytes, maxPages = 12){
  const pdf = await openDoc(bytes);
  const pageCount = pdf.numPages;
  const pages = [];
  const n = Math.min(pageCount, maxPages);
  try {
    for (let i = 1; i <= n; i++){
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = [];
      for (const it of tc.items){
        if (!it.str) continue;
        const tr = it.transform;
        let px, py;
        try {
          const p = viewport.convertToViewportPoint(tr[4], tr[5]);
          px = p[0]; py = p[1];
        } catch(e){
          px = tr[4]; py = viewport.height - tr[5];
        }
        items.push({ text: it.str, x: px, y: py, w: it.width || 0, h: it.height || 0, dir: it.dir, transform: tr });
      }
      pages.push({
        index: i,
        width: viewport.width,
        height: viewport.height,
        rotation: viewport.rotation || 0,
        lines: groupLines(items, viewport.transform),
      });
      page.cleanup();
    }
  } finally {
    try { pdf.destroy(); } catch(e){}
  }
  return { pageCount, pages };
}

function groupLines(items, vpTransform){
  // 텍스트 방향(회전)을 반영해 줄을 묶는다. 회전된 스캔처럼 화면에서 글자가 세로로
  // 놓인 경우에도 한 줄이 한 줄로 묶이도록, 각 항목의 방향 벡터에 수직인 거리로 판정한다.
  const vt = vpTransform || [1, 0, 0, -1, 0, 1];
  const prepared = items.map(it => {
    const tra = it.transform ? it.transform[0] : 1;
    const trb = it.transform ? it.transform[1] : 0;
    // 페이지 회전을 반영한 '화면에서의' 글자 방향
    const a = tra * vt[0] + trb * vt[2];
    const b = tra * vt[1] + trb * vt[3];
    const len = Math.hypot(a, b) || 1;
    let ang = Math.atan2(b / len, a / len);
    if (ang < 0) ang += Math.PI;
    const deg = Math.round((ang * 180) / Math.PI);
    const key = Math.round(deg / 4) * 4;
    const rad = (key * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    return {
      ...it,
      key,
      along: it.x * cos + it.y * sin,
      perp: -it.x * sin + it.y * cos,
      cos, sin,
    };
  });

  const buckets = new Map();
  for (const it of prepared){
    if (!buckets.has(it.key)) buckets.set(it.key, []);
    buckets.get(it.key).push(it);
  }

  const lines = [];
  for (const [key, bucket] of buckets){
    bucket.sort((a, b) => a.perp - b.perp || a.along - b.along);
    let current = null;
    for (const it of bucket){
      const h = it.h || 8;
      if (!current || Math.abs(current.perp - it.perp) > Math.max(2.5, Math.min(4, h * 0.45))){
        current = { key, perp: it.perp, items: [] };
        bucketLinesPush(lines, current);
      }
      current.items.push(it);
      current.perp = (current.perp * (current.items.length - 1) + it.perp) / current.items.length;
    }
  }

  for (const line of lines){
    line.items.sort((a, b) => a.along - b.along);
    let text = '';
    let prev = null;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const it of line.items){
      const gap = prev ? (it.along - (prev.along + (prev.w || 0))) : 0;
      if (prev && gap > 1.4 && !/\s$/.test(text)) text += ' ';
      text += it.text;
      const h = it.h || 8;
      const ex = it.x + (it.w || 0) * it.cos;
      const ey = it.y + (it.w || 0) * it.sin;
      x0 = Math.min(x0, it.x, ex); x1 = Math.max(x1, it.x, ex);
      y0 = Math.min(y0, it.y, ey) - h * 0.8; y1 = Math.max(y1, it.y, ey) + h * 0.8;
      prev = it;
    }
    line.text = text.replace(/\s+/g, ' ').trim();
    line.x0 = x0; line.x1 = x1; line.top = y0; line.bottom = y1;
    line.y = (y0 + y1) / 2;
    line.angle = line.key;
    delete line.items;
  }
  return lines.filter(l => l.text.length > 0).sort((a, b) => a.y - b.y || a.x0 - b.x0);
}

function bucketLinesPush(lines, line){ lines.push(line); }

export function pageTextLines(page){
  return page.lines.map((l, i)=>({ ...l, page: page.index, lineIndex: i, pageW: page.width, pageH: page.height }));
}

// 캔버스별 렌더 상태: 진행 중인 renderTask와 최신 요청 토큰.
// pdf.js는 같은 캔버스에 render()가 겹치면 'Cannot use the same canvas during multiple
// render() operations.'로 실패한다. 탭 진입·리사이즈·옵션 연타로 렌더가 겹쳐도
// ①이전 작업을 취소·대기하고 ②토큰으로 최신 요청만 반영하며 ③실제 그리기는 오프스크린
// 캔버스에서 끝낸 뒤 화면 캔버스로 복사해, 화면 캔버스에는 pdf.js가 직접 손대지 않게 한다.
const renderStates = new WeakMap();

function cancelError(e){
  const name = e && e.name;
  return name === 'RenderingCancelledException' || /cancel/i.test(String((e && e.message) || ''));
}

export function cancelRender(canvas){
  const st = canvas && renderStates.get(canvas);
  if (!st) return;
  st.token++;
  if (st.task){ try { st.task.cancel(); } catch(e){} st.task = null; }
}

/** PDF 1쪽을 캔버스에 그린다. 겹친 호출은 이전 작업을 취소하고 최신 것만 남긴다. */
export async function renderPage(bytes, pageNumber, canvas, targetWidth = 760){
  if (!canvas) return null;
  let st = renderStates.get(canvas);
  if (!st){ st = { token: 0, task: null }; renderStates.set(canvas, st); }
  const token = ++st.token;

  // 같은 캔버스의 이전 렌더가 끝날 때까지 기다린다(취소 후 대기).
  while (st.task){
    const prev = st.task;
    st.task = null;
    try { prev.cancel(); } catch(e){}
    try { await prev.promise; } catch(e){ if (!cancelError(e)) { /* 이미 끝난 작업의 오류는 무시 */ } }
  }

  const pdf = await openDoc(bytes);
  try {
    if (token !== st.token){ return null; }
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(3, Math.max(0.5, targetWidth / base.width));
    const viewport = page.getViewport({ scale });
    const w = Math.floor(viewport.width), h = Math.floor(viewport.height);

    // 오프스크린 캔버스에 그린다 — 호출마다 새 캔버스라 pdf.js 쪽 충돌이 없다.
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const octx = off.getContext('2d');
    octx.save(); octx.fillStyle = '#fff'; octx.fillRect(0, 0, w, h); octx.restore();

    const task = page.render({ canvasContext: octx, viewport });
    st.task = task;
    try {
      await task.promise;
    } catch(e){
      if (cancelError(e)) return null;
      throw e;
    } finally {
      if (st.task === task) st.task = null;
    }
    if (token !== st.token){ return null; }        // 더 새 요청이 있으면 이 결과는 버린다
    if (canvas.isConnected === false){ return null; } // 화면에서 이미 떨어진 캔버스

    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(off, 0, 0);
    return { width: viewport.width, height: viewport.height };
  } finally {
    try { pdf.destroy(); } catch(e){}
  }
}

export function isPdfFile(file){
  const name = (file.name || '').toLowerCase();
  return file.type === 'application/pdf' || name.endsWith('.pdf');
}
