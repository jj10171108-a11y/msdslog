// MSDS로그 — 화면·상태·이벤트. 모든 처리는 브라우저 안에서 끝난다.
import { t, setLang, getLang, applyI18n } from './i18n.js';
import * as DB from './db.js';
import { extractPages, renderPage, isPdfFile, PdfError } from './pdftext.js';
import {
  extractFields, formatSubmission, parseDate, computeStatus, docIssues, monthsBetween,
  statusMeta, DEFAULT_SUBMISSION_REGEX, compact,
} from './extract.js';
import { stampPdf, stampFileName, isEncryptedError, isAsciiText } from './stamp.js';
import { ledgerCsv, downloadBlob, downloadText, today } from './csv.js';
import { qrDataUrl, newQrId, qrLink, productUrl, buildSheets, DISCLAIMER, LEGAL_SHORT } from './qr.js';

const SAMPLES = [
  'sample-01-그린클린 세정제-번호있음.pdf',
  'sample-02-본드픽스 접착제-번호누락.pdf',
  'sample-03-코트실 코팅제-회전90.pdf',
];

const DEFAULT_SETTINGS = {
  lang: 'ko',
  workspaceName: '',
  siteIdPrefix: '',
  submissionRegex: DEFAULT_SUBMISSION_REGEX,
  qrBaseUrl: '',
};

const S = {
  docs: [],
  bytes: new Map(),
  settings: { ...DEFAULT_SETTINGS },
  route: 'home',
  productId: null,
  upload: [],          // {key,file,fileName,size,status,error,docId,progress}
  processing: false,
  selection: new Set(),
  filter: { q: '', status: 'all', sort: 'revision' },
  editing: null,
  stamp: { preset: 'tr', size: 9, mode: 'ledger', sameNo: '', skipDup: true, custom: null, results: null },
  stampPreview: { key: '', busy: false, url: '' },
  qr: { layout: 'a4' },
  print: { sheets: '', layout: 'a4' },
  errors: [],
};

// ── 유틸 ─────────────────────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s){
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function uid(){
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function fmtBytes(n){
  if (!n) return '—';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
function fmtDateKr(iso){
  if (!iso) return '미확인';
  return iso;
}
function docStatus(doc){ return computeStatus(doc); }
function statusLabel(doc){ return t('status.' + docStatus(doc)); }
function docById(id){ return S.docs.find(d => d.id === id); }

function showToast(msg, kind = ''){
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.innerHTML = `<span>${esc(msg)}</span><span class="x">✕</span>`;
  el.querySelector('.x').onclick = () => el.remove();
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 350); }, kind === 'err' ? 6000 : 3400);
}

function persist(doc){ doc.updatedAt = Date.now(); DB.putDoc(doc); }

// ── 라우팅 ───────────────────────────────────────────
function routeFromHash(){
  const h = location.hash.replace(/^#\/?/, '');
  if (!h) return { route: 'home' };
  const m = h.match(/^p\/([^?]+)/);
  if (m) return { route: 'product', productId: m[1] };
  if (['upload', 'ledger', 'stamp', 'qr'].includes(h)) return { route: h };
  return { route: 'home' };
}

export function navigate(route, opts = {}){
  const hash = route === 'home' ? '#/' : `#/${route}`;
  if (location.hash === hash) { S.route = route; render(); }
  else location.hash = hash;
  if (route === 'stamp'){ S.stamp.results = null; if (opts.ids) S.selection = new Set(opts.ids); render(); }
}

function applyRoute(){
  const r = routeFromHash();
  S.route = r.route;
  S.productId = r.productId || null;
  render();
}

// ── 렌더 ─────────────────────────────────────────────
function render(){
  const views = { home: '#view-home', upload: '#view-upload', ledger: '#view-ledger', stamp: '#view-stamp', qr: '#view-qr', product: '#view-product' };
  for (const [k, sel] of Object.entries(views)){
    const el = $(sel);
    if (!el) continue;
    if (k === S.route){ el.hidden = false; } else { el.hidden = true; }
  }
  $$('.steps a').forEach(a => a.classList.toggle('active', a.dataset.nav === S.route));
  document.body.dataset.route = S.route;

  if (S.route === 'home') renderHome();
  else if (S.route === 'upload') renderUpload();
  else if (S.route === 'ledger') renderLedger();
  else if (S.route === 'stamp') renderStamp();
  else if (S.route === 'qr') renderQr();
  else if (S.route === 'product') renderProduct();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

// ── 홈 ────────────────────────────────────────────────
function renderHome(){
  const view = $('#view-home');
  view.innerHTML = `
    <div class="wrap">
      <section class="hero">
        <div class="hero-grid">
          <div>
            <span class="eyebrow">${esc(t('home.eyebrow'))}</span>
            <h1>${esc(t('home.h1a'))}<br/><em>${esc(t('home.h1b'))}</em></h1>
            <p class="hero-lede">${t('home.lede')}</p>
            <div style="margin-top:22px">
              <div class="dropzone" id="homeDrop" tabindex="0" role="button" aria-label="${esc(t('home.dz1'))}">
                <div class="dz-icon">
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </div>
                <h3>${esc(t('home.dz1'))}</h3>
                <p>${esc(t('home.dz2'))}</p>
                <div class="dz-formats">${esc(t('home.dz3'))}</div>
              </div>
              <div class="privacy-note">
                <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 2a4 4 0 0 0-4 4v2H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-1V6a4 4 0 0 0-4-4Zm-2 6V6a2 2 0 1 1 4 0v2H8Z" fill="currentColor"/></svg>
                <div><b>${esc(t('privacy.title'))}</b><span>${esc(t('privacy.body'))}</span></div>
              </div>
              <div class="hero-foot">
                <button class="btn btn-secondary btn-sm" id="sampleBtn">${esc(t('home.samples'))}</button>
                <span class="muted small">${esc(t('legal.short'))}</span>
              </div>
            </div>
          </div>
          <div class="hero-visual" aria-hidden="true">
            <div class="mini-ledger">
              <div class="mini-ledger-head"><span class="dots"><i></i><i></i><i></i></span><span>${esc(S.settings.workspaceName || 'MSDS 대장')} · 2026-11-27</span></div>
              <div class="mini-row h"><span>제품명</span><span>제출번호</span><span>상태</span></div>
              <div class="mini-row"><span class="nm">그린클린 세정제 G-100</span><span class="mono">AA12345-123…</span><span><span class="mini-pill p-green">✓ ① 형식 통과</span></span></div>
              <div class="mini-row"><span class="nm">본드픽스 접착제 B-20</span><span class="mono">—</span><span><span class="mini-pill p-red">× 번호 없음</span></span></div>
              <div class="mini-row"><span class="nm">코트실 코팅제 C-7</span><span class="mono">—</span><span><span class="mini-pill p-red">× 번호 없음</span></span></div>
              <div class="mini-row"><span class="nm">우드락 접착제 W-3</span><span class="mono">AB00001-000…</span><span><span class="mini-pill p-amber">! 12개월+</span></span></div>
            </div>
          </div>
        </div>
        <div class="hero-facts">
          <div class="fact"><b>${esc(t('home.fact1'))}</b><span>${esc(t('home.fact1b'))} ${esc(t('home.fact1c'))}</span></div>
          <div class="fact"><b>${esc(t('home.fact2'))}</b><span>${esc(t('home.fact2b'))} ${esc(t('home.fact2c'))}</span></div>
          <div class="fact"><b>${esc(t('home.fact3'))}</b><span>${esc(t('home.fact3b'))} ${esc(t('home.fact3c'))}</span></div>
        </div>
      </section>

      <section class="home-section">
        <div class="wrap" style="padding:0">
          <h2>${esc(t('home.how'))}</h2>
          <p>${esc(t('home.howb'))}</p>
          <div class="feature-grid">
            ${[
              ['f1', 'M4 7h16v10H4z'], ['f2', 'M4 6h16M4 12h10M4 18h13'], ['f3', 'M3 5h18v14H3zM3 10h18'],
              ['f4', 'M7 3h7l4 4v14H7zM7 12h10'],
              ['f5', 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
              ['f6', 'M12 5c5 0 8 4 8 7s-3 7-8 7-8-4-8-7 3-7 8-7Zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
            ].map(([k, d]) => `
              <article class="feature">
                <div class="fi"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></div>
                <h3>${esc(t('home.' + k + 't'))}</h3>
                <p>${esc(t('home.' + k + 'b'))}</p>
              </article>`).join('')}
          </div>
          <div class="legal-strip">
            <span class="tag">경계</span>
            <p class="small muted">${esc(t('legal.full'))}</p>
          </div>
        </div>
      </section>
    </div>`;

  const dz = $('#homeDrop', view);
  bindDropzone(dz);
  $('#sampleBtn', view).onclick = loadSamples;
}

// ── 드롭존 ────────────────────────────────────────────
let fileInput = null;
function getFileInput(){
  if (!fileInput){
    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.accept = '.pdf,application/pdf';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', () => {
      const files = [...(fileInput.files || [])];
      fileInput.value = '';
      if (S.reloadFor){ const targets = S.reloadFor; S.reloadFor = null; attachBytes(targets, files); return; }
      if (files.length) addFiles(files);
    });
    document.body.appendChild(fileInput);
  }
  return fileInput;
}

