// CSV(UTF-8 BOM) — 엑셀에서 한글이 깨지지 않게
import { monthsBetween } from './extract.js';

function cell(v){
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function ledgerCsv(docs, statusLabel, now = new Date()){
  const head = ['제품명','회사명','제출번호(17자리)','제출번호 위치','최종개정일','개정 경과(개월)','상태','번호 일치 확인(KMS)','원문 대조','비공개 승인번호','CAS','파일명','쪽수','비고'];
  const rows = [head];
  for (const d of docs){
    const m = monthsBetween(d.revisionDate, now);
    rows.push([
      d.productName || '',
      d.companyName || '',
      d.submissionNo || '',
      d.submissionNo ? (d.submissionNoPosition === 'top' ? '1쪽 상단' : d.submissionNoPosition === 'body' ? '본문 중간' : '확인 필요') : '없음',
      d.revisionDate || '미확인',
      m === null ? '' : m,
      statusLabel(d),
      d.verified ? '확인 ' + new Date(d.verifiedAt || Date.now()).toISOString().slice(0, 10) : '미확인',
      d.sourceVerified ? '확인 ' + new Date(d.sourceVerifiedAt || Date.now()).toISOString().slice(0, 10) : '미확인',
      d.confidentialityNo || '',
      (d.casList || []).join(' '),
      d.fileName || '',
      d.pageCount || '',
      d.notes || '',
    ]);
  }
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}

export function downloadBlob(blob, filename){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=> URL.revokeObjectURL(url), 4000);
}

export function downloadText(text, filename, type = 'text/csv;charset=utf-8'){
  downloadBlob(new Blob([text], { type }), filename);
}

export function today(){ 
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
}
