'use strict';
// Tuna Republik · Files & Prompts (website page /files).
// - Every person signs in with their OWN Supabase account (not the shared POS device account). What they can do comes from
//   public.user_permissions (role + departments), enforced by row-level security in the database, not by this page.
// - Data: public.prompts / prompt_versions / prompt_favorites / prompt_categories, public.documents / document_versions /
//   document_categories, public.departments, public.user_permissions, public.audit_logs (migrations trfm_01 … trfm_05).
// - Files: private Supabase Storage bucket 'tr-documents', one folder per document (<document id>/v<n>-<time>-<name>).
//   Downloads and previews use short-lived signed URLs. The key below is the public anon key, not a secret.
(() => {
  const URL_ = 'https://bkecnvjjwotbpretrcxm.supabase.co';
  const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJrZWNudmpqd290YnByZXRyY3htIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIzNTMyMDksImV4cCI6MjEwNzkyOTIwOX0.yoh_sq9QViuueAAM1iBv60TC80ZcDOG_dl1s7kPXyno';
  const BUCKET = 'tr-documents', MAX_BYTES = 50 * 1024 * 1024, QUOTA = 1024 ** 3, LIMIT = 300;
  const PAGE_URL = location.origin + '/files';
  const $app = document.getElementById('app'), $modal = document.getElementById('modal-root'), $toast = document.getElementById('toast');
  if (!globalThis.supabase?.createClient) { $app.innerHTML = '<p class="empty">Could not load. Check the internet connection and reload.</p>'; return; }
  const sb = globalThis.supabase.createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'trfm.sb.auth' } });

  // ---------- helpers ----------
  const NL = String.fromCharCode(10), BS = String.fromCharCode(92);   // this file avoids backslashes (the deploy connector rewrites them)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dtf = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' });
  const df = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' });
  const when = (t) => (t ? dtf.format(new Date(t)) : '—');
  const day = (t) => (t ? df.format(new Date(t)) : '—');
  const bytes = (n) => { n = Number(n) || 0; if (n < 1024) return n + ' B'; const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3); return (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + ' ' + u[i]; };
  const num = (n) => Number(n || 0).toLocaleString('en-PH');
  const tagsOf = (s) => [...new Set(String(s || '').split(NL).join(',').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 30);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15); return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
  const safeName = (n) => String(n).normalize('NFKD').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'file';
  const isNet = (e) => /fetch|network|load failed|timeout|offline/i.test(String(e?.message ?? e ?? ''));
  function friendly(e) {
    const m = String(e?.message ?? e ?? 'Something went wrong');
    if (isNet(e)) return 'No internet connection. Try again when online.';
    if (e?.code === '42501' || /row-level security|permission denied|not allowed/i.test(m)) return /^(Only|Not allowed|The uploaded)/.test(m) ? m : 'You do not have permission to do that.';
    if (/duplicate key/i.test(m)) return 'That name is already used.';
    if (/payload too large|exceeded the maximum/i.test(m)) return 'The file is larger than 50 MB.';
    if (/mime type .* is not supported/i.test(m)) return 'That file type is not allowed.';
    return m;
  }
  let toastTimer = 0;
  function toast(msg) { $toast.textContent = msg; $toast.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $toast.classList.remove('on'), 2600); }

  // File types the private bucket accepts (same list as the bucket's allowed_mime_types)
  const TYPES = {
    pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', zip: 'application/zip',
  };
  const ACCEPT = Object.keys(TYPES).map((x) => '.' + x).join(',');
  const extOf = (n) => (String(n).match(/[.]([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  const TYPE_LOOK = { pdf: ['PDF', '#c0282d'], doc: ['DOC', '#2a78d6'], docx: ['DOC', '#2a78d6'], xls: ['XLS', '#0a7a0a'], xlsx: ['XLS', '#0a7a0a'], csv: ['CSV', '#1baf7a'], txt: ['TXT', '#52514e'], ppt: ['PPT', '#d95926'], pptx: ['PPT', '#d95926'], jpg: ['IMG', '#8a4a12'], jpeg: ['IMG', '#8a4a12'], png: ['IMG', '#8a4a12'], webp: ['IMG', '#8a4a12'], gif: ['IMG', '#8a4a12'], zip: ['ZIP', '#6b5b95'] };
  const ftype = (name) => { const [t, c] = TYPE_LOOK[extOf(name)] ?? ['FILE', '#898781']; return `<span class="ftype" style="background:${c}" aria-hidden="true">${t}</span>`; };
  const previewKind = (name) => { const x = extOf(name); return ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(x) ? 'image' : x === 'pdf' ? 'pdf' : x === 'txt' ? 'text' : ['csv', 'xls', 'xlsx'].includes(x) ? 'sheet' : x === 'docx' ? 'docx' : null; };

  // ---------- state ----------
  const S = {
    ready: false, session: null, me: undefined, view: 'dashboard', sub: 'people',
    depts: [], pcats: [], dcats: [], dash: null, prompts: [], favs: new Set(), docs: [], pending: [], perms: [], audit: [], companies: [], branches: [],
    pf: { q: '', dept: '', cat: '', fav: false, arch: false }, df: { q: '', company: '', dept: '', branch: '', cat: '', status: '', arch: false },
    loading: false, err: '',
  };
  const role = () => S.me?.role ?? '';
  const isAdmin = () => ['super_admin', 'admin'].includes(role());
  const canManage = () => ['super_admin', 'admin', 'manager'].includes(role());
  const canEdit = () => ['super_admin', 'admin', 'manager', 'editor'].includes(role());
  const canApprove = () => !!S.me?.can_approve;
  const ROLE_LABEL = { super_admin: 'Super admin', admin: 'Administrator', manager: 'Manager', editor: 'Editor', viewer: 'Viewer' };
  const ROLE_HELP = {
    viewer: 'Sees approved files and prompts in their departments; copies prompts, previews and downloads files.',
    editor: 'Viewer + adds and edits prompts, uploads files and new versions (uploads wait for approval).',
    manager: 'Editor + uploads are approved at once, approves others’ uploads, archives files, manages categories.',
    admin: 'Manager + every department, deletes for good, manages people, departments and the audit log.',
    super_admin: 'Administrator + can add or change other administrators.',
  };
  const deptName = (id) => S.depts.find((d) => d.id === id)?.name ?? (id ? 'Unknown department' : 'Company-wide');
  const pcatName = (id) => S.pcats.find((c) => c.id === id)?.name ?? '';
  const dcatName = (id) => S.dcats.find((c) => c.id === id)?.name ?? '';
  const myDepts = () => (S.me?.all_departments ? S.depts : S.depts.filter((d) => (S.me?.department_ids ?? []).includes(d.id)));
  const opts = (list, val, first) => (first != null ? `<option value="">${esc(first)}</option>` : '') + list.map((o) => `<option value="${esc(o.id)}"${o.id === val ? ' selected' : ''}>${esc(o.name)}</option>`).join('');

  // ---------- data ----------
  const must = ({ data, error }) => { if (error) throw error; return data; };
  async function loadMe() {
    const { data, error } = await sb.rpc('tr_me');
    if (error) throw error;
    S.me = data && data.role ? data : null;
  }
  async function loadRefs() {
    const [d, p, c] = await Promise.all([
      sb.from('departments').select('id,name,code,company').order('name'),
      sb.from('prompt_categories').select('id,name,description').order('name'),
      sb.from('document_categories').select('id,name,description').order('name'),
    ]);
    S.depts = must(d); S.pcats = must(p); S.dcats = must(c);
  }
  async function loadDash() { S.dash = must(await sb.rpc('tr_dashboard')); }
  const words = (q) => String(q).toLowerCase().split(NL).join(' ').split(' ').map((w) => w.split(BS).join('').replace(/[%_]/g, '')).filter(Boolean).slice(0, 6);
  async function loadPrompts() {
    let q = sb.from('prompts').select('*').order('updated_at', { ascending: false }).limit(LIMIT);
    for (const w of words(S.pf.q)) q = q.ilike('search_text', `%${w}%`);
    if (S.pf.dept === '-') q = q.is('department_id', null); else if (S.pf.dept) q = q.eq('department_id', S.pf.dept);
    if (S.pf.cat) q = q.eq('category_id', S.pf.cat);
    q = q.eq('is_archived', !!S.pf.arch);
    const [rows, favs] = await Promise.all([q, sb.from('prompt_favorites').select('prompt_id')]);
    S.prompts = must(rows); S.favs = new Set(must(favs).map((f) => f.prompt_id));
  }
  async function loadDocs() {
    let q = sb.from('documents').select('*').order('updated_at', { ascending: false }).limit(LIMIT);
    for (const w of words(S.df.q)) q = q.ilike('search_text', `%${w}%`);
    if (S.df.company) q = q.eq('company', S.df.company);
    if (S.df.dept === '-') q = q.is('department_id', null); else if (S.df.dept) q = q.eq('department_id', S.df.dept);
    if (S.df.branch) q = q.eq('branch', S.df.branch);
    if (S.df.cat) q = q.eq('category_id', S.df.cat);
    if (S.df.status) q = q.eq('status', S.df.status);
    q = q.eq('is_archived', !!S.df.arch);
    S.docs = must(await q);
    await loadFacets();
  }
  async function loadFacets() {   // companies and branches already used, for the filter lists and suggestions
    const rows = must(await sb.from('documents').select('company,branch').limit(2000));
    S.companies = [...new Set(['Tuna Republik Group', ...rows.map((r) => r.company).filter(Boolean)])].sort();
    S.branches = [...new Set(rows.map((r) => r.branch).filter(Boolean))].sort();
  }
  async function loadPending() { S.pending = must(await sb.from('documents').select('*').eq('status', 'pending_approval').eq('is_archived', false).order('updated_at')); }
  async function loadPerms() { S.perms = must(await sb.from('user_permissions').select('*').order('email')); }
  async function loadAudit() { S.audit = must(await sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(300)); }
  const logEvent = (action, entity, id, details = {}) => sb.rpc('tr_log_event', { p_action: action, p_entity: entity, p_entity_id: String(id), p_details: details }).then(() => {}, () => {});

  async function loadView() {
    S.loading = true; S.err = ''; render();
    try {
      if (S.view === 'dashboard') await loadDash();
      else if (S.view === 'prompts') await loadPrompts();
      else if (S.view === 'files') await loadDocs();
      else if (S.view === 'approvals') await loadPending();
      else if (S.view === 'admin') { if (S.sub === 'people') await loadPerms(); if (S.sub === 'audit') await loadAudit(); }
    } catch (e) { S.err = friendly(e); }
    S.loading = false; render();
  }

  // ---------- navigation ----------
  const ICON = {
    dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
    prompts: '<path d="M4 5h16M4 10h16M4 15h10M4 20h7"/><path d="M17 15l4 4-4 4" transform="translate(0 -4)"/>',
    files: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    approvals: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
    admin: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  };
  function views() {
    const v = [['dashboard', 'Dashboard'], ['prompts', 'Prompt Library'], ['files', 'Files']];
    if (canApprove()) v.push(['approvals', 'Approvals']);
    if (canManage()) v.push(['admin', isAdmin() ? 'Admin' : 'Categories']);
    return v;
  }
  function go(view, sub) {
    if (!views().some(([k]) => k === view)) view = 'dashboard';
    S.view = view; if (sub) S.sub = sub;
    if (view === 'admin' && !isAdmin()) S.sub = 'lists';
    const h = '#' + view + (view === 'admin' ? '/' + S.sub : '');
    if (location.hash !== h) history.replaceState(null, '', h);
    loadView();
  }
  function fromHash() {
    const h = location.hash.slice(1);
    if (!h || h.includes('access_token') || h.includes('error')) return ['dashboard'];
    const [v, s] = h.split('/');
    return [v, s];
  }

  // ---------- rendering ----------
  function render() {
    const a = document.activeElement, keep = a && a.id && $app.contains(a) ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
    $app.innerHTML = !S.ready ? '<p class="muted" style="padding:40px 0;text-align:center">Loading Files &amp; Prompts…</p>'
      : !S.session ? authView() : S.me === null ? noAccessView() : S.me === undefined ? errorView() : shell();
    if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch { /* not a text field */ } } }
  }
  function shell() {
    const pendingN = S.dash?.pending_total ?? S.pending.length;
    const nav = views().map(([k, label]) => `<button class="tab" data-act="go" data-v="${k}"${S.view === k ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${esc(label)}${k === 'approvals' && pendingN ? `<span class="count">${pendingN}</span>` : ''}</button>`).join('');
    const body = { dashboard: viewDash, prompts: viewPrompts, files: viewFiles, approvals: viewApprovals, admin: viewAdmin }[S.view]();
    return `<header class="top"><div class="top-row"><div class="brand"><div class="logo">TR</div><div><b>Tuna Republik</b><span class="tiny">Files &amp; Prompts</span></div></div>
      <div class="row"><span class="who">${esc(S.me.name)} · ${esc(ROLE_LABEL[role()] ?? role())}</span><a class="btn sm" href="./">Main POS</a><button class="btn sm" data-act="signout">Sign out</button></div></div></header>
      <div class="shell"><nav class="tabs" aria-label="Files and Prompts sections">${nav}</nav><main id="main">${S.err ? `<div class="card" role="alert" style="border-color:var(--alert);color:var(--alert);margin-bottom:12px">${esc(S.err)} <button class="linkbtn" data-act="reload">Try again</button></div>` : ''}${body}</main></div>`;
  }
  const loadingRow = () => (S.loading ? '<p class="tiny" aria-live="polite">Loading…</p>' : '');

  // ----- dashboard -----
  function viewDash() {
    const d = S.dash;
    if (!d) return `<div class="head"><div><h1>Dashboard</h1></div></div>${loadingRow()}`;
    const used = Number(d.storage_bytes) || 0, pct = Math.min(100, (used / QUOTA) * 100);
    const maxDept = Math.max(1, ...d.by_department.map((x) => x.documents));
    const recentUp = d.recent_uploads.length ? d.recent_uploads.map((r) => `<div class="li">${ftype(r.file_name)}<div class="grow"><b>${esc(r.title)}</b><div class="tiny">${esc(r.file_name)} · v${r.version_no} · ${bytes(r.size_bytes)} · ${esc(r.uploaded_by_name ?? '')} · ${when(r.created_at)}</div></div><button class="btn xs" data-act="docOpen" data-id="${r.id}">Open</button></div>`).join('') : '<p class="empty">No uploads yet.</p>';
    const recentP = d.recent_prompts.length ? d.recent_prompts.map((p) => `<div class="li"><div class="grow"><b>${esc(p.title)}</b><div class="tiny">Used ${num(p.use_count)}× · last ${when(p.last_used_at)}</div></div><button class="btn xs" data-act="pCopy" data-id="${p.id}">Copy</button></div>`).join('') : '<p class="empty">No prompts copied yet. Copy one from the Prompt Library and it shows here.</p>';
    const dist = d.by_department.length ? `<div class="bars">${d.by_department.map((x) => `<div class="bar"><span>${esc(x.department)}</span><span class="track" aria-hidden="true"><i style="width:${(x.documents / maxDept) * 100}%"></i></span><span class="num tiny">${num(x.documents)} · ${bytes(x.bytes)}</span></div>`).join('')}</div>` : '<p class="empty">No documents yet.</p>';
    const pend = d.pending.length ? d.pending.map((p) => `<div class="li">${ftype(p.file_name)}<div class="grow"><b>${esc(p.title)}</b><div class="tiny">${esc(p.uploaded_by_name ?? '')} · ${when(p.updated_at)}</div></div>${canApprove() ? `<button class="btn xs" data-act="docOpen" data-id="${p.id}">Review</button>` : '<span class="pill warn">Waiting</span>'}</div>`).join('') : '<p class="empty">Nothing waiting for approval.</p>';
    return `<div class="head"><div><h1>Dashboard</h1><p class="muted">Everything you can see in your departments.</p></div><button class="btn sm" data-act="reload">Refresh</button></div>
      <div class="tiles">
        <div class="tile"><span class="k">Saved prompts</span><span class="v">${num(d.prompts_total)}</span><span class="tiny">not archived</span></div>
        <div class="tile"><span class="k">Documents</span><span class="v">${num(d.documents_total)}</span><span class="tiny">not archived</span></div>
        <div class="tile"><span class="k">Storage used</span><span class="v">${bytes(used)}</span><div class="meter" role="img" aria-label="${pct.toFixed(1)}% of 1 GB"><i style="width:${Math.max(pct, used ? 1 : 0)}%"></i></div><span class="tiny">${pct.toFixed(1)}% of the 1 GB free-plan storage · all versions</span></div>
        <div class="tile${d.pending_total ? ' warn' : ''}"><span class="k">Pending approvals</span><span class="v">${num(d.pending_total)}</span><span class="tiny">${canApprove() && d.pending_total ? '<button class="linkbtn" data-act="go" data-v="approvals">Review now</button>' : 'documents waiting'}</span></div>
      </div>
      <div class="dash">
        <section class="card"><h2>Recent uploads</h2><div class="list">${recentUp}</div></section>
        <section class="card"><h2>Recently used prompts</h2><div class="list">${recentP}</div></section>
        <section class="card"><h2>Documents by department</h2>${dist}</section>
        <section class="card"><h2>Pending document approvals</h2><div class="list">${pend}</div></section>
      </div>`;
  }

  // ----- prompt library -----
  function viewPrompts() {
    const f = S.pf;
    const cards = S.prompts.filter((p) => !f.fav || S.favs.has(p.id)).map(promptCard).join('');
    return `<div class="head"><div><h1>Prompt Library</h1><p class="muted">Saved AI prompts by department. Copy one with a single tap.</p></div>${canEdit() ? '<button class="btn primary" data-act="pNew">+ New prompt</button>' : ''}</div>
      <div class="filters" role="search">
        <div class="field wide"><label for="pf-q">Search title, keywords, tags</label><input id="pf-q" type="search" data-f="pf.q" value="${esc(f.q)}" placeholder="e.g. sales report, menu, payroll"></div>
        <div class="field"><label for="pf-dept">Department</label><select id="pf-dept" data-f="pf.dept"><option value="">All departments</option><option value="-"${f.dept === '-' ? ' selected' : ''}>Company-wide</option>${opts(myDepts(), f.dept)}</select></div>
        <div class="field"><label for="pf-cat">Category</label><select id="pf-cat" data-f="pf.cat">${opts(S.pcats, f.cat, 'All categories')}</select></div>
        <div class="field"><span class="lbl">Show</span><div class="row"><label class="check"><input type="checkbox" data-f="pf.fav"${f.fav ? ' checked' : ''}> Favorites only</label>${canEdit() ? `<label class="check"><input type="checkbox" data-f="pf.arch"${f.arch ? ' checked' : ''}> Archived</label>` : ''}</div></div>
      </div>
      ${loadingRow()}<p class="tiny">${S.loading ? '' : `Showing ${num(S.prompts.filter((p) => !f.fav || S.favs.has(p.id)).length)} prompt(s)${S.prompts.length >= LIMIT ? ` (first ${LIMIT}; narrow the search to see others)` : ''}`}</p>
      ${cards ? `<div class="pgrid">${cards}</div>` : S.loading ? '' : `<div class="card empty">${f.q || f.dept || f.cat || f.fav ? 'No prompts match these filters.' : canEdit() ? 'No prompts yet. Tap “New prompt” to save the first one.' : 'No prompts yet.'}</div>`}`;
  }
  function promptCard(p) {
    const fav = S.favs.has(p.id), mine = p.created_by === S.session?.user?.id;
    const long = p.body.length > 260;
    const body = long ? `<details><summary class="tiny" style="cursor:pointer">Show the full prompt</summary><div class="body">${esc(p.body)}</div></details><div class="body" aria-hidden="true">${esc(p.body.slice(0, 260))}…</div>` : `<div class="body">${esc(p.body)}</div>`;
    return `<article class="card pcard">
      <div class="row" style="align-items:flex-start"><h3 class="grow">${esc(p.title)}</h3><button class="btn xs iconbtn star${fav ? ' on' : ''}" data-act="pFav" data-id="${p.id}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}" title="Favorite">${fav ? '★' : '☆'}</button></div>
      <div class="row" style="gap:6px"><span class="pill sky">${esc(deptName(p.department_id))}</span>${p.category_id ? `<span class="pill plain">${esc(pcatName(p.category_id))}</span>` : ''}${p.is_archived ? '<span class="pill warn">Archived</span>' : ''}${p.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>
      ${p.description ? `<p class="muted" style="margin:0;font-size:14px">${esc(p.description)}</p>` : ''}
      ${body}
      <div class="tiny">v${p.version_no} · created ${day(p.created_at)} by ${esc(p.created_by_name ?? '—')} · updated ${when(p.updated_at)}${p.updated_by_name ? ' by ' + esc(p.updated_by_name) : ''} · used ${num(p.use_count)}×</div>
      <div class="actions"><button class="btn sm primary" data-act="pCopy" data-id="${p.id}">Copy</button>
        ${canEdit() ? `<button class="btn sm" data-act="pEdit" data-id="${p.id}">Edit</button><button class="btn sm" data-act="pDup" data-id="${p.id}">Duplicate</button>` : ''}
        <button class="btn sm" data-act="pHist" data-id="${p.id}">History</button>
        ${canEdit() ? `<button class="btn sm" data-act="pArch" data-id="${p.id}">${p.is_archived ? 'Unarchive' : 'Archive'}</button>` : ''}
        ${isAdmin() || (canEdit() && mine) ? `<button class="btn sm danger" data-act="pDel" data-id="${p.id}">Delete</button>` : ''}</div>
    </article>`;
  }

  // ----- files -----
  function statusPill(d) {
    if (d.is_archived) return '<span class="pill plain">Archived</span>';
    return d.status === 'approved' ? '<span class="pill good">Approved</span>' : d.status === 'rejected' ? '<span class="pill bad">Rejected</span>' : '<span class="pill warn">Pending approval</span>';
  }
  function viewFiles() {
    const f = S.df;
    const rows = S.docs.map((d) => `<tr>
        <td><div class="row" style="flex-wrap:nowrap">${ftype(d.file_name)}<div style="min-width:0"><b>${esc(d.title)}</b><div class="tiny" style="word-break:break-all">${esc(d.file_name)}</div>${d.tags.length ? `<div class="row" style="gap:4px;margin-top:3px">${d.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}</div></div></td>
        <td>${esc(d.company)}<div class="tiny">${esc(deptName(d.department_id))}${d.branch ? ' · ' + esc(d.branch) : ''}</div></td>
        <td>${esc(dcatName(d.category_id) || '—')}</td>
        <td class="num">v${d.current_version}<div class="tiny">${bytes(d.size_bytes)}</div></td>
        <td>${esc(d.uploaded_by_name ?? '—')}<div class="tiny">${when(d.updated_at)}</div></td>
        <td>${statusPill(d)}</td>
        <td><div class="row" style="flex-wrap:nowrap;gap:6px">${previewKind(d.file_name) ? `<button class="btn xs" data-act="docPreview" data-id="${d.id}">Preview</button>` : ''}<button class="btn xs" data-act="docDownload" data-id="${d.id}">Download</button><button class="btn xs" data-act="docOpen" data-id="${d.id}">Details</button></div></td></tr>`).join('');
    return `<div class="head"><div><h1>Files</h1><p class="muted">Company documents in private storage. Links to files expire after a few minutes.</p></div>${canEdit() ? '<button class="btn primary" data-act="docNew">+ Upload files</button>' : ''}</div>
      <div class="filters" role="search">
        <div class="field wide"><label for="df-q">Search title, file name, tags, branch</label><input id="df-q" type="search" data-f="df.q" value="${esc(f.q)}" placeholder="e.g. permit, contract 2026, payroll"></div>
        <div class="field"><label for="df-company">Company</label><select id="df-company" data-f="df.company"><option value="">All companies</option>${S.companies.map((c) => `<option${c === f.company ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div class="field"><label for="df-dept">Department</label><select id="df-dept" data-f="df.dept"><option value="">All departments</option><option value="-"${f.dept === '-' ? ' selected' : ''}>Company-wide</option>${opts(myDepts(), f.dept)}</select></div>
        <div class="field"><label for="df-branch">Branch</label><select id="df-branch" data-f="df.branch"><option value="">All branches</option>${S.branches.map((b) => `<option${b === f.branch ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
        <div class="field"><label for="df-cat">Category</label><select id="df-cat" data-f="df.cat">${opts(S.dcats, f.cat, 'All categories')}</select></div>
        ${canEdit() ? `<div class="field"><label for="df-status">Status</label><select id="df-status" data-f="df.status"><option value="">Any status</option>${[['approved', 'Approved'], ['pending_approval', 'Pending approval'], ['rejected', 'Rejected']].map(([k, l]) => `<option value="${k}"${k === f.status ? ' selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
        <div class="field"><span class="lbl">Show</span><label class="check"><input type="checkbox" data-f="df.arch"${f.arch ? ' checked' : ''}> Archived files</label></div>
      </div>
      ${loadingRow()}<p class="tiny">${S.loading ? '' : `Showing ${num(S.docs.length)} document(s)${S.docs.length >= LIMIT ? ` (first ${LIMIT}; narrow the search to see others)` : ''}`}</p>
      ${rows ? `<div class="card"><div class="tablewrap"><table><thead><tr><th>Document</th><th>Company · department</th><th>Category</th><th>Version</th><th>Uploaded by</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div></div>`
        : S.loading ? '' : `<div class="card empty">${f.q || f.company || f.dept || f.branch || f.cat || f.status ? 'No documents match these filters.' : canEdit() ? 'No documents yet. Tap “Upload files” to add the first one.' : 'No documents yet.'}</div>`}`;
  }

  // ----- approvals -----
  function viewApprovals() {
    const rows = S.pending.map((d) => `<div class="li">${ftype(d.file_name)}<div class="grow"><b>${esc(d.title)}</b><div class="tiny">${esc(d.file_name)} · v${d.current_version} · ${bytes(d.size_bytes)} · ${esc(deptName(d.department_id))}${d.branch ? ' · ' + esc(d.branch) : ''} · ${esc(d.uploaded_by_name ?? '')} · ${when(d.updated_at)}</div></div>
      <div class="row" style="gap:6px">${previewKind(d.file_name) ? `<button class="btn xs" data-act="docPreview" data-id="${d.id}">Preview</button>` : `<button class="btn xs" data-act="docDownload" data-id="${d.id}">Download</button>`}<button class="btn xs good" data-act="docApprove" data-id="${d.id}">Approve</button><button class="btn xs danger" data-act="docReject" data-id="${d.id}">Reject</button></div></div>`).join('');
    return `<div class="head"><div><h1>Approvals</h1><p class="muted">Uploads and new versions from editors wait here. Viewers only see approved files.</p></div><button class="btn sm" data-act="reload">Refresh</button></div>
      ${loadingRow()}<div class="card">${rows ? `<div class="list">${rows}</div>` : S.loading ? '' : '<p class="empty">Nothing waiting for approval.</p>'}</div>`;
  }

  // ----- admin -----
  function viewAdmin() {
    const subs = isAdmin() ? [['people', 'People & permissions'], ['lists', 'Departments & categories'], ['audit', 'Audit log'], ['backup', 'Backups']] : [['lists', 'Categories']];
    const nav = `<div class="chips" style="margin-bottom:14px">${subs.map(([k, l]) => `<button class="chip" data-act="sub" data-v="${k}" aria-pressed="${S.sub === k}">${l}</button>`).join('')}</div>`;
    const body = S.sub === 'people' ? adminPeople() : S.sub === 'audit' ? adminAudit() : S.sub === 'backup' ? adminBackup() : adminLists();
    return `<div class="head"><div><h1>${isAdmin() ? 'Admin' : 'Categories'}</h1></div></div>${nav}${loadingRow()}${body}`;
  }
  function adminPeople() {
    const rows = S.perms.map((p) => `<tr><td><b>${esc(p.full_name || '—')}</b><div class="tiny">${esc(p.email)}</div></td>
      <td><span class="pill ${['super_admin', 'admin'].includes(p.role) ? '' : 'sky'}">${esc(ROLE_LABEL[p.role])}</span>${p.can_approve && !['super_admin', 'admin', 'manager'].includes(p.role) ? ' <span class="pill plain">Can approve</span>' : ''}</td>
      <td>${p.all_departments || ['super_admin', 'admin'].includes(p.role) ? 'All departments' : p.department_ids.length ? p.department_ids.map((id) => esc(deptName(id))).join(', ') : '<span class="tiny">Company-wide items only</span>'}</td>
      <td>${p.is_active ? (p.user_id ? '<span class="pill good">Active</span>' : '<span class="pill warn">Not signed up yet</span>') : '<span class="pill plain">Turned off</span>'}</td>
      <td><button class="btn xs" data-act="permEdit" data-id="${p.id}">Edit</button></td></tr>`).join('');
    return `<div class="note" style="margin-bottom:12px">To give someone access: add their email here with a role. They open <b>${esc(PAGE_URL)}</b>, choose <b>Create account</b> with that same email, confirm the email Supabase sends, then sign in. Each person uses their own account.</div>
      <div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn primary sm" data-act="permNew">+ Add person</button></div>
      <div class="card"><div class="tablewrap"><table><thead><tr><th>Person</th><th>Role</th><th>Departments</th><th>Status</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">No people yet.</td></tr>'}</tbody></table></div></div>
      <details class="card" style="margin-top:12px"><summary style="cursor:pointer;font-weight:600">What each role can do</summary><div class="list" style="margin-top:8px">${Object.entries(ROLE_HELP).map(([k, v]) => `<div class="li"><b style="min-width:110px">${ROLE_LABEL[k]}</b><span class="muted">${esc(v)}</span></div>`).join('')}</div></details>`;
  }
  function adminLists() {
    const block = (kind, title, list, can) => `<section class="card"><h2>${title}</h2><div class="list">${list.map((x) => `<div class="li"><span class="grow">${esc(x.name)}${x.code ? ` <span class="tiny">${esc(x.code)}</span>` : ''}</span>${can ? `<button class="btn xs" data-act="refRename" data-kind="${kind}" data-id="${x.id}">Rename</button><button class="btn xs danger" data-act="refDel" data-kind="${kind}" data-id="${x.id}">Remove</button>` : ''}</div>`).join('') || '<p class="empty">None yet.</p>'}</div>
      ${can ? `<form class="row" data-form="refAdd" data-kind="${kind}" style="margin-top:10px"><label class="sr" for="add-${kind}">New ${title.toLowerCase()}</label><input id="add-${kind}" name="name" type="text" maxlength="80" placeholder="Add ${title === 'Departments' ? 'a department' : 'a category'}" class="grow" required><button class="btn sm">Add</button></form>` : ''}</section>`;
    return `<div class="dash">${block('departments', 'Departments', S.depts, isAdmin())}${block('document_categories', 'Document categories', S.dcats, canManage())}${block('prompt_categories', 'Prompt categories', S.pcats, canManage())}</div>
      <p class="tiny" style="margin-top:10px">Removing a department or category keeps its prompts and files; they become company-wide / uncategorized.</p>`;
  }
  function adminAudit() {
    const rows = S.audit.map((a) => `<tr><td class="num" style="white-space:nowrap">${when(a.created_at)}</td><td>${esc(a.email ?? '—')}</td><td><span class="pill plain">${esc(a.action)}</span></td><td>${esc(a.entity)}</td><td>${esc(a.details?.title ?? '')}${a.details?.changed?.length ? `<div class="tiny">changed: ${esc(a.details.changed.join(', '))}</div>` : ''}${a.details?.version ? `<div class="tiny">version ${esc(a.details.version)}</div>` : ''}</td></tr>`).join('');
    return `<div class="row" style="justify-content:space-between;margin-bottom:10px"><p class="tiny" style="margin:0">Latest 300 actions: create, update, delete, approve, preview, download, copy, restore.</p><button class="btn sm" data-act="reload">Refresh</button></div>
      <div class="card"><div class="tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Table</th><th>Item</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">No activity yet.</td></tr>'}</tbody></table></div></div>`;
  }
  function adminBackup() {
    return `<div class="card stack"><h2>How this module is backed up</h2>
      <div class="list">
        <div class="li"><b style="min-width:150px">Files</b><span class="muted">Kept in the private Supabase Storage bucket <b>tr-documents</b>. Every version is kept; nothing is replaced. Only an administrator can delete a file for good.</span></div>
        <div class="li"><b style="min-width:150px">Daily database copy</b><span class="muted">Every day at 03:10 (Manila) all prompts, versions, documents, versions, permissions, departments, categories, audit log and the stored-file list are copied into the private backup schema <b>trfm_backup</b> (daily copies kept 14 days).</span></div>
        <div class="li"><b style="min-width:150px">Archive vs delete</b><span class="muted">Archive hides a file or prompt but keeps it. Use Archive unless something must be removed for legal reasons.</span></div>
      </div><p class="tiny" style="margin:0">Restore steps are in docs/FILES-AND-PROMPTS.md in the source repository.</p></div>`;
  }

  // ----- sign-in -----
  let authMode = 'in', authMsg = '', authErr = '';
  function authView() {
    const seg = [['in', 'Sign in'], ['up', 'Create account'], ['reset', 'Forgot password']].map(([k, l]) => `<button type="button" data-act="authMode" data-v="${k}" aria-pressed="${authMode === k}">${l}</button>`).join('');
    const pw = authMode === 'reset' ? '' : `<div class="field"><label for="a-pw">Password</label><input id="a-pw" name="pw" type="password" autocomplete="${authMode === 'up' ? 'new-password' : 'current-password'}" minlength="${authMode === 'up' ? 8 : 1}" required></div>`;
    const pw2 = authMode === 'up' ? '<div class="field"><label for="a-pw2">Type the password again</label><input id="a-pw2" name="pw2" type="password" autocomplete="new-password" minlength="8" required></div>' : '';
    const intro = authMode === 'up' ? 'Use the email an administrator added for you. Supabase sends a confirmation email; open it, then sign in.' : authMode === 'reset' ? 'We email you a link to set a new password.' : 'Use your own Files &amp; Prompts account.';
    return `<div class="auth"><div class="brand"><div class="logo">TR</div><div><b>Tuna Republik</b><span class="tiny">Files &amp; Prompts</span></div></div>
      <form class="card stack" data-form="auth"><h1>${authMode === 'up' ? 'Create your account' : authMode === 'reset' ? 'Reset your password' : 'Sign in'}</h1><p class="muted" style="margin:0">${intro}</p>
        <div class="seg" role="group" aria-label="Choose">${seg}</div>
        <div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="username" required></div>${pw}${pw2}
        <div class="err" role="alert">${esc(authErr)}</div>${authMsg ? `<div class="note">${esc(authMsg)}</div>` : ''}
        <button class="btn primary">${authMode === 'up' ? 'Create account' : authMode === 'reset' ? 'Send reset link' : 'Sign in'}</button></form>
      <p class="tiny" style="text-align:center"><a href="./">Back to the Tuna Republik POS</a></p></div>`;
  }
  function errorView() {
    return `<div class="auth"><div class="card stack" role="alert"><h1>Could not open Files &amp; Prompts</h1><p class="muted" style="margin:0">${esc(S.err || 'Something went wrong.')}</p>
      <div class="row"><button class="btn primary" data-act="recheck">Try again</button><button class="btn" data-act="signout">Sign out</button></div></div></div>`;
  }
  function noAccessView() {
    return `<div class="auth"><div class="brand"><div class="logo">TR</div><div><b>Tuna Republik</b><span class="tiny">Files &amp; Prompts</span></div></div>
      <div class="card stack"><h1>No access yet</h1><p class="muted" style="margin:0">You are signed in as <b>${esc(S.session.user.email)}</b>, but this account has not been given access to Files &amp; Prompts${S.session.user.email_confirmed_at ? '' : ', and its email is not confirmed yet (open the confirmation email first)'}.</p>
        <p class="muted" style="margin:0">Ask an administrator to add this email under Admin › People &amp; permissions, then tap Check again.</p>
        <div class="row"><button class="btn primary" data-act="recheck">Check again</button><button class="btn" data-act="signout">Sign out</button></div></div></div>`;
  }

  // ---------- modals ----------
  let modal = null;
  function openModal(m) { modal = m; drawModal(); }
  function closeModal() { modal = null; $modal.innerHTML = ''; }
  function drawModal(focusFirst = true) {
    if (!modal) { $modal.innerHTML = ''; return; }
    $modal.innerHTML = `<div class="overlay" data-act="overlay"><div class="modal${modal.wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="m-title">${modal.html()}</div></div>`;
    if (focusFirst) ($modal.querySelector('[autofocus]') ?? $modal.querySelector('input,select,textarea,button'))?.focus();
  }
  const mHead = (title) => `<div class="row"><h2 id="m-title">${esc(title)}</h2><button class="btn xs iconbtn x" data-act="close" aria-label="Close">✕</button></div>`;
  function confirmBox(title, text, okLabel, onOk, danger = true) {
    openModal({ html: () => `${mHead(title)}<p class="muted" style="margin:0">${text}</p><div class="err" role="alert" id="m-err"></div>
      <div class="foot"><button class="btn" data-act="close">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-act="confirmOk" autofocus>${esc(okLabel)}</button></div>`, onOk });
  }
  const mErr = (msg) => { const el = $modal.querySelector('#m-err'); if (el) el.textContent = msg; };
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) { if (on) { btn.dataset.l = btn.textContent; btn.textContent = label; } else if (btn.dataset.l) btn.textContent = btn.dataset.l; } };

  // ----- prompt editor -----
  function promptForm(p, dup) {
    const deptChoices = myDepts().slice().sort(byName);
    const dept = p?.department_id ?? (deptChoices.length === 1 && !S.me.all_departments ? deptChoices[0].id : '');
    openModal({ wide: true, id: dup ? null : p?.id ?? null, html: () => `${mHead(p && !dup ? 'Edit prompt' : dup ? 'Duplicate prompt' : 'New prompt')}
      <form class="stack" data-form="prompt">
        <div class="field"><label for="p-title">Title</label><input id="p-title" name="title" type="text" maxlength="200" required value="${esc(dup ? 'Copy of ' + p.title : p?.title ?? '')}" autofocus></div>
        <div class="grid2"><div class="field"><label for="p-dept">Department</label><select id="p-dept" name="dept"><option value="">Company-wide (everyone)</option>${opts(deptChoices, dept)}</select></div>
          <div class="field"><label for="p-cat">Category</label><select id="p-cat" name="cat">${opts(S.pcats, p?.category_id ?? '', 'No category')}</select></div></div>
        <div class="field"><label for="p-tags">Tags / keywords <span class="tiny">(comma separated)</span></label><input id="p-tags" name="tags" type="text" value="${esc((p?.tags ?? []).join(', '))}" placeholder="e.g. sales, weekly, branch report"></div>
        <div class="field"><label for="p-desc">What it is for <span class="tiny">(optional)</span></label><input id="p-desc" name="desc" type="text" maxlength="500" value="${esc(p?.description ?? '')}"></div>
        <div class="field"><label for="p-body">Prompt</label><textarea id="p-body" name="body" required maxlength="50000" rows="14">${esc(p?.body ?? '')}</textarea></div>
        ${p && !dup ? '<p class="tiny" style="margin:0">Saving a change to the title, text, description or tags keeps the old wording in History.</p>' : ''}
        <div class="err" role="alert" id="m-err"></div>
        <div class="foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">${p && !dup ? 'Save changes' : 'Save prompt'}</button></div></form>` });
  }
  async function savePrompt(form) {
    const fd = new FormData(form), btn = form.querySelector('.btn.primary');
    const row = { title: String(fd.get('title')).trim(), body: String(fd.get('body')), description: String(fd.get('desc')).trim() || null, department_id: fd.get('dept') || null, category_id: fd.get('cat') || null, tags: tagsOf(fd.get('tags')) };
    if (!row.title || !row.body.trim()) return mErr('Type a title and the prompt.');
    busy(btn, true, 'Saving…');
    try {
      if (modal.id) { const r = must(await sb.from('prompts').update(row).eq('id', modal.id).select('id')); if (!r.length) throw { code: '42501' }; }
      else must(await sb.from('prompts').insert(row).select('id'));
      closeModal(); toast('Prompt saved'); loadView();
    } catch (e) { busy(btn, false); mErr(friendly(e)); }
  }
  async function promptHistory(id) {
    const p = S.prompts.find((x) => x.id === id);
    openModal({ wide: true, html: () => `${mHead('History · ' + (p?.title ?? ''))}<p class="tiny">Loading…</p>` });
    try {
      const vs = must(await sb.from('prompt_versions').select('*').eq('prompt_id', id).order('version_no', { ascending: false }));
      openModal({ wide: true, html: () => `${mHead('History · ' + (p?.title ?? ''))}
        <div class="list versions">${vs.map((v) => `<div class="li"><div class="grow"><div class="row"><b>Version ${v.version_no}</b>${v.version_no === p?.version_no ? '<span class="pill good">Current</span>' : ''}<span class="tiny">${when(v.created_at)} · ${esc(v.changed_by_name ?? '—')}</span></div>
          <details><summary class="tiny" style="cursor:pointer">${esc(v.title)} — show text</summary>${v.description ? `<p class="muted" style="margin:6px 0">${esc(v.description)}</p>` : ''}<pre class="text" style="margin-top:6px">${esc(v.body)}</pre>${v.tags.length ? `<p class="tiny">${v.tags.map((t) => '#' + esc(t)).join(' ')}</p>` : ''}</details></div>
          ${canEdit() && v.version_no !== p?.version_no ? `<button class="btn xs" data-act="pRestore" data-id="${id}" data-v="${v.version_no}">Restore</button>` : ''}</div>`).join('')}</div>
        <div class="err" role="alert" id="m-err"></div><div class="foot"><button class="btn" data-act="close">Close</button></div>`, versions: vs });
    } catch (e) { mErr(friendly(e)); }
  }
  async function restorePrompt(id, vno, btn) {
    const v = modal?.versions?.find((x) => x.version_no === vno); if (!v) return;
    busy(btn, true, 'Restoring…');
    try {
      const r = must(await sb.from('prompts').update({ title: v.title, body: v.body, description: v.description, tags: v.tags }).eq('id', id).select('id'));
      if (!r.length) throw { code: '42501' };
      logEvent('restore', 'prompts', id, { title: v.title, version: vno });
      closeModal(); toast('Version ' + vno + ' restored as the newest version'); loadView();
    } catch (e) { busy(btn, false); mErr(friendly(e)); }
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ } t.remove(); return ok;
    }
  }
  async function copyPrompt(id) {
    let p = S.prompts.find((x) => x.id === id);
    if (!p) { try { p = must(await sb.from('prompts').select('*').eq('id', id).single()); } catch (e) { return toast(friendly(e)); } }
    if (!(await copyText(p.body))) return toast('Could not copy on this device. Open the prompt and select the text.');
    toast('Copied “' + p.title.slice(0, 40) + '”');
    sb.rpc('tr_prompt_used', { p_id: id }).then(({ error }) => { if (!error) { p.use_count++; p.last_used_at = new Date().toISOString(); logEvent('copy', 'prompts', id, { title: p.title }); if (S.view === 'dashboard') loadView(); } });
  }

  // ----- documents -----
  async function docRow(id) {
    return S.docs.find((d) => d.id === id) ?? S.pending.find((d) => d.id === id) ?? must(await sb.from('documents').select('*').eq('id', id).single());
  }
  async function signedUrl(path, name, download) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, download ? 120 : 600, download ? { download: name } : undefined);
    if (error) throw error;
    return data.signedUrl;
  }
  async function downloadFile(docId, path, name, version) {
    try {
      const url = await signedUrl(path, name, true);
      const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
      logEvent('download', 'documents', docId, { title: name, version });
    } catch (e) { toast(/not found/i.test(e?.message) ? 'That file is not available (removed or no access).' : friendly(e)); }
  }
  // Word / Excel / CSV previews render inside a sandboxed frame (no access to this page or the sign-in), using pinned libraries.
  const SANDBOX = `<!doctype html><meta charset="utf-8"><style>body{font:14px system-ui,sans-serif;margin:14px;color:#111;background:#fff}table{border-collapse:collapse;font-size:13px}td,th{border:1px solid #ddd;padding:3px 6px;vertical-align:top}img{max-width:100%}nav{position:sticky;top:0;background:#fff;padding-bottom:8px}nav button{margin:0 4px 4px 0;padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#f6f6f6}nav button[aria-pressed=true]{background:#f5a04a;border-color:#f5a04a}</style><div id="o">Opening preview…</div><script>
addEventListener('message', async (e) => {
  const o = document.getElementById('o'), d = e.data || {};
  const load = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('the preview tool did not load (check the connection)')); document.head.appendChild(s); });
  try {
    if (d.kind === 'docx') { await load('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js'); const r = await mammoth.convertToHtml({ arrayBuffer: d.buf }); o.innerHTML = r.value || '<p>(empty document)</p>'; }
    else { await load('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'); const wb = XLSX.read(new Uint8Array(d.buf), { type: 'array' });
      const show = (n) => { const h = XLSX.utils.sheet_to_html(wb.Sheets[n], { header: '', footer: '' }); o.innerHTML = (wb.SheetNames.length > 1 ? '<nav>' + wb.SheetNames.map((x, i) => '<button data-i="' + i + '" aria-pressed="' + (x === n) + '"></button>').join('') + '</nav>' : '') + h;
        o.querySelectorAll('nav button').forEach((b) => { b.textContent = wb.SheetNames[b.dataset.i]; b.onclick = () => show(wb.SheetNames[b.dataset.i]); }); };
      show(wb.SheetNames[0]); }
  } catch (err) { o.textContent = 'Preview not available: ' + err.message + '. Use Download instead.'; }
});
</scr${''}ipt>`;
  async function previewFile(docId, path, name, version) {
    const kind = previewKind(name);
    openModal({ wide: true, html: () => `${mHead('Preview · ' + name)}<div id="pv"><p class="tiny">Opening…</p></div><div class="foot"><button class="btn" data-act="dlPath" data-id="${docId}" data-path="${esc(path)}" data-name="${esc(name)}" data-v="${version}">Download</button><button class="btn primary" data-act="close">Close</button></div>` });
    const box = $modal.querySelector('#pv');
    try {
      const url = await signedUrl(path, name, false);
      logEvent('preview', 'documents', docId, { title: name, version });
      if (kind === 'image') box.innerHTML = `<img class="preview-img" src="${esc(url)}" alt="${esc(name)}">`;
      else if (kind === 'pdf') box.innerHTML = `<iframe class="preview" src="${esc(url)}" title="${esc(name)}"></iframe>`;
      else if (kind === 'text') { const r = await fetch(url); const t = await r.text(); box.innerHTML = `<pre class="text">${esc(t.slice(0, 300000))}${t.length > 300000 ? NL + '… (cut off; download for the whole file)' : ''}</pre>`; }
      else if (kind === 'docx' || kind === 'sheet') {
        const r = await fetch(url); if (!r.ok) throw new Error('Could not read the file');
        const buf = await r.arrayBuffer(); if (buf.byteLength > 15 * 1024 * 1024) throw new Error('Files over 15 MB cannot be previewed. Use Download.');
        const f = document.createElement('iframe'); f.className = 'preview'; f.title = name; f.setAttribute('sandbox', 'allow-scripts');
        f.addEventListener('load', () => f.contentWindow.postMessage({ kind, buf }, '*', [buf]), { once: true });
        f.srcdoc = SANDBOX; box.innerHTML = ''; box.appendChild(f);
      } else box.innerHTML = '<p class="empty">This file type cannot be previewed in the browser. Use Download.</p>';
    } catch (e) { box.innerHTML = `<p class="err">${esc(/not found/i.test(e?.message) ? 'That file is not available (removed or no access).' : friendly(e))}</p>`; }
  }
  function uploadForm() {
    const deptChoices = myDepts().slice().sort(byName);
    const dept = deptChoices.length === 1 && !S.me.all_departments ? deptChoices[0].id : '';
    openModal({ wide: true, html: () => `${mHead('Upload files')}
      <form class="stack" data-form="upload">
        <div class="field"><label for="u-files">Files <span class="tiny">(PDF, Word, Excel, CSV, PowerPoint, text, images, ZIP · up to 50 MB each)</span></label><input id="u-files" name="files" type="file" accept="${ACCEPT}" multiple required autofocus></div>
        <div class="field"><label for="u-title">Title <span class="tiny">(one file only; several files use their file names)</span></label><input id="u-title" name="title" type="text" maxlength="250"></div>
        <div class="grid2">
          <div class="field"><label for="u-company">Company</label><input id="u-company" name="company" type="text" list="dl-company" value="Tuna Republik Group" maxlength="120"></div>
          <div class="field"><label for="u-dept">Department</label><select id="u-dept" name="dept"><option value="">Company-wide (everyone)</option>${opts(deptChoices, dept)}</select></div>
          <div class="field"><label for="u-branch">Branch <span class="tiny">(optional)</span></label><input id="u-branch" name="branch" type="text" list="dl-branch" maxlength="120" placeholder="e.g. Head Office, TR SF 1"></div>
          <div class="field"><label for="u-cat">Category</label><select id="u-cat" name="cat">${opts(S.dcats, '', 'No category')}</select></div>
        </div>
        <div class="field"><label for="u-tags">Tags / keywords <span class="tiny">(comma separated)</span></label><input id="u-tags" name="tags" type="text"></div>
        <div class="field"><label for="u-desc">Description <span class="tiny">(optional)</span></label><input id="u-desc" name="desc" type="text" maxlength="1000"></div>
        <datalist id="dl-company">${S.companies.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><datalist id="dl-branch">${S.branches.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
        ${canManage() ? '' : '<p class="note" style="margin:0">Your uploads wait for a manager’s approval before viewers can see them.</p>'}
        <div id="u-prog" class="tiny" aria-live="polite"></div><div class="err" role="alert" id="m-err"></div>
        <div class="foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Upload</button></div></form>` });
  }
  function checkFile(f) {
    const x = extOf(f.name);
    if (!TYPES[x]) return `${f.name}: this file type is not allowed.`;
    if (f.size > MAX_BYTES) return `${f.name}: larger than 50 MB.`;
    if (!f.size) return `${f.name}: the file is empty.`;
    return '';
  }
  async function putFile(docId, vno, file) {
    const path = `${docId}/v${vno}-${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: TYPES[extOf(file.name)], upsert: false, cacheControl: '3600' });
    if (error) throw error;
    return path;
  }
  async function doUpload(form) {
    const fd = new FormData(form), files = [...form.files.files], btn = form.querySelector('.btn.primary'), prog = form.querySelector('#u-prog');
    const bad = files.map(checkFile).filter(Boolean); if (!files.length) return mErr('Choose at least one file.'); if (bad.length) return mErr(bad.join(' '));
    busy(btn, true, 'Uploading…'); mErr('');
    const meta = { company: String(fd.get('company')).trim(), dept: fd.get('dept') || null, branch: String(fd.get('branch')).trim(), cat: fd.get('cat') || null, tags: tagsOf(fd.get('tags')), desc: String(fd.get('desc')).trim(), title: String(fd.get('title')).trim() };
    let ok = 0; const fails = [];
    for (const [i, file] of files.entries()) {
      prog.textContent = `Uploading ${i + 1} of ${files.length}: ${file.name}…`;
      const id = uuid(); let path = null;
      try {
        path = await putFile(id, 1, file);
        const title = files.length === 1 && meta.title ? meta.title : file.name.replace(/[.][^.]+$/, '');
        const { error } = await sb.rpc('tr_create_document', { p_id: id, p_title: title.slice(0, 250), p_description: meta.desc, p_department: meta.dept, p_branch: meta.branch, p_category: meta.cat, p_tags: meta.tags, p_path: path, p_file_name: file.name, p_mime: TYPES[extOf(file.name)], p_size: file.size, p_company: meta.company });
        if (error) throw error;
        ok++;
      } catch (e) {
        if (path) await sb.storage.from(BUCKET).remove([path]).catch(() => {});   // no orphan file when the record could not be saved
        fails.push(`${file.name}: ${friendly(e)}`);
      }
    }
    prog.textContent = '';
    if (!fails.length) { closeModal(); toast(ok === 1 ? 'File uploaded' : ok + ' files uploaded'); return loadView(); }
    busy(btn, false); mErr((ok ? ok + ' uploaded. ' : '') + 'Not uploaded — ' + fails.join(' · '));
    if (ok) loadView();
  }
  async function openDoc(id) {
    openModal({ wide: true, html: () => `${mHead('Document')}<p class="tiny">Loading…</p>` });
    try {
      const [d, vs] = await Promise.all([docRow(id), sb.from('document_versions').select('*').eq('document_id', id).order('version_no', { ascending: false }).then(must)]);
      if (!S.companies.length) await loadFacets().catch(() => {});
      openModal({ wide: true, doc: d, versions: vs, html: () => docModal(d, vs) });
    } catch (e) { mErr(friendly(e)); const p = $modal.querySelector('.tiny'); if (p) p.textContent = friendly(e); }
  }
  function docModal(d, vs) {
    const edit = canEdit() && !d.is_archived, deptChoices = myDepts().slice().sort(byName);
    const deptList = deptChoices.some((x) => x.id === d.department_id) || !d.department_id ? deptChoices : [...deptChoices, { id: d.department_id, name: deptName(d.department_id) }];
    const vlist = vs.map((v) => `<div class="li"><div class="grow"><div class="row"><b>Version ${v.version_no}</b>${v.version_no === d.current_version ? '<span class="pill good">Current</span>' : ''}</div><div class="tiny" style="word-break:break-all">${esc(v.file_name)} · ${bytes(v.size_bytes)} · ${esc(v.uploaded_by_name ?? '—')} · ${when(v.created_at)}${v.note ? ' · “' + esc(v.note) + '”' : ''}</div></div>
      <div class="row" style="gap:6px">${previewKind(v.file_name) ? `<button class="btn xs" data-act="pvPath" data-id="${d.id}" data-path="${esc(v.storage_path)}" data-name="${esc(v.file_name)}" data-v="${v.version_no}">Preview</button>` : ''}<button class="btn xs" data-act="dlPath" data-id="${d.id}" data-path="${esc(v.storage_path)}" data-name="${esc(v.file_name)}" data-v="${v.version_no}">Download</button></div></div>`).join('');
    const ro = (k, v) => `<div class="li"><b style="min-width:110px" class="tiny">${k}</b><span class="grow">${v}</span></div>`;
    const info = edit ? `<form class="stack" data-form="docMeta">
        <div class="field"><label for="d-title">Title</label><input id="d-title" name="title" type="text" maxlength="250" required value="${esc(d.title)}"></div>
        <div class="grid2"><div class="field"><label for="d-company">Company</label><input id="d-company" name="company" type="text" list="dl-company2" maxlength="120" value="${esc(d.company)}"></div>
          <div class="field"><label for="d-dept">Department</label><select id="d-dept" name="dept"><option value="">Company-wide (everyone)</option>${opts(deptList, d.department_id ?? '')}</select></div>
          <div class="field"><label for="d-branch">Branch</label><input id="d-branch" name="branch" type="text" list="dl-branch2" maxlength="120" value="${esc(d.branch ?? '')}"></div>
          <div class="field"><label for="d-cat">Category</label><select id="d-cat" name="cat">${opts(S.dcats, d.category_id ?? '', 'No category')}</select></div></div>
        <div class="field"><label for="d-tags">Tags / keywords</label><input id="d-tags" name="tags" type="text" value="${esc(d.tags.join(', '))}"></div>
        <div class="field"><label for="d-desc">Description</label><input id="d-desc" name="desc" type="text" maxlength="1000" value="${esc(d.description ?? '')}"></div>
        <datalist id="dl-company2">${S.companies.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><datalist id="dl-branch2">${S.branches.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
        <div class="row" style="justify-content:flex-end"><button class="btn sm primary">Save details</button></div></form>`
      : `<div class="list">${ro('Title', esc(d.title))}${ro('Company', esc(d.company))}${ro('Department', esc(deptName(d.department_id)))}${ro('Branch', esc(d.branch || '—'))}${ro('Category', esc(dcatName(d.category_id) || '—'))}${ro('Tags', d.tags.map((t) => '#' + esc(t)).join(' ') || '—')}${ro('Description', esc(d.description || '—'))}</div>`;
    const newVer = edit ? `<form class="row" data-form="docVersion" style="align-items:flex-end"><div class="field grow"><label for="v-file">Upload a new version</label><input id="v-file" name="file" type="file" accept="${ACCEPT}" required></div><div class="field grow"><label for="v-note">What changed <span class="tiny">(optional)</span></label><input id="v-note" name="note" type="text" maxlength="300"></div><button class="btn sm">Upload version</button></form>${canManage() ? '' : '<p class="tiny" style="margin:0">A new version goes back to Pending approval.</p>'}` : '';
    const acts = [
      canApprove() && d.status !== 'approved' && !d.is_archived ? `<button class="btn sm good" data-act="docApprove" data-id="${d.id}">Approve</button>` : '',
      canApprove() && d.status === 'pending_approval' && !d.is_archived ? `<button class="btn sm danger" data-act="docReject" data-id="${d.id}">Reject</button>` : '',
      canManage() ? `<button class="btn sm" data-act="docArch" data-id="${d.id}">${d.is_archived ? 'Unarchive' : 'Archive'}</button>` : '',
      isAdmin() ? `<button class="btn sm danger" data-act="docDel" data-id="${d.id}">Delete for good</button>` : '',
    ].join('');
    return `${mHead(d.title)}<div class="row">${statusPill(d)}<span class="tiny">v${d.current_version} · ${bytes(d.size_bytes)} · uploaded by ${esc(d.uploaded_by_name ?? '—')} on ${when(d.created_at)} · updated ${when(d.updated_at)}${d.approved_at ? ' · approved ' + when(d.approved_at) : ''}</span></div>
      ${info}${newVer}<div id="v-prog" class="tiny" aria-live="polite"></div><div class="err" role="alert" id="m-err"></div>
      <section><h3 style="margin-bottom:4px">Version history</h3><div class="list versions">${vlist}</div></section>
      <div class="foot">${acts}<button class="btn" data-act="close">Close</button></div>`;
  }
  async function saveDocMeta(form) {
    const fd = new FormData(form), btn = form.querySelector('.btn.primary'), id = modal.doc.id;
    const row = { title: String(fd.get('title')).trim(), company: String(fd.get('company')).trim() || 'Tuna Republik Group', department_id: fd.get('dept') || null, branch: String(fd.get('branch')).trim() || null, category_id: fd.get('cat') || null, tags: tagsOf(fd.get('tags')), description: String(fd.get('desc')).trim() || null };
    if (!row.title) return mErr('Type a title.');
    busy(btn, true, 'Saving…');
    try {
      const r = must(await sb.from('documents').update(row).eq('id', id).select('*'));
      if (!r.length) throw { code: '42501' };
      toast('Details saved'); closeModal(); loadView();
    } catch (e) { busy(btn, false); mErr(friendly(e)); }
  }
  async function uploadVersion(form) {
    const file = form.file.files[0], note = String(form.note.value).trim(), btn = form.querySelector('button'), id = modal.doc.id, prog = $modal.querySelector('#v-prog');
    if (!file) return mErr('Choose the new file.'); const bad = checkFile(file); if (bad) return mErr(bad);
    busy(btn, true, 'Uploading…'); prog.textContent = 'Uploading ' + file.name + '…'; let path = null;
    try {
      path = await putFile(id, (modal.doc.current_version || 0) + 1, file);
      const { data, error } = await sb.rpc('tr_add_document_version', { p_doc: id, p_path: path, p_file_name: file.name, p_mime: TYPES[extOf(file.name)], p_size: file.size, p_note: note });
      if (error) throw error;
      toast('Version ' + data + ' uploaded'); await loadView(); openDoc(id);
    } catch (e) {
      if (path) await sb.storage.from(BUCKET).remove([path]).catch(() => {});
      prog.textContent = ''; busy(btn, false); mErr(friendly(e));
    }
  }
  async function setDoc(id, patch, msg, btn) {
    busy(btn, true);
    try {
      const r = must(await sb.from('documents').update(patch).eq('id', id).select('id'));
      if (!r.length) throw { code: '42501' };
      toast(msg); if (modal?.doc) closeModal(); await loadView();
    } catch (e) { busy(btn, false); if (modal) mErr(friendly(e)); else toast(friendly(e)); }
  }
  async function deleteDoc(id) {
    const d = await docRow(id).catch(() => null); if (!d) return;
    confirmBox('Delete for good?', `“${esc(d.title)}” and all of its versions will be removed from storage. This cannot be undone. To only hide it, use Archive instead.`, 'Delete for good', async (btn) => {
      busy(btn, true, 'Deleting…');
      try {
        const vs = must(await sb.from('document_versions').select('storage_path').eq('document_id', id));
        const paths = [...new Set([...vs.map((v) => v.storage_path), d.storage_path])];
        const removed = must(await sb.storage.from(BUCKET).remove(paths));   // files first: Storage needs the version rows to find them
        const gone = must(await sb.from('documents').delete().eq('id', id).select('id'));
        if (!gone.length) throw { code: '42501' };
        closeModal(); toast(removed.length < paths.length ? `Deleted (${paths.length - removed.length} stored file(s) were already gone)` : 'Deleted'); loadView();
      } catch (e) { busy(btn, false); mErr(friendly(e)); }
    });
  }

  // ----- people & permissions -----
  function permForm(p) {
    const roles = ['viewer', 'editor', 'manager'].concat(role() === 'super_admin' ? ['admin', 'super_admin'] : []);
    const locked = p && ['super_admin', 'admin'].includes(p.role) && role() !== 'super_admin';
    openModal({ wide: true, id: p?.id ?? null, html: () => `${mHead(p ? 'Edit access' : 'Add person')}
      <form class="stack" data-form="perm">
        ${locked ? '<p class="note" style="margin:0">Only a super admin can change an administrator.</p>' : ''}
        <div class="grid2"><div class="field"><label for="u-email">Email</label><input id="u-email" name="email" type="email" required value="${esc(p?.email ?? '')}" ${p ? 'readonly' : 'autofocus'}></div>
          <div class="field"><label for="u-name">Full name</label><input id="u-name" name="name" type="text" maxlength="120" value="${esc(p?.full_name ?? '')}" ${p ? 'autofocus' : ''}></div></div>
        <div class="field"><label for="u-role">Role</label><select id="u-role" name="role">${(locked ? [p.role] : roles).map((r) => `<option value="${r}"${r === (p?.role ?? 'viewer') ? ' selected' : ''}>${ROLE_LABEL[r]} — ${esc(ROLE_HELP[r])}</option>`).join('')}</select></div>
        <fieldset class="card" style="margin:0"><legend class="lbl">Departments</legend>
          <label class="check"><input type="checkbox" name="all"${p?.all_departments ? ' checked' : ''}> All departments</label>
          <div class="grid2">${S.depts.map((d) => `<label class="check"><input type="checkbox" name="dept" value="${d.id}"${p?.department_ids?.includes(d.id) ? ' checked' : ''}> ${esc(d.name)}</label>`).join('')}</div>
          <p class="tiny" style="margin:4px 0 0">Everyone also sees company-wide items. Administrators always see every department.</p></fieldset>
        <label class="check"><input type="checkbox" name="approve"${p?.can_approve ? ' checked' : ''}> Can approve documents <span class="tiny">(managers and administrators always can)</span></label>
        <label class="check"><input type="checkbox" name="active"${p ? (p.is_active ? ' checked' : '') : ' checked'}> Access turned on</label>
        <div class="err" role="alert" id="m-err"></div>
        <div class="foot">${p && !locked && p.email !== S.me.email ? `<button type="button" class="btn danger" data-act="permDel" data-id="${p.id}" style="margin-right:auto">Remove</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button>${locked ? '' : '<button class="btn primary">Save</button>'}</div></form>` });
  }
  async function savePerm(form) {
    const fd = new FormData(form), btn = form.querySelector('.btn.primary');
    const row = { email: String(fd.get('email')).trim().toLowerCase(), full_name: String(fd.get('name')).trim() || null, role: fd.get('role'), all_departments: !!fd.get('all'), department_ids: fd.getAll('dept'), can_approve: !!fd.get('approve'), is_active: !!fd.get('active') };
    if (!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(row.email)) return mErr('Type a valid email.');
    if (modal.id && row.email === S.me.email && (!row.is_active || !['super_admin', 'admin'].includes(row.role))) return mErr('You cannot remove your own administrator access.');
    busy(btn, true, 'Saving…');
    try {
      if (modal.id) { const { email, ...rest } = row; const r = must(await sb.from('user_permissions').update(rest).eq('id', modal.id).select('id')); if (!r.length) throw { code: '42501' }; }
      else must(await sb.from('user_permissions').insert(row).select('id'));
      closeModal(); toast('Access saved'); loadView();
    } catch (e) { busy(btn, false); mErr(/duplicate/i.test(e?.message) ? 'That email is already on the list.' : friendly(e)); }
  }

  // ---------- events ----------
  const filterTimers = {};
  function onFilter(el) {
    const [grp, key] = el.dataset.f.split('.');
    S[grp][key] = el.type === 'checkbox' ? el.checked : el.value;
    const run = () => (grp === 'pf' && key === 'fav' ? render() : loadView());
    if (el.type === 'search') { clearTimeout(filterTimers[grp]); filterTimers[grp] = setTimeout(run, 300); } else run();
  }
  $app.addEventListener('input', (e) => { if (e.target.dataset?.f && e.target.type === 'search') onFilter(e.target); });
  $app.addEventListener('change', (e) => { if (e.target.dataset?.f && e.target.type !== 'search') onFilter(e.target); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal) closeModal(); });
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-form]'); if (!form) return; e.preventDefault();
    const k = form.dataset.form;
    if (k === 'auth') return doAuth(form);
    if (k === 'prompt') return savePrompt(form);
    if (k === 'upload') return doUpload(form);
    if (k === 'docMeta') return saveDocMeta(form);
    if (k === 'docVersion') return uploadVersion(form);
    if (k === 'perm') return savePerm(form);
    if (k === 'newpw') return setNewPassword(form);
    if (k === 'rename') return form.querySelector('[data-act=renameOk]').click();
    if (k === 'refAdd') {
      const name = form.elements.namedItem('name').value.trim(); if (!name) return;
      const row = form.dataset.kind === 'departments' ? { name, code: name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() } : { name };
      const btn = form.querySelector('button'); busy(btn, true);
      try { must(await sb.from(form.dataset.kind).insert(row).select('id')); await loadRefs(); toast('Added'); render(); } catch (err) { busy(btn, false); toast(friendly(err)); }
    }
  });
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act]'); if (!t) return;
    const a = t.dataset.act, id = t.dataset.id;
    if (a === 'overlay') { if (e.target === t) closeModal(); return; }
    if (a === 'close') return closeModal();
    if (a === 'go') return go(t.dataset.v);
    if (a === 'sub') return go('admin', t.dataset.v);
    if (a === 'reload') return loadView();
    if (a === 'authMode') { authMode = t.dataset.v; authErr = ''; authMsg = ''; return render(); }
    if (a === 'signout') { await sb.auth.signOut(); return; }
    if (a === 'recheck') return start();
    if (a === 'confirmOk') return modal?.onOk?.(t);
    // prompts
    if (a === 'pNew') return promptForm(null);
    if (a === 'pEdit') return promptForm(S.prompts.find((p) => p.id === id));
    if (a === 'pDup') return promptForm(S.prompts.find((p) => p.id === id), true);
    if (a === 'pCopy') return copyPrompt(id);
    if (a === 'pHist') return promptHistory(id);
    if (a === 'pRestore') return restorePrompt(id, Number(t.dataset.v), t);
    if (a === 'pFav') {
      const on = S.favs.has(id); busy(t, true);
      const { error } = on ? await sb.from('prompt_favorites').delete().eq('prompt_id', id).eq('user_id', S.session.user.id) : await sb.from('prompt_favorites').insert({ prompt_id: id });
      busy(t, false); if (error) return toast(friendly(error));
      on ? S.favs.delete(id) : S.favs.add(id); toast(on ? 'Removed from favorites' : 'Added to favorites'); return render();
    }
    if (a === 'pArch') {
      const p = S.prompts.find((x) => x.id === id); busy(t, true);
      try { const r = must(await sb.from('prompts').update({ is_archived: !p.is_archived }).eq('id', id).select('id')); if (!r.length) throw { code: '42501' }; toast(p.is_archived ? 'Prompt restored to the library' : 'Prompt archived'); loadView(); } catch (err) { busy(t, false); toast(friendly(err)); }
      return;
    }
    if (a === 'pDel') {
      const p = S.prompts.find((x) => x.id === id);
      return confirmBox('Delete this prompt?', `“${esc(p.title)}” and its whole history will be deleted. This cannot be undone. Archive keeps it out of the list without deleting.`, 'Delete prompt', async (btn) => {
        busy(btn, true, 'Deleting…');
        try { const r = must(await sb.from('prompts').delete().eq('id', id).select('id')); if (!r.length) throw { code: '42501' }; closeModal(); toast('Prompt deleted'); loadView(); } catch (err) { busy(btn, false); mErr(friendly(err)); }
      });
    }
    // documents
    if (a === 'docNew') return uploadForm();
    if (a === 'docOpen') return openDoc(id);
    if (a === 'docPreview' || a === 'docDownload') {
      try { const d = await docRow(id); return a === 'docPreview' ? previewFile(d.id, d.storage_path, d.file_name, d.current_version) : downloadFile(d.id, d.storage_path, d.file_name, d.current_version); } catch (err) { return toast(friendly(err)); }
    }
    if (a === 'pvPath') return previewFile(id, t.dataset.path, t.dataset.name, Number(t.dataset.v));
    if (a === 'dlPath') return downloadFile(id, t.dataset.path, t.dataset.name, Number(t.dataset.v));
    if (a === 'docApprove') return setDoc(id, { status: 'approved' }, 'Approved', t);
    if (a === 'docReject') return setDoc(id, { status: 'rejected' }, 'Rejected', t);
    if (a === 'docArch') { const d = await docRow(id); return setDoc(id, { is_archived: !d.is_archived }, d.is_archived ? 'Unarchived' : 'Archived', t); }
    if (a === 'docDel') return deleteDoc(id);
    // admin
    if (a === 'permNew') return permForm(null);
    if (a === 'permEdit') return permForm(S.perms.find((p) => p.id === id));
    if (a === 'permDel') {
      const p = S.perms.find((x) => x.id === id);
      return confirmBox('Remove access?', `${esc(p.email)} will no longer open Files &amp; Prompts. Their uploads and prompts stay.`, 'Remove access', async (btn) => {
        busy(btn, true);
        try { const r = must(await sb.from('user_permissions').delete().eq('id', id).select('id')); if (!r.length) throw { code: '42501' }; closeModal(); toast('Access removed'); loadView(); } catch (err) { busy(btn, false); mErr(friendly(err)); }
      });
    }
    if (a === 'refRename' || a === 'refDel') {
      const kind = t.dataset.kind, list = kind === 'departments' ? S.depts : kind === 'prompt_categories' ? S.pcats : S.dcats, item = list.find((x) => x.id === id);
      if (a === 'refDel') return confirmBox('Remove “' + item.name + '”?', 'Items using it are kept and become ' + (kind === 'departments' ? 'company-wide (visible to everyone with access)' : 'uncategorized') + '.', 'Remove', async (btn) => {
        busy(btn, true); try { const r = must(await sb.from(kind).delete().eq('id', id).select('id')); if (!r.length) throw { code: '42501' }; await loadRefs(); closeModal(); toast('Removed'); render(); } catch (err) { busy(btn, false); mErr(friendly(err)); }
      });
      return openModal({ html: () => `${mHead('Rename')}<form class="stack" data-form="rename"><div class="field"><label for="r-name">Name</label><input id="r-name" name="name" type="text" maxlength="80" required value="${esc(item.name)}" autofocus></div><div class="err" role="alert" id="m-err"></div><div class="foot"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="button" data-act="renameOk" data-kind="${kind}" data-id="${id}">Save</button></div></form>` });
    }
    if (a === 'renameOk') {
      const name = $modal.querySelector('#r-name').value.trim(); if (!name) return;
      busy(t, true); try { const r = must(await sb.from(t.dataset.kind).update({ name }).eq('id', id).select('id')); if (!r.length) throw { code: '42501' }; await loadRefs(); closeModal(); toast('Renamed'); render(); } catch (err) { busy(t, false); mErr(friendly(err)); }
    }
  });

  // ---------- auth ----------
  async function doAuth(form) {
    const email = form.email.value.trim(), btn = form.querySelector('.btn.primary');
    authErr = ''; authMsg = ''; busy(btn, true, 'Please wait…');
    try {
      if (authMode === 'in') {
        const { error } = await sb.auth.signInWithPassword({ email, password: form.pw.value });
        if (error) throw error;
        return;   // onAuthStateChange takes over
      }
      if (authMode === 'up') {
        if (form.pw.value !== form.pw2.value) throw new Error('The two passwords are not the same.');
        const { data, error } = await sb.auth.signUp({ email, password: form.pw.value, options: { emailRedirectTo: PAGE_URL } });
        if (error) throw error;
        if (data.session) return;   // email confirmation is off: already signed in
        authMsg = 'Check your email (also Spam) for the confirmation link. After confirming, come back here and sign in. If you already had an account with this email, use Sign in or Forgot password instead.';
        authMode = 'in';
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: PAGE_URL });
        if (error) throw error;
        authMsg = 'If that email has an account, a reset link is on its way. Open it on this device to set a new password.';
      }
    } catch (e) {
      const m = String(e?.message ?? e);
      authErr = m === 'Invalid login credentials' ? 'Wrong email or password.' : /Email not confirmed/i.test(m) ? 'Confirm your email first: open the link Supabase sent you.' : /rate|seconds|too many/i.test(m) ? 'Too many tries. Wait a few minutes, then try again.' : friendly(e);
    }
    render(); const el = document.getElementById('a-email'); if (el) el.value = email;
  }
  function newPasswordBox() {
    openModal({ html: () => `${mHead('Set a new password')}<form class="stack" data-form="newpw"><div class="field"><label for="n-pw">New password</label><input id="n-pw" name="pw" type="password" minlength="8" autocomplete="new-password" required autofocus></div><div class="field"><label for="n-pw2">Type it again</label><input id="n-pw2" name="pw2" type="password" minlength="8" autocomplete="new-password" required></div><div class="err" role="alert" id="m-err"></div><div class="foot"><button class="btn primary">Save password</button></div></form>` });
  }
  async function setNewPassword(form) {
    if (form.pw.value !== form.pw2.value) return mErr('The two passwords are not the same.');
    const btn = form.querySelector('.btn.primary'); busy(btn, true, 'Saving…');
    const { error } = await sb.auth.updateUser({ password: form.pw.value });
    if (error) { busy(btn, false); return mErr(friendly(error)); }
    closeModal(); toast('Password saved');
  }

  // ---------- start ----------
  let started = false;
  async function start() {
    S.ready = false; S.err = ''; render();
    try {
      await loadMe();
      if (S.me) {
        await loadRefs();
        const [v, s] = fromHash();
        S.ready = true; go(v, s); return;
      }
    } catch (e) { S.err = friendly(e); S.me = undefined; }
    S.ready = true; render();
  }
  sb.auth.onAuthStateChange((event, session) => {
    const was = S.session?.user?.id; S.session = session;
    if (event === 'PASSWORD_RECOVERY') setTimeout(newPasswordBox, 0);
    if (!session) { S.me = undefined; S.ready = true; closeModal(); started = false; render(); return; }
    if (!started || was !== session.user.id) { started = true; setTimeout(start, 0); }
  });
  sb.auth.getSession().then(({ data }) => { if (!data.session) { S.ready = true; render(); } });
  addEventListener('hashchange', () => { if (S.me) { const [v, s] = fromHash(); if (v !== S.view || (s && s !== S.sub)) go(v, s); } });
})();