function bindDropzone(el){
  if (!el) return;
  el.addEventListener('click', () => getFileInput().click());
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); getFileInput().click(); } });
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drag'); });
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', e => {
    e.preventDefault(); el.classList.remove('drag');
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) addFiles(files);
  });
}

// ── 업로드·추출 ────────────────────────────────────────
async function addFiles(files){
  const MAX_FILES = 100;
  const MAX_SIZE = 30 * 1024 * 1024;
  const notPdf = [], tooBig = [], tooMany = [];
  for (const f of files){
    if (!isPdfFile(f)){ notPdf.push(f.name); continue; }
    if (f.size > MAX_SIZE){ tooBig.push(f.name); continue; }
    if (S.upload.length >= MAX_FILES){ tooMany.push(f.name); continue; }
    S.upload.push({ key: uid(), file: f, fileName: f.name, size: f.size, status: 'queued', error: null, docId: null });
  }
  const msgs = [];
  if (notPdf.length) msgs.push(`PDF 아님 ${notPdf.length}개`);
  if (tooBig.length) msgs.push(`30MB 초과 ${tooBig.length}개`);
  if (tooMany.length) msgs.push(`한 번에 ${MAX_FILES}개까지`);
  if (msgs.length) showToast(`제외: ${msgs.join(' · ')} (${[...notPdf, ...tooBig, ...tooMany].slice(0, 2).join(', ')})`, 'err');
  if (S.route !== 'upload' && S.upload.some(u => u.status === 'queued')) navigate('upload');
  else renderUpload();
  processQueue();
}

async function attachBytes(targets, files){
  let n = 0;
  for (const f of files){
    const target = targets.find(d => d.fileName === f.name);
    if (!target) continue;
    const buf = new Uint8Array(await f.arrayBuffer());
    if (!buf.length) continue;
    S.bytes.set(target.id, buf);
    n++;
  }
  if (n) showToast(`${n}개 파일을 다시 연결했습니다`, 'ok');
  renderStamp();
}

async function processQueue(){
  if (S.processing) return;
  S.processing = true;
  const take = () => S.upload.find(u => u.status === 'queued');
  const worker = async () => {
    while (true){
      const item = take();
      if (!item) break;
      item.status = 'reading';
      renderUpload();
      await processOne(item);
      renderUpload();
    }
  };
  await Promise.all([worker(), worker()]);
  S.processing = false;
  renderUpload();
  const done = S.upload.filter(u => u.status === 'done').length;
  const failed = S.upload.filter(u => u.status === 'error').length;
  if (!done && !failed) return;
  if (!done){
    showToast(`업로드한 파일을 추출하지 못했습니다 (${failed}건)`, 'err');
    return;
  }
  // 100% 완료 → 사용자가 멈춰 서지 않도록 잠시 뒤 대장 탭으로 자동 이동.
  // 실패·제외된 파일이 있을 때만 토스트로 알린다.
  if (failed) showToast(`추출 완료 ${done}건 · 실패 ${failed}건`, 'err');
  setTimeout(() => {
    if (S.route !== 'upload' || S.processing) return;
    if (S.upload.some(u => u.status === 'queued' || u.status === 'reading')) return;
    navigate('ledger');
  }, 400);
}

