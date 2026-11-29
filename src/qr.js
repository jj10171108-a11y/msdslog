// QR 생성(qrcode-generator, 오프라인) + 인쇄용 카드 HTML
const DISCLAIMER = '본 카드는 문서 위치 안내이며, MSDS 내용을 대체하지 않습니다. 제출번호 미기재·확인 권장.';
const LEGAL_SHORT = '이 카드는 문서 관리 도구가 만든 안내물이며, GHS 분류·MSDS 작성을 대행하지 않습니다.';

export function qrDataUrl(text, cellSize = 6, margin = 4){
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createDataURL(cellSize, margin);
}

export function newQrId(){
  const bytes = new Uint8Array(6);
  (window.crypto || window.msCrypto).getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 9);
}

export function qrRoot(base){
  const b = (base || '').trim();
  if (!b) return `${location.origin}${location.pathname}`;
  return b.replace(/#\/p\/.*$/, '').replace(/\/+$/, '') + '/';
}

/** 카드 링크. 제품 요약을 쿼리에 실어, 대장이 없는 다른 기기에서도 정보가 보이게 한다. */
export function productUrl(base, doc){
  const q = new URLSearchParams();
  if (doc.productName) q.set('n', String(doc.productName).slice(0, 40));
  if (doc.companyName) q.set('c', String(doc.companyName).slice(0, 40));
  if (doc.submissionNo) q.set('no', doc.submissionNo);
  if (doc.revisionDate) q.set('r', doc.revisionDate);
  const qs = q.toString();
  return `${qrRoot(base)}#/p/${doc.qrId}${qs ? '?' + qs : ''}`;
}

export function qrLink(base, id){
  return `${qrRoot(base)}#/p/${id}`;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function dots(iso){
  return iso ? String(iso).replace(/-/g, '.') : '미확인';
}

function cardHtml(doc, qr, checkedAt){
  const missing = !doc.submissionNo;
  const no = doc.submissionNo || '미기재 · 확인 필요';
  return `
    <article class="print-card">
      <div class="pc-head"><span class="pc-brand">MSDS로그</span><span>현장 비치용 · 문서 위치 안내</span></div>
      <div class="pc-main">
        <img src="${qr}" alt="QR" />
        <div class="pc-name">${esc(doc.productName || '(제품명 미확인)')}</div>
        <div class="pc-co">${esc(doc.companyName || '')}</div>
        <div class="pc-no-label">MSDS 제출번호</div>
        <div class="pc-no ${missing ? 'missing' : ''}">${esc(no)}</div>
        <div class="pc-meta">
          <span>최종개정 <b>${esc(dots(doc.revisionDate))}</b></span>
          <span>번호 일치 <b>${esc(doc.verifiedAt ? dots(new Date(doc.verifiedAt).toISOString().slice(0, 10)) : '미확인')}</b></span>
        </div>
      </div>
      <div class="pc-legal"><span class="pc-disclaimer">${esc(DISCLAIMER)}</span><br/>${esc(LEGAL_SHORT)}</div>
    </article>`;
}

export function buildSheets(docs, qrs, checkedAt, layout = 'a4'){
  const cards = docs.map((d, i) => cardHtml(d, qrs[i], checkedAt));
  if (layout === 'a6'){
    return cards.map(c => `<section class="print-sheet a6">${c}</section>`).join('');
  }
  let html = '';
  for (let i = 0; i < cards.length; i += 4){
    html += `<section class="print-sheet a4">${cards.slice(i, i + 4).join('')}</section>`;
  }
  return html;
}

export { DISCLAIMER, LEGAL_SHORT };
