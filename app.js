'use strict';
const STATUSES = ['요청', '검토', '진행', '완료', '보류'];
const SCOLOR = { '요청': 'var(--s-req)', '검토': 'var(--s-rev)', '진행': 'var(--s-prog)', '완료': 'var(--s-done)', '보류': 'var(--s-hold)' };
const PRIOS = ['상', '중', '하'];
const ORG = { '우리': '장학문구사', 'BMIT': '비엠아이티' };
const orgLabel = (side, team) => (ORG[side] || ORG['우리']) + (team ? ' ' + team : '');
const myRequester = () => me && me.side === '우리' ? [me.team, me.name].filter(Boolean).join(' ') : '';
const CATS = ['기능 개선', '오류 수정', '신규 개발', '디자인', '데이터/리포트', '인프라'];

const cfg = window.BMIT_CONFIG || {};
const $ = id => document.getElementById(id);

let sb = null, me = null, email = '';
let reqs = [], comments = [], items = [], votes = [], members = [];
let filter = '전체', query = '', openId = null, creating = false, dirty = false, loaded = false;

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) { if (k == null || k === false) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
  return e;
}
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const code = r => r && typeof r === 'object' ? (r.board === 'in' ? 'JH-' : 'BM-') + String(r.seq || r.no || 0).padStart(3, '0') : 'BM-' + String(r || 0).padStart(3, '0');
let board = 'bmit';
const isIn = () => board === 'in';
const bReqs = () => reqs.filter(r => (r.board || 'bmit') === board);
const IN_CATS = ['업무 요청', '개발 요청', '자료 요청', '공유·보고', '기타'];
const isAdmin = () => !!(me && me.is_admin);
function dday(due, status) {
  if (!due) return null;
  const d = Math.round((new Date(due + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5);
  if (status === '완료') return { t: '완료', over: false };
  if (d === 0) return { t: 'D-day', over: false };
  return d > 0 ? { t: 'D-' + d, over: false } : { t: (-d) + '일 지남', over: true };
}
function fmtTime(iso) { const d = new Date(iso); if (isNaN(d)) return ''; return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
const ymd = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function lastAct(r) {
  const lc = comments.filter(c => c.request_id === r.id).reduce((a, c) => !a || c.created_at > a.created_at ? c : a, null);
  const useC = lc && (!r.updated_at || lc.created_at > r.updated_at);
  const at = useC ? lc.created_at : r.updated_at;
  const tip = !at ? null : useC ? '마지막 대화 ' + fmtTime(at) + ' · ' + (lc.author_name || lc.author_email) : '마지막 수정 ' + fmtTime(at) + (r.updated_by ? ' · ' + nameOf(r.updated_by) : '');
  return h('td', { class: 'mono date', title: tip }, at ? ymd(at) : '—');
}
const isClosed = r => r.status === '완료' || /^\s*[\[(]?\s*취소/.test(r.title || '') ? 2 : r.status === '보류' ? 1 : 0;
const needFirst = r => replyState(r) === 'need' ? 0 : 1;
let toastTimer = null;
function toast(msg, bad) {
  let t = $('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast' + (bad ? ' bad' : ''); }, bad ? 6000 : 2500);
}
function note(msg) { const n = $('notice'); n.textContent = msg || ''; n.hidden = !msg; }
function errMsg(e) { return (e && (e.message || e.error_description)) || '알 수 없는 오류'; }

/* ---------- 로그인 ---------- */
let signupMode = false;
function setLoginMode(s) {
  signupMode = s;
  $('login-title').textContent = s ? '처음 비밀번호 만들기' : '로그인';
  $('l-submit').textContent = s ? '비밀번호 만들고 들어가기' : '로그인';
  $('l-pw2-wrap').hidden = !s;
  $('l-pw').autocomplete = s ? 'new-password' : 'current-password';
  $('l-switch').textContent = s ? '로그인하기' : '비밀번호 만들기';
  $('l-switch-wrap').firstChild.textContent = s ? '이미 비밀번호가 있나요? ' : '처음 오셨나요? ';
  $('l-err').textContent = '';
}
$('l-switch').onclick = () => setLoginMode(!signupMode);
// 아이디 저장, 로그인 상태 유지 (비밀번호 자체는 저장하지 않고, 저장은 브라우저 비밀번호 관리자에 맡김)
const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
const keepLogin = () => ls.get('bmit-keep') !== '0';
const authStorage = {
  getItem(k) { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k); } catch (e) { return null; } },
  setItem(k, v) { try { if (keepLogin()) { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
  removeItem(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} },
};
(() => {
  const saved = ls.get('bmit-email');
  $('l-save-id').checked = !!saved;
  if (saved) $('l-email').value = saved;
  $('l-keep').checked = keepLogin();
})();
$('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const em = $('l-email').value.trim().toLowerCase(), pw = $('l-pw').value;
  $('l-err').textContent = '';
  ls.set('bmit-email', $('l-save-id').checked ? em : null);
  ls.set('bmit-keep', $('l-keep').checked ? null : '0');
  $('l-submit').disabled = true;
  try {
    if (signupMode) {
      if (pw !== $('l-pw2').value) { $('l-err').textContent = '비밀번호 확인이 일치하지 않습니다.'; return; }
      const { data, error } = await sb.auth.signUp({ email: em, password: pw });
      if (error) {
        $('l-err').textContent = /database error|등록되지/i.test(error.message) ? '등록되지 않은 이메일입니다. 관리자에게 참여자 등록을 요청해 주세요.'
          : /already|registered/i.test(error.message) ? '이미 가입된 이메일입니다. 로그인해 주세요.' : '가입하지 못했습니다: ' + error.message;
        return;
      }
      if (!data.session) $('l-err').textContent = '가입 확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 로그인해 주세요.';
    } else {
      const { error } = await sb.auth.signInWithPassword({ email: em, password: pw });
      if (error) $('l-err').textContent = /invalid/i.test(error.message) ? '이메일 또는 비밀번호가 맞지 않습니다.' : '로그인하지 못했습니다: ' + error.message;
    }
  } finally { $('l-submit').disabled = false; }
});
$('logout').onclick = async () => { await sb.auth.signOut(); };
// 12/18 분양몰 진행 관리(장학통 서버) 바로가기: 이 사이트 로그인 표를 주소 # 뒤에 실어 보내면 그쪽 서버가 확인하고 바로 들어감 (# 뒤는 서버 기록에 안 남음)
$('go-mall').onclick = async () => {
  const w = window.open('about:blank', '_blank');
  let t = '';
  try { const { data } = await sb.auth.getSession(); t = (data && data.session && data.session.access_token) || ''; } catch (e) {}
  const url = 'https://talk.janghaktalk.com/mall/staff' + (t ? '#sb=' + encodeURIComponent(t) : '');
  if (w) { w.opener = null; w.location.href = url; } else { location.href = url; }
};

/* ---------- 데이터 ---------- */
async function loadAll() {
  const [r, c, s, v, m] = await Promise.all([
    sb.from('requests').select('*').order('no', { ascending: false }),
    sb.from('comments').select('*').order('created_at'),
    sb.from('survey').select('*').order('created_at', { ascending: false }),
    sb.from('votes').select('*'),
    sb.from('members').select('*').order('created_at'),
  ]);
  const err = [r, c, s, v, m].find(x => x.error);
  if (err) { note('데이터를 불러오지 못했습니다: ' + errMsg(err.error)); return; }
  reqs = r.data; comments = c.data; items = s.data; votes = v.data; members = m.data;
  loaded = true; note('');
  render();
}
let reloadTimer = null;
const scheduleReload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(loadAll, 250); };
let channel = null;
function subscribe() {
  if (channel) return;
  channel = sb.channel('bmit-board');
  for (const t of ['requests', 'comments', 'survey', 'votes', 'members'])
    channel.on('postgres_changes', { event: '*', schema: 'public', table: t }, scheduleReload);
  channel.subscribe();
}
async function run(promise, failMsg) {
  const { data, error } = await promise;
  if (error) { note(failMsg + ': ' + errMsg(error)); toast(failMsg + ': ' + errMsg(error), true); throw error; }
  scheduleReload();
  return data;
}

/* ---------- 요청 현황 ---------- */
function renderStrip() {
  const s = $('strip'); s.replaceChildren();
  for (const st of ['전체', ...STATUSES]) {
    const n = st === '전체' ? bReqs().length : bReqs().filter(r => r.status === st).length;
    s.append(h('button', { 'aria-pressed': String(filter === st), onclick: () => { filter = st; render(); } },
      h('span', { class: 'lab' }, st === '전체' ? null : h('span', { class: 'dot', style: 'background:' + SCOLOR[st] }), st),
      h('span', { class: 'num' }, n)));
  }
}
let rowClickT = null;
function renderRows() {
  const tb = $('rows'); tb.replaceChildren();
  const ql = query.trim().toLowerCase();
  const byDate = (a, b) => isClosed(a) - isClosed(b) || needFirst(a) - needFirst(b) || (b.requested_at || '').localeCompare(a.requested_at || '') || (b.no - a.no);
  const list = bReqs().sort(byDate).filter(r => (filter === '전체' || r.status === filter) &&
    (!ql || [r.title, r.category, r.requester, r.assignee, code(r)].join(' ').toLowerCase().includes(ql)));
  if (!list.length) {
    tb.append(h('tr', null, h('td', { colspan: 10, class: 'empty' },
      !loaded ? '불러오는 중입니다…' : bReqs().length ? '조건에 맞는 요청이 없습니다.' : '아직 등록된 요청이 없습니다. "새 요청 등록"으로 첫 건을 올려 주세요.')));
    return;
  }
  for (const r of list) {
    const dd = dday(r.due_at, r.status);
    const cc = comments.filter(c => c.request_id === r.id).length;
    tb.append(h('tr', { class: [r.hidden ? 'hid' : '', paneMode === 'chat' && paneRids.includes(r.id) && wide() ? 'talking' : ''].join(' ').trim() || null, tabindex: '0', title: '클릭: 상세 · 더블클릭: 대화창', onclick: e => { if (e.detail > 1) return; clearTimeout(rowClickT); rowClickT = setTimeout(() => openReq(r.id), 240); }, ondblclick: e => { clearTimeout(rowClickT); getSelection().removeAllRanges(); talkTo(r.id); }, onkeydown: e => { if (e.key === 'Enter') openReq(r.id); } },
      h('td', { class: 'mono no', title: code(r) }, String(r.seq || r.no || '')),
      h('td', { class: 'mono date' }, r.requested_at || '—'),
      lastAct(r),
      h('td', null, h('div', { class: 'ttl' }, r.hidden ? h('span', { class: 'hid-tag' }, '임시저장') : null, r.title, replyTag(r), unreadCount(r.id) ? h('span', { class: 'unread', title: '새 메시지 · 더블클릭하면 대화창' }, unreadCount(r.id)) : null, photoCount(r) ? attachBadge(r) : null), r.category ? h('div', { class: 'cat' }, r.category) : null),
      h('td', null, h('span', { class: 'pill st-' + r.status }, r.status)),
      h('td', null, h('span', { class: 'pr pr-' + r.priority }, r.priority)),
      h('td', null, r.requester || '—'),
      h('td', { class: 'asg' }, r.created_by ? nameOf(r.created_by) : '—'),
      h('td', { class: 'asg' }, r.assignee || '—'),
      h('td', { class: 'due mono date' + (dd && dd.over ? ' over' : '') }, r.due_at || '—', dd ? h('small', null, dd.t) : null)));
  }
}

/* ---------- 사진 ---------- */
const BUCKET = 'attachments';
const urlCache = {};
async function signUrls(paths) {
  const need = paths.filter(p => !urlCache[p]);
  if (!need.length) return;
  const { data } = await sb.storage.from(BUCKET).createSignedUrls(need, 3600);
  (data || []).forEach(d => { if (d.signedUrl) urlCache[d.path] = d.signedUrl; });
}
function thumbs(paths, onRemove) {
  const box = h('div', { class: 'thumbs' });
  const items = paths.map(p => {
    const img = h('img', { alt: '', loading: 'lazy' });
    const a = h('a', { href: '#', class: 'thumb-link', title: '크게 보기', onclick: ev => { ev.preventDefault(); lightbox(paths, paths.indexOf(p)); } }, img);
    const wrap = h('div', { class: 'thumb' }, a, onRemove ? h('button', { type: 'button', class: 'x', 'aria-label': '사진 빼기', onclick: () => { onRemove(p); wrap.remove(); } }, '×') : null);
    box.append(wrap);
    return () => { if (urlCache[p]) { img.src = urlCache[p]; a.href = urlCache[p]; } };
  });
  signUrls(paths).then(() => items.forEach(f => f())).catch(() => {});
  return box;
}
function lightbox(paths, start) {
  hidePeek();
  let i = start;
  const img = h('img', { alt: '첨부 사진' });
  const count = h('span', { class: 'lb-count' });
  const show = () => { img.src = urlCache[paths[i]] || ''; count.textContent = paths.length > 1 ? (i + 1) + ' / ' + paths.length : ''; open.href = urlCache[paths[i]] || '#'; };
  const move = d => { i = (i + d + paths.length) % paths.length; show(); };
  const close = () => { box.remove(); document.removeEventListener('keydown', key, true); };
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === 'ArrowRight') move(1); else if (e.key === 'ArrowLeft') move(-1); };
  const open = h('a', { class: 'lb-btn', target: '_blank', rel: 'noopener', title: '새 창에서 원본 보기' }, '원본');
  const box = h('div', { class: 'lightbox', onclick: e => { if (e.target === box || e.target === stage) close(); } },
    h('div', { class: 'lb-bar' }, count, h('span', { style: 'flex:1' }), open, h('button', { type: 'button', class: 'lb-btn', onclick: close }, '닫기 ✕')));
  const stage = h('div', { class: 'lb-stage' }, img);
  box.append(stage);
  if (paths.length > 1) box.append(h('button', { type: 'button', class: 'lb-nav prev', 'aria-label': '이전 사진', onclick: () => move(-1) }, '‹'), h('button', { type: 'button', class: 'lb-nav next', 'aria-label': '다음 사진', onclick: () => move(1) }, '›'));
  document.body.append(box); document.addEventListener('keydown', key, true);
  signUrls(paths).then(show).catch(() => {}); show();
}
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5e6) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch (e) { return file; }
}
async function uploadImages(rid, files) {
  const out = [];
  for (const f0 of files) {
    const f = await shrink(f0);
    if (f.size > 10e6) { note('10MB가 넘는 사진은 올릴 수 없습니다: ' + f0.name); continue; }
    const ext = ((f.type.split('/')[1]) || 'jpg').replace('jpeg', 'jpg');
    const path = rid + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    const { error } = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type });
    if (error) { note('사진을 올리지 못했습니다: ' + errMsg(error)); throw error; }
    out.push(path);
  }
  return out;
}
const FILE_EXT = /\.(pdf|xlsx?|xlsm|csv|docx?|pptx?|hwpx?|zip|txt)$/i;
const isImg = f => /^image\/(png|jpeg|gif|webp)$/.test(f.type);
const fmtSize = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1e3)) + 'KB';
function picker(label, markDirty, any) {
  const files = [];
  const list = h('div', { class: 'thumbs' });
  const flist = h('div', { class: 'files' });
  const add = fs => {
    for (const f of fs) {
      const img = isImg(f);
      if (!img && !(any && FILE_EXT.test(f.name))) { if (any || !f.type.startsWith('image/')) toast((any ? '올릴 수 없는 형식입니다: ' : '사진만 올릴 수 있습니다: ') + f.name, true); continue; }
      if (f.size > (img ? 40e6 : 20e6)) { toast('파일이 너무 커서 올릴 수 없습니다(20MB까지): ' + f.name, true); continue; }
      files.push(f);
      const drop = () => { files.splice(files.indexOf(f), 1); chip.remove(); };
      let chip;
      if (img) {
        const url = URL.createObjectURL(f);
        chip = h('div', { class: 'thumb pending' }, h('img', { src: url, alt: '올릴 사진' }),
          h('button', { type: 'button', class: 'x', 'aria-label': '사진 빼기', onclick: () => { drop(); URL.revokeObjectURL(url); } }, '×'));
        list.append(chip);
      } else {
        chip = h('div', { class: 'file pending' }, h('span', { class: 'fi' }, extOf(f.name)), h('span', { class: 'fn' }, f.name), h('span', { class: 'fs' }, fmtSize(f.size)),
          h('button', { type: 'button', class: 'fx', 'aria-label': '파일 빼기', onclick: drop }, '×'));
        flist.append(chip);
      }
      if (markDirty) dirty = true;
    }
  };
  const inp = h('input', { type: 'file', accept: any ? null : 'image/*', multiple: true, hidden: true, onchange: e => { add([...e.target.files]); e.target.value = ''; } });
  const el = h('div', { class: 'picker' }, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => inp.click() }, label),
    h('span', { class: 'cat' }, any ? '사진, 엑셀, PDF, 한글, 워드 등 · 끌어다 놓기 · Ctrl+V' : '또는 사진을 끌어다 놓기 · Ctrl+V'), inp), list, flist);
  return { el, files, add, clear() { files.length = 0; list.replaceChildren(); flist.replaceChildren(); } };
}
const extOf = name => ((name.match(/\.(\w+)$/) || [])[1] || 'FILE').toUpperCase().slice(0, 4);
const fileName = entry => { const i = entry.indexOf('|'); return i < 0 ? entry.split('/').pop() : entry.slice(i + 1); };
const filePath = entry => entry.split('|')[0];
function fileList(entries, onRemove) {
  const box = h('div', { class: 'files' });
  for (const e of entries) {
    const name = fileName(e);
    const a = h('a', { href: '#', class: 'file', title: name + ' 내려받기', onclick: async ev => {
      ev.preventDefault();
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(filePath(e), 600, { download: name });
      if (error) { toast('파일을 열지 못했습니다: ' + errMsg(error), true); return; }
      location.href = data.signedUrl;
    } }, h('span', { class: 'fi' }, extOf(name)), h('span', { class: 'fn' }, name), h('span', { class: 'fs' }, '내려받기'));
    const wrap = onRemove ? h('div', { class: 'file-wrap' }, a, h('button', { type: 'button', class: 'fx', 'aria-label': '파일 빼기', onclick: () => { onRemove(e); wrap.remove(); } }, '×')) : a;
    box.append(wrap);
  }
  return box;
}
async function uploadAll(rid, files) {
  const imgs = files.filter(isImg), others = files.filter(f => !isImg(f));
  const out = { images: await uploadImages(rid, imgs), files: [] };
  for (const f of others) {
    const ext = (f.name.match(/\.(\w+)$/) || [, 'bin'])[1].toLowerCase();
    const path = rid + '/f-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    const { error } = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream' });
    if (error) { note('파일을 올리지 못했습니다: ' + errMsg(error)); toast('파일을 올리지 못했습니다: ' + f.name + ' (' + errMsg(error) + ')', true); throw error; }
    out.files.push(path + '|' + f.name.replace(/\|/g, '_'));
  }
  return out;
}
function dropzone(el, add) {
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  el.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('drop'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); add([...e.dataTransfer.files]); });
  return el;
}
// 칸 밖에 떨어뜨려도 브라우저가 사진 파일을 열어 화면이 바뀌지 않게
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
const pastedImages = e => [...((e.clipboardData && e.clipboardData.files) || [])].filter(f => f.type.startsWith('image/'));
function allImages(r) {
  return [...(r.images_before || []), ...(r.images_after || []),
    ...comments.filter(c => c.request_id === r.id).sort((a, b) => a.created_at.localeCompare(b.created_at)).flatMap(c => c.images || [])];
}
let peekEl = null;
function attachBadge(r) {
  const imgs = allImages(r), n = photoCount(r);
  const b = h('span', { class: 'badge' + (imgs.length ? ' peekable' : ''), tabindex: imgs.length ? '0' : null, title: imgs.length ? '사진 미리보기 (누르면 크게)' : null },
    imgs.length ? '사진 ' + imgs.length + (n > imgs.length ? ' · 파일 ' + (n - imgs.length) : '') : '파일 ' + n);
  if (!imgs.length) return b;
  const show = () => {
    hidePeek();
    const list = imgs.slice(0, 8);
    peekEl = h('div', { class: 'peek', onmouseleave: hidePeek, onclick: e => e.stopPropagation() }, thumbs(list), h('div', { class: 'cat' }, (imgs.length > 8 ? '외 ' + (imgs.length - 8) + '장 · ' : '') + '사진을 누르면 크게 보기'));
    document.body.append(peekEl);
    const rc = b.getBoundingClientRect(), pw = peekEl.offsetWidth;
    peekEl.style.left = Math.max(8, Math.min(rc.left, innerWidth - pw - 8)) + 'px';
    peekEl.style.top = (rc.bottom + 6 + scrollY) + 'px';
  };
  b.addEventListener('mouseenter', show);
  b.addEventListener('click', e => { e.stopPropagation(); hidePeek(); lightbox(imgs, 0); });
  b.addEventListener('mouseleave', () => setTimeout(() => { if (peekEl && !peekEl.matches(':hover')) hidePeek(); }, 150));
  return b;
}
function hidePeek() { if (peekEl) { peekEl.remove(); peekEl = null; } }
function photoCount(r) {
  return (r.images_before || []).length + (r.images_after || []).length + (r.files || []).length +
    comments.filter(c => c.request_id === r.id).reduce((n, c) => n + (c.images || []).length + (c.files || []).length, 0);
}