async function processOne(item){
  try {
    const buf = new Uint8Array(await item.file.arrayBuffer());
    const head = new TextDecoder('latin1').decode(buf.slice(0, 5));
    if (head !== '%PDF-') throw new PdfError('invalid', 'not a pdf');
    const res = await extractPages(buf);
    const fields = extractFields(res.pages, item.file.name, S.settings);
    const doc = {
      id: uid(),
      fileName: item.file.name,
      pageCount: res.pageCount,
      rotation: (res.pages[0] && res.pages[0].rotation) || 0,
      sizeBytes: item.file.size,
      productName: fields.productName,
      companyName: fields.companyName,
      revisionDate: fields.revisionDate,
      submissionNo: fields.submissionNo,
      submissionNoPage: fields.submissionNoPage,
      submissionNoYRatio: fields.submissionNoYRatio,
      submissionNoPosition: fields.submissionNoPosition,
      submissionNoOrigin: fields.submissionNo ? 'pdf' : '',
      confidentialityNo: fields.confidentialityNo,
      casList: fields.casList,
      confidence: fields.confidence,
      sources: fields.sources,
      hasText: fields.hasText,
      status: fields.hasText ? undefined : 'manual',
      verified: false,
      verifiedAt: null,
      stampedAt: null,
      qrId: newQrId(),
      notes: '',
      error: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    S.docs.unshift(doc);
    S.bytes.set(doc.id, buf);
    await DB.putDoc(doc);
    item.docId = doc.id;
    item.status = 'done';
  } catch (e){
    item.status = 'error';
    item.error = (e && e.kind) || 'unknown';
    if (item.error === 'invalid' || item.error === 'unknown'){
      // 다운로드 실패 사유는 남긴다 (조용히 사라지지 않게)
      console.warn('PDF 처리 실패', item.fileName, e && e.message);
    }
  }
}

async function loadSamples(){
  showToast('샘플 PDF 3개를 불러오는 중…');
  const files = [];
  for (const name of SAMPLES){
    try {
      const res = await fetch('test-samples/' + encodeURIComponent(name));
      if (!res.ok) throw new Error(res.status + '');
      const blob = await res.blob();
      files.push(new File([blob], name, { type: 'application/pdf' }));
    } catch(e){
      showToast(`샘플을 불러오지 못했습니다: ${name}`, 'err');
    }
  }
  if (files.length) addFiles(files);
}

function errorText(kind){
  if (kind === 'encrypted') return t('upload.encrypted');
  if (kind === 'invalid') return t('upload.notpdf');
  return t('upload.failed') + ' — ' + (kind || '');
}

function renderUpload(){
  const view = $('#view-upload');
  if (!view || S.route !== 'upload') return;
  const total = S.upload.length;
  const done = S.upload.filter(u => u.status === 'done').length;
  const failed = S.upload.filter(u => u.status === 'error').length;
  const reading = S.upload.filter(u => u.status === 'reading' || u.status === 'queued').length;
  const pct = total ? Math.round((done + failed) / total * 100) : 0;

  const rows = S.upload.map(item => {
    const doc = item.docId ? docById(item.docId) : null;
    if (item.status === 'error'){
      return `<div class="fileitem" data-key="${item.key}">
        <span title="${esc(t('upload.failed'))}">⛔</span>
        <div><div class="fi-name">${esc(item.fileName)}</div><div class="fi-sub">${esc(fmtBytes(item.size))}</div></div>
        <div class="muted small" style="grid-column:span 3">${esc(errorText(item.error))}</div>
        <div></div>
      </div>`;
    }
    if (!doc){
      return `<div class="fileitem" data-key="${item.key}">
        <span>${item.status === 'reading' ? '<span class="spinner"></span>' : '·'}</span>
        <div><div class="fi-name">${esc(item.fileName)}</div><div class="fi-sub">${esc(fmtBytes(item.size))}</div></div>
        <div class="muted small" style="grid-column:span 3">${item.status === 'reading' ? esc(t('upload.progress')) + '…' : '대기'}</div>
        <div></div>
      </div>`;
    }
    const st = docStatus(doc);
    const meta = statusMeta(st);
    const confLow = doc.confidence && (doc.confidence.product === 'low' || doc.confidence.revision === 'low'
      || doc.confidence.submission === 'low' || doc.confidence.submission === 'medium');
    return `<div class="fileitem" data-key="${item.key}">
      <span>${doc.hasText ? (st === 'missing_no' ? '⚠️' : '✅') : '⛔'}</span>
      <div>
        <div class="fi-name">${esc(doc.fileName)}</div>
        <div class="fi-sub">${doc.pageCount}쪽 · ${esc(fmtBytes(doc.sizeBytes))}${doc.hasText ? '' : ' · ' + esc(t('upload.notext'))}</div>
      </div>
      <div>${esc(doc.productName || '—')}<span class="cell-sub">${esc(doc.companyName || '')}</span></div>
      <div class="mono">${doc.submissionNo ? esc(doc.submissionNo) : '<span class="muted">—</span>'}</div>
      <div><span class="badge ${meta.cls}">${meta.icon} ${esc(t('status.' + st))}</span>${confLow ? '<span class="cell-sub">신뢰도 낮음</span>' : ''}</div>
      <div style="text-align:right"><button class="btn btn-ghost btn-sm" data-source="${doc.id}">${esc(t('upload.view'))}</button></div>
    </div>`;
  }).join('');

  view.innerHTML = `
    <div class="wrap">
      <div class="page-head">
        <div>
          <h1>${esc(t('upload.title'))}</h1>
          <p class="sub">${esc(t('upload.sub'))}</p>
        </div>
        <div class="btn-row">
          <button class="btn btn-secondary btn-sm" id="addMore">+ ${esc(t('upload.add'))}</button>
          <button class="btn btn-primary" id="goLedger" ${S.docs.length ? '' : 'disabled'}>${esc(t('upload.toLedger'))} →</button>
        </div>
      </div>

      <div class="card" style="overflow:hidden">
        <div class="progress-line">
          <b class="small">${total ? `${total}개 파일` : '0'}</b>
          ${reading ? `<span class="muted small">· ${esc(t('upload.progress'))} ${total - reading}/${total}</span>` : ''}
          ${failed ? `<span class="small" style="color:var(--red)">· ${esc(t('upload.failed'))} ${failed}</span>` : ''}
          <div class="bar"><i style="width:${pct}%"></i></div>
          <span class="muted small num">${pct}%</span>
        </div>
        ${total ? `<div class="filelist">${rows}</div>` : `
          <div class="empty">
            <h3>${esc(t('upload.empty'))}</h3>
            <p>${esc(t('upload.emptyb'))}</p>
            <div style="margin:18px auto 0; max-width:520px">
              <div class="dropzone" id="uploadDrop" tabindex="0" role="button">
                <h3>${esc(t('home.dz1'))}</h3>
                <p>${esc(t('home.dz2'))}</p>
              </div>
            </div>
            <div style="margin-top:14px"><button class="btn btn-secondary btn-sm" id="sampleBtn2">${esc(t('home.samples'))}</button></div>
          </div>`}
      </div>
      <div class="tips">
        <div class="tip"><b>${esc(t('tip1t'))}</b><span>${esc(t('tip1b'))}</span></div>
        <div class="tip"><b>${esc(t('tip2t'))}</b><span>${esc(t('tip2b'))}</span></div>
        <div class="tip"><b>${esc(t('tip3t'))}</b><span>${esc(t('tip3b'))}</span></div>
      </div>
    </div>`;

  bindDropzone($('#uploadDrop', view));
  const addBtn = $('#addMore', view); if (addBtn) addBtn.onclick = () => getFileInput().click();
  const go = $('#goLedger', view); if (go) go.onclick = () => navigate('ledger');
  const sb2 = $('#sampleBtn2', view); if (sb2) sb2.onclick = loadSamples;
  $$('[data-source]', view).forEach(b => b.onclick = () => openSource(b.dataset.source, 'product'));
}

// ── 대장 ──────────────────────────────────────────────
function filteredDocs(){
  const q = S.filter.q.trim().toLowerCase();
  let list = S.docs.filter(d => {
    if (q){
      const hay = [d.productName, d.companyName, d.submissionNo, d.fileName].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (S.filter.status !== 'all' && docStatus(d) !== S.filter.status) return false;
    return true;
  });
  if (S.filter.sort === 'revision'){
    list = list.slice().sort((a, b) => (b.revisionDate || '').localeCompare(a.revisionDate || ''));
  } else if (S.filter.sort === 'name'){
    list = list.slice().sort((a, b) => (a.productName || '').localeCompare(b.productName || '', 'ko'));
  } else if (S.filter.sort === 'status'){
    const rank = { missing_no: 0, old_36: 1, old_12: 2, review: 3, manual: 4, ok: 5 };
    list = list.slice().sort((a, b) => rank[docStatus(a)] - rank[docStatus(b)]);
  }
  return list;
}

function renderLedger(){
  const view = $('#view-ledger');
  const now = new Date();
  const counts = { total: S.docs.length, missing: 0, old36: 0, ok: 0, review: 0 };
  for (const d of S.docs){
    if (!d.submissionNo) counts.missing++;
    const m = monthsBetween(d.revisionDate, now);
    if (m !== null && m >= 36) counts.old36++;
    if (d.verified) counts.ok++;
    if (!d.verified && !d.submissionNo) counts.review++;
  }
  const rows = filteredDocs();
  const canStamp = S.docs.some(d => d.submissionNo);
  view.innerHTML = `
    <div class="wrap">
      <div class="page-head">
        <div>
          <h1>${esc(S.settings.workspaceName || t('ledger.title'))}</h1>
          <p class="sub">${esc(t('ledger.sub'))}</p>
        </div>
        <div class="btn-row">
          <button class="btn btn-secondary btn-sm" id="csvBtn" ${S.docs.length ? '' : 'disabled'}>${esc(t('ledger.csv'))}</button>
          <button class="btn btn-primary btn-sm" id="toStamp" ${canStamp ? '' : 'disabled'}>${esc(t('nav.stamp'))} →</button>
        </div>
      </div>

      <div class="s3-title">${esc(t('ledger.stepsTitle'))}</div>
      <div class="steps3">
        <div class="s3"><b>${esc(t('ledger.step1'))}</b><span>${esc(t('ledger.step1d'))}</span></div>
        <div class="s3"><b>${esc(t('ledger.step2'))}</b><span>${esc(t('ledger.step2d'))}</span></div>
        <div class="s3"><b>${esc(t('ledger.step3'))}</b><span>${esc(t('ledger.step3d'))}</span></div>
      </div>

      <div class="statgrid">
        <div class="stat"><div class="lab">${esc(t('ledger.total'))}</div><div class="val">${counts.total}<small>${esc(t('unit.products'))}</small></div></div>
        <div class="stat red"><div class="lab">● ${esc(t('ledger.missing'))}</div><div class="val">${counts.missing}<small>${esc(t('unit.cases'))}</small></div></div>
        <div class="stat red"><div class="lab" title="${esc(t('ledger.oldNote'))}">● ${esc(t('ledger.old'))}</div><div class="val">${counts.old36}<small>${esc(t('unit.cases'))}</small></div></div>
        <div class="stat green"><div class="lab">✓ ${esc(t('ledger.ok'))}</div><div class="val">${counts.ok}<small>${esc(t('unit.cases'))}</small></div></div>
      </div>

      ${S.selection.size ? `
      <div class="bulkbar" style="margin-bottom:12px">
        <span>${S.selection.size}${esc(t('ledger.selected'))}</span>
        <span style="flex:1"></span>
        <button class="btn" data-bulk="stamp">${esc(t('ledger.stampSel'))}</button>
        <button class="btn" data-bulk="qr">${esc(t('ledger.qrSel'))}</button>
        <button class="btn" data-bulk="delete">${esc(t('ledger.delete'))}</button>
        <button class="btn" data-bulk="clear">✕</button>
      </div>` : ''}

      <div class="card">
        <div class="toolbar">
          <div class="search">
            <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m14 14 4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            <input id="qInput" type="search" placeholder="${esc(t('ledger.search'))}" value="${esc(S.filter.q)}" />
          </div>
          <select class="ctl" id="statusFilter">
            <option value="all">${esc(t('ledger.filter'))}</option>
            ${['missing_no', 'old_36', 'old_12', 'review', 'ok', 'manual'].map(s => `<option value="${s}" ${S.filter.status === s ? 'selected' : ''}>${esc(t('status.' + s))}</option>`).join('')}
          </select>
          <select class="ctl" id="sortSel">
            <option value="revision" ${S.filter.sort === 'revision' ? 'selected' : ''}>${esc(t('ledger.sort'))}</option>
            <option value="status" ${S.filter.sort === 'status' ? 'selected' : ''}>상태 순</option>
            <option value="name" ${S.filter.sort === 'name' ? 'selected' : ''}>제품명 순</option>
          </select>
          <span style="flex:1"></span>
          <span class="muted small">${rows.length} / ${S.docs.length}</span>
        </div>
        ${S.docs.length ? `
        <div class="table-wrap">
          <table class="ledger">
            <colgroup><col style="width:34px"/><col style="width:24%"/><col style="width:18%"/><col style="width:184px"/><col style="width:100px"/><col style="width:156px"/><col style="width:100px"/><col style="width:58px"/></colgroup>
            <thead><tr>
              <th><input type="checkbox" class="checkbox" id="checkAll" ${rows.length && rows.every(d => S.selection.has(d.id)) ? 'checked' : ''} /></th>
              <th>${esc(t('ledger.product'))}</th>
              <th>${esc(t('ledger.company'))}</th>
              <th>${esc(t('ledger.no'))}</th>
              <th>${esc(t('ledger.revision'))}</th>
              <th>${esc(t('ledger.status'))}</th>
              <th title="${esc(t('ledger.step2d'))}">${esc(t('ledger.check'))}</th>
              <th>${esc(t('ledger.source'))}</th>
            </tr></thead>
            <tbody>${rows.map(d => ledgerRow(d, now)).join('')}</tbody>
          </table>
        </div>` : `
        <div class="empty">
          <h3>${esc(t('ledger.emptyT'))}</h3>
          <p>${esc(t('ledger.emptyB'))}</p>
          <div style="margin-top:14px"><button class="btn btn-primary btn-sm" id="goUpload">${esc(t('nav.upload'))} →</button></div>
        </div>`}
        <div class="tfoot">
          <span>${esc(t('legal.short'))}</span>
          <span class="num">${rows.reduce((a, d) => a + (d.pageCount || 0), 0)}쪽 · ${esc(fmtBytes(rows.reduce((a, d) => a + (d.sizeBytes || 0), 0)))}</span>
        </div>
      </div>
      ${S.docs.length ? `
      <div class="next-grid">
        <button class="next-card" data-go="stamp">
          <span class="nc-k">${esc(t('next.stamp'))}</span>
          <b>${counts.missing ? counts.missing + '<span class="u">' + esc(t('unit.cases')) + '</span>' : '—'}</b>
          <span class="nc-d">${esc(t('next.stampD'))}</span>
        </button>
        <button class="next-card" data-go="qr">
          <span class="nc-k">${esc(t('next.qr'))}</span>
          <b>${counts.total}<span class="u">${esc(t('unit.sheets'))}</span></b>
          <span class="nc-d">${esc(t('next.qrD'))}</span>
        </button>
        <button class="next-card" data-go="csv">
          <span class="nc-k">${esc(t('next.csv'))}</span>
          <b>CSV</b>
          <span class="nc-d">${esc(t('next.csvD'))}</span>
        </button>
      </div>` : ''}
    </div>`;

  // 이벤트
  const q = $('#qInput', view);
  q.oninput = () => { S.filter.q = q.value; renderLedger(); const el = $('#qInput'); if (el){ el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
  $('#statusFilter', view).onchange = e => { S.filter.status = e.target.value; renderLedger(); };
  $('#sortSel', view).onchange = e => { S.filter.sort = e.target.value; renderLedger(); };
  $('#csvBtn', view).onclick = exportCsv;
  $('#toStamp', view).onclick = () => navigate('stamp');
  const gu = $('#goUpload', view); if (gu) gu.onclick = () => navigate('upload');

  const all = $('#checkAll', view);
  if (all) all.onchange = () => {
    if (all.checked) rows.forEach(d => S.selection.add(d.id));
    else rows.forEach(d => S.selection.delete(d.id));
    renderLedger();
  };

  $$('tbody tr', view).forEach(tr => {
    const id = tr.dataset.id;
    const cb = $('input.rowcheck', tr);
    if (cb) cb.onchange = () => { cb.checked ? S.selection.add(id) : S.selection.delete(id); renderLedger(); };
    $$('.cell-edit', tr).forEach(cell => {
      cell.onclick = () => startEdit(id, cell.dataset.field);
    });
    const verify = $('[data-verify]', tr);
    if (verify) verify.onclick = () => {
      const d = docById(id);
      d.verified = !d.verified;
      d.verifiedAt = d.verified ? Date.now() : null;
      persist(d); renderLedger();
    };
    const srcVerify = $('[data-srcverify]', tr);
    if (srcVerify) srcVerify.onclick = () => {
      const d = docById(id);
      d.sourceVerified = !d.sourceVerified;
      d.sourceVerifiedAt = d.sourceVerified ? Date.now() : null;
      persist(d); renderLedger();
    };
    const src = $('[data-source]', tr);
    if (src) src.onclick = () => openSource(id, src.dataset.source);
  });

  $$('[data-go]', view).forEach(b => b.onclick = () => {
    if (b.dataset.go === 'csv') return exportCsv();
    navigate(b.dataset.go);
  });
  $$('[data-bulk]', view).forEach(b => b.onclick = async () => {
    const act = b.dataset.bulk;
    if (act === 'clear'){ S.selection.clear(); renderLedger(); return; }
    if (act === 'delete'){
      if (!confirm(t('common.confirmDelete'))) return;
      for (const id of [...S.selection]){ await DB.removeDoc(id); S.bytes.delete(id); S.docs = S.docs.filter(d => d.id !== id); }
      S.selection.clear(); renderLedger(); showToast('삭제했습니다');
      return;
    }
    if (act === 'stamp') navigate('stamp', { ids: [...S.selection] });
    if (act === 'qr') navigate('qr', { ids: [...S.selection] });
  });

  if (S.editing) focusEditing();
}

function ledgerRow(d, now){
  const st = docStatus(d);
  const meta = statusMeta(st);
  const issues = docIssues(d, now);
  const issueTip = issues.map(i => t('issue.' + i.type)).join(' · ') + (st === 'old_36' ? ' — ' + t('issue.old36note') : '');
  const secondary = issues.filter(i => {
    if (st === 'missing_no' && i.type === 'missing') return false;
    if (st === 'old_36' && i.type === 'old36') return false;
    if (st === 'old_12' && i.type === 'old12') return false;
    return true;
  });
  const invalidNo = d.submissionNo && !formatSubmission(d.submissionNo);
  const missingBytes = !S.bytes.has(d.id);
  const lowConf = f => d.confidence && d.confidence[f] === 'low';
  const cell = (field, text, extra = '') => {
    if (S.editing && S.editing.id === d.id && S.editing.field === field){
      return `<input class="cell-input" data-commit="${field}" value="${esc(text)}" />`;
    }
    return `<span class="cell-edit ${extra}" data-field="${field}" title="${esc(text)}">${esc(text || '—')}</span>`;
  };
  return `<tr data-id="${d.id}" class="${S.selection.has(d.id) ? 'sel' : ''}">
    <td><input type="checkbox" class="checkbox rowcheck" ${S.selection.has(d.id) ? 'checked' : ''} /></td>
    <td>
      ${cell('productName', d.productName, 'trunc' + (lowConf('product') ? ' low' : ''))}
      ${!d.hasText ? `<span class="cell-sub">${esc(t('upload.notext'))}</span>` : missingBytes ? `<span class="cell-sub">${esc(t('pdf.notStored'))}</span>` : ''}
    </td>
    <td>${cell('companyName', d.companyName, 'trunc')}</td>
    <td>${cell('submissionNo', d.submissionNo, 'mono nonwrap')}
      ${invalidNo ? `<span class="cell-sub" style="color:var(--amber)">① 형식 불일치</span>` : d.submissionNo ? `<span class="cell-sub" style="color:#067647">① 형식 통과</span>` : ''}
      ${d.submissionNo && d.submissionNoPosition === 'body' ? `<span class="cell-sub">본문 중간</span>` : ''}
    </td>
    <td>${cell('revisionDate', d.revisionDate, 'nonwrap')}</td>
    <td>
      <span class="badge ${meta.cls}" title="${esc(issueTip)}">${meta.icon} ${esc(t('status.' + st))}</span>
      ${secondary.length ? `<span class="cell-sub issue-line" title="${esc(issueTip)}"><i class="issue-dot ${secondary.some(i => i.severity === 'red') ? '' : 'amber'}"></i>${esc(t('issue.' + secondary[0].type))}${secondary.length > 1 ? ' +' + (secondary.length - 1) : ''}</span>` : ''}
    </td>
    <td class="chk2">
      <button class="tog ${d.verified ? 'on' : ''}" data-verify title="${esc(d.verified ? t('ledger.kmsOn') + (d.verifiedAt ? ' · ' + new Date(d.verifiedAt).toISOString().slice(0, 10) : '') : t('ledger.kmsTip'))}">${esc(t('ledger.kms'))}</button>
      <button class="tog ${d.sourceVerified ? 'on' : ''}" data-srcverify title="${esc(d.sourceVerified ? t('ledger.srcOn') + (d.sourceVerifiedAt ? ' · ' + new Date(d.sourceVerifiedAt).toISOString().slice(0, 10) : '') : t('ledger.srcTip'))}">${esc(t('ledger.src'))}</button>
    </td>
    <td><button class="btn btn-ghost btn-sm" data-source="${d.sources && d.sources.product ? 'product' : (d.sources && d.sources.submission ? 'submission' : '')}" ${(d.sources && Object.keys(d.sources).length) ? '' : 'disabled'}>${esc(t('ledger.source'))}</button></td>
  </tr>`;
}

function startEdit(id, field){
  S.editing = { id, field };
  renderLedger();
}

function focusEditing(){
  const view = $('#view-ledger');
  const input = $('input.cell-input', view);
  if (!input) return;
  input.focus();
  input.select();
  const commit = () => {
    const editing = S.editing;
    if (!editing) return;
    const val = input.value;
    S.editing = null;
    applyEdit(editing.id, editing.field, val);
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter'){ e.preventDefault(); commit(); }
    else if (e.key === 'Escape'){ S.editing = null; renderLedger(); }
  });
  input.addEventListener('blur', () => { if (S.editing) commit(); });
}

function applyEdit(id, field, value){
  const d = docById(id);
  if (!d){ renderLedger(); return; }
  const v = String(value || '').trim();
  if (field === 'submissionNo'){
    d.submissionNoOrigin = 'manual';
    if (!v){ d.submissionNo = ''; d.confidence.submission = 'none'; d.submissionNoPosition = ''; }
    else {
      const f = formatSubmission(v);
      if (f){ d.submissionNo = f; d.confidence.submission = d.submissionNoPosition === 'top' ? 'high' : 'medium'; }
      else { d.submissionNo = v; d.confidence.submission = 'low'; }
    }
  } else if (field === 'revisionDate'){
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : parseDate(v);
    d.revisionDate = iso || v;
    d.confidence.revision = iso ? 'high' : 'low';
  } else {
    d[field] = v;
    if (field === 'productName') d.confidence.product = 'high';
    if (field === 'companyName') d.confidence.company = 'high';
  }
  persist(d);
  renderLedger();
}

function exportCsv(){
  if (!S.docs.length) return;
  const csv = ledgerCsv(S.docs, d => statusLabel(d), new Date());
  downloadText(csv, `MSDS대장_${today()}.csv`);
  showToast('CSV를 내려받았습니다 (UTF-8 BOM)', 'ok');
}

// ── 원문 드로어 ────────────────────────────────────────
function openSource(docId, field){
  const d = docById(docId);
  if (!d) return;
  const src = d.sources && d.sources[field];
  $('#sourceDrawer').hidden = false;
  $('#sourceSub').textContent = `${d.fileName}${src ? ` · ${src.page}쪽` : ''}`;
  const body = $('#sourceDrawer .drawer-body');
  const meta = $('#sourceMeta');
  meta.innerHTML = src ? `
    <div class="card" style="padding:14px; margin-top:14px">
      <div class="small muted" style="margin-bottom:6px">추출 문장</div>
      <p style="font-size:13.5px; line-height:1.6">${esc(src.text)}</p>
      <div class="small muted" style="margin-top:10px">${esc(t('source.notice'))}</div>
    </div>` : `<p class="muted small" style="margin-top:14px">원문 위치가 기록되지 않은 항목입니다.</p>`;

  const canvas = $('#sourceCanvas');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const bytes = S.bytes.get(d.id);
  if (!bytes){
    meta.insertAdjacentHTML('afterbegin', `<p class="small" style="color:var(--amber); margin-top:12px">${esc(t('source.noBytes'))}</p>`);
    return;
  }
  if (!src){ return; }
  renderPage(bytes, src.page, canvas, 900).then(() => {
    const r = src.rect;
    if (!r) return;
    const wrap = canvas.parentElement;
    let hl = wrap.querySelector('.hl');
    if (!hl){ hl = document.createElement('div'); hl.className = 'hl'; wrap.appendChild(hl); }
    wrap.style.position = 'relative';
    wrap.style.display = 'inline-block';
    Object.assign(hl.style, {
      position: 'absolute',
      left: `${(r.x0 / r.pageW) * 100}%`,
      top: `${(r.top / r.pageH) * 100}%`,
      width: `${Math.max(2, ((r.x1 - r.x0) / r.pageW) * 100)}%`,
      height: `${Math.max(1.2, ((r.bottom - r.top) / r.pageH) * 100)}%`,
      background: 'rgba(255, 214, 0, .35)',
      outline: '1.5px solid #F79009',
      borderRadius: '2px',
      pointerEvents: 'none',
    });
  }).catch(e => {
    console.warn('원문 렌더 실패', e);
    meta.insertAdjacentHTML('afterbegin', `<p class="small" style="color:var(--amber); margin-top:12px">페이지를 그리지 못했습니다. 문장만 표시합니다.</p>`);
  });
}

// ── 각인 ──────────────────────────────────────────────
function stampTargets(){
  const ids = S.selection.size ? [...S.selection] : S.docs.map(d => d.id);
  return ids.map(docById).filter(Boolean);
}

function sameNumber(){
  const raw = S.stamp.sameNo || '';
  const f = formatSubmission(raw);
  return f || (compact(raw).toUpperCase());
}

function numberFor(doc){
  return S.stamp.mode === 'same' ? sameNumber() : (doc.submissionNo || '');
}

function isDuplicate(doc){
  return !!(doc.submissionNo && doc.submissionNoOrigin === 'pdf');
}
function isValidNo(no){ return !!formatSubmission(no); }

function renderStamp(){
  clearTimeout(previewTimer); previewTimer = null;   // 예약된 다시 그리기가 새 캔버스를 덮지 않게
  const view = $('#view-stamp');
  const targets = stampTargets();
  const withBytes = targets.filter(d => S.bytes.has(d.id));
  const willStamp = d => S.bytes.has(d.id) && numberFor(d) && isValidNo(numberFor(d)) && !(S.stamp.skipDup && isDuplicate(d));
  const previewDoc = withBytes.find(willStamp) || withBytes.find(d => !(S.stamp.skipDup && isDuplicate(d))) || withBytes[0] || null;
  const dupCount = targets.filter(isDuplicate).length;
  const previewNo = previewDoc ? numberFor(previewDoc) : '';

  const targetList = targets.map(d => {
    const no = numberFor(d);
    const dup = isDuplicate(d);
    const noBytes = !S.bytes.has(d.id);
    const skipped = (S.stamp.skipDup && dup) || !no || noBytes;
    return `<div class="fileitem" style="grid-template-columns:16px 1fr auto; padding:9px 0; border-top:1px solid #F2F4F7">
      <span class="small ${skipped ? 'muted' : ''}">${skipped ? '·' : '·'}</span>
      <div>
        <div class="fi-name">${esc(d.productName || d.fileName)}</div>
        <div class="fi-sub mono">${no ? esc(no) : '<span style="color:var(--red)">번호 없음</span>'}${no && !isValidNo(no) ? ' · <span style="color:var(--amber)">형식 불일치</span>' : ''}${dup ? ' · 이미 번호 있음' : ''}${noBytes ? ' · PDF 미보관' : ''}</div>
      </div>
      <span class="small ${skipped ? 'muted' : ''}">${skipped ? (noBytes ? '다시 올림 필요' : dup && S.stamp.skipDup ? '건너뜀' : '제외') : '각인'}</span>
    </div>`;
  }).join('');

  const hasAny = targets.length > 0;
  view.innerHTML = `
    <div class="wrap">
      <div class="page-head">
        <div>
          <h1>${esc(t('stamp.title'))}</h1>
          <p class="sub">${esc(t('stamp.sub'))}</p>
        </div>
        <div class="btn-row">
          <span class="badge badge-review">${esc(t('stamp.target'))} ${targets.length}</span>
          ${S.selection.size ? `<button class="btn btn-ghost btn-sm" id="clearSel">선택 해제</button>` : ''}
        </div>
      </div>

      <div class="tips" style="margin:0 0 14px; grid-template-columns:repeat(2,1fr)">
        <div class="tip"><b>${esc(t('stamp.precheckT'))}</b><span>${esc(t('stamp.precheckB'))}</span></div>
        <div class="tip"><b>${esc(t('tip3t'))}</b><span>${esc(t('tip3b'))}</span></div>
      </div>

      ${hasAny ? `
      <div class="stamp-grid">
        <div class="card preview-card">
          <div class="preview-head">
            <span><b>${esc(t('stamp.preview'))}</b> ${previewDoc ? '· ' + esc(previewDoc.fileName) : ''}</span>
            <span class="muted small">${previewDoc ? `회전 ${rotationLabel(previewDoc)}` : ''}${!isValidNo(previewNo) ? ' · <span style="color:var(--amber);font-weight:700">예시 번호로 미리보기</span>' : ''}</span>
          </div>
          <div class="preview-body" id="previewBodyStamp">
            ${S.stampPreview.busy ? '<span class="muted small">미리보기 만드는 중…</span>' : '<canvas id="stampCanvas"></canvas>'}
            <div class="preview-hint">${esc(t('stamp.previewNote'))}${S.stamp.preset === 'custom' ? ' · ' + esc(t('stamp.customHint')) : ''}</div>
          </div>
        </div>
        <div class="card">
          ${targets.some(d => !numberFor(d)) && S.stamp.mode === 'ledger' ? `<div class="warn-box" style="margin:14px 18px 0">${esc(t('stamp.noNumberWarn'))}</div>` : ''}
          <div class="ctrl-group">
            <span class="ctrl-label">${esc(t('stamp.position'))}</span>
            <div class="presets">
              ${[['tr', 'tr', 'stamp.tr'], ['tl', 'tl', 'stamp.tl'], ['out', 'out', 'stamp.out'], ['custom', 'custom', 'stamp.custom']].map(([v, cls, key]) => `
                <button class="preset ${S.stamp.preset === v ? 'on' : ''}" data-preset="${v}">
                  <span class="picon ${cls}"><i></i></span>${esc(t(key))}
                </button>`).join('')}
            </div>
          </div>
          <div class="ctrl-group">
            <span class="ctrl-label">${esc(t('stamp.size'))}</span>
            <div class="range-row">
              <input type="range" min="7" max="16" step="1" id="sizeRange" value="${S.stamp.size}" />
              <span class="sizeval">${S.stamp.size}pt</span>
            </div>
          </div>
          <div class="ctrl-group">
            <span class="ctrl-label">${esc(t('stamp.number'))}</span>
            <div class="seg" style="margin-bottom:10px">
              <button data-mode="ledger" class="${S.stamp.mode === 'ledger' ? 'on' : ''}">${esc(t('stamp.fromLedger'))}</button>
              <button data-mode="same" class="${S.stamp.mode === 'same' ? 'on' : ''}">${esc(t('stamp.same'))}</button>
            </div>
            ${S.stamp.mode === 'same' ? `
              <input class="ctl" id="sameNo" style="width:100%" placeholder="${esc((S.settings.siteIdPrefix || 'AA12345') + '-1234567890')}" value="${esc(S.stamp.sameNo)}" />
              <div class="help small muted" style="margin-top:5px">${sameNumber() && formatSubmission(S.stamp.sameNo) ? '✓ ' + esc(formatSubmission(S.stamp.sameNo)) : '17자리(영문2+숫자15) 형식을 확인하세요.'}</div>` : ''}
            <label class="check-row" style="margin-top:10px">
              <input type="checkbox" id="skipDup" ${S.stamp.skipDup ? 'checked' : ''} />
              <span>${esc(t('stamp.skipDup'))}${dupCount ? ` <span class="muted">(${dupCount}건)</span>` : ''}</span>
            </label>
          </div>
          <div class="ctrl-group">
            <div class="stamp-summary">
              <span>${esc(t('stamp.target'))} <b>${targets.length}</b> · ${esc(t('stamp.result'))} <b>${targets.filter(d => isValidNo(numberFor(d)) && !(S.stamp.skipDup && isDuplicate(d))).length}</b></span>
            </div>
            ${targets.some(d => !S.bytes.has(d.id)) ? `<div class="reload-zone" id="reloadZone" style="margin:12px 0 0">${esc(t('stamp.reload'))}<div class="small">${esc(t('stamp.reloadB'))}</div></div>` : ''}
            <div class="btn-row" style="margin-top:12px">
              <button class="btn btn-primary" id="stampBtn" style="flex:1" ${hasAny ? '' : 'disabled'}>
                ${targets.length > 1 ? esc(t('stamp.download')) : esc(t('stamp.downloadOne'))}
              </button>
            </div>
            ${S.stamp.results ? renderStampResults(S.stamp.results) : ''}
          </div>
          <div class="ctrl-group" style="padding-top:0">
            <div class="info-box" style="margin:0">${esc(t('stamp.info'))}</div>
            <div style="margin-top:10px">${targetList}</div>
          </div>
        </div>
      </div>` : `
      <div class="card">
        <div class="empty">
          <h3>${esc(t('stamp.none'))}</h3>
          <p>${esc(t('stamp.noneB'))}</p>
          <div style="margin-top:14px"><button class="btn btn-primary btn-sm" id="goLedger2">${esc(t('nav.ledger'))} →</button></div>
        </div>
      </div>`}
    </div>`;

  // 이벤트
  $$('[data-preset]', view).forEach(b => b.onclick = () => {
    S.stamp.results = null;
    S.stamp.preset = b.dataset.preset;
    if (S.stamp.preset === 'custom' && !S.stamp.custom) S.stamp.custom = { cx: 0.7, cy: 0.06 };
    renderStamp();
  });
  const range = $('#sizeRange', view);
  if (range) range.oninput = () => {
    S.stamp.size = +range.value;
    const v = $('.sizeval', view); if (v) v.textContent = S.stamp.size + 'pt';
    scheduleRedraw();
  };
  $$('[data-mode]', view).forEach(b => b.onclick = () => { S.stamp.results = null; S.stamp.mode = b.dataset.mode; renderStamp(); });
  const same = $('#sameNo', view);
  if (same) same.oninput = () => { S.stamp.sameNo = same.value; scheduleRedraw(); };
  const skip = $('#skipDup', view);
  if (skip) skip.onchange = () => { S.stamp.skipDup = skip.checked; renderStamp(); };
  const btn = $('#stampBtn', view); if (btn) btn.onclick = runStamp;
  const clr = $('#clearSel', view); if (clr) clr.onclick = () => { S.selection.clear(); renderStamp(); };
  const gl = $('#goLedger2', view); if (gl) gl.onclick = () => navigate('ledger');
  const rz = $('#reloadZone', view);
  if (rz) rz.onclick = () => {
    S.reloadFor = targets.filter(d => !S.bytes.has(d.id));
    getFileInput().click();
  };
  const canvas = $('#stampCanvas', view);
  if (canvas && previewDoc){
    drawStampPreview(canvas, previewDoc);
    if (S.stamp.preset === 'custom'){
      canvas.style.cursor = 'crosshair';
      canvas.onclick = e => {
        const r = canvas.getBoundingClientRect();
        S.stamp.custom = { cx: Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width)), cy: Math.max(0.02, Math.min(0.98, (e.clientY - r.top) / r.height)) };
        scheduleRedraw();
      };
    }
  }
}

function rotationLabel(doc){
  return doc.rotation != null ? `${doc.rotation}°` : '0°';
}

function renderStampResults(results){
  const ok = results.filter(r => r.status === 'ok').length;
  const rows = results.map(r => {
    const label = r.status === 'ok' ? '✓ 각인' : r.status === 'dup' ? '· 중복 건너뜀' : r.status === 'nobytes' ? '· PDF 미보관' : r.status === 'nonumber' ? '× 번호 없음' : r.status === 'badformat' ? '× 번호 형식' : '× 실패';
    const color = r.status === 'ok' ? 'var(--green)' : (r.status === 'nobytes' || r.status === 'dup') ? 'var(--muted)' : 'var(--red)';
    return `<div class="small" style="display:flex;gap:8px;justify-content:space-between;padding:3px 0"><span style="color:${color}">${label}</span><span class="muted" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.name)}</span></div>`;
  }).join('');
  return `<div class="card" style="padding:10px 12px; margin-top:12px">
    <div class="small" style="font-weight:700;margin-bottom:4px">${esc(t('stamp.result'))} ${ok} / ${results.length}</div>
    ${rows}
  </div>`;
}

let previewTimer = null;
function scheduleRedraw(){
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    previewTimer = null;
    const view = $('#view-stamp');
    const canvas = view && $('#stampCanvas', view);
    const target = stampTargets().find(d => S.bytes.has(d.id));
    if (canvas && target) drawStampPreview(canvas, target);
  }, 200);
}

