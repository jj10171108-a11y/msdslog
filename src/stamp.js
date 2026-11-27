// pdf-lib 각인 엔진 — 회전(0/90/180/270) 페이지에서도 글자가 똑바로, 보이는 우상단에 놓이게 좌표를 변환한다.
// 좌표계: 화면(표시) 좌표 = 회전이 적용된 뒤 사용자가 보는 방향, 원점 좌상단.
// page.drawText는 회전 전 페이지 좌표(원점 좌하단)에서 그리므로, 표시 좌표 → 페이지 좌표 역변환 후
// 텍스트를 페이지 회전값만큼 반대로 돌려(rotate: rot) 그리면 화면에서 똑바로 선다.

function lib(){ return window.PDFLib; }

export function displaySize(page){
  const { width: W, height: H } = page.getSize();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? { W, H, Wd: H, Hd: W, rot } : { W, H, Wd: W, Hd: H, rot };
}

export function displayToPage(xd, yd, W, H, rot){
  switch (rot){
    case 90: return { x: yd, y: xd };
    case 180: return { x: W - xd, y: yd };
    case 270: return { x: W - yd, y: H - xd };
    default: return { x: xd, y: H - yd };
  }
}

export function positionFor(preset, size, tw, dims, custom){
  const { Wd, Hd } = dims;
  const margin = preset === 'out' ? 6 : 18;
  const baselinePad = size * 0.82;
  switch (preset){
    case 'tl': return { xd: margin, yd: margin + baselinePad };
    case 'custom': {
      const cx = custom && Number.isFinite(custom.cx) ? custom.cx : 0.7;
      const cy = custom && Number.isFinite(custom.cy) ? custom.cy : 0.06;
      return { xd: Math.max(2, Math.min(Wd - 2, cx * Wd)), yd: Math.max(size, Math.min(Hd - 2, cy * Hd)) };
    }
    case 'tr':
    case 'out':
    default: return { xd: Wd - margin - tw, yd: margin + baselinePad };
  }
}

/**
 * @param {Uint8Array} bytes 원본 PDF
 * @param {string} text 제출번호(영숫자)
 * @param {{preset?:string,size?:number,custom?:{cx:number,cy:number}}} opts
 */
export async function stampPdf(bytes, text, opts = {}){
  const { PDFDocument, StandardFonts, rgb, degrees } = lib();
  const size = opts.size || 9;
  const preset = opts.preset || 'tr';
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.getPage(0);
  const dims = displaySize(page);
  const tw = font.widthOfTextAtSize(text, size);
  const { xd, yd } = positionFor(preset, size, tw, dims, opts.custom);
  const { x, y } = displayToPage(xd, yd, dims.W, dims.H, dims.rot);
  page.drawText(text, { x, y, size, font, color: rgb(0, 0, 0), rotate: degrees(dims.rot) });
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, rotation: dims.rot, pageCount: doc.getPageCount() };
}

export async function pdfPageInfo(bytes){
  const { PDFDocument } = lib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  const page = doc.getPage(0);
  const d = displaySize(page);
  return { pageCount: doc.getPageCount(), rotation: d.rot, width: d.W, height: d.H, displayWidth: d.Wd, displayHeight: d.Hd };
}

export function stampFileName(name, suffix = '_stamped'){
  return (name || 'document.pdf').replace(/\.pdf$/i, '') + suffix + '.pdf';
}

export function isEncryptedError(e){
  const s = String(e && (e.message || e));
  return /encrypt/i.test(s);
}

export function isAsciiText(s){ return /^[\x20-\x7E]+$/.test(s); }