/* ---------- 상세 패널 ---------- */
let photoSlots = null, attachSlot = null;
const field = (label, el) => h('label', { class: 'f' }, label, el);
const BMIT_STAFF = ['허미라 책임', '함만식 수석'];
function asgSelect(val) {
  const names = isIn() ? [] : [...BMIT_STAFF];
  for (const m of members) if (m.side === (isIn() ? '우리' : 'BMIT') && m.name && !names.some(n => n.startsWith(m.name))) names.push(m.name);
  if (val && !names.includes(val)) names.push(val);
  const s = h('select', { id: 'p-asg', onchange: () => { dirty = true; } }, h('option', { value: '' }, '미정'));
  for (const n of names) s.append(h('option', { value: n, selected: n === val }, n));
  return s;
}
function sel(id, opts, val) { const s = h('select', { id, onchange: () => { dirty = true; } }); for (const o of opts) s.append(h('option', { value: o, selected: o === val }, o)); return s; }
function openReq(id) { openId = id; creating = false; dirty = false; renderPanel(); }
function newReq() { openId = null; creating = true; dirty = false; renderPanel(); }
function closePanel() { openId = null; creating = false; dirty = false; $('panel').hidden = true; $('scrim').hidden = true; }
function renderPanel() {
  const blank = { board, title: '', category: '', status: '요청', priority: '중', requester: myRequester(), assignee: isIn() ? '' : '허미라 책임', requested_at: today(), due_at: '', description: '' };
  const r = creating ? blank : reqs.find(x => x.id === openId);
  if (!r) { closePanel(); return; }
  const inB = (r.board || 'bmit') === 'in';
  const slot = (key, title, hint) => {
    const kept = [...(r[key] || [])];
    const pick = picker('사진 추가', true);
    const el = h('div', { class: 'slot', onpaste: e => { const fs = pastedImages(e); if (fs.length) { e.preventDefault(); pick.add(fs); } } },
      h('div', { class: 'slot-head' }, h('b', null, title), h('span', { class: 'cat' }, hint)),
      kept.length ? thumbs(kept, p => { kept.splice(kept.indexOf(p), 1); dirty = true; }) : null,
      pick.el);
    dropzone(el, pick.add);
    return { key, kept, pick, el };
  };
  const attach = (() => {
    const kept = [...(r.files || [])];
    const pick = picker('파일 첨부', true, true);
    const el = h('div', { class: 'slot attach' }, h('div', { class: 'slot-head' }, h('b', null, '첨부 파일'), h('span', { class: 'cat' }, '기획서, 엑셀, PDF 등')),
      kept.length ? fileList(kept, e => { kept.splice(kept.indexOf(e), 1); dirty = true; }) : null, pick.el);
    dropzone(el, pick.add);
    return { kept, pick, el };
  })();
  attachSlot = attach;
  photoSlots = { before: slot('images_before', '변경 전', '지금 화면, 문제 상황'), after: slot('images_after', '변경 후', '원하는 모습, 완료 결과') };
  const inp = (id, v, type = 'text', extra = {}) => h('input', Object.assign({ id, type, value: v || '', oninput: () => { dirty = true; } }, extra));
  const saveMsg = h('span', { class: 'saved' });
  const form = h('form', { style: 'display:flex;flex-direction:column;gap:12px', onsubmit: e => { e.preventDefault(); saveReq(e.submitter && e.submitter.dataset.hide === '1'); } },
    field('요청 제목', inp('p-title', r.title, 'text', { required: true, maxlength: 200, placeholder: '예: 회원가입 화면 휴대폰 인증 추가' })),
    h('div', { class: 'grid2' },
      field('상태', sel('p-status', STATUSES, r.status)),
      field('우선순위', sel('p-prio', PRIOS, r.priority)),
      field('분류', inp('p-cat', r.category, 'text', { list: 'cats', placeholder: inB ? '업무 요청 / 개발 요청 / 자료 요청' : '기능 개선 / 오류 수정 / 신규 개발' })),
      field(inB ? '요청자' : '요청자 (장학문구사)', inp('p-req', r.requester, 'text', { placeholder: '부서 또는 이름' })),
      field(inB ? '담당 직원' : 'BMIT 담당', asgSelect(r.assignee)),
      h('div'),
      field('요청일', inp('p-reqat', r.requested_at, 'date')),
      field('기한', inp('p-due', r.due_at, 'date'))),
    field('상세 내용', dropzone(h('textarea', { id: 'p-desc', class: 'big', oninput: () => { dirty = true; }, onpaste: e => { const fs = pastedImages(e); if (fs.length) { e.preventDefault(); photoSlots.before.pick.add(fs); } }, placeholder: '배경, 원하는 결과, 참고 화면 등을 자세히 적어 주세요. 화면 캡처를 붙여넣거나(Ctrl+V) 사진을 끌어다 놓으면 변경 전 사진으로 올라갑니다.' }, r.description || ''), fs => photoSlots.before.pick.add(fs))),
    h('div', { class: 'photo-slots' }, photoSlots.before.el, photoSlots.after.el),
    attach.el,
    field('참고 링크 (한 줄에 하나씩)', h('textarea', { id: 'p-links', class: 'links', oninput: () => { dirty = true; }, placeholder: 'https://… 참고 사이트, 기획 문서, 디자인 시안 주소' }, (r.links || []).join('\n'))),
    (r.links || []).length ? h('div', { class: 'linklist' }, r.links.map(u => /^https?:\/\//i.test(u) ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u) : h('span', null, u))) : null,
    h('datalist', { id: 'cats' }, (inB ? IN_CATS : CATS).map(c => h('option', { value: c }))),
    h('div', { class: 'row end' },
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'submit', 'data-hide': '0' }, creating ? '요청 등록' : r.hidden ? '공개하고 저장' : '변경 저장'),
        isOurs() && !inB ? h('button', { class: 'btn', type: 'submit', 'data-hide': '1', title: '비엠아이티에는 보이지 않게 저장합니다' }, creating || r.hidden ? '임시저장' : '숨기기') : null,
        saveMsg),
      !creating && isAdmin() ? delBtn(r) : null));
  let chatCol = null;
  const body = h('div', { class: 'p-body' }, r.hidden ? h('div', { class: 'hidden-note' }, '임시저장(숨김) 상태입니다. 장학문구사 참여자만 보고, 비엠아이티에는 보이지 않습니다. 다 쓰면 "공개하고 저장"을 눌러 주세요.') : null, form);
  if (!creating) {
    if (r.updated_at) body.append(h('div', { class: 'cat' }, '마지막 수정 ' + fmtTime(r.updated_at) + (r.updated_by ? ' · ' + nameOf(r.updated_by) : '')));
    const pc = buildChat(r.id);
    chatCol = h('section', { class: 'chat-col', 'aria-label': '장학톡' }, h('div', { class: 'chat-head' }, h('b', null, '💬 장학톡'), h('span', { class: 'cat' }, inB ? '이 건에 대한 사내 대화' : '이 건에 대한 장학문구사 · 비엠아이티 대화')), pc.log, pc.form);
    setTimeout(() => pc.update(true), 0);
  }
  $('panel').replaceChildren(
    h('div', { class: 'p-head' },
      h('div', { style: 'min-width:0' }, h('div', { class: 'eyebrow mono' }, creating ? '새 요청' : code(r)), h('h2', { style: 'font-size:17px' }, creating ? (inB ? '새 사내 업무 요청' : 'BMIT에 새 개발 요청') : r.title)),
      h('button', { class: 'btn', onclick: closePanel }, '닫기')),
    h('div', { class: 'p-main' + (chatCol ? ' with-chat' : '') }, body, chatCol));
  $('panel').hidden = false; $('scrim').hidden = false;
}
const seenKey = rid => 'bmit-seen-' + rid;
function replyState(r) {
  if (!me || r.hidden || r.status === '완료' || r.status === '보류') return null;
  const cs = comments.filter(c => c.request_id === r.id);
  if ((r.board || 'bmit') === 'in') {
    const mine = r.created_by === email, asg = !!(me.name && r.assignee && r.assignee.startsWith(me.name));
    if (!cs.length) return asg && !mine ? 'need' : mine && r.assignee && !asg ? 'wait' : null;
    const last = cs.reduce((a, c) => c.created_at > a.created_at ? c : a);
    if (last.author_email === email) return 'wait';
    return mine || asg || cs.some(c => c.author_email === email) ? 'need' : null;
  }
  if (!cs.length) return me.side === 'BMIT' ? 'need' : 'wait';
  const last = cs.reduce((a, c) => c.created_at > a.created_at ? c : a);
  return last.side !== me.side ? 'need' : 'wait';
}
function replyTag(r) {
  const st = replyState(r);
  if (st === 'need') return h('span', { class: 'need-reply', title: '상대편 글에 아직 답하지 않았습니다 · 더블클릭하면 대화창' }, '답변 필요');
  if (st === 'wait') return h('span', { class: 'need-reply wait', title: '상대편 답변을 기다리는 중입니다' }, '답변 요청');
  return null;
}
function unreadCount(rid) {
  let seen = ''; try { seen = localStorage.getItem(seenKey(rid)) || ''; } catch (e) {}
  return comments.filter(c => c.request_id === rid && c.author_email !== email && c.created_at > seen).length;
}
function markSeen(rid) {
  const cs = comments.filter(c => c.request_id === rid);
  if (cs.length) try { localStorage.setItem(seenKey(rid), cs.map(c => c.created_at).sort().pop()); } catch (e) {}
}
const chats = new Set();
function buildChat(rid, showReq) {
  const log = h('div', { class: 'chat' });
  const cpick = picker('📎 파일·사진', false, true);
  const ta = h('textarea', { class: 'cm-body', rows: 1, placeholder: '메시지 입력', maxlength: 4000,
    oninput: () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; },
    onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (e.isComposing || e.keyCode === 229 || e.repeat) return; form.requestSubmit(); } },
    onpaste: e => { const fs = pastedImages(e); if (fs.length) { e.preventDefault(); cpick.add(fs); } } });
  const form = dropzone(h('form', { class: 'chat-form', onsubmit: e => { e.preventDefault(); addComment(rid, ta, cpick, form.querySelector('.send')); } },
    cpick.el,
    h('div', { class: 'chat-input' }, ta, h('button', { class: 'btn primary send', type: 'submit' }, '보내기')),
    h('div', { class: 'cat' }, orgLabel(me.side, me.team) + ' · ' + (me.name || email) + ' 이름으로 보내집니다 · Enter 보내기, Shift+Enter 줄바꿈')), cpick.add);
  let shown = -1;
  const inst = { rid, log, form, ta, update(force) {
    if (!log.isConnected) { chats.delete(inst); return; }
    const cs = comments.filter(c => c.request_id === rid).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const r = reqs.find(x => x.id === rid);
    const sig = cs.length + '|' + (showReq && r ? r.updated_at + r.status + (r.files || []).length + (r.images_before || []).length + (r.images_after || []).length : '');
    if (!force && shown === sig) return;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    shown = sig;
    log.replaceChildren();
    if (showReq && r) log.append(reqCard(r));
    if (!cs.length) log.append(h('div', { class: 'chat-empty' }, '아직 대화가 없습니다. 회의 내용, 질문, 견적, 일정 변경 등을 남겨 보세요.'));
    let day = '';
    for (const c of cs) {
      const d = new Date(c.created_at);
      const dd = d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + '일월화수목금토'[d.getDay()] + '요일';
      if (dd !== day) { day = dd; log.append(h('div', { class: 'chat-day' }, h('span', null, dd))); }
      const mine = c.author_email === email;
      const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      const right = mine || (r && (r.board || 'bmit') === 'bmit' && c.side === me.side);
      log.append(h('div', { class: 'msg' + (mine ? ' mine' : right ? ' mine-side' : '') + (c.side === 'BMIT' ? ' bmit' : ' ours') },
        mine ? null : h('div', { class: 'who' }, h('b', null, c.author_name || c.author_email), ' ', h('span', null, orgLabel(c.side, c.author_team))),
        h('div', { class: 'line' },
          h('div', { class: 'bubble' },
            c.body ? h('div', { class: 'txt' }, c.body) : null,
            (c.images || []).length ? thumbs(c.images) : null,
            (c.files || []).length ? fileList(c.files) : null),
          h('div', { class: 'side-info' }, h('span', { class: 'time' }, time), mine || isAdmin() ? cmDel(c) : null))));
    }
    if (force || nearBottom) log.scrollTop = log.scrollHeight;
    markSeen(rid);
  } };
  chats.add(inst);
  return inst;
}
function updateChats() { for (const c of [...chats]) c.update(); }