// 미리보기 요청 시퀀스 — 늦게 끝난 옛 요청이 최신 화면을 덮어쓰지 않게 한다.
let previewSeq = 0;

async function drawStampPreview(canvas, doc){
  const bytes = S.bytes.get(doc.id);
  if (!bytes) return;
  const seq = ++previewSeq;
  const no = formatSubmission(numberFor(doc)) || (numberFor(doc) || 'AA00000-0000000000');
  const preset = S.stamp.preset, size = S.stamp.size;
  try {
    const out = await stampPdf(bytes, no, { preset, size, custom: S.stamp.custom });
    if (seq !== previewSeq) return;               // 더 새 요청이 있으면 그리지 않는다
    if (canvas.isConnected === false) return;     // 화면이 이미 다시 그려짐
    await renderPage(out.bytes, 1, canvas, 640);
    if (seq !== previewSeq) return;
    const tag = $('.preview-hint');
    if (tag && !tag.dataset.done){ tag.dataset.done = '1'; }
  } catch(e){
    if (seq !== previewSeq) return;
    console.warn('미리보기 실패', e);
    const bodyEl = $('#previewBodyStamp');
    if (bodyEl) bodyEl.innerHTML = `<div class="small" style="color:var(--red)">${esc(t('stamp.err'))}: ${esc(isEncryptedError(e) ? t('upload.encrypted') : (e.message || ''))}</div>`;
  }
}

