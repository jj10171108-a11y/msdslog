// 필드 추출 규칙 — 자동 확정하지 않고 신뢰도와 원문 위치를 함께 돌려준다.
import { pageTextLines } from './pdftext.js';

export const DEFAULT_SUBMISSION_REGEX = '([A-Z]{2})\\s?-?\\s?(\\d{5})\\s?-?\\s?(\\d{10})';

const REV_LABELS = [
  { re: /(최종\s*개정일|최종\s*개정\s*일자|최종\s*개정)/, rank: 1 },
  { re: /(개정일|개정\s*일자)/, rank: 2 },
  { re: /(date\s+of\s+(last\s+)?revision|revision\s+date)/i, rank: 1 },
  { re: /\brev\.?\s*(\d|[A-Z])/i, rank: 2 },
  { re: /(작성일|제\s*개정|개정\s*번호)/, rank: 3 },
];

export function normalizeText(s){
  return (s || '')
    .replace(/[\u00a0\u2007\u202f\u2009]/g, ' ')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function compact(s){ return normalizeText(s).replace(/[\s\-]/g, ''); }

export function formatSubmission(raw){
  const c = compact(raw).toUpperCase();
  if (!/^[A-Z]{2}\d{15}$/.test(c)) return null;
  return `${c.slice(0, 7)}-${c.slice(7)}`;
}

export function parseDate(text){
  const t = normalizeText(text);
  const m = t.match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function cleanValue(v){
  let s = normalizeText(v);
  s = s.replace(/^[:：\-\s]+/, '');
  s = s.split(/\s{2,}/)[0];
  s = s.replace(/\s+(나|다|라|마|바)\.\s.*$/, '');
  s = s.replace(/\s*[|｜].*$/, '');
  return s.trim().slice(0, 90);
}

function lineAt(lines, i){ return lines[i] ? lines[i].text : ''; }

function findLabelValue(lines, labelRe){
  for (let i = 0; i < lines.length; i++){
    const t = normalizeText(lines[i].text);
    const m = t.match(labelRe);
    if (!m) continue;
    const rest = t.slice(m.index + m[0].length);
    let value = cleanValue(rest);
    if (!value && lines[i + 1]) value = cleanValue(lineAt(lines, i + 1));
    if (value) return { value, lineIndex: i, line: lines[i] };
  }
  return null;
}

function regexFromSettings(src){
  try {
    const re = new RegExp(src, 'g');
    // 그룹 2개 이상인지 확인
    const test = re.exec('AA12345-1234567890') || re.exec('AA123451234567890');
    re.lastIndex = 0;
    if (!test || test.length < 3) return null;
    return re;
  } catch(e){ return null; }
}

function findSubmission(lines, regexSrc){
  const re = regexFromSettings(regexSrc) || regexFromSettings(DEFAULT_SUBMISSION_REGEX);
  if (!re) return null;
  // 1) 줄 단위
  for (const l of lines){
    const up = normalizeText(l.text).toUpperCase();
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(up))){
      const no = formatSubmission(m[1] + m[2] + m[3]);
      if (no) return { no, line: l };
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }
  // 2) 공백/하이픈 변형(줄바꿈 포함) — 압축 텍스트에서 찾고 원 줄을 되짚는다
  const flat = compact(lines.map(l => l.text).join(' ')).toUpperCase();
  const loose = /[A-Z]{2}\d{15}/.exec(flat);
  if (loose){
    const target = loose[0];
    for (const l of lines){
      if (compact(l.text).toUpperCase().includes(target)) return { no: formatSubmission(target), line: l };
    }
    return { no: formatSubmission(target), line: lines[0] || null };
  }
  return null;
}

export function extractFields(pages, fileName, settings){
  const lines = [];
  for (const p of pages) for (const l of pageTextLines(p)) lines.push(l);

  const out = {
    productName: '', companyName: '', revisionDate: '', submissionNo: '',
    submissionNoPage: null, submissionNoYRatio: null, submissionNoPosition: '',
    confidentialityNo: '', casList: [],
    confidence: { product: 'none', company: 'none', revision: 'none', submission: 'none' },
    sources: {},
    hasText: lines.length > 0,
  };

  // 제출번호
  const sub = findSubmission(lines, settings.submissionRegex);
  if (sub){
    out.submissionNo = sub.no;
    out.confidence.submission = 'medium';
    if (sub.line){
      out.submissionNoPage = sub.line.page;
      const ratio = Math.max(0, Math.min(1, sub.line.y / (sub.line.pageH || 1)));
      out.submissionNoYRatio = Math.round(ratio * 1000) / 1000;
      out.submissionNoPosition = ratio < 0.25 ? 'top' : 'body';
      if (out.submissionNoPosition === 'top') out.confidence.submission = 'high';
      out.sources.submission = { page: sub.line.page, text: sub.line.text, rect: lineRect(sub.line) };
    }
  }

  // 제품명
  const prod = findLabelValue(lines, /(제품\s*명|제품명|product\s*name|product\s*identifier)\s*[:：]?/i);
  if (prod){
    out.productName = prod.value;
    out.confidence.product = 'high';
    out.sources.product = { page: prod.line.page, text: prod.line.text, rect: lineRect(prod.line) };
  } else {
    const base = (fileName || '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
    out.productName = base;
    out.confidence.product = base ? 'low' : 'none';
  }

  // 회사명
  const comp = findLabelValue(lines, /(회사명|회사\s*명|제조자|제조업자|제조사|수입자|공급자|company\s*name|manufacturer|supplier)\s*[:：]?/i);
  if (comp){
    out.companyName = comp.value;
    out.confidence.company = 'high';
    out.sources.company = { page: comp.line.page, text: comp.line.text, rect: lineRect(comp.line) };
  }

  // 최종개정일 — 가장 강한 라벨부터
  const cands = [];
  for (let i = 0; i < lines.length; i++){
    const txt = normalizeText(lines[i].text);
    for (const lab of REV_LABELS){
      if (!lab.re.test(txt)) continue;
      let d = parseDate(txt);
      let lineIdx = i;
      if (!d && lines[i + 1]){ d = parseDate(lines[i + 1].text); lineIdx = i + 1; }
      if (d) cands.push({ date: d, rank: lab.rank, line: lines[lineIdx], labelLine: lines[i] });
      break;
    }
  }
  cands.sort((a, b)=> a.rank - b.rank);
  if (cands.length){
    const best = cands[0];
    out.revisionDate = best.date;
    out.confidence.revision = best.rank <= 2 ? 'high' : 'medium';
    out.sources.revision = { page: best.line.page, text: best.line.text, rect: lineRect(best.line) };
  } else {
    // 라벨 없이 날짜만 있는 경우 (신뢰도 낮음)
    for (const l of lines.slice(0, 40)){
      const d = parseDate(l.text);
      if (d){ out.revisionDate = d; out.confidence.revision = 'low'; out.sources.revision = { page: l.page, text: l.text, rect: lineRect(l) }; break; }
    }
  }

  // 비공개 승인번호
  for (const l of lines){
    const txt = normalizeText(l.text);
    const m = txt.match(/([TR]\d{4}\s?-\s?\d{2,7})/);
    if (m && /비공개|confidential/i.test(txt)){
      out.confidentialityNo = m[1].replace(/\s/g, '');
      out.sources.confidentiality = { page: l.page, text: l.text, rect: lineRect(l) };
      break;
    }
  }
  if (!out.confidentialityNo){
    for (const l of lines){
      const m = normalizeText(l.text).match(/비공개\s*(승인\s*번호)?\s*[:：]?\s*([TR]\d{4}\s?-\s?\d{2,7})/);
      if (m){ out.confidentialityNo = m[2].replace(/\s/g, ''); out.sources.confidentiality = { page: l.page, text: l.text, rect: lineRect(l) }; break; }
    }
  }

  // CAS
  const cas = new Set();
  for (const l of lines){
    const found = normalizeText(l.text).match(/\b\d{2,7}-\d{2}-\d\b/g);
    if (found) found.forEach(c => cas.add(c));
    if (cas.size >= 10) break;
  }
  out.casList = [...cas].slice(0, 10);

  return out;
}

function lineRect(l){
  return { x0: l.x0, x1: l.x1, top: l.top, bottom: l.bottom, pageW: l.pageW, pageH: l.pageH };
}

// ── 상태·이슈 ───────────────────────────────────────────
export function monthsBetween(dateStr, now = new Date()){
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y) return null;
  const then = new Date(Date.UTC(y, m - 1, d));
  const nowU = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return Math.floor((nowU - then) / (1000 * 60 * 60 * 24 * 30.4375));
}

export function docIssues(doc, now = new Date()){
  const issues = [];
  if (doc.error) return issues;
  if (!doc.submissionNo) issues.push({ type: 'missing', severity: 'red' });
  const m = monthsBetween(doc.revisionDate, now);
  if (m !== null && m >= 36) issues.push({ type: 'old36', severity: 'red', months: m });
  else if (m !== null && m >= 12) issues.push({ type: 'old12', severity: 'amber', months: m });
  if (!doc.revisionDate) issues.push({ type: 'review', severity: 'amber' });
  else if (!doc.verified && doc.confidence && (doc.confidence.submission === 'medium' || doc.confidence.submission === 'low' || doc.confidence.revision === 'low')) {
    issues.push({ type: 'review', severity: 'amber' });
  }
  return issues;
}

export function computeStatus(doc, now = new Date()){
  if (doc.error || doc.status === 'manual') return 'manual';
  if (!doc.submissionNo) return 'missing_no';
  const m = monthsBetween(doc.revisionDate, now);
  if (m === null) return 'review';
  if (m >= 36) return 'old_36';
  if (m >= 12) return 'old_12';
  if (!doc.verified && (doc.confidence.submission !== 'high' || doc.confidence.revision !== 'high')) return 'review';
  return 'ok';
}

export function statusMeta(status){
  switch (status){
    case 'ok': return { cls: 'badge-ok', icon: '✓' };
    case 'missing_no': return { cls: 'badge-missing', icon: '×' };
    case 'old_36': return { cls: 'badge-old36', icon: '!' };
    case 'old_12': return { cls: 'badge-old12', icon: '!' };
    case 'manual': return { cls: 'badge-manual', icon: '✎' };
    default: return { cls: 'badge-review', icon: '?' };
  }
}