/* 목록 오른쪽 장학톡: 대화창 최대 3개 */
const MAX_TALKS = 3;
let paneRids = [], paneWins = [], paneMode = 'list';
const wide = () => window.matchMedia('(min-width:1180px)').matches;
function lastTalk(rid) { return comments.filter(c => c.request_id === rid).map(c => c.created_at).sort().pop() || ''; }
function renderPane(force) {
  const pane = $('talk-pane'); if (!pane) return;
  paneRids = paneRids.filter(id => bReqs().some(r => r.id === id));
  if (paneMode === 'list' || !paneRids.length) { paneMode = 'list'; paneWins = []; renderRoomList(pane); return; }
  const same = paneWins.length === paneRids.length && paneWins.every((w, i) => w.rid === paneRids[i] && w.chat.log.isConnected);
  if (!force && same && pane.querySelector('.talk-win')) { paneWins.forEach(w => { w.chat.update(); const r = reqs.find(x => x.id === w.rid); if (r) w.title.textContent = code(r) + ' ' + r.title; }); return; }
  paneWins = paneRids.map(rid => {
    const r = reqs.find(x => x.id === rid);
    const chat = buildChat(rid, true);
    const title = h('button', { type: 'button', class: 'win-title', title: '상세 보기', onclick: () => openReq(rid) }, code(r) + ' ' + r.title);
    const el = h('div', { class: 'talk-win' + (r.hidden ? ' hid' : '') },
      h('div', { class: 'win-head' }, title, h('button', { type: 'button', class: 'win-x', title: '대화창 닫기', 'aria-label': '대화창 닫기', onclick: () => { paneRids = paneRids.filter(x => x !== rid); renderPane(true); renderRows(); } }, '×')),
      chat.log, chat.form);
    return { rid, chat, el, title };
  });
  pane.replaceChildren(
    h('div', { class: 'pane-top' }, h('button', { type: 'button', class: 'back', onclick: () => { paneMode = 'list'; renderPane(true); renderRows(); } }, '‹ 대화 목록'), h('span', { class: 'cat' }, '최대 ' + MAX_TALKS + '개까지 함께 열려요')),
    ...(paneWins.length ? paneWins.map(w => w.el) : [h('div', { class: 'chat-empty pane-empty' }, bReqs().length ? '목록에서 요청을 더블클릭하면 여기에 대화창이 열립니다.' : '요청을 등록하면 건마다 대화할 수 있습니다.')]));
  pane.dataset.n = paneWins.length;
  paneWins.forEach(w => w.chat.update(true));
}
function roomTime(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) { const hh = d.getHours(); return (hh < 12 ? '오전 ' : '오후 ') + ((hh % 12) || 12) + ':' + String(d.getMinutes()).padStart(2, '0'); }
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '어제';
  return (d.getMonth() + 1) + '/' + d.getDate();
}
let roomQuery = '';
function renderRoomList(pane) {
  const ae = document.activeElement, refocus = ae && ae.classList && ae.classList.contains('room-search') ? ae.selectionStart : -1;
  const rooms = bReqs().map(r => {
    const cs = comments.filter(c => c.request_id === r.id);
    const last = cs.reduce((a, c) => !a || c.created_at > a.created_at ? c : a, null);
    return { r, n: cs.length, last, at: last ? last.created_at : (r.updated_at || r.created_at || ''), unread: unreadCount(r.id) };
  }).filter(x => !roomQuery || (code(x.r) + ' ' + x.r.title).toLowerCase().includes(roomQuery.toLowerCase()))
    .sort((a, b) => isClosed(a.r) - isClosed(b.r) || needFirst(a.r) - needFirst(b.r) || String(b.r.requested_at || '').localeCompare(String(a.r.requested_at || '')) || (b.r.no || 0) - (a.r.no || 0));
  const search = h('input', { type: 'search', class: 'room-search', placeholder: '대화방 검색', value: roomQuery,
    oninput: e => { roomQuery = e.target.value; renderRoomList(pane); } });
  const list = h('div', { class: 'rooms' });
  for (const x of rooms) {
    const r = x.r, L = x.last;
    const preview = !L ? '아직 대화가 없습니다' : (L.side === 'BMIT' || L.author_email !== email ? (L.author_name || '') + ': ' : '나: ') +
      (L.body ? L.body.split('\n')[0] : (L.images || []).length ? '📷 사진' : (L.files || []).length ? '📎 ' + fileName(L.files[0]) : '');
    list.append(h('button', { type: 'button', class: 'room' + (r.hidden ? ' hid' : '') + (x.unread ? ' has-unread' : ''), onclick: () => talkTo(r.id), title: code(r) + ' ' + r.title },
      h('span', { class: 'avatar st-bg-' + r.status }, h('small', null, r.board === 'in' ? 'JH' : 'BM'), String(r.seq || r.no).padStart(3, '0')),
      h('span', { class: 'room-main' },
        h('span', { class: 'room-name' }, replyTag(r), h('b', null, r.title), x.n ? h('span', { class: 'room-n' }, x.n) : null),
        h('span', { class: 'room-prev' }, preview)),
      h('span', { class: 'room-side' }, h('span', { class: 'room-time' }, roomTime(x.at)), x.unread ? h('span', { class: 'unread' }, x.unread) : null)));
  }
  if (!rooms.length) list.append(h('div', { class: 'chat-empty pane-empty' }, bReqs().length ? '검색 결과가 없습니다.' : '요청을 등록하면 건마다 대화방이 생깁니다.'));
  pane.replaceChildren(h('div', { class: 'pane-top' }, h('b', null, '💬 장학톡'), h('span', { class: 'cat' }, '요청마다 대화방이 하나씩 있어요')), h('div', { class: 'room-search-wrap' }, search), list);
  pane.dataset.n = 0;
  if (refocus >= 0) { search.focus(); search.setSelectionRange(refocus, refocus); }
}
function talkTo(rid) {
  if (wide()) {
    paneRids = [rid, ...paneRids.filter(x => x !== rid)].slice(0, MAX_TALKS); paneMode = 'chat';
    renderPane(true); renderRows();
    const w = paneWins.find(x => x.rid === rid); if (w) w.chat.ta.focus();
  } else { openReq(rid); setTimeout(() => { const l = document.querySelector('#panel .chat-col'); if (l) { l.scrollIntoView({ block: 'start' }); l.querySelector('textarea').focus(); } }, 50); }
}
function reqCard(r) {
  const imgs = [...(r.images_before || []), ...(r.images_after || [])];
  const dd = dday(r.due_at, r.status);
  const desc = (r.description || '').trim();
  const long = desc.split('\n').length > 6 || desc.length > 300;
  const descEl = desc ? h('div', { class: 'rc-desc' + (long ? ' clamp' : '') }, desc) : h('div', { class: 'rc-desc cat' }, '상세 내용 없음');
  const more = long ? h('button', { type: 'button', class: 'linkbtn rc-more', onclick: () => { descEl.classList.toggle('clamp'); more.textContent = descEl.classList.contains('clamp') ? '더보기' : '접기'; } }, '더보기') : null;
  return h('div', { class: 'req-card' },
    h('div', { class: 'rc-top' }, h('span', { class: 'pill st-' + r.status }, r.status), h('span', { class: 'rc-code' }, code(r)), h('span', { class: 'pr pr-' + r.priority }, '우선 ' + r.priority)),
    h('div', { class: 'rc-title' }, r.title),
    h('div', { class: 'rc-meta' }, [r.requester && '요청 ' + r.requester, r.assignee && '담당 ' + r.assignee, r.requested_at && '요청일 ' + r.requested_at, r.due_at && '기한 ' + r.due_at + (dd ? ' (' + dd.t + ')' : '')].filter(Boolean).join(' · ')),
    descEl, more,
    imgs.length ? thumbs(imgs) : null,
    (r.files || []).length ? fileList(r.files) : null,
    (r.links || []).length ? h('div', { class: 'linklist' }, r.links.map(u => /^https?:\/\//i.test(u) ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u) : h('span', null, u))) : null,
    h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { type: 'button', class: 'linkbtn', onclick: () => openReq(r.id) }, '상세 보기·수정 ›')));
}
function nameOf(em) { const m = members.find(x => x.email === em); return m ? m.name || em : em; }
function confirmBtn(label, armedLabel, action, style) {
  let armed = false;
  const b = h('button', { class: 'btn danger', type: 'button', style, onclick: async () => {
    if (!armed) { armed = true; b.classList.add('armed'); b.textContent = armedLabel; setTimeout(() => { armed = false; b.classList.remove('armed'); b.textContent = label; }, 4000); return; }
    b.disabled = true;
    try { await action(); } catch (e) { b.disabled = false; }
  } }, label);
  return b;
}
const delBtn = r => confirmBtn('삭제', '한 번 더 누르면 삭제', async () => { await run(sb.from('requests').delete().eq('id', r.id), '삭제하지 못했습니다'); closePanel(); });
const cmDel = c => confirmBtn('지우기', '한 번 더', () => run(sb.from('comments').delete().eq('id', c.id), '메시지를 지우지 못했습니다'), '');
const isOurs = () => !!(me && me.side === '우리');
async function saveReq(hide) {
  const v = id => $(id).value.trim();
  const data = { title: v('p-title'), category: v('p-cat'), status: $('p-status').value, priority: $('p-prio').value,
    requester: v('p-req'), assignee: v('p-asg'), requested_at: $('p-reqat').value || null, due_at: $('p-due').value || null, description: $('p-desc').value,
    hidden: !!hide,
    links: $('p-links').value.split('\n').map(x => x.trim()).filter(Boolean).map(x => /^[\w.-]+\.[a-z]{2,}/i.test(x) && !/^https?:/i.test(x) ? 'https://' + x : x).slice(0, 20) };
  if (!data.title) return;
  const slots = photoSlots;
  const busy = slots.before.pick.files.length + slots.after.pick.files.length + attachSlot.pick.files.length;
  const btn = $('panel').querySelector('form button[data-hide="' + (hide ? 1 : 0) + '"]');
  const label = btn ? btn.textContent : '';
  const wasNew = creating;
  if (btn) { btn.disabled = true; btn.textContent = busy ? '사진 올리는 중…' : '저장 중…'; }
  try {
    let id = openId;
    if (creating) {
      const rows = await run(sb.from('requests').insert(Object.assign({ board }, data)).select(), '등록하지 못했습니다');
      id = rows[0].id; reqs = [rows[0], ...reqs]; creating = false; openId = id;
    }
    const upd = {};
    for (const s of [slots.before, slots.after]) upd[s.key] = [...s.kept, ...await uploadImages(id, s.pick.files)];
    const att = await uploadAll(id, attachSlot.pick.files);
    if (att.images.length) upd.images_before = [...upd.images_before, ...att.images];
    upd.files = [...attachSlot.kept, ...att.files];
    await run(sb.from('requests').update(Object.assign(data, upd)).eq('id', id), '저장하지 못했습니다');
    const i = reqs.findIndex(x => x.id === id); if (i >= 0) reqs[i] = Object.assign({}, reqs[i], data);
    dirty = false; closePanel(); render();
    toast(hide ? (wasNew ? '임시저장했습니다 (비엠아이티에는 안 보임)' : '숨겼습니다 (비엠아이티에는 안 보임)') : wasNew ? '요청을 등록했습니다' : '저장했습니다');
  } catch (e) { if (btn) { btn.disabled = false; btn.textContent = label; } }
}
async function addComment(rid, ta, pick, btn) {
  if (ta.dataset.sending) return;
  const body = ta.value.trim(); if (!body && !pick.files.length) return;
  const files = pick.files.slice();
  ta.dataset.sending = '1'; ta.value = ''; pick.clear(); ta.style.height = 'auto';
  if (btn) { btn.disabled = true; btn.textContent = '올리는 중…'; }
  try {
    const up = await uploadAll(rid, files);
    await run(sb.from('comments').insert(Object.assign({ request_id: rid, body, images: up.images }, up.files.length ? { files: up.files } : {})), '기록을 남기지 못했습니다');
  } catch (e) { if (!ta.value) ta.value = body; pick.add(files); }
  finally { delete ta.dataset.sending; ta.focus(); if (btn) { btn.disabled = false; btn.textContent = '보내기'; } }
}