async function runStamp(){
  const targets = stampTargets();
  if (!targets.length) return;
  const results = [];
  const zip = new window.JSZip();
  let added = 0;
  const btn = $('#stampBtn');
  if (btn){ btn.disabled = true; btn.textContent = '처리 중…'; }
  for (const d of targets){
    const bytes = S.bytes.get(d.id);
    const no = numberFor(d);
    if (!bytes){ results.push({ name: d.fileName, status: 'nobytes' }); continue; }
    if (!no){ results.push({ name: d.fileName, status: 'nonumber' }); continue; }
    if (S.stamp.skipDup && isDuplicate(d)){ results.push({ name: d.fileName, status: 'dup' }); continue; }
    const stampedNo = formatSubmission(no);
    if (!stampedNo || !isAsciiText(stampedNo)){ results.push({ name: d.fileName, status: 'badformat' }); continue; }
    try {
      const out = await stampPdf(bytes, stampedNo, { preset: S.stamp.preset, size: S.stamp.size, custom: S.stamp.custom });
      const name = stampFileName(d.fileName);
      zip.file(name, out.bytes);
      added++;
      d.stampedAt = Date.now();
      persist(d);
      results.push({ name: d.fileName, status: 'ok' });
      if (targets.length === 1){
        downloadBlob(new Blob([out.bytes], { type: 'application/pdf' }), name);
      }
    } catch(e){
      results.push({ name: d.fileName, status: 'error', msg: isEncryptedError(e) ? t('upload.encrypted') : (e.message || String(e)) });
    }
  }
  if (targets.length > 1 && added > 0){
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `MSDS_각인본_${today()}.zip`);
  }
  S.stamp.results = results;
  renderStamp();
  const ok = results.filter(r => r.status === 'ok').length;
  showToast(ok ? `${ok}건 각인 완료${results.length - ok ? ` · ${results.length - ok}건 제외` : ''}` : '각인된 파일이 없습니다', ok ? 'ok' : 'err');
}

// ── QR ────────────────────────────────────────────────
function qrDocs(){
  const ids = S.selection.size ? [...S.selection] : S.docs.map(d => d.id);
  return ids.map(docById).filter(Boolean);
}

function qrUrl(doc){
  if (!doc.qrId){ doc.qrId = newQrId(); persist(doc); }
  return productUrl(S.settings.qrBaseUrl, doc);
}

function renderQr(){
  const view = $('#view-qr');
  const docs = qrDocs();
  const cards = docs.map(d => {
    const url = qrUrl(d);
    let img = '';
    try { img = qrDataUrl(url, 5, 3); } catch(e){ console.warn('QR 생성 실패', e); }
    const no = d.submissionNo || '미기재';
    return `<article class="qr-card" data-qr="${d.id}">
      <div class="qc-top">
        <img src="${img}" alt="QR ${esc(d.productName)}" />
        <div style="min-width:0">
          <div class="qc-name">${esc(d.productName || '(제품명 미확인)')}</div>
          <div class="qc-co">${esc(d.companyName || '')}</div>
          <div class="qc-no" ${d.submissionNo ? '' : 'style="color:var(--red);font-weight:600"'}>${esc(no)}</div>
          <div class="qc-meta"><span>최종개정 <b>${esc((d.revisionDate || '미확인').replace(/-/g, '.'))}</b></span><span>${esc(t('qr.checked'))} <b>${d.verifiedAt ? new Date(d.verifiedAt).toISOString().slice(0, 10).replace(/-/g, '.') : '미확인'}</b></span></div>
          <button class="btn btn-ghost btn-sm" style="margin-top:6px;padding-left:0" data-copy="${esc(url)}">${esc(t('qr.copy'))}</button>
        </div>
      </div>
      <div class="qc-foot"><b>${esc(DISCLAIMER)}</b><br/>${esc(LEGAL_SHORT)}</div>
    </article>`;
  }).join('');

  view.innerHTML = `
    <div class="wrap">
      <div class="page-head">
        <div>
          <h1>${esc(t('qr.title'))}</h1>
          <p class="sub">${esc(t('qr.sub'))}</p>
        </div>
        <div class="btn-row">
          <span class="badge badge-review">${docs.length}${esc(t('unit.sheets'))}</span>
          ${S.selection.size ? `<button class="btn btn-ghost btn-sm" id="clearSelQr">선택 해제</button>` : ''}
        </div>
      </div>
      ${docs.length ? `
      <div class="card">
        <div class="printbar">
          <div class="seg" style="width:auto">
            <button data-layout="a4" class="${S.qr.layout === 'a4' ? 'on' : ''}">${esc(t('qr.a4'))}</button>
            <button data-layout="a6" class="${S.qr.layout === 'a6' ? 'on' : ''}">${esc(t('qr.a6'))}</button>
          </div>
          <span class="spacer"></span>
          <button class="btn btn-secondary btn-sm" id="qrRefresh">QR 다시 만들기</button>
          <button class="btn btn-primary btn-sm" id="qrPrint">${esc(t('qr.print'))} →</button>
        </div>
        <div style="padding:18px" class="qr-grid">${cards}</div>
      </div>
      <div class="info-box" style="margin:16px 0 0; background:#fff; border:1px solid var(--line)">${esc(t('qr.disclaimer'))}</div>
      ` : `
      <div class="card"><div class="empty">
        <h3>${esc(t('qr.none'))}</h3><p>${esc(t('qr.noneB'))}</p>
        <div style="margin-top:14px"><button class="btn btn-primary btn-sm" id="goLedger3">${esc(t('nav.ledger'))} →</button></div>
      </div></div>`}
    </div>`;

  $$('[data-layout]', view).forEach(b => b.onclick = () => { S.qr.layout = b.dataset.layout; renderQr(); });
  const pr = $('#qrPrint', view); if (pr) pr.onclick = openPrintPreview;
  const rf = $('#qrRefresh', view); if (rf) rf.onclick = () => { S.docs.forEach(d => { if (!d.qrId) d.qrId = newQrId(); }); renderQr(); };
  const cs = $('#clearSelQr', view); if (cs) cs.onclick = () => { S.selection.clear(); renderQr(); };
  const gl = $('#goLedger3', view); if (gl) gl.onclick = () => navigate('ledger');
  $$('[data-copy]', view).forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); showToast('QR 링크를 복사했습니다', 'ok'); }
    catch(e){ showToast(b.dataset.copy); }
  });
}