/* ---------- 수요조사 ---------- */
function renderSurvey() {
  const L = $('sv-list'); L.replaceChildren();
  if (!items.length) { L.append(h('div', { class: 'empty' }, loaded ? '아직 수요 항목이 없습니다. 위에서 첫 아이디어를 올려 주세요.' : '불러오는 중입니다…')); return; }
  const cnt = id => votes.filter(v => v.survey_id === id).length;
  const list = [...items].sort((a, b) => (!!a.converted_to - !!b.converted_to) || cnt(b.id) - cnt(a.id) || b.created_at.localeCompare(a.created_at));
  for (const it of list) {
    const mine = votes.some(v => v.survey_id === it.id && v.email === email);
    const conv = it.converted_to && reqs.find(r => r.id === it.converted_to);
    const voters = votes.filter(v => v.survey_id === it.id).map(v => nameOf(v.email));
    L.append(h('div', { class: 'sv-item' },
      h('button', { class: 'vote', 'aria-pressed': String(mine), onclick: () => toggleVote(it.id, mine), title: voters.join(', ') || '필요하다고 표시' },
        h('span', { class: 'n' }, cnt(it.id)), h('span', { class: 'l' }, '필요해요')),
      h('div', { style: 'min-width:0' }, h('div', { class: 'ttl' }, it.title), it.description ? h('div', null, it.description) : null,
        h('div', { class: 'sv-meta' }, nameOf(it.created_by) + ' · ' + it.created_at.slice(0, 10), conv ? ' · 요청 ' + code(conv) + '로 전환됨' : '')),
      h('div', { class: 'sv-actions' },
        conv ? h('button', { class: 'btn', onclick: () => { showTab('req'); openReq(conv.id); } }, '요청 보기')
          : h('button', { class: 'btn', onclick: () => convert(it) }, '요청으로 전환'),
        !conv && (it.created_by === email || isAdmin()) ? confirmBtn('삭제', '한 번 더', () => run(sb.from('survey').delete().eq('id', it.id), '삭제하지 못했습니다'), 'padding:4px 10px;font-size:12px') : null)));
  }
}
async function toggleVote(id, mine) {
  try {
    if (mine) await run(sb.from('votes').delete().eq('survey_id', id).eq('email', email), '반영하지 못했습니다');
    else await run(sb.from('votes').insert({ survey_id: id }), '반영하지 못했습니다');
  } catch (e) {}
}
async function convert(it) {
  try {
    const rows = await run(sb.from('requests').insert({ title: it.title, description: it.description || '', from_survey: it.id, requester: myRequester() }).select(), '전환하지 못했습니다');
    await run(sb.from('survey').update({ converted_to: rows[0].id }).eq('id', it.id), '전환 표시를 남기지 못했습니다');
    reqs = [rows[0], ...reqs]; showTab('req'); openReq(rows[0].id);
  } catch (e) {}
}
$('sv-form').addEventListener('submit', async e => {
  e.preventDefault();
  const t = $('sv-title').value.trim(); if (!t) return;
  try { await run(sb.from('survey').insert({ title: t, description: $('sv-desc').value.trim() }), '추가하지 못했습니다'); $('sv-title').value = ''; $('sv-desc').value = ''; } catch (err) {}
});

/* ---------- 참여자 (관리자) ---------- */
function renderMembers() {
  const tb = $('mem-rows'); tb.replaceChildren();
  members.forEach((m, i) => tb.append(h('tr', { style: 'cursor:default' },
    h('td', { class: 'mono' }, i + 1),
    h('td', null, m.name || '—'), h('td', { class: 'mono', style: 'font-size:13px' }, m.email),
    h('td', null, h('span', { class: 'side-badge' + (m.side === 'BMIT' ? ' bmit' : '') }, orgLabel(m.side, m.team))),
    h('td', null, m.is_admin ? '관리자' : '참여자'),
    h('td', null, m.email === email ? h('span', { class: 'cat' }, '나') : confirmBtn('내보내기', '한 번 더', () => run(sb.from('members').delete().eq('email', m.email), '내보내지 못했습니다'), 'padding:4px 10px;font-size:12px')))));
}
$('mem-form').addEventListener('submit', async e => {
  e.preventDefault();
  const row = { email: $('m-email').value.trim().toLowerCase(), name: $('m-name').value.trim(), side: $('m-side').value, team: $('m-team').value.trim(), is_admin: $('m-admin').checked };
  if (row.email === email) row.is_admin = true;
  try { await run(sb.from('members').upsert(row), '추가하지 못했습니다'); $('m-email').value = ''; $('m-name').value = ''; $('m-team').value = ''; $('m-admin').checked = false; } catch (err) {}
});