function buildPrint(){
  const docs = qrDocs();
  const checkedAt = new Date().toISOString().slice(0, 10);
  const qrs = docs.map(d => {
    try { return qrDataUrl(qrUrl(d), 9, 3); } catch(e){ return ''; }
  });
  return { docs, html: buildSheets(docs, qrs, checkedAt, S.qr.layout), layout: S.qr.layout };
}

function openPrintPreview(){
  const { docs, html, layout } = buildPrint();
  if (!docs.length) return showToast(t('qr.none'), 'err');
  S.print = { sheets: html, layout };
  const body = $('#previewBody');
  body.className = 'preview-body ' + layout;
  body.innerHTML = html;
  $('#previewSub').textContent = `${docs.length}장 · ${layout === 'a4' ? 'A4 4개씩' : 'A6 1개씩'} · 면책 문구 포함`;
  $('#previewModal').hidden = false;
}

function doPrint(){
  let style = $('#printPageRule');
  if (!style){ style = document.createElement('style'); style.id = 'printPageRule'; document.head.appendChild(style); }
  style.textContent = S.print.layout === 'a6' ? '@page{size:A6;margin:0}' : '@page{size:A4;margin:0}';
  $('#printRoot').innerHTML = S.print.sheets;
  window.print();
}

// ── 제품 페이지 ────────────────────────────────────────
function hashQuery(){
  const h = location.hash || '';
  const i = h.indexOf('?');
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : '');
}