/* ---------- 공통 ---------- */
function render() {
  renderStrip(); renderRows(); renderSurvey(); renderMembers();
  $('cnt-req').textContent = reqs.filter(r => (r.board || 'bmit') === 'bmit').length; $('cnt-in').textContent = reqs.filter(r => r.board === 'in').length; $('tab-in').hidden = !isOurs(); $('cnt-sv').textContent = items.length; $('cnt-mem').textContent = members.length;
  $('tab-mem').hidden = !isAdmin();
  if (!$('panel').hidden && !creating && !dirty && !$('panel').contains(document.activeElement)) renderPanel();
  updateChats(); renderPane();
}
function showTab(t) {
  if (t === 'in' && !isOurs()) t = 'req';
  for (const k of ['req', 'in', 'sv', 'mem']) $('tab-' + k).setAttribute('aria-selected', String(k === t));
  for (const k of ['req', 'sv', 'mem']) $('view-' + k).hidden = k !== (t === 'in' ? 'req' : t);
  const nb = t === 'in' ? 'in' : 'bmit';
  if (nb !== board) { board = nb; filter = '전체'; paneRids = []; paneMode = 'list'; closePanel(); }
  $('th-asg').textContent = isIn() ? '담당' : 'BMIT 담당';
  $('new-req').textContent = isIn() ? '새 업무 등록' : '새 요청 등록';
  $('pg-title').textContent = isIn() ? '사내 업무 현황' : '비엠아이티 개발협의 현황';
  $('pg-sub').textContent = isIn() ? '장학문구사 직원끼리 주고받는 업무 요청, 개발 요청, 진행 상황 (비엠아이티에는 보이지 않음)' : '장학문구사 · 비엠아이티 개발 요청, 진행 상황, 협의 기록';
  try { localStorage.setItem('bmit-tab', t); } catch (e) {}
  if (loaded) render();
}
$('tab-req').onclick = () => showTab('req');
$('tab-in').onclick = () => showTab('in');
$('tab-sv').onclick = () => showTab('sv');
$('tab-mem').onclick = () => showTab('mem');
$('q').addEventListener('input', e => { query = e.target.value; renderRows(); });
$('new-req').onclick = newReq;
$('scrim').onclick = closePanel;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('panel').hidden) closePanel(); });

async function enter(session) {
  if (!session) {
    me = null; email = ''; loaded = false;
    if (channel) { sb.removeChannel(channel); channel = null; }
    $('view-app').hidden = true; $('view-login').hidden = false; closePanel();
    return;
  }
  email = (session.user.email || '').toLowerCase();
  const { data, error } = await sb.from('members').select('*').eq('email', email).maybeSingle();
  if (error || !data) {
    await sb.auth.signOut();
    $('l-err').textContent = '등록되지 않은 이메일입니다. 관리자에게 참여자 등록을 요청해 주세요.';
    return;
  }
  me = data;
  $('who').textContent = (me.name || email) + ' (' + orgLabel(me.side, me.team) + ')' + ' 님';
  $('view-login').hidden = true; $('view-app').hidden = false;
  let tab = 'req'; try { tab = localStorage.getItem('bmit-tab') || 'req'; } catch (e) {}
  showTab(tab === 'mem' && !me.is_admin ? 'req' : tab);
  render(); await loadAll(); subscribe();
}

(function start() {
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || /YOUR_/.test(cfg.supabaseUrl) || !window.supabase) {
    $('view-login').hidden = false;
    $('l-err').textContent = '사이트 설정(config.js)이 아직 끝나지 않았습니다.';
    $('l-submit').disabled = true;
    return;
  }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true } });
  let current = undefined;
  sb.auth.onAuthStateChange((_evt, session) => {
    const id = session ? session.user.id : null;
    if (id === current) return;
    current = id;
    setTimeout(() => enter(session), 0);
  });
})();