function renderProduct(){
  const view = $('#view-product');
  let d = S.docs.find(x => x.qrId === S.productId);
  const q = hashQuery();
  const remote = !d && (q.get('n') || q.get('no'));
  if (remote){
    d = {
      productName: q.get('n') || '', companyName: q.get('c') || '',
      submissionNo: q.get('no') || '', revisionDate: q.get('r') || '',
      confidentialityNo: '', fileName: '', pageCount: '', qrId: S.productId, offline: true,
    };
  }
  if (!d){
    view.innerHTML = `<div class="wrap"><div class="product-wrap"><div class="card product-card">
      <h1>${esc(t('product.notFound'))}</h1>
      <p class="muted" style="margin-top:6px">${esc(t('product.notFoundB'))}</p>
      <div style="margin-top:18px"><button class="btn btn-primary" id="homeBtn">MSDS로그 홈</button></div>
    </div></div></div>`;
    $('#homeBtn', view).onclick = () => navigate('home');
    return;
  }
  view.innerHTML = `
    <div class="wrap"><div class="product-wrap">
      <div class="card product-card">
        <span class="badge badge-review">문서 위치 안내</span>
        <h1 style="margin-top:12px">${esc(d.productName || '(제품명 미확인)')}</h1>
        <p class="muted">${esc(d.companyName || '')}</p>
        <dl class="kv">
          <dt>${esc(t('field.submission'))}</dt><dd class="mono">${esc(d.submissionNo || '미기재')}</dd>
          <dt>${esc(t('field.revision'))}</dt><dd>${esc(d.revisionDate || '미확인')}</dd>
          <dt>${esc(t('qr.checked'))}</dt><dd>${d.verifiedAt ? new Date(d.verifiedAt).toISOString().slice(0, 10).replace(/-/g, '.') : '미확인'}</dd>
          <dt>${esc(t('field.conf'))}</dt><dd>${esc(d.confidentialityNo || '—')}</dd>
          ${d.fileName ? `<dt>파일</dt><dd>${esc(d.fileName)} · ${d.pageCount}쪽</dd>` : ''}
        </dl>
        ${d.offline ? `<p class="small" style="margin-top:18px; color:#475467">${esc(t('product.remote'))}</p>` : ''}
        <p class="small muted" style="margin-top:12px; line-height:1.6">${esc(t('product.note'))}</p>
        <div class="legal-strip" style="margin-top:18px; background:#FCFCFD">
          <span class="tag">안내</span><p class="small muted">${esc(t('legal.full'))}</p>
        </div>
        <div class="btn-row" style="margin-top:18px">
          ${!d.offline ? `<button class="btn btn-secondary btn-sm" id="openLedger">${esc(t('nav.ledger'))}</button>` : ''}
          <button class="btn btn-ghost btn-sm" id="homeBtn2">홈</button>
        </div>
      </div>
    </div></div>`;
  $('#openLedger', view).onclick = () => navigate('ledger');
  $('#homeBtn2', view).onclick = () => navigate('home');
}

// ── 설정 ──────────────────────────────────────────────
function openSettings(){
  const m = $('#settingsModal');
  const body = $('#settingsBody');
  body.innerHTML = `
    <div class="field">
      <label>${esc(t('settings.lang'))}</label>
      <div class="seg" style="max-width:220px">
        <button data-lang="ko" class="${getLang() === 'ko' ? 'on' : ''}">한국어</button>
        <button data-lang="en" class="${getLang() === 'en' ? 'on' : ''}">English</button>
      </div>
    </div>
    <div class="field">
      <label>${esc(t('settings.workspace'))}</label>
      <input type="text" id="setWorkspace" value="${esc(S.settings.workspaceName)}" placeholder="(주)한빛케미칼" />
    </div>
    <div class="field">
      <label>${esc(t('settings.prefix'))}</label>
      <input type="text" id="setPrefix" value="${esc(S.settings.siteIdPrefix)}" placeholder="AA12345" maxlength="7" />
    </div>
    <div class="field">
      <label>${esc(t('settings.regex'))}</label>
      <input type="text" id="setRegex" value="${esc(S.settings.submissionRegex)}" spellcheck="false" style="font-family:var(--mono);font-size:12.5px" />
      <div class="help">${esc(t('settings.regexHelp'))}</div>
      <div class="help" id="regexState"></div>
    </div>
    <div class="field">
      <label>${esc(t('settings.qr'))}</label>
      <input type="url" id="setQrBase" value="${esc(S.settings.qrBaseUrl)}" placeholder="https://msdslog.example/p/" />
      <div class="help">${esc(t('settings.qrHelp'))} · 지금: <span class="mono">${esc(qrLink(S.settings.qrBaseUrl, 'sample01'))}</span></div>
    </div>
    <div class="field">
      <label>${esc(t('settings.data'))}</label>
      <div class="btn-row">
        <button class="btn btn-secondary btn-sm" id="setExport">${esc(t('settings.export'))}</button>
        <button class="btn btn-danger-ghost btn-sm" id="setReset">${esc(t('settings.reset'))}</button>
      </div>
      <div class="help">${esc(t('settings.resetHelp'))}</div>
    </div>`;
  m.hidden = false;

  $$('[data-lang]', body).forEach(b => b.onclick = () => {
    setLang(b.dataset.lang);
    S.settings.lang = b.dataset.lang;
    DB.saveMeta('settings', S.settings);
    applyI18n();
    openSettings();
    render();
  });
  const save = (k, v) => { S.settings[k] = v; DB.saveMeta('settings', S.settings); };
  $('#setWorkspace', body).oninput = e => save('workspaceName', e.target.value);
  $('#setPrefix', body).oninput = e => save('siteIdPrefix', e.target.value.trim().toUpperCase());
  const re = $('#setRegex', body);
  re.oninput = () => {
    const st = $('#regexState', body);
    try {
      const r = new RegExp(re.value);
      const m = r.exec('AA12345-1234567890') || r.exec('AA123451234567890');
      if (!m || m.length < 4){ st.textContent = t('settings.regexBad'); st.style.color = 'var(--red)'; return; }
      st.textContent = '✓ ' + m[1] + m[2] + m[3] + ' → ' + formatSubmission(m[1] + m[2] + m[3]);
      st.style.color = 'var(--green)';
      save('submissionRegex', re.value);
    } catch(err){
      st.textContent = t('settings.regexBad'); st.style.color = 'var(--red)';
    }
  };
  $('#setQrBase', body).oninput = e => save('qrBaseUrl', e.target.value);
  $('#setExport', body).onclick = exportCsv;
  $('#setReset', body).onclick = async () => {
    if (!confirm(t('settings.resetHelp'))) return;
    await DB.clearDocs();
    await DB.saveMeta('settings', S.settings);
    S.docs = []; S.bytes.clear(); S.selection.clear();
    $('#settingsModal').hidden = true;
    render();
    showToast('대장을 모두 지웠습니다');
  };
}

// ── 전역 이벤트 ───────────────────────────────────────
function bindGlobal(){
  window.addEventListener('hashchange', applyRoute);
  $('#settingsBtn').onclick = openSettings;
  $('#langToggle').onclick = () => {
    const next = getLang() === 'ko' ? 'en' : 'ko';
    setLang(next); S.settings.lang = next; DB.saveMeta('settings', S.settings);
    applyI18n(); render(); showToast(next === 'ko' ? '한국어' : 'English');
  };
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-close]');
    if (!c) return;
    const what = c.dataset.close;
    if (what === 'settings') $('#settingsModal').hidden = true;
    if (what === 'drawer'){ $('#sourceDrawer').hidden = true; const hl = $('#sourceDrawer .hl'); if (hl) hl.remove(); }
    if (what === 'preview') $('#previewModal').hidden = true;
  });
  $('#previewPrint').onclick = doPrint;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape'){
      if (!$('#settingsModal').hidden) $('#settingsModal').hidden = true;
      if (!$('#previewModal').hidden) $('#previewModal').hidden = true;
      if (!$('#sourceDrawer').hidden) $('#sourceDrawer').hidden = true;
    }
  });
  window.addEventListener('error', e => { S.errors.push(String(e.message)); });
  window.addEventListener('unhandledrejection', e => { S.errors.push(String(e.reason)); });
}

// ── 시작 ─────────────────────────────────────────────
async function boot(){
  const saved = await DB.loadMeta('settings', null);
  if (saved) S.settings = { ...DEFAULT_SETTINGS, ...saved };
  setLang(S.settings.lang || 'ko');
  applyI18n();

  const docs = await DB.loadDocs();
  S.docs = docs.map(d => ({
    ...d,
    submissionNoPosition: d.submissionNoPosition || '',
    confidence: d.confidence || { product: 'none', revision: 'none', submission: 'none' },
    sources: d.sources || {},
    casList: d.casList || [],
    submissionNoOrigin: d.submissionNoOrigin || (d.submissionNo ? (d.submissionNoPosition ? 'pdf' : 'manual') : ''),
    qrId: d.qrId || newQrId(),
  })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  bindGlobal();
  getFileInput();
  if (!location.hash) location.hash = '#/';
  applyRoute();

  // 진단용 (테스트·콘솔 확인)
  window.__msds = { state: S, docStatus, formatSubmission, stampTargets, exportCsv };
}

boot();
