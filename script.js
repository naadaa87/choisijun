/* =========================================================
   최시준 개인 브랜딩 홈페이지 — 공통 스크립트 (멀티페이지)
   순수 Vanilla JS · 프레임워크/빌드 불필요
   ---------------------------------------------------------
   문의 · 회원 · 방문 통계 · 커뮤니티 · 레퍼런스는 Cloudflare 서버 기능(/api, D1)으로 저장되고
   관리자 페이지(/admin)에서 관리합니다. 설정 순서: 관리자-설정-가이드.md
   - 서버 기능이 아직 켜지지 않았으면: 문의는 메일 앱으로, 게시판은 미리보기 모드
   - site-config.js 에 Supabase 키를 넣으면 회원 기능은 Supabase 방식으로 바뀝니다 (기능활성화-가이드.md)
   ========================================================= */
const SITE_CFG = window.SITE_CONFIG || {};
const COMMUNITY_BACKEND = {
  supabaseUrl: String(SITE_CFG.supabaseUrl || '').trim().replace(/\/+$/, ''),
  supabaseAnonKey: String(SITE_CFG.supabaseKey || '').trim(),
  table: 'community_posts',
  commentsTable: 'community_comments',
  referencesTable: 'site_references',
  inquiriesTable: 'inquiries',
  profilesTable: 'profiles'
};
const CONTACT_EMAIL = SITE_CFG.contactEmail || 'runactivator@naver.com';
const FORM_ACCESS_KEY = String(SITE_CFG.formAccessKey || '').trim();
const ADMIN_CODE = SITE_CFG.demoAdminCode || '';
const SOCIAL_LOGIN = Array.isArray(SITE_CFG.socialLogin) ? SITE_CFG.socialLogin : [];

/* =========================================================
   공통 유틸
   ========================================================= */
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const IS_REMOTE = Boolean(COMMUNITY_BACKEND.supabaseUrl && COMMUNITY_BACKEND.supabaseAnonKey);
const TURNSTILE_SITE_KEY = String(SITE_CFG.turnstileSiteKey || '').trim();
const PAGE_LOADED_AT = Date.now();

/* ---------------------------------------------------------
   Cloudflare 서버 기능 (/api) — 연결돼 있으면 문의·게시판·레퍼런스가 서버에 저장된다
   --------------------------------------------------------- */
let cfHealthPromise = null;
function cfHealth() {
  if (cfHealthPromise) return cfHealthPromise;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 4000);
  cfHealthPromise = fetch('/api/health', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
    .then((r) => (r.ok ? r.json() : { ok: false }))
    .then((d) => ({ ok: Boolean(d && d.ok), turnstile: Boolean(d && d.turnstile) }))
    .catch(() => ({ ok: false }))
    .finally(() => clearTimeout(timer));
  return cfHealthPromise;
}
async function cfPost(path, body) {
  let res;
  try {
    res = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (_) { return { ok: false, error: '서버에 연결하지 못했습니다.' }; }
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  if (!res.ok || !data.ok) return { ok: false, error: data.error || ('전송하지 못했습니다 (' + res.status + ')') };
  return data;
}
/** 스팸 방지용 숨은 칸을 폼에 넣는다 (사람에게는 보이지 않음) */
function addHoneypot(form) {
  if (!form || form.querySelector('.hp-field')) return;
  const hp = document.createElement('input');
  hp.type = 'text'; hp.name = 'website'; hp.className = 'hp-field';
  hp.tabIndex = -1; hp.autocomplete = 'off'; hp.setAttribute('aria-hidden', 'true');
  form.appendChild(hp);
}
const honeypotValue = (form) => { const hp = form && form.querySelector('.hp-field'); return hp ? hp.value : ''; };

/** Cloudflare Turnstile (선택) — site-config.js 에 turnstileSiteKey 가 있을 때만 */
let turnstileLoading = null;
function loadTurnstile() {
  if (!TURNSTILE_SITE_KEY) return Promise.resolve(null);
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileLoading) turnstileLoading = new Promise((resolve) => {
    const sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    sc.async = true; sc.defer = true;
    sc.onload = () => resolve(window.turnstile || null);
    sc.onerror = () => resolve(null);
    document.head.appendChild(sc);
  });
  return turnstileLoading;
}
async function mountTurnstile(form) {
  const health = await cfHealth();
  if (!TURNSTILE_SITE_KEY || !health.ok) return { token: () => '', reset: () => {} };
  const ts = await loadTurnstile();
  if (!ts) return { token: () => '', reset: () => {} };
  const box = document.createElement('div');
  box.className = 'cf-turnstile-box';
  const submit = form.querySelector('button[type="submit"]');
  if (submit && submit.parentNode) submit.parentNode.insertBefore(box, submit); else form.appendChild(box);
  const id = ts.render(box, { sitekey: TURNSTILE_SITE_KEY, language: 'ko' });
  return { token: () => { try { return ts.getResponse(id) || ''; } catch (_) { return ''; } }, reset: () => { try { ts.reset(id); } catch (_) { /* ignore */ } } };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
/* 삭제 비밀번호용 간단 해시 (보안용이 아닌 우발적 삭제 방지용 — 데모 모드 전용) */
function simpleHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
/* 모바일 가로 스크롤 칩을 눌렀을 때 화면 중앙으로 */
function centerChip(el) {
  if (!el || !el.scrollIntoView) return;
  el.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
}
/* 로그인 후 돌아갈 주소 — 같은 사이트 안의 경로만 허용 */
function safeNext(raw, fallback = '/account') {
  const v = String(raw || '');
  return (v.startsWith('/') && !v.startsWith('//') && !v.includes('\\')) ? v : fallback;
}
function loginUrl(next) {
  const here = location.pathname.replace(/\.html$/, '');
  if (!next && (here === '/login' || here === '/account')) return '/login';
  return '/login?next=' + encodeURIComponent(next || (location.pathname + location.search));
}

/* ---------- Supabase REST ---------- */
function sbHeaders(extra = {}, token) {
  const key = COMMUNITY_BACKEND.supabaseAnonKey;
  const h = { apikey: key, 'Content-Type': 'application/json' };
  /* 로그인 토큰이 있으면 그것을, 없으면 예전 방식(anon JWT) 키일 때만 Bearer로 보낸다.
     새 방식 Publishable key(sb_publishable_…)는 apikey 헤더로만 보낸다. */
  const bearer = token || (key.startsWith('eyJ') ? key : '');
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  return Object.assign(h, extra);
}
function sbUrl(table) {
  return `${COMMUNITY_BACKEND.supabaseUrl}/rest/v1/${table}`;
}
async function sbSelect(table, query, token) {
  const res = await fetch(`${sbUrl(table)}?${query}`, { headers: sbHeaders({}, token) });
  if (!res.ok) throw new Error('fetch failed');
  return res.json();
}
async function sbInsert(table, row, opts = {}) {
  const res = await fetch(sbUrl(table), {
    method: 'POST',
    headers: sbHeaders({ Prefer: opts.minimal ? 'return=minimal' : 'return=representation' }, opts.token),
    body: JSON.stringify(row)
  });
  if (!res.ok) throw new Error('insert failed');
  return opts.minimal ? null : res.json();
}
async function sbUpdate(table, filter, patch, token) {
  const res = await fetch(`${sbUrl(table)}?${filter}`, {
    method: 'PATCH',
    headers: sbHeaders({ Prefer: 'return=representation' }, token),
    body: JSON.stringify(patch)
  });
  if (!res.ok) throw new Error('update failed');
  return res.json();
}
async function sbDelete(table, filter, token) {
  const res = await fetch(`${sbUrl(table)}?${filter}`, { method: 'DELETE', headers: sbHeaders({}, token) });
  if (!res.ok) throw new Error('delete failed');
}
async function sbCount(table, filter, token) {
  const res = await fetch(`${sbUrl(table)}?select=id${filter ? '&' + filter : ''}`, {
    method: 'HEAD', headers: sbHeaders({ Prefer: 'count=exact' }, token)
  });
  if (!res.ok) throw new Error('count failed');
  const range = res.headers.get('content-range') || '';
  const total = Number(range.split('/')[1]);
  return Number.isFinite(total) ? total : null;
}

/* =========================================================
   회원 인증 (Supabase Auth) — 이메일 가입 · 로그인 · 비밀번호 찾기 · 간편 로그인
   - 세션은 이 브라우저의 localStorage 에 보관
   - 메일 인증·비밀번호 재설정 링크로 돌아오면 주소의 #access_token 을 읽어 로그인 처리
   ========================================================= */
const AUTH_STORE = 'csj_auth_v1';

const AUTH_ERRORS = [
  [/already registered|already been registered|user_already_exists/i, '이미 가입된 이메일입니다. 로그인하거나 비밀번호 찾기를 이용해 주세요.'],
  [/invalid login credentials|invalid_credentials/i, '이메일 또는 비밀번호가 맞지 않습니다.'],
  [/email not confirmed|email_not_confirmed/i, '메일 인증이 아직 끝나지 않았습니다. 가입할 때 받은 메일의 링크를 눌러 주세요.'],
  [/rate limit|over_email_send_rate_limit|too many/i, '요청이 많아 잠시 막혀 있습니다. 몇 분 뒤 다시 시도해 주세요.'],
  [/password should be|weak_password|at least/i, '비밀번호가 너무 짧거나 단순합니다. 영문과 숫자를 섞어 8자 이상으로 정해 주세요.'],
  [/same_password|should be different/i, '지금 쓰는 비밀번호와 다른 비밀번호를 입력해 주세요.'],
  [/signup.*disabled|signups not allowed/i, '지금은 새 회원가입을 받지 않고 있습니다.'],
  [/invalid.*email|email_address_invalid|unable to validate email/i, '이메일 주소를 다시 확인해 주세요.'],
  [/not authorized|email_address_not_authorized/i, '메일 발송 설정이 아직 끝나지 않았습니다. 운영자에게 문의해 주세요.'],
  [/otp_expired|expired/i, '링크의 유효 시간이 지났습니다. 다시 요청해 주세요.'],
  [/failed to fetch|network/i, '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.']
];
function authMessage(err) {
  if (err && err.friendly) return err.friendly;
  const raw = String((err && (err.message || err.msg || err.error_description || err.error)) || err || '');
  for (const [re, msg] of AUTH_ERRORS) if (re.test(raw) || re.test(String(err && err.code || ''))) return msg;
  return '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

const SbAuth = (function authCore() {
  const listeners = [];
  let session = null;      // { access_token, refresh_token, expires_at, user }
  let profile = null;
  let lastEvent = '';      // signup | recovery | magiclink | email_change | oauth
  let hashError = '';

  function read() {
    try { const raw = localStorage.getItem(AUTH_STORE); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
  }
  function write(s) {
    session = s; profile = null;
    try { if (s) localStorage.setItem(AUTH_STORE, JSON.stringify(s)); else localStorage.removeItem(AUTH_STORE); } catch (_) { /* 저장 불가 브라우저 */ }
    listeners.forEach((fn) => { try { fn(s); } catch (_) { /* ignore */ } });
  }
  function fromTokenResponse(d) {
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Number(d.expires_at) || (now + (Number(d.expires_in) || 3600)),
      user: d.user || null
    };
  }
  async function api(path, { method = 'GET', body, token, query } = {}) {
    const url = `${COMMUNITY_BACKEND.supabaseUrl}/auth/v1/${path}${query ? '?' + query : ''}`;
    const headers = { apikey: COMMUNITY_BACKEND.supabaseAnonKey, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await res.json(); } catch (_) { data = null; }
    if (!res.ok) {
      const e = new Error((data && (data.msg || data.message || data.error_description || data.error)) || ('HTTP ' + res.status));
      e.code = data && (data.error_code || data.code);
      e.status = res.status;
      throw e;
    }
    return data;
  }
  async function refresh() {
    if (!session || !session.refresh_token) return null;
    try {
      const d = await api('token', { method: 'POST', query: 'grant_type=refresh_token', body: { refresh_token: session.refresh_token } });
      write(fromTokenResponse(d));
      return session;
    } catch (e) {
      if (e.status && e.status < 500) write(null);   // 만료·취소된 세션
      return null;
    }
  }
  async function token() {
    if (!session) return null;
    if ((session.expires_at * 1000) - Date.now() < 60 * 1000) await refresh();
    return session ? session.access_token : null;
  }
  /* 메일 링크·간편 로그인에서 돌아왔을 때 주소의 #access_token=… 처리 */
  async function consumeHash() {
    const h = location.hash ? location.hash.slice(1) : '';
    if (!h || !/(access_token|error_description|error_code)=/.test(h)) return;
    const p = new URLSearchParams(h);
    history.replaceState(null, '', location.pathname + location.search);
    if (p.get('error') || p.get('error_code')) {
      hashError = authMessage({ message: p.get('error_description') || p.get('error'), code: p.get('error_code') });
      return;
    }
    const s = fromTokenResponse({
      access_token: p.get('access_token'), refresh_token: p.get('refresh_token'),
      expires_at: p.get('expires_at'), expires_in: p.get('expires_in')
    });
    lastEvent = p.get('type') || 'oauth';
    try { s.user = await api('user', { token: s.access_token }); } catch (_) { /* 사용자 정보는 나중에 */ }
    write(s);
  }

  async function init() {
    if (!IS_REMOTE) return;
    session = read();
    await consumeHash();
    if (session && (session.expires_at * 1000) - Date.now() < 60 * 1000) await refresh();
  }
  const ready = init().catch(() => { /* 연결 오류여도 사이트는 계속 */ });

  return {
    ready,
    get enabled() { return IS_REMOTE; },
    get user() { return session ? session.user : null; },
    get event() { return lastEvent; },
    get hashError() { return hashError; },
    token,
    onChange(fn) { listeners.push(fn); },
    displayName() {
      const u = session && session.user;
      if (!u) return '';
      const m = u.user_metadata || {};
      return (profile && profile.name) || m.name || m.full_name || m.nickname || (u.email || '').split('@')[0] || '회원';
    },
    async signUp(email, password, meta) {
      const d = await api('signup', {
        method: 'POST', query: 'redirect_to=' + encodeURIComponent(location.origin + '/account?welcome=1'),
        body: { email, password, data: meta }
      });
      if (d && d.access_token) { write(fromTokenResponse(d)); return { session: true }; }
      const user = d && (d.user || d);
      /* 이미 가입된 이메일이면 identities 가 비어서 온다(메일 인증을 켠 경우) */
      return { session: false, existing: Boolean(user && Array.isArray(user.identities) && user.identities.length === 0) };
    },
    async signIn(email, password) {
      const d = await api('token', { method: 'POST', query: 'grant_type=password', body: { email, password } });
      write(fromTokenResponse(d));
      return session;
    },
    async resend(email) {
      await api('resend', { method: 'POST', body: { type: 'signup', email } });
    },
    async recover(email) {
      await api('recover', {
        method: 'POST', query: 'redirect_to=' + encodeURIComponent(location.origin + '/account?reset=1'), body: { email }
      });
    },
    async updatePassword(password) {
      const t = await token();
      const u = await api('user', { method: 'PUT', token: t, body: { password } });
      if (session) { session.user = u; write(session); }
    },
    async signOut() {
      const t = session ? session.access_token : null;
      write(null);
      if (t) { try { await api('logout', { method: 'POST', token: t }); } catch (_) { /* 이미 만료 */ } }
    },
    oauthUrl(provider, next) {
      const back = location.origin + safeNext(next, '/account');
      return `${COMMUNITY_BACKEND.supabaseUrl}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(back)}`;
    },
    async getProfile(force) {
      if (!session || !session.user) return null;
      if (profile && !force) return profile;
      const t = await token();
      try {
        const rows = await sbSelect(COMMUNITY_BACKEND.profilesTable, `id=eq.${session.user.id}&select=*`, t);
        profile = rows && rows[0] ? rows[0] : null;
      } catch (_) { profile = null; }
      return profile;
    },
    async updateProfile(patch) {
      const t = await token();
      const rows = await sbUpdate(COMMUNITY_BACKEND.profilesTable, `id=eq.${session.user.id}`, patch, t);
      profile = rows && rows[0] ? rows[0] : profile;
      return profile;
    },
    async isAdmin() {
      const p = await this.getProfile();
      return Boolean(p && p.role === 'admin');
    },
    async deleteAccount() {
      const t = await token();
      const res = await fetch(`${COMMUNITY_BACKEND.supabaseUrl}/rest/v1/rpc/delete_my_account`, {
        method: 'POST', headers: sbHeaders({}, t), body: '{}'
      });
      if (!res.ok) throw new Error('delete failed');
      write(null);
    }
  };
})();

/* =========================================================
   회원 인증 (Cloudflare D1) — Supabase 를 쓰지 않을 때의 기본 회원 기능
   - 로그인 상태는 서버의 HttpOnly 쿠키로 유지 (스크립트는 비밀 값을 다루지 않음)
   - csj_mi=1 쿠키가 있는 브라우저만 회원 정보를 물어본다 (다른 방문자는 요청 없음)
   ========================================================= */
const CfAuth = (function cfAuthCore() {
  const listeners = [];
  let member = null;
  let enabled = false;
  let lastEvent = '';
  const emit = () => listeners.forEach((fn) => { try { fn(member); } catch (_) { /* ignore */ } });
  async function call(path, method = 'GET', body) {
    let res;
    try {
      res = await fetch('/api/member/' + path, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (_) { throw Object.assign(new Error('network'), { code: 'network' }); }
    let data = {};
    try { data = await res.json(); } catch (_) { data = {}; }
    if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || ('HTTP ' + res.status)), { code: data.code || '', status: res.status, friendly: data.error || '' });
    return data;
  }
  const hinted = () => /(?:^|;\s*)csj_mi=1/.test(document.cookie || '');
  const needsCheck = () => hinted() || /^\/(login|account|contact)(\.html)?\/?$/.test(location.pathname);
  const ready = (IS_REMOTE || !needsCheck()) ? Promise.resolve() : call('me')
    .then((d) => { enabled = Boolean(d.enabled); member = d.member || null; })
    .catch(() => { enabled = false; member = null; });
  const toUser = (m) => m && ({ id: m.id, email: m.email, user_metadata: { name: m.name, member_type: m.type } });
  const toProfile = (m) => m && ({ name: m.name, member_type: m.type, phone: m.phone, marketing: m.marketing, role: null, created_at: m.created_at });
  function set(m, ev) { member = m || null; if (ev) lastEvent = ev; emit(); }

  return {
    ready,
    cf: true,
    get enabled() { return enabled; },
    get user() { return toUser(member); },
    get event() { return lastEvent; },
    get hashError() { return ''; },
    async token() { return null; },
    onChange(fn) { listeners.push(fn); },
    displayName() { return member ? (member.name || (member.email || '').split('@')[0] || '회원') : ''; },
    async signUp(email, password, meta) {
      const d = await call('signup', 'POST', {
        email, password, name: meta.name, type: meta.member_type, phone: meta.phone, marketing: meta.marketing,
        agree: true, hp: meta.hp || '', t: PAGE_LOADED_AT, turnstile: meta.turnstile || ''
      });
      set(d.member, 'signup');
      return { session: true };
    },
    async signIn(email, password) { const d = await call('login', 'POST', { email, password }); set(d.member); return d.member; },
    async resend() { /* 메일 인증을 쓰지 않음 */ },
    async recover(email, extra = {}) { await call('reset-request', 'POST', { email, hp: extra.hp || '', t: PAGE_LOADED_AT, turnstile: extra.turnstile || '' }); },
    async updatePassword(password, current) { await call('password', 'POST', { password, current }); },
    async signOut() { try { await call('logout', 'POST'); } catch (_) { /* ignore */ } set(null); },
    oauthUrl() { return '/login'; },
    async getProfile() { return toProfile(member); },
    async updateProfile(patch) {
      const d = await call('me', 'PATCH', { name: patch.name, type: patch.member_type || '', phone: patch.phone || '', marketing: Boolean(patch.marketing) });
      set(d.member);
      return toProfile(member);
    },
    async isAdmin() { return false; },
    async deleteAccount(password) { await call('me', 'DELETE', { password }); set(null); },
    async myInquiries() { return (await call('inquiries')).inquiries || []; }
  };
})();

const Auth = IS_REMOTE ? SbAuth : CfAuth;

/* =========================================================
   방문 통계 — 관리자 페이지 KPI용 (우리 서버 /api/t 에만 보냄)
   - 보내는 것: 본 페이지 주소·제목, 들어온 사이트의 도메인, 머문 시간, 스크롤 깊이, 누른 링크·버튼 이름
   - 브라우저 저장소에 임의 번호 두 개(방문자 · 방문 회차)를 둔다. 이름·연락처·IP는 보내지 않는다
   - 관리자 페이지와, 관리자가 '통계에서 빼기'를 켠 브라우저는 세지 않는다
   ========================================================= */
const Track = (function trackModule() {
  const noop = { event() {} };
  try {
    if (/^\/admin/.test(location.pathname) || !/^https?:$/.test(location.protocol) || navigator.webdriver) return noop;
  } catch (_) { return noop; }
  let ls = null;
  try { ls = window.localStorage; } catch (_) { ls = null; }
  const get = (k) => { try { return ls ? JSON.parse(ls.getItem(k) || 'null') : null; } catch (_) { return null; } };
  const put = (k, v) => { try { if (ls) ls.setItem(k, JSON.stringify(v)); } catch (_) { /* 저장 불가 */ } };
  if (get('csj_no_stats')) return noop;

  const rid = () => {
    try {
      const a = new Uint8Array(10);
      window.crypto.getRandomValues(a);
      return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
    } catch (_) { return (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 16).padEnd(12, '0'); }
  };
  const GAP = 30 * 60 * 1000;
  let refOrigin = '';
  let external = false;
  try {
    if (document.referrer) {
      const r = new URL(document.referrer);
      refOrigin = r.origin;
      external = r.host !== location.host;
    }
  } catch (_) { refOrigin = ''; }
  let utm = '';
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('utm_source')) utm = [q.get('utm_source'), q.get('utm_medium') || '', q.get('utm_campaign') || ''].join('|').slice(0, 120);
  } catch (_) { utm = ''; }

  let visitor = get('csj_v');
  let isNewVisitor = !visitor || !visitor.id;
  if (isNewVisitor) { visitor = { id: rid(), since: Date.now() }; put('csj_v', visitor); }
  let sess = null;
  let isNewSession = false;
  function touchSession(forceNew) {
    sess = get('csj_s');
    const now = Date.now();
    if (forceNew || !sess || !sess.id || now - (sess.last || 0) > GAP) { sess = { id: rid(), last: now }; isNewSession = true; }
    else sess.last = now;
    put('csj_s', sess);
  }
  touchSession(external || Boolean(utm));

  function send(data) {
    const body = JSON.stringify(data);
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/t', body)) return; } catch (_) { /* 아래로 */ }
    try { fetch('/api/t', { method: 'POST', body, keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'text/plain' } }).catch(() => {}); } catch (_) { /* ignore */ }
  }

  /* 머문 시간: 화면이 보이고, 2분 안에 움직임이 있었던 시간만 */
  let pid = '';
  let active = 0;
  let segStart = 0;
  let lastInput = performance.now();
  let maxScroll = 0;
  let sent = '';
  const visible = () => document.visibilityState === 'visible';
  const pause = () => { if (segStart) { active += performance.now() - segStart; segStart = 0; } };
  const resume = () => { if (!segStart && visible()) segStart = performance.now(); };
  function scrollPct() {
    const doc = document.documentElement;
    const h = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
    if (!h || h <= window.innerHeight) return 100;
    return Math.min(100, Math.round(((window.scrollY || doc.scrollTop) + window.innerHeight) / h * 100));
  }
  function flush() {
    if (!pid) return;
    const d = Math.round(active + (segStart ? performance.now() - segStart : 0));
    const key = Math.round(d / 1000) + ':' + maxScroll;
    if (key === sent) return;
    sent = key;
    send({ e: 'end', id: pid, d, sc: maxScroll });
    if (sess) { sess.last = Date.now(); put('csj_s', sess); }
  }
  function start() {
    pid = rid(); active = 0; segStart = 0; sent = ''; lastInput = performance.now();
    maxScroll = scrollPct();
    resume();
    send({
      e: 'pv', id: pid, v: visitor.id, s: sess.id, nv: isNewVisitor, ns: isNewSession,
      p: location.pathname, t: document.title, r: refOrigin, u: utm
    });
    isNewVisitor = false; isNewSession = false;
  }
  const onInput = () => { lastInput = performance.now(); resume(); };
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => window.addEventListener(ev, onInput, { passive: true }));
  let moveT = 0;
  window.addEventListener('mousemove', () => { const n = performance.now(); if (n - moveT > 2000) { moveT = n; onInput(); } }, { passive: true });
  let raf = 0;
  window.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; onInput(); const p = scrollPct(); if (p > maxScroll) maxScroll = p; });
  }, { passive: true });
  setInterval(() => { if (segStart && performance.now() - lastInput > 120000) pause(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (visible()) resume(); else { pause(); flush(); } });
  window.addEventListener('pagehide', () => { pause(); flush(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { touchSession(false); start(); } });

  /* 클릭: 링크·버튼의 종류와 이름 */
  const FAMILY = /(^|\.)(ssople\.com|megaspot\.kr|socialfactory\.co\.kr|vacancy\.co\.kr|orbis-estate\.com|coremood\.kr|playtion\.kr|hellomingle\.kr|restel\.kr|pvit\.kr|mezzanine\.life|honplace\.com|todaypartyroom\.pages\.dev|bagstop\.pages\.dev|seuseurolab\.com|guspace\.kr|tgrzspace\.pages\.dev|blankspaceindex\.pages\.dev|wonsangtaero\.pages\.dev|proppeer\.pages\.dev|ksba-web\.pages\.dev|passionstore\.kr|myworks\.ai\.kr|factanddo\.com|mychallenge\.kr|bfconsulting\.pages\.dev|yeongyeoljeom\.pages\.dev|myeonmyeon\.com|bareunbp\.com|rulerule\.kr|hantang\.kr|yeodeol\.kr|yuntoworld\.pages\.dev|fleating-web\.pages\.dev|mongcrew\.pages\.dev)$/i;
  const SNS = /(^|\.)(instagram\.com|threads\.(net|com)|youtube\.com|youtu\.be|facebook\.com|linkedin\.com|blog\.naver\.com|brunch\.co\.kr|x\.com|twitter\.com)$/i;
  const labelOf = (el) => (el.getAttribute('data-track') || el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '')
    .replace(/\s+/g, ' ').trim().slice(0, 60);
  function classify(el) {
    if (el.tagName === 'A') {
      const raw = el.getAttribute('href') || '';
      if (!raw || raw === '#') return null;
      let u;
      try { u = new URL(el.href, location.href); } catch (_) { return null; }
      if (u.protocol === 'tel:') return ['tel', raw.replace(/^tel:/, '')];
      if (u.protocol === 'mailto:') return ['mail', raw.replace(/^mailto:/, '').split('?')[0]];
      if (u.protocol === 'sms:') return ['tel', raw.replace(/^sms:/, '')];
      if (!/^https?:$/.test(u.protocol)) return null;
      const target = u.host === location.host ? (u.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') + (u.hash || '')) : (u.host + u.pathname).replace(/\/$/, '');
      if (u.host !== location.host) {
        if (/(^|\.)kakao\.com$/i.test(u.hostname)) return ['kakao', target];
        if (FAMILY.test(u.hostname)) return ['family', target];
        if (SNS.test(u.hostname)) return ['sns', target];
        return ['out', target];
      }
      if (/\.(pdf|zip|pptx?|docx?|hwp|xlsx?)$/i.test(u.pathname)) return ['file', target];
      if (el.closest('[data-cta], .btn, .hero-cta, .float-cta, #floatCta')) return ['cta', target];
      if (el.closest('header, nav, footer, .mobile-menu, .crumbs, .breadcrumb')) return ['nav', target];
      return ['link', target];
    }
    if (el.closest('.acc-grid, .auth-card')) return null;   // 로그인·마이페이지 안의 버튼은 세지 않음
    if (el.matches('[data-track], .btn:not([type="submit"])')) return ['cta', ''];
    return null;
  }
  document.addEventListener('click', (e) => {
    try {
      const el = e.target && e.target.closest ? e.target.closest('a, button') : null;
      if (!el || !pid) return;
      const c = classify(el);
      if (!c) return;
      send({ e: 'ck', id: pid, v: visitor.id, s: sess.id, p: location.pathname, k: c[0], l: labelOf(el), h: c[1] });
    } catch (_) { /* 통계는 조용히 */ }
  }, { capture: true, passive: true });

  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();

  return {
    /** 전환(문의 접수·회원가입 등)이나 특별한 클릭을 따로 기록 */
    event(kind, label, target) {
      if (!pid) return;
      send({ e: 'ck', id: pid, v: visitor.id, s: sess.id, p: location.pathname, k: kind, l: String(label || '').slice(0, 80), h: String(target || '').slice(0, 200) });
    }
  };
})();

/* 헤더의 로그인 / 마이페이지 버튼 */
(function navAccountModule() {
  const links = $$('[data-account-link]');
  if (!links.length) return;   // 회원 기능을 켜기 전에는 기본 주소(/login) 그대로
  function paint() {
    if (!Auth.enabled) return;
    const on = Boolean(Auth.user);
    links.forEach((a) => {
      const label = on ? '마이페이지' : '로그인';
      a.setAttribute('href', on ? '/account' : loginUrl());
      a.setAttribute('aria-label', on ? `마이페이지 (${Auth.displayName()})` : '로그인 · 회원가입');
      a.classList.toggle('is-in', on);
      const t = $('.na-text', a);
      if (t) t.textContent = label;
    });
  }
  paint();
  Auth.ready.then(() => { paint(); refreshUnread(); });
  Auth.onChange(paint);
})();

/* 읽지 않은 알림 수 — 헤더 아이콘에 점으로 표시 (3분 동안은 저장해 둔 값을 씀) */
async function refreshUnread(force) {
  const links = $$('[data-account-link]');
  if (!links.length || !Auth.enabled || !IS_REMOTE) return;   // 알림함은 Supabase 회원 기능에서만
  const show = (n) => links.forEach((a) => {
    let dot = $('.na-badge', a);
    if (!n) { if (dot) dot.remove(); return; }
    if (!dot) { dot = document.createElement('span'); dot.className = 'na-badge'; a.appendChild(dot); }
    dot.textContent = n > 9 ? '9+' : String(n);
    dot.setAttribute('aria-label', `읽지 않은 알림 ${n}개`);
  });
  if (!Auth.user) { show(0); return; }
  const KEY = 'csj_unread_v1';
  try {
    const c = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (!force && c && c.uid === Auth.user.id && Date.now() - c.at < 180000) { show(c.n); return; }
  } catch (_) { /* ignore */ }
  try {
    const t = await Auth.token();
    const [rows, reads] = await Promise.all([
      sbSelect('notices', 'select=id&order=created_at.desc&limit=30', t),
      sbSelect('notice_reads', `user_id=eq.${Auth.user.id}&select=notice_id&limit=500`, t)
    ]);
    const read = new Set(reads.map((r) => r.notice_id));
    const n = rows.filter((r) => !read.has(r.id)).length;
    try { sessionStorage.setItem(KEY, JSON.stringify({ uid: Auth.user.id, n, at: Date.now() })); } catch (_) { /* ignore */ }
    show(n);
  } catch (_) { /* 알림 표 미설치 등 — 조용히 넘어감 */ }
}

/* =========================================================
   헤더 · 내비게이션 · 스크롤 공통
   ========================================================= */
(function headerModule() {
  const header = $('#header');
  const progressBar = $('#progressBar');
  const floatCta = $('#floatCta');
  const toTop = $('#toTop');
  const ownForm = $('#vcForm, #ptForm, #contactForm');   // 양식이 있는 페이지에서는 떠 있는 상담 버튼을 띄우지 않는다

  function onScroll() {
    const y = window.scrollY;
    if (header) header.classList.toggle('is-scrolled', y > 10);
    if (progressBar) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progressBar.style.width = max > 0 ? `${(y / max) * 100}%` : '0%';
    }
    const show = y > 600;
    if (floatCta) floatCta.classList.toggle('is-show', show && !ownForm);
    if (toTop) toTop.classList.toggle('is-show', show);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  if (toTop) toTop.addEventListener('click', () =>
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' }));

  /* 모바일 내비 */
  const navToggle = $('#navToggle');
  const nav = $('#nav');
  if (navToggle && nav) {
    navToggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      navToggle.classList.toggle('is-open', open);
      document.body.classList.toggle('nav-locked', open);
      navToggle.setAttribute('aria-expanded', String(open));
      navToggle.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
    });
    $$('a', nav).forEach((a) => a.addEventListener('click', () => {
      nav.classList.remove('is-open');
      navToggle.classList.remove('is-open');
      document.body.classList.remove('nav-locked');
      navToggle.setAttribute('aria-expanded', 'false');
    }));
  }

  /* 페이지 내 앵커 부드러운 이동 */
  $$('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      if (!id || id === '#') return;
      const target = $(id);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
    });
  });

  const yearEl = $('#year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
})();

/* =========================================================
   등장 애니메이션 · 카운터
   ========================================================= */
(function revealModule() {
  const items = $$('.reveal');
  if (!items.length) return;
  if (prefersReducedMotion) { items.forEach((el) => el.classList.add('is-in')); return; }
  document.body.classList.add('js-anim'); /* JS 확인 후에만 숨김 상태 활성화 */
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    });
  }, { threshold: 0.12 });
  items.forEach((el) => io.observe(el));
})();

(function counterModule() {
  const counters = $$('.count');
  if (!counters.length) return;
  const animate = (el) => {
    const target = parseInt(el.dataset.count || '0', 10);
    if (prefersReducedMotion) { el.textContent = String(target); return; }
    const dur = 1200; const start = performance.now();
    const tick = (now) => {
      const p = Math.min((now - start) / dur, 1);
      el.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { animate(en.target); io.unobserve(en.target); } });
  }, { threshold: 0.6 });
  counters.forEach((el) => io.observe(el));
})();

/* =========================================================
   [index] 건물 다이어그램 — 공실 → 수익공간 전환 연출
   ========================================================= */
(function buildingModule() {
  const grid = $('#buildingGrid');
  if (!grid) return;
  const vacants = $$('.unit.is-vacant', grid);
  if (!vacants.length) return;
  const convert = (unit) => {
    const label = unit.dataset.to || '수익공간';
    unit.classList.remove('is-vacant');
    unit.classList.add('is-converted');
    const floor = unit.querySelector('i') ? unit.querySelector('i').outerHTML : '';
    unit.innerHTML = `${floor}${escapeHtml(label)}`;
  };
  if (prefersReducedMotion) { vacants.forEach(convert); return; }
  let idx = 0;
  const io = new IntersectionObserver((entries) => {
    if (!entries[0].isIntersecting) return;
    io.disconnect();
    const timer = setInterval(() => {
      if (idx >= vacants.length) { clearInterval(timer); return; }
      convert(vacants[idx]); idx += 1;
    }, 650);
  }, { threshold: 0.4 });
  io.observe(grid);
})();

/* =========================================================
   [cases] 사례 탭
   ========================================================= */
(function caseTabsModule() {
  const tabs = $$('.case-tab');
  const panels = $$('.case-panel');
  if (!tabs.length || !panels.length) return;
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => { t.classList.remove('is-active'); t.setAttribute('aria-selected', 'false'); });
      panels.forEach((p) => { p.classList.remove('is-active'); p.hidden = true; });
      tab.classList.add('is-active');
      tab.setAttribute('aria-selected', 'true');
      centerChip(tab);
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (panel) { panel.hidden = false; panel.classList.add('is-active'); }
    });
  });
})();

/* =========================================================
   [contact] 자가진단 퀴즈
   ========================================================= */
const QUIZ = [
  { q: 'Q1. 현재 공간 상황은 어떤가요?',
    opts: [
      { t: '보유 중인 공간(건물·호실)이 있다', s: 3 },
      { t: '임차를 검토 중인 공간이 있다', s: 2 },
      { t: '운영 중인데 성과가 부진하다', s: 2 },
      { t: '아직 없다 — 창업을 검토하는 단계', s: 1 }
    ] },
  { q: 'Q2. 접근성은 어느 정도인가요?',
    opts: [
      { t: '역·정류장에서 도보 10분 이내', s: 3 },
      { t: '도보 10~20분 수준', s: 2 },
      { t: '차량 위주로 접근하는 위치', s: 1 }
    ] },
  { q: 'Q3. 전용면적 규모는?',
    opts: [
      { t: '10평 미만', s: 1 },
      { t: '10~30평', s: 3 },
      { t: '30평 이상', s: 2 }
    ] },
  { q: 'Q4. 월 고정비(임대료+관리비) 부담 수준은?',
    opts: [
      { t: '여유 있게 감당 가능하다', s: 3 },
      { t: '빠듯하지만 감당 가능하다', s: 2 },
      { t: '부담이 큰 편이다', s: 1 }
    ] },
  { q: 'Q5. 주변 수요는 어떤가요?',
    opts: [
      { t: '주거·오피스·대학·관광 수요가 밀집', s: 3 },
      { t: '보통 수준의 유동·수요', s: 2 },
      { t: '유동이 적고 수요가 불확실', s: 1 }
    ] },
  { q: 'Q6. 운영 방식에 대한 생각은?',
    opts: [
      { t: '무인·자동화 운영을 적극 수용', s: 3 },
      { t: '일부 무인화는 가능', s: 2 },
      { t: '직접 상주 운영을 원한다', s: 1 }
    ] }
];

(function quizModule() {
  const body = $('#quizBody');
  const result = $('#quizResult');
  if (!body || !result) return;
  const stepEl = $('#quizStep');
  const qEl = $('#quizQuestion');
  const optsEl = $('#quizOptions');
  const scoreEl = $('#quizScoreText');
  const titleEl = $('#quizResultTitle');
  const descEl = $('#quizResultDesc');
  const retry = $('#quizRetry');
  let step = 0; let score = 0;

  function renderStep() {
    const item = QUIZ[step];
    stepEl.textContent = String(step + 1);
    qEl.textContent = item.q;
    optsEl.innerHTML = '';
    item.opts.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt';
      btn.textContent = opt.t;
      btn.addEventListener('click', () => {
        score += opt.s; step += 1;
        if (step < QUIZ.length) renderStep(); else renderResult();
      });
      optsEl.appendChild(btn);
    });
  }
  function renderResult() {
    body.hidden = true; result.hidden = false;
    scoreEl.textContent = `SCORE — ${score} / 18`;
    if (score >= 15) {
      titleEl.textContent = '수익화 잠재력이 높은 공간입니다';
      descEl.textContent = '조건이 좋은 편입니다. 어떤 모델(파티룸·스터디·스테이·무인매장 등)이 최적인지가 관건이며, 상세 진단으로 수익 시나리오를 비교해보시길 권합니다.';
    } else if (score >= 10) {
      titleEl.textContent = '설계에 따라 결과가 갈리는 공간입니다';
      descEl.textContent = '가능성은 있지만 콘셉트·비용구조 설계가 성패를 좌우합니다. 목적형 수요를 먼저 확인한 뒤 투자 규모를 정하는 순서를 권합니다.';
    } else {
      titleEl.textContent = '신중한 검토가 필요한 조건입니다';
      descEl.textContent = '현재 조건으로는 리스크가 있습니다. 다만 계약 조건 조정이나 모델 전환으로 달라질 수 있으니, 진행 전 진단을 먼저 받아보시길 권합니다.';
    }
    result.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
  }
  if (retry) retry.addEventListener('click', () => {
    step = 0; score = 0; result.hidden = true; body.hidden = false; renderStep();
  });
  renderStep();
})();

/* =========================================================
   [contact] 문의 유형 프리셋 + mailto 전송
   - 다른 페이지에서 contact.html?inquiry=키 로 진입하면 유형 자동 선택
   ========================================================= */
const INQUIRY_MAP = {
  vacancy: '공실개발 상담',
  diagnosis: '공간수익화 진단',
  edu: '창업 교육 문의',
  lecture: '강의/세미나 문의',
  media: '인터뷰/미디어 문의',
  partner: '제휴/공동사업 문의',
  book: '전자책 구매/단체구매 문의',
  space: '공간 이용·대관 문의'
};

/* ---------------------------------------------------------
   공실 등록 (/vacancy) — 3단계 양식
   --------------------------------------------------------- */
(function vacancyModule() {
  const form = $('#vcForm');
  if (!form) return;
  const steps = $$('.vc-step', form);
  const dots = $$('[data-step-dot]', form);
  const statusEl = $('#vcStatus');
  const done = $('#vcDone');
  const PY = 3.305785;
  addHoneypot(form);
  let captcha = { token: () => '', reset: () => {} };
  cfHealth().then((h) => { if (h.ok) mountTurnstile(form).then((c) => { captcha = c; }); });

  const show = (msg, kind) => {
    statusEl.innerHTML = msg;
    statusEl.className = 'pt-status is-' + kind;
    statusEl.hidden = !msg;
  };
  const val = (id) => (($('#' + id) || {}).value || '').trim();
  const checked = (name) => $$(`input[name="${name}"]:checked`, form).map((x) => x.value);
  const unit = () => (checked('area_unit')[0] || '평');

  /* ?sido=서울 로 들어오면 미리 골라 둔다 */
  const params = new URLSearchParams(location.search);
  const sidoSel = $('#vcSido');
  if (params.get('sido') && sidoSel && [...sidoSel.options].some((o) => o.value === params.get('sido'))) sidoSel.value = params.get('sido');

  /* 면적 단위 환산 안내 */
  const areaHint = $('#vcAreaHint');
  const paintArea = () => {
    const n = Number(val('vcArea').replace(/[^\d.]/g, ''));
    if (!areaHint) return;
    if (!n) { areaHint.textContent = ''; return; }
    areaHint.textContent = unit() === '㎡' ? `약 ${Math.round(n / PY * 10) / 10}평` : `약 ${Math.round(n * PY)}㎡`;
  };
  form.addEventListener('input', (e) => { if (e.target.id === 'vcArea') paintArea(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'area_unit') paintArea(); });

  const check = (n) => {
    if (n >= 1) {
      if (!val('vcSido')) return ['공간이 있는 시·도를 골라 주세요.', '#vcSido'];
      if (!val('vcSigungu')) return ['시·군·구를 적어 주세요.', '#vcSigungu'];
      if (!checked('floors').length) return ['몇 층인지 하나 이상 골라 주세요.', 'input[name="floors"]'];
    }
    if (n >= 2 && !checked('wants').length) return ['원하시는 방향을 하나 이상 골라 주세요.', 'input[name="wants"]'];
    if (n >= 3) {
      if (!val('vcName')) return ['성함을 적어 주세요.', '#vcName'];
      if (!val('vcPhone') && !val('vcEmail')) return ['연락받으실 휴대전화나 이메일 가운데 하나는 꼭 적어 주세요.', '#vcPhone'];
      if (val('vcEmail') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val('vcEmail'))) return ['이메일 주소를 다시 확인해 주세요.', '#vcEmail'];
      if (!$('#vcAgree').checked) return ['개인정보 수집·이용에 동의해 주셔야 등록할 수 있습니다.', '#vcAgree'];
    }
    return null;
  };
  const stepOf = (sel) => { const el = $(sel, form); const st = el && el.closest('.vc-step'); return st ? Number(st.dataset.step) : 1; };
  const go = (n, focus = true) => {
    steps.forEach((st) => { st.hidden = Number(st.dataset.step) !== n; });
    dots.forEach((d) => {
      const k = Number(d.dataset.stepDot);
      d.classList.toggle('is-on', k === n);
      d.classList.toggle('is-done', k < n);
    });
    if (n === 3) paintSummary();
    const top = form.getBoundingClientRect().top + window.scrollY - 100;
    if (focus && window.scrollY > top) window.scrollTo({ top, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    if (focus) { const first = $(`.vc-step[data-step="${n}"] input:not([type=hidden]), .vc-step[data-step="${n}"] select`, form); if (first) first.focus({ preventScroll: true }); }
  };
  const fail = ([msg, sel]) => {
    show(msg, 'err');
    const n = stepOf(sel);
    if (steps.find((st) => !st.hidden) !== steps[n - 1]) go(n, false);
    const el = $(sel, form);
    if (el) el.focus();
  };
  $$('[data-step-go]', form).forEach((b) => b.addEventListener('click', () => {
    const to = Number(b.dataset.stepGo);
    const cur = Number(b.closest('.vc-step').dataset.step);
    if (to > cur) { const bad = check(cur); if (bad) return fail(bad); }
    show('', 'wait');
    go(to);
  }));

  function paintSummary() {
    const box = $('#vcSummary');
    if (!box) return;
    const n = val('vcArea');
    const rows = [
      ['위치', [val('vcSido'), val('vcSigungu'), val('vcDong')].filter(Boolean).join(' ')],
      ['층', checked('floors').join(', ') + (val('vcFloorNote') ? ` (${val('vcFloorNote')})` : '')],
      ['면적', n ? n + unit() : ''],
      ['비어 있던 기간', val('vcVacant')],
      ['원하는 방향', checked('wants').join(', ')]
    ].filter(([, v]) => v);
    box.innerHTML = `<p class="mono">등록할 내용</p><dl>${rows.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
  }

  const REGION = { 서울: 'seoul', 경기: 'gyeonggi', 인천: 'incheon', 대전: 'chungcheong', 세종: 'chungcheong', 충북: 'chungcheong', 충남: 'chungcheong',
    부산: 'gyeongsang', 대구: 'gyeongsang', 울산: 'gyeongsang', 경북: 'gyeongsang', 경남: 'gyeongsang', 광주: 'jeolla', 전북: 'jeolla', 전남: 'jeolla' };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bad = check(3);
    if (bad) return fail(bad);
    const body = {
      role: checked('role')[0] || '기타', sido: val('vcSido'), sigungu: val('vcSigungu'), dong: val('vcDong'),
      floors: checked('floors'), floor_note: val('vcFloorNote'), area: val('vcArea'), area_unit: unit(),
      vacant_for: val('vcVacant'), state: val('vcState'), deposit: val('vcDeposit'), rent: val('vcRent'), mgmt: val('vcMgmt'),
      features: checked('features'), wants: checked('wants'), link: val('vcLink'), note: val('vcNote'),
      name: val('vcName'), org: val('vcOrg'), phone: val('vcPhone'), email: val('vcEmail'), contact_time: val('vcTime'),
      page: location.pathname + location.search, agree: true, hp: honeypotValue(form), t: PAGE_LOADED_AT, turnstile: captcha.token()
    };
    const btn = form.querySelector('button[type="submit"]');
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = '등록하는 중…';
    show('공실 정보를 보내고 있습니다…', 'wait');
    const r = await cfPost('vacancy', body);
    captcha.reset();
    btn.disabled = false; btn.textContent = label;
    if (!r.ok) {
      const text = `위치: ${body.sido} ${body.sigungu} ${body.dong}\n층: ${body.floors.join(', ')}\n면적: ${body.area}${body.area_unit}\n원하는 방향: ${body.wants.join(', ')}\n${body.note}\n\n${body.name} ${body.phone} ${body.email}`;
      const mail = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`[공실 등록] ${body.sido} ${body.sigungu}`)}&body=${encodeURIComponent(text)}`;
      show(`${escapeHtml(r.error || '등록하지 못했습니다.')} 잠시 뒤 다시 시도하시거나 <a href="${mail}">이메일로 보내 주세요</a>.`, 'err');
      return;
    }
    Track.event('conv', '공실 등록 · ' + body.sido);
    const where = [body.sido, body.sigungu].join(' ');
    $('#vcDoneText').textContent = `${body.name}님, ${where} 공실 정보를 받았습니다${r.id ? ` (등록 번호 ${r.id})` : ''}. 영업일 기준 1~2일 안에 남겨 주신 연락처로 검토 의견과 함께 연락드립니다.`;
    const slug = REGION[body.sido];
    $('#vcDoneLinks').innerHTML = [
      slug ? `<a href="portfolio-${slug}.html">${escapeHtml(body.sido)} 지역에서 운영한 공간 보기 →</a>` : '<a href="portfolio.html">공간 포트폴리오 보기 →</a>',
      '<a href="insights/long-term-vacancy-five-checks.html">장기 공실, 먼저 볼 다섯 가지 →</a>',
      '<a href="insights/landlord-four-structures.html">건물주와 일하는 네 가지 구조 →</a>'
    ].join('');
    form.hidden = true;
    done.hidden = false;
    done.classList.add('is-in');
    done.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
    done.focus({ preventScroll: true });
  });
  $('#vcAgain').addEventListener('click', () => {
    form.reset(); paintArea(); show('', 'wait');
    done.hidden = true; form.hidden = false; go(1);
  });
})();

/* ---------------------------------------------------------
   미디어 키트 (/mediakit) — 소개 길이 탭 · 복사
   --------------------------------------------------------- */
(function mediakitModule() {
  const box = $('.mk-profiles');
  if (!box) return;
  const tabs = $$('.mk-tab', box);
  const select = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next); next.focus();
    });
  });
  $$('[data-mk-copy]', box).forEach((btn) => btn.addEventListener('click', async () => {
    const panel = btn.closest('.mk-panel');
    const text = $$('.mk-text p', panel).map((p) => p.textContent.trim()).join('\n\n');
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (__) { ok = false; }
      ta.remove();
    }
    const label = btn.textContent;
    btn.textContent = ok ? '복사했습니다' : '길게 눌러 복사해 주세요';
    btn.classList.toggle('is-done', ok);
    setTimeout(() => { btn.textContent = label; btn.classList.remove('is-done'); }, 1800);
    const tab = document.getElementById(panel.getAttribute('aria-labelledby'));
    if (ok) Track.event('cta', '미디어 키트 복사 · ' + (tab ? tab.textContent : ''));
  }));
})();

/* ---------------------------------------------------------
   제휴·협업 제안서 (/partnership)
   --------------------------------------------------------- */
(function partnershipModule() {
  const form = $('#ptForm');
  if (!form) return;
  const kindSel = $('#ptKind');
  const callInput = $('#ptCallId');
  const picked = $('#ptCallPicked');
  const statusEl = $('#ptStatus');
  const btn = form.querySelector('button[type="submit"]');
  addHoneypot(form);
  let captcha = { token: () => '', reset: () => {} };
  cfHealth().then((h) => { if (h.ok) mountTurnstile(form).then((c) => { captcha = c; }); });

  const show = (html, kind) => {
    statusEl.innerHTML = html;
    statusEl.className = 'pt-status is-' + kind;
    statusEl.hidden = false;
  };
  const goForm = () => {
    const top = form.getBoundingClientRect().top + window.scrollY - 90;
    window.scrollTo({ top, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  };
  const setKind = (kind) => {
    if (kind && kindSel && [...kindSel.options].some((o) => o.value === kind)) kindSel.value = kind;
  };
  const pickCall = (id, kind, title) => {
    setKind(kind);
    if (callInput) callInput.value = id && id !== '0' ? id : '';
    if (picked) {
      picked.innerHTML = `<span>선택한 제안</span><strong>${escapeHtml(title)}</strong><button type="button" class="pt-unpick" aria-label="선택 해제">×</button>`;
      picked.hidden = false;
    }
    const msg = $('#ptMessage');
    if (msg && !msg.value.trim()) msg.placeholder = `'${title}' 제안을 보고 연락드립니다. 회사 소개와 함께 하고 싶은 일을 적어 주세요.`;
  };
  if (picked) picked.addEventListener('click', (e) => {
    if (!e.target.closest('.pt-unpick')) return;
    picked.hidden = true; picked.innerHTML = '';
    if (callInput) callInput.value = '';
  });

  /* 유형 카드 · 제안 카드 → 제안서로 */
  document.addEventListener('click', (e) => {
    const k = e.target.closest('[data-pt-kind]');
    if (!k) return;
    if (k.hasAttribute('data-pt-call')) pickCall(k.dataset.ptCall, k.dataset.ptKind, k.dataset.ptTitle || '');
    else setKind(k.dataset.ptKind);
    e.preventDefault();
    goForm();
    setTimeout(() => { const n = $('#ptName'); if (n && !n.value) n.focus({ preventScroll: true }); }, 450);
  });
  const params = new URLSearchParams(location.search);
  if (params.get('kind')) setKind(params.get('kind'));

  /* 관리자에서 올린 '지금 찾고 있는 파트너' */
  const callsBox = $('#ptCalls');
  if (callsBox) {
    fetch('/api/partnership', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || !Array.isArray(d.calls) || !d.calls.length) return;
        callsBox.innerHTML = d.calls.map((c) => `
          <article class="pt-call is-in">
            <p class="pt-call-kind mono">${escapeHtml(c.kind || '')}${c.closes_at ? ` · ${escapeHtml(c.closes_at.replace(/-/g, '.'))}까지` : ''}</p>
            <h3>${escapeHtml(c.title || '')}</h3>
            ${c.who ? `<p class="pt-call-who">${escapeHtml(c.who)}</p>` : ''}
            ${c.summary ? `<p>${escapeHtml(c.summary)}</p>` : ''}
            ${c.offer ? `<p class="pt-call-offer"><span>함께 드리는 것</span>${escapeHtml(c.offer)}</p>` : ''}
            <button type="button" class="btn btn-line btn-sm" data-pt-call="${Number(c.id) || 0}" data-pt-kind="${escapeHtml(c.kind || '')}" data-pt-title="${escapeHtml(c.title || '')}">이 제안으로 연락하기</button>
          </article>`).join('');
        const want = Number(params.get('call') || 0);
        const hit = want && d.calls.find((c) => Number(c.id) === want);
        if (hit) pickCall(String(hit.id), hit.kind, hit.title);
      })
      .catch(() => { /* 기본 카드 유지 */ });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (id) => (($('#' + id) || {}).value || '').trim();
    const name = v('ptName');
    const phone = v('ptPhone');
    const email = v('ptEmail');
    const message = v('ptMessage');
    const fail = (msg, id) => { show(msg, 'err'); const el = id && $('#' + id); if (el) el.focus(); };
    if (!name) return fail('담당자 성함을 적어 주세요.', 'ptName');
    if (!phone && !email) return fail('연락받으실 휴대전화나 이메일 가운데 하나는 꼭 적어 주세요.', 'ptPhone');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('이메일 주소를 다시 확인해 주세요.', 'ptEmail');
    if (message.length < 10) return fail('제안 내용을 10자 이상 적어 주세요.', 'ptMessage');
    const agree = $('#ptAgree');
    if (agree && !agree.checked) return fail('개인정보 수집·이용에 동의해 주셔야 보낼 수 있습니다.', 'ptAgree');

    const body = {
      kind: kindSel ? kindSel.value : '기타 제휴',
      company: v('ptCompany'), name, role: v('ptRole'), phone, email,
      brands: $$('input[name="brands"]:checked', form).map((x) => x.value),
      message, budget: v('ptBudget'), timing: v('ptTiming'), link: v('ptLink'),
      call_id: callInput && callInput.value ? Number(callInput.value) : null,
      page: location.pathname + location.search, agree: true,
      hp: honeypotValue(form), t: PAGE_LOADED_AT, turnstile: captcha.token()
    };
    const original = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '보내는 중…'; }
    show('제안서를 보내고 있습니다…', 'wait');
    const r = await cfPost('partnership', body);
    captcha.reset();
    if (btn) { btn.disabled = false; btn.textContent = original; }
    if (!r.ok) {
      const mail = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`[제휴·협업 제안] ${body.kind} · ${body.company || name}`)}&body=${encodeURIComponent(`${message}\n\n${name} ${phone} ${email}`)}`;
      show(`${escapeHtml(r.error || '보내지 못했습니다.')} 잠시 뒤 다시 시도하시거나 <a href="${mail}">이메일로 보내 주세요</a>.`, 'err');
      return;
    }
    Track.event('conv', '제휴·협업 제안 · ' + body.kind);
    form.reset();
    if (picked) { picked.hidden = true; picked.innerHTML = ''; }
    show('<strong>제안서를 받았습니다.</strong> 담당 운영진이 내용을 살펴보고 영업일 기준 1~2일 안에 남겨 주신 연락처로 회신드립니다. 감사합니다.', 'ok');
    statusEl.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
  });
})();

(function contactModule() {
  const form = $('#contactForm');
  if (!form) return;
  const typeSel = $('#cfType');
  const nameEl = $('#cfName');
  const contactEl = $('#cfContact');
  const memberEl = $('#cfMember');
  const noteEl = $('#cfNote');
  const btn = form.querySelector('button[type="submit"]');

  const setType = (key) => {
    const value = INQUIRY_MAP[key];
    if (value && typeSel) typeSel.value = value;
  };
  const params = new URLSearchParams(window.location.search);
  if (params.get('inquiry')) setType(params.get('inquiry'));

  $$('[data-inquiry]').forEach((el) => {
    el.addEventListener('click', () => setType(el.dataset.inquiry));
  });

  /* 연결 상태에 맞춘 안내 문구 */
  addHoneypot(form);
  let DIRECT = IS_REMOTE || Boolean(FORM_ACCESS_KEY);
  let CF_OK = false;
  const paintNote = () => {
    if (!noteEl) return;
    noteEl.textContent = DIRECT
      ? '※ 보내주신 내용은 문의 답변에만 쓰고, 처리 후 개인정보처리방침에 따라 보관·파기합니다.'
      : '※ 지금은 버튼을 누르면 사용 중인 메일 앱이 열리고 내용이 자동으로 채워집니다.';
  };
  paintNote();
  let captcha = { token: () => '', reset: () => {} };
  cfHealth().then((h) => {
    CF_OK = h.ok;
    if (CF_OK) { DIRECT = true; paintNote(); mountTurnstile(form).then((c) => { captcha = c; }); }
  });

  /* 회원 안내 + 로그인한 경우 이름·연락처 채우기 */
  async function paintMember() {
    if (!memberEl) return;
    if (!Auth.enabled) { memberEl.hidden = true; return; }
    if (Auth.user) {
      const p = await Auth.getProfile();
      const name = (p && p.name) || Auth.displayName();
      memberEl.innerHTML = `<strong>${escapeHtml(name)}</strong>님으로 로그인되어 있습니다. 보내신 문의와 진행 상황은 <a href="/account#my-inquiries">마이페이지</a>에서 볼 수 있습니다.`;
      if (nameEl && !nameEl.value) nameEl.value = name;
      if (contactEl && !contactEl.value) contactEl.value = (p && p.phone) || Auth.user.email || '';
    } else {
      memberEl.innerHTML = `회원으로 문의하면 마이페이지에서 진행 상황을 볼 수 있습니다. <a href="${loginUrl('/contact#contactForm')}">로그인 · 회원가입</a> (비회원도 그대로 보내실 수 있습니다)`;
    }
    memberEl.hidden = false;
  }
  Auth.ready.then(paintMember);
  Auth.onChange(paintMember);

  /* 상태 메시지 영역 */
  let statusEl = $('#cfStatus');
  if (!statusEl) {
    statusEl = document.createElement('p');
    statusEl.id = 'cfStatus';
    statusEl.className = 'cf-status';
    statusEl.hidden = true;
    statusEl.setAttribute('role', 'status');
    form.appendChild(statusEl);
  }
  const showStatus = (html, kind) => {
    statusEl.innerHTML = html;
    statusEl.className = 'cf-status is-' + kind;
    statusEl.hidden = false;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const agree = $('#cfAgree');
    if (agree && !agree.checked) { showStatus('개인정보 수집·이용에 동의해 주셔야 문의를 보낼 수 있습니다.', 'err'); agree.focus(); return; }
    const type = typeSel ? typeSel.value : '문의';
    const name = (nameEl || {}).value ? nameEl.value.trim() : '';
    const contact = (contactEl || {}).value ? contactEl.value.trim() : '';
    const msg = ($('#cfMessage') || {}).value || '';
    const memberLine = Auth.user ? `회원 (${Auth.user.email || ''})` : '비회원';
    const subject = `[${type}] ${name}님 문의`;
    const bodyText = `문의 유형: ${type}\n성함/소속: ${name}\n연락처: ${contact}\n회원 여부: ${memberLine}\n\n문의 내용:\n${msg}\n\n— 최시준 홈페이지에서 발송`;
    const mailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;

    if (!CF_OK) CF_OK = (await cfHealth()).ok;
    if (CF_OK) DIRECT = true;

    /* 직접 접수 설정이 없으면: 메일 앱 열기 */
    if (!DIRECT) {
      window.location.href = mailto;
      showStatus('메일 앱이 열립니다. 창이 열리지 않으면 ' + escapeHtml(CONTACT_EMAIL) + ' 로 보내주세요.', 'wait');
      return;
    }

    const original = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '보내는 중…'; }
    showStatus('문의를 보내고 있습니다…', 'wait');
    let saved = false;
    let mailed = false;
    let cfError = '';

    /* ① 문의 기록 저장 (Cloudflare) — 관리자 페이지에서 확인 */
    if (CF_OK) {
      const r = await cfPost('inquiry', {
        type, name, contact, message: msg, page: location.pathname,
        agree: true, hp: honeypotValue(form), t: PAGE_LOADED_AT, turnstile: captcha.token()
      });
      saved = Boolean(r.ok);
      if (!r.ok) cfError = r.error || '';
      captcha.reset();
    }
    /* ①' 문의 기록 저장 (Supabase, 회원 기능을 켠 경우) — 회원이면 마이페이지에서 볼 수 있다 */
    if (!saved && IS_REMOTE) {
      try {
        await Auth.ready;
        const t = await Auth.token();
        await sbInsert(COMMUNITY_BACKEND.inquiriesTable, {
          inquiry_type: type, name, contact, message: msg, page: location.pathname
        }, { minimal: true, token: t });
        saved = true;
      } catch (_) { saved = false; }
    }
    /* ② 메일 알림 (Web3Forms) */
    if (FORM_ACCESS_KEY) {
      try {
        const res = await fetch('https://api.web3forms.com/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            access_key: FORM_ACCESS_KEY,
            subject: subject,
            from_name: '최시준 홈페이지',
            문의유형: type, 성함소속: name, 연락처: contact, 회원여부: memberLine, 문의내용: msg
          })
        });
        const data = await res.json();
        mailed = Boolean(data && data.success);
      } catch (_) { mailed = false; }
    }

    if (btn) { btn.disabled = false; btn.textContent = original; }
    if (saved || mailed) {
      Track.event('conv', '문의 접수 · ' + type);
      form.reset();
      if (Auth.user) paintMember();
      const extra = (saved && Auth.user) ? ' 진행 상황은 <a href="/account#my-inquiries">마이페이지</a>에서 볼 수 있습니다.' : '';
      showStatus('문의가 접수되었습니다. 영업일 기준 1~2일 안에 회신드리겠습니다. 감사합니다.' + extra, 'ok');
    } else if (cfError && /천천히|10분|자동 등록|모두 적어|동의/.test(cfError)) {
      showStatus(escapeHtml(cfError), 'err');
    } else {
      showStatus('전송하지 못했습니다. 메일 앱으로 대신 열어드립니다.', 'err');
      window.location.href = mailto;
    }
  });
})();

/* =========================================================
   게시판 데이터 계층 (community + index 최근글 공용)
   ========================================================= */
const LS_POSTS_KEY = 'csj_community_posts_v1';

const SEED_POSTS = [
  {
    id: 'seed-2', created_at: '2026-07-02T10:00:00+09:00',
    category: '정보공유', author: '최시준',
    title: '게시판 이용 안내 — 제휴 제안 이렇게 남겨주세요',
    content: '제휴·협업 카테고리에 ① 어떤 분야인지 ② 무엇을 함께하고 싶은지 ③ 간단한 소개를 남겨주시면, 검토 후 답글로 회신드립니다. 연락처·주소 등 개인정보는 게시판 대신 문의하기를 이용해주세요.',
    pass: null, comments: []
  },
  {
    id: 'seed-1', created_at: '2026-07-01T09:00:00+09:00',
    category: '후기·근황', author: '최시준',
    title: '커뮤니티 라운지를 엽니다',
    content: '건물주, 부동산, 예비창업자, 파트너 기업이 편하게 교류하는 공간이 되었으면 합니다. 공간에 대한 어떤 이야기든 환영하고, 모든 글에 성실히 답하겠습니다.',
    pass: null, comments: []
  }
];

function loadLocalPosts() {
  try {
    const raw = localStorage.getItem(LS_POSTS_KEY);
    if (!raw) return SEED_POSTS.map((p) => ({ ...p, comments: [...p.comments] }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('bad');
    return parsed.map((p) => ({ ...p, comments: Array.isArray(p.comments) ? p.comments : [] }));
  } catch (_) {
    return SEED_POSTS.map((p) => ({ ...p, comments: [...p.comments] }));
  }
}
function saveLocalPosts(posts) {
  try { localStorage.setItem(LS_POSTS_KEY, JSON.stringify(posts)); } catch (_) { /* 저장 공간 부족 등 */ }
}
async function fetchRemotePosts() {
  const posts = await sbSelect(COMMUNITY_BACKEND.table, 'select=*&order=created_at.desc&limit=100');
  let comments = [];
  try {
    comments = await sbSelect(COMMUNITY_BACKEND.commentsTable, 'select=*&order=created_at.asc&limit=500');
  } catch (_) { comments = []; }
  const byPost = {};
  comments.forEach((c) => { (byPost[c.post_id] = byPost[c.post_id] || []).push(c); });
  return posts.map((p) => ({ ...p, comments: byPost[p.id] || [] }));
}

/* =========================================================
   [community] 게시판 렌더 · 글쓰기 · 댓글 · 삭제
   ========================================================= */
(function boardModule() {
  const list = $('#boardList');
  if (!list) return;

  const empty = $('#boardEmpty');
  const modeEl = $('#boardMode');
  const writeBtn = $('#boardWriteBtn');
  const formEl = $('#boardForm');
  const cancelBtn = $('#bfCancel');
  const filters = $$('#boardFilters .f-chip');

  let posts = [];
  let currentCat = '전체';
  let openId = null;
  let me = null;          // 로그인한 회원 (Supabase 연결 시)
  let admin = false;
  let cf = false;         // Cloudflare 서버 기능 연결 시: 운영자 확인 후 게시
  let captcha = { token: () => '', reset: () => {} };

  const isStaff = (row) => Boolean(row.is_staff) || (!IS_REMOTE && !cf && (row.author === '최시준' || row.author === '운영자'));
  const canDelete = (post) => cf ? false : IS_REMOTE ? Boolean(me && (post.user_id === me.id || admin)) : Boolean(post.pass);

  function setMode(text) { if (modeEl) modeEl.textContent = text; }

  let noticeEl = null;
  function notice(text, kind = 'ok') {
    if (!noticeEl) {
      noticeEl = document.createElement('p');
      noticeEl.className = 'cf-status';
      noticeEl.setAttribute('role', 'status');
      list.parentNode.insertBefore(noticeEl, list);
    }
    noticeEl.textContent = text;
    noticeEl.className = 'cf-status is-' + kind;
    noticeEl.hidden = !text;
  }
  async function fetchCfPosts() {
    const res = await fetch('/api/community', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error('load');
    return data.posts;
  }

  function render() {
    const shown = currentCat === '전체' ? posts : posts.filter((p) => p.category === currentCat);
    list.innerHTML = '';
    if (empty) empty.hidden = shown.length > 0;

    shown.forEach((post) => {
      const li = document.createElement('li');
      li.className = 'post' + (post.id === openId ? ' is-open' : '');

      const isOwnerPost = isStaff(post);
      const commentsCount = (post.comments || []).length;

      const commentsHtml = (post.comments || []).map((c) => {
        const isOwner = isStaff(c);
        return `
          <div class="comment${isOwner ? ' is-owner' : ''}">
            <div class="comment-head">
              <span class="comment-author">${escapeHtml(c.author || '익명')}</span>
              <span class="comment-date">${formatDate(c.created_at)}</span>
            </div>
            <p class="comment-text">${escapeHtml(c.content || '')}</p>
          </div>`;
      }).join('');

      li.innerHTML = `
        <button class="post-head" type="button" aria-expanded="${post.id === openId}">
          <span class="post-cat mono">${escapeHtml(post.category || '기타')}</span>
          <span class="post-title">${escapeHtml(post.title || '')}${isOwnerPost ? ' <span class="post-owner mono">운영자</span>' : ''}</span>
          <span class="post-meta mono">${escapeHtml(post.author || '익명')} · ${formatDate(post.created_at)} · 💬 ${commentsCount}</span>
        </button>
        <div class="post-body" ${post.id === openId ? '' : 'hidden'}>
          <p class="post-content">${escapeHtml(post.content || '')}</p>
          <div class="comments">
            <p class="comments-title">COMMENTS — ${commentsCount}</p>
            ${commentsHtml || '<p class="comment-text" style="color:var(--concrete-soft);">아직 답글이 없습니다.</p>'}
            ${commentFormHtml(post)}
          </div>
          ${canDelete(post) ? '<button class="post-del" type="button">글 삭제</button>' : ''}
        </div>`;

      const head = $('.post-head', li);
      head.addEventListener('click', () => {
        openId = openId === post.id ? null : post.id;
        render();
      });

      const cform = $('.comment-form', li);
      if (cform) cform.addEventListener('submit', async (e) => {
        e.preventDefault();
        const authorEl = $('.cm-author', cform);
        const author = authorEl ? authorEl.value.trim() : Auth.displayName();
        const content = $('.cm-content', cform).value.trim();
        if (!author || !content) return;
        await addComment(post.id, author, content);
      });

      const delBtn = $('.post-del', li);
      if (delBtn) delBtn.addEventListener('click', () => deletePost(post));

      list.appendChild(li);
    });
  }

  function commentFormHtml(post) {
    if (cf) {
      return `
            <form class="comment-form" data-post="${escapeHtml(String(post.id))}">
              <input type="text" class="cm-author" maxlength="20" placeholder="닉네임" required />
              <textarea class="cm-content" maxlength="800" rows="1" placeholder="답글을 남겨주세요 (확인 후 게시)" required></textarea>
              <button type="submit" class="btn btn-sm btn-line">등록</button>
            </form>`;
    }
    if (IS_REMOTE && !me) {
      return `<p class="comment-login">답글은 회원만 남길 수 있습니다. <a href="${loginUrl('/community')}">로그인 · 회원가입</a></p>`;
    }
    return `
            <form class="comment-form${IS_REMOTE ? ' is-member' : ''}" data-post="${escapeHtml(String(post.id))}">
              ${IS_REMOTE ? '' : '<input type="text" class="cm-author" maxlength="20" placeholder="닉네임" required />'}
              <textarea class="cm-content" maxlength="500" rows="1" placeholder="${IS_REMOTE ? escapeHtml(Auth.displayName()) + '님, 답글을 남겨주세요' : '답글을 남겨주세요'}" required></textarea>
              <button type="submit" class="btn btn-sm btn-line">등록</button>
            </form>`;
  }

  async function addComment(postId, author, content) {
    const comment = { post_id: postId, author, content, created_at: new Date().toISOString() };
    if (cf) {
      const r = await cfPost('community/comment', { post_id: postId, author, content, hp: '', t: PAGE_LOADED_AT });
      if (!r.ok) { notice(r.error || '답글을 등록하지 못했습니다.', 'err'); return; }
      notice('답글이 접수되었습니다. 운영자가 확인한 뒤 게시됩니다. 감사합니다.');
      openId = postId;
      render();
      return;
    }
    if (IS_REMOTE) {
      try { await sbInsert(COMMUNITY_BACKEND.commentsTable, { post_id: postId, author, content }, { token: await Auth.token() }); }
      catch (_) { alert('답글 등록에 실패했습니다. 로그인 상태를 확인하고 다시 시도해 주세요.'); return; }
      try { posts = await fetchRemotePosts(); } catch (_) { /* keep */ }
    } else {
      const post = posts.find((p) => String(p.id) === String(postId));
      if (post) { post.comments = post.comments || []; post.comments.push(comment); saveLocalPosts(posts); }
    }
    openId = postId;
    render();
  }

  async function deletePost(post) {
    if (IS_REMOTE) {
      if (!confirm('이 글을 삭제할까요? 답글도 함께 지워집니다.')) return;
      try {
        await sbDelete(COMMUNITY_BACKEND.table, `id=eq.${encodeURIComponent(post.id)}`, await Auth.token());
        posts = await fetchRemotePosts();
      } catch (_) { alert('삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'); return; }
      if (openId === post.id) openId = null;
      render();
      return;
    }
    const input = prompt('삭제 비밀번호를 입력하세요.');
    if (input === null) return;
    if (simpleHash(input) !== post.pass) { alert('비밀번호가 일치하지 않습니다.'); return; }
    posts = posts.filter((p) => p.id !== post.id);
    saveLocalPosts(posts);
    if (openId === post.id) openId = null;
    render();
  }

  /* 글쓰기 폼 토글 */
  if (writeBtn && formEl) {
    writeBtn.addEventListener('click', () => {
      if (!cf && IS_REMOTE && !me) { location.href = loginUrl('/community'); return; }
      const show = formEl.hidden;
      formEl.hidden = !show;
      writeBtn.setAttribute('aria-expanded', String(show));
      if (show) ((IS_REMOTE && !cf) ? $('#bfTitle') : $('#bfAuthor')).focus();
    });
  }
  if (cancelBtn && formEl) cancelBtn.addEventListener('click', () => { formEl.hidden = true; });

  if (formEl) formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const author = (IS_REMOTE && !cf) ? Auth.displayName() : $('#bfAuthor').value.trim();
    const category = $('#bfCategory').value;
    const passRaw = $('#bfPass') ? $('#bfPass').value : '';
    const title = $('#bfTitle').value.trim();
    const content = $('#bfContent').value.trim();
    if (!author || !title || !content) return;

    if (cf) {
      const btn = formEl.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      const r = await cfPost('community', { author, category, title, content, hp: honeypotValue(formEl), t: PAGE_LOADED_AT, turnstile: captcha.token() });
      if (btn) btn.disabled = false;
      captcha.reset();
      if (!r.ok) { notice(r.error || '글을 등록하지 못했습니다.', 'err'); return; }
      formEl.reset();
      formEl.hidden = true;
      if (writeBtn) writeBtn.setAttribute('aria-expanded', 'false');
      notice('글이 접수되었습니다. 운영자가 확인한 뒤 게시됩니다. 감사합니다.');
      Track.event('conv', '커뮤니티 글 등록');
      return;
    }

    if (IS_REMOTE) {
      try {
        await sbInsert(COMMUNITY_BACKEND.table, { author, category, title, content }, { token: await Auth.token() });
        posts = await fetchRemotePosts();
      } catch (_) { alert('등록에 실패했습니다. 로그인 상태를 확인하고 다시 시도해 주세요.'); return; }
    } else {
      posts.unshift({
        id: 'p-' + Date.now(),
        created_at: new Date().toISOString(),
        author, category, title, content,
        pass: passRaw ? simpleHash(passRaw) : null,
        comments: []
      });
      saveLocalPosts(posts);
    }
    formEl.reset();
    formEl.hidden = true;
    if (writeBtn) writeBtn.setAttribute('aria-expanded', 'false');
    render();
  });

  filters.forEach((chip) => chip.addEventListener('click', () => {
    filters.forEach((c) => c.classList.remove('is-active'));
    chip.classList.add('is-active');
    centerChip(chip);
    currentCat = chip.dataset.cat || '전체';
    render();
  }));

  /* 초기 로드 */
  (async function init() {
    if ((await cfHealth()).ok) {
      try {
        posts = await fetchCfPosts();
        cf = true;
        const passInput = $('#bfPass');
        if (passInput) { passInput.required = false; const lab = passInput.closest('label'); if (lab) lab.hidden = true; }
        addHoneypot(formEl);
        setMode('LIVE — 누구나 읽고 쓸 수 있습니다. 새 글과 답글은 운영자가 확인한 뒤 게시됩니다.');
        render();
        Auth.ready.then(() => { const a = $('#bfAuthor'); if (a && Auth.user && !a.value) a.value = Auth.displayName(); });
        if (formEl) mountTurnstile(formEl).then((c) => { captcha = c; });
        return;
      } catch (_) { cf = false; }
    }
    if (IS_REMOTE) {
      /* 회원 게시판: 닉네임·삭제 비밀번호 대신 회원 정보 사용 */
      ['#bfAuthor', '#bfPass'].forEach((sel) => {
        const input = $(sel);
        if (input) { input.required = false; const lab = input.closest('label'); if (lab) lab.hidden = true; }
      });
      await Auth.ready;
      me = Auth.user;
      admin = me ? await Auth.isAdmin() : false;
      setMode(me
        ? `LIVE — ${Auth.displayName()}님으로 로그인되어 있습니다. 글과 답글은 회원 이름으로 올라갑니다.`
        : 'LIVE — 누구나 읽을 수 있고, 글쓰기와 답글은 회원만 가능합니다.');
      if (writeBtn && !me) writeBtn.textContent = '로그인하고 글쓰기';
      try { posts = await fetchRemotePosts(); }
      catch (_) {
        setMode('연결 오류 — 임시로 데모 모드로 표시합니다.');
        posts = loadLocalPosts();
      }
    } else {
      setMode('미리보기 — 지금은 작성한 글이 이 브라우저에만 저장되고 다른 방문자에게는 보이지 않습니다.');
      posts = loadLocalPosts();
    }
    render();
  })();
})();

/* =========================================================
   [index] 커뮤니티 최근 글 위젯
   ========================================================= */
(function recentPostsModule() {
  const list = $('#recentPosts');
  if (!list) return;
  const empty = $('#recentEmpty');
  const section = $('#communityPreview');   // 운영자 안내글만 있을 때는 홈에서 숨기고, 방문자 글이 올라오면 저절로 보인다

  function paint(posts) {
    if (section) section.hidden = !posts.some((p) => !p.is_staff && !String(p.id).startsWith('seed-'));
    const top = posts.slice(0, 3);
    if (!top.length) { if (empty) empty.hidden = false; return; }
    list.innerHTML = top.map((p) => `
      <li class="post">
        <a class="post-head" href="/community" style="text-decoration:none;">
          <span class="post-cat mono">${escapeHtml(p.category || '기타')}</span>
          <span class="post-title">${escapeHtml(p.title || '')}</span>
          <span class="post-meta mono">${escapeHtml(p.author || '익명')} · ${formatDate(p.created_at)}</span>
        </a>
      </li>`).join('');
  }

  (async function init() {
    if ((await cfHealth()).ok) {
      try {
        const res = await fetch('/api/community?limit=3', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data.ok) { paint(data.posts); return; }
      } catch (_) { /* fall through */ }
    }
    if (IS_REMOTE) {
      try { paint(await sbSelect(COMMUNITY_BACKEND.table, 'select=*&order=created_at.desc&limit=3')); return; }
      catch (_) { /* fall through to local */ }
    }
    paint(loadLocalPosts());
  })();
})();

/* =========================================================
   [references] 레퍼런스 아카이브
   - 기본 아카이브(SEED_REFS)는 코드에 내장 (검증된 공개 기록 기반)
   - '레퍼런스 등록'은 관리자 코드 입력 시에만 가능
   ========================================================= */
const LS_REFS_KEY = 'csj_references_v1';

const SEED_REFS = [
  { id: 'r-01', year: '2015', category: '브랜드',     title: '소셜팩토리 오픈 — 공간사업의 시작', desc: '복합모임공간(스터디룸·세미나실) 창업. 공간이 수익을 만드는 구조를 처음으로 직접 설계·운영.', link: '' },
  { id: 'r-02', year: '2018', category: '브랜드',     title: '쏘플파티룸(SSOPLE) 홍대 1호점 런칭', desc: '프라이빗 공간대여 브랜드 쏘플파티룸 시작. 예약제 파티룸 모델의 원형을 만든 프로젝트.', link: 'https://ssople.com' },
  { id: 'r-03', year: '2018', category: '언론·미디어', title: '아레나 옴므 플러스 인터뷰', desc: '라이프스타일 매거진 ARENA HOMME+와 공간대여 사업을 주제로 진행한 인터뷰(지면).', link: '' },
  { id: 'r-04', year: '2019', category: '파트너십',   title: '㈜소셜패밀리 법인 설립', desc: '공간 운영·플랫폼 사업 법인화. 직영 확장의 기반 구축.', link: '' },
  { id: 'r-05', year: '2019', category: '파트너십',   title: '프라이머 배치 15기 선정', desc: '국내 대표 스타트업 액셀러레이터 프라이머 15기 선정 — 이후 반년 만에 5배 이상 성장.', link: 'https://www.rocketpunch.com/companies/socialfamily' },
  { id: 'r-06', year: '2020', category: '언론·미디어', title: '시사뉴스 — 직영점 50개 돌파 보도', desc: '"파티룸 창업 유행 선도" — 직영 중심 확장이 언론에 보도.', link: 'http://www.sisa-news.com/news/article.html?no=125421' },
  { id: 'r-07', year: '2020', category: '파트너십',   title: 'SPMS(공간관리시스템) 고도화', desc: '예약·출입·정산·CS를 통합 관리하는 자체 시스템 구축 — 전국 무인운영의 기반.', link: '' },
  { id: 'r-08', year: '2020', category: '강의·교육',  title: '파티룸 창업 설명회 — 신촌 · 강남', desc: '공간대여 창업을 주제로 한 오프라인 창업 설명회를 신촌·강남에서 개최, 성황리 종료.', link: '' },
  { id: 'r-09', year: '2023', category: '공간개발',   title: '쏘플파티룸 100호점 돌파 — 4년 만에 전국 확장', desc: '2018년 홍대 1호점 이후 서울·경기·부산·대구·광주 등 전국으로 확장. 2023년 1월 언론 보도.', link: 'https://thevc.kr/socialfamily' },
  { id: 'r-10', year: '2022', category: '브랜드',     title: '공백 — 공실솔루션 브랜드 런칭', desc: '장기 공실·비선호 공간을 진단하고 수익공간으로 개발하는 공실개발 서비스 시작.', link: '' },
  { id: 'r-11', year: '2023', category: '브랜드',     title: '밍글 — 무인 디저트 카페 런칭', desc: '국내 최초 콘셉트의 무인 디저트 카페. 인건비 없는 F&B 운영구조 실험.', link: '' },
  { id: 'r-12', year: '2023', category: '브랜드',     title: '레스텔 — 도심 웰니스 스테이 런칭', desc: 'REST+HOTEL. 동양적 무드의 휴식 특화 스테이 공간(신촌).', link: '' },
  { id: 'r-14', year: '2024', category: '강의·교육',  title: '기업 · 대학 · 퇴사학교 강연', desc: '공간수익화, 무인운영, 실행형 창업을 주제로 한 강의 활동.', link: '' },
  { id: 'r-15', year: '2025', category: '공간개발',   title: '전국 120여 개 공간 운영', desc: '연간 20만여 명이 방문하는 전국 단위 공간 네트워크 운영 — 모두 직접 설계·시공.', link: 'https://ssople.com' },
  { id: 'r-16', year: '2025', category: '공간개발',   title: '비선호층 공실개발 프로젝트 다수 수행', desc: '고층·지하·장기 공실을 목적형 수익공간으로 전환 — 유형별 상세는 사례 페이지 참고.', link: '/cases' },
  { id: 'r-17', year: '2026', category: '강의·교육',  title: '공간대여 창업 아카데미 · 오너스클럽 운영', desc: '검증된 체크리스트 기반 창업 교육과 수료생 네트워크 운영.', link: '' },
  { id: 'r-18', year: '2026', category: '파트너십',   title: '중개법인 · 금융 파트너 협업 확대', desc: '공실 매물 개발 협업, NPL·개발 프로젝트 등 파트너십 확장 진행 중.', link: '' },
  { id: 'r-19', year: '2016~', category: '강의·교육',  title: '삼성전자 · 현대자동차 · 현대카드 등 기업·기관 강연', desc: '우리은행, 코웨이, 3M, 서울시청, 신용보증재단, 한국과학창의재단 등 기업·공공기관 대상 강연 다수. TEDxCAU 연사.', link: '' },
  { id: 'r-20', year: '2016~', category: '강의·교육',  title: '고려대 · 한양대 · 이화여대 등 30여 개 대학 강연', desc: '중앙대, 부산대, 동국대, 홍익대, 전남대, 인천대, 순천향대 등 전국 대학 창업 강의·특강.', link: '' },
  { id: 'r-21', year: '2016~', category: '강의·교육',  title: "퇴사학교(T-School) 학과장 · '부업가정신' 2년 완판", desc: '직장인 대상 실행형 창업 강의로 2년간 완판을 기록한 대표 강의.', link: '' },
  { id: 'r-22', year: '2015~', category: '언론·미디어', title: 'KBS 9시뉴스 · JTBC · 중국 CCTV · MBC 다큐 출연', desc: '청년 창업, 퇴사 트렌드, 공간 비즈니스를 주제로 한 방송 인터뷰·보도. EBS, 매경이코노미 등 지면 다수.', link: '/media' },
  { id: 'r-23', year: '2016~', category: '파트너십',   title: '한국스타트업협회 위원장 · 청년허브 심사위원', desc: '청년허브 공간지원 심사위원, 로컬크리에이터 평가위원, (사)한국마케팅협회 이사, (재)한국교육문화재단 교육문화연구소장 등 위촉·심사 활동.', link: '' },
  { id: 'r-24', year: '2026', category: '브랜드',     title: '공백 — 공실개발 플랫폼 vacancy.co.kr 오픈', desc: '공실 진단부터 수익공간 개발까지, 공실 솔루션 전용 사이트 구축·공개.', link: 'https://vacancy.co.kr/' },
  { id: 'r-25', year: '2026', category: '공간개발',   title: 'TGRZ SPACE — 통건물 마스터리스 사업 런칭', desc: '건물 전체를 임차·개발·운영하는 통건물 전담 브랜드와 사이트 공개.', link: 'https://tgrzspace.pages.dev/' },
  { id: 'r-26', year: '2026', category: '파트너십',   title: '오르비스중개법인 — 부동산 중개 파트너 운영', desc: '빌딩·상가·오피스의 매매와 임대차, 상권분석 기반 점포개발과 매각 전략을 다루는 중개법인 사이트 공개.', link: 'https://orbis-estate.com' },
  { id: 'r-27', year: '2026', category: '브랜드',     title: '개인 브랜드 허브 choisijun.com 구축', desc: '사례·포트폴리오·레퍼런스·미디어·커뮤니티·전자책을 한곳에 모은 공식 홈페이지.', link: '/' },
  { id: 'r-28', year: '2026', category: '강의·교육',  title: "전자책 시리즈 2종 기획 — '공실은 자산이다' 외", desc: "'예약되는 공간'까지 — 340개+ 공간의 판단기준을 담은 전자책 시리즈 준비.", link: '/books' },
  { id: 'r-29', year: '2026', category: '파트너십',   title: 'AI 에이전트 13종 구축 — 콘텐츠 제작부터 상권 분석까지', desc: '콘텐츠 자산화, 문의 선별·답변 초안, CS 응대, 리뷰 모니터링, 공실 매물·상권 스크리닝, 레퍼런스 아카이빙, 운영 이상감지, 강연 설계, 주간 브리핑, 가맹점 지원, 관계·기회 관리까지 실무에 적용.', link: '' },
  { id: 'r-30', year: '2026', category: '파트너십',   title: '마이웍스 — 혼자 경영하는 사람의 업무 운영 시스템', desc: '업무·프로젝트·할 일을 한곳에서 관리하고, 사람과 AI로 연결하는 업무 운영 시스템을 만들어 공개.', link: 'https://myworks.ai.kr/' },
  { id: 'r-31', year: '2026', category: '언론·미디어', title: '쇼릴 2026 공개', desc: '340개+ 공간부터 쏘플파티룸, AI 에이전트, 마이웍스, 강의와 전자책까지 15초로 담은 모션 쇼릴.', link: '/media#showreel' },
  { id: 'r-33', year: '2026', category: '공간개발',   title: '메가스팟 — 건대입구 190평 대형 행사장 오픈', desc: '세미나·워크숍·네트워킹 파티·공연·팝업·촬영을 최대 200명까지 받는 대형 행사 공간과 공식 사이트 공개.', link: 'https://megaspot.kr' },
  { id: 'r-36', year: '2026', category: '공간개발',   title: '메가스팟 건대 2호점 — 400평 행사장 공개', desc: '1호점과 같은 층에 총회·컨퍼런스·연회를 최대 500명까지 받는 두 번째 홀을 열어, 규모가 다른 행사를 나눠 받습니다.', link: 'https://megaspot.kr/spaces/megaspot-gundae-2/' },
  { id: 'r-34', year: '2026', category: '브랜드',     title: '코어무드 — 공간 브랜딩·인테리어 스튜디오 사이트 공개', desc: '컨셉·무드 기획부터 브랜드 개발, 설계·시공, 콘텐츠·마케팅까지 잇는 상업공간 스튜디오.', link: 'https://coremood.kr' },
  { id: 'r-35', year: '2026', category: '브랜드',     title: '패밀리 사이트 네트워크 구축', desc: '쏘플파티룸·플레이션·소셜팩토리·메가스팟·밍글·공백·코어무드·오르비스중개법인·여덟글자를 서로 연결해, 고객이 필요한 공간과 서비스를 바로 찾도록 정리.', link: '/network' },
  { id: 'r-32', year: '2026', category: '공간개발',   title: '공간 레퍼런스 아카이브 최종본 · 전국 포트폴리오 공개', desc: '2015~2026년 직접 기획·오픈·운영한 공간과 공실개발 프로젝트를 전국 지역별 포트폴리오로 정리. 서울·경기·인천·충청·경상·전라 지역 페이지 공개.', link: '/portfolio' },
  { id: 'r-37', year: '2021', category: '강의·교육', title: '한경대학교 HK STARTUP 창업 강의', desc: '한경대학교 창업 프로그램에서 2021년 9월에 진행한 강의.', link: '' },
  { id: 'r-38', year: '2018', category: '공간개발', title: '소셜팩토리 메이커스 — 메이커 스페이스 총괄', desc: '만들고 배우는 사람들이 함께 쓰는 메이커 스페이스의 총괄책임을 맡아 운영.', link: '' },
  { id: 'r-39', year: '2017', category: '강의·교육', title: 'KERIS · 백석대학교 · 순천소공자마을학교 강의', desc: '한국교육학술정보원(8월), 백석대학교(11월), 순천소공자마을학교(5월)에서 진행한 교육.', link: '' },
  { id: 'r-40', year: '2016', category: '강의·교육', title: '삼성전자 광주사업장 임직원 멘토 사전교육', desc: '멘토로 활동할 임직원을 대상으로 2016년 7월에 진행한 사전교육.', link: '' },
  { id: 'r-41', year: '2015', category: '강의·교육', title: '전공박람회 · 전공진로교육 — 서울 중구청, 부산 사하구청, 고등학교', desc: '서울 중구청 전공박람회, 부산 사하구청 특강과 잠실고·창동고·도봉고·행신고·광명고·북광명고 등의 전공진로교육.', link: '' },
  { id: 'r-42', year: '2015~2016', category: '수상·활동', title: '중앙대학교 경영경제대학 CAU HON 멘토 위원', desc: '졸업생 멘토단을 꾸려 후배들의 진로와 취업을 도운 위촉 활동.', link: '/insights/cau-hon-mentors' },
  { id: 'r-43', year: '2015', category: '수상·활동', title: '국회 의정대상 청년문화부문 선정 — 아웃테이블', desc: '대학생 동아리와 대외활동 단체 약 30곳을 이은 연합 네트워크로 선정.', link: '/insights/outable-network' },
  { id: 'r-44', year: '2015', category: '언론·미디어', title: '한신학보 532호 전면 인터뷰', desc: '소셜팩토리를 막 열었던 시기, 청년 문화와 진로를 주제로 나눈 지면 인터뷰.', link: '/media' },
  { id: 'r-45', year: '2014', category: '수상·활동', title: '현대엔지니어링 우수직원 표창', desc: '기업 부동산 자산관리 업무로 2014년 12월에 받은 표창.', link: '/insights/asset-management-years' },
  { id: 'r-46', year: '2014', category: '수상·활동', title: '(사)청년we함 청춘문화연구소 초대 소장', desc: '1·2기 연구원 81명이 청년문화 기획안 55건을 만든 연구·기획 조직. 같은 해 청년리더 감사패.', link: '/insights/youth-culture-lab-2014' },
  { id: 'r-47', year: '2014', category: '강의·교육', title: '진로교육 메이저리그 시작 — 약 160개교, 13만 명 내외', desc: '안산의 전공설명회로 시작해 전국 중·고등학교의 정규 진로교육 과정으로 확장.', link: '/insights/major-league-career-class' },
  { id: 'r-48', year: '2014', category: '강의·교육', title: '대학 순회강연 — 열흘 동안 9개 대학', desc: '(사)청년we함과 함께 강원·충청·호남·영남의 대학을 돌며 진행한 강연.', link: '/insights/regional-campus-tour-2014' },
  { id: 'r-49', year: '2014', category: '강의·교육', title: '한중 글로벌 취업박람회 연사', desc: '2014년 9월 청주에서 열린 취업박람회 강연.', link: '' },
  { id: 'r-50', year: '2014', category: '파트너십', title: '㈜디와이브 대표이사 취임', desc: '진로교육, 역량교육 에이블컬리지, 대학 채용설명회 운영을 함께한 교육 회사.', link: '/insights/dwyv-education-company' },
  { id: 'r-51', year: '2013', category: '수상·활동', title: '서울특별시장상 장려상 — 캠퍼스 CEO 왕중왕전', desc: '서울시 창조전문인력 양성사업 성과발표회에서 팀으로 수상.', link: '/insights/campus-ceo-and-my-burger' },
  { id: 'r-52', year: '2013', category: '강의·교육', title: 'ASE Project 설립 · 졸업생 릴레이 특강 C.A.S.E', desc: '강연기획 단체를 만들어 졸업생 특강과 취업준비생 네트워킹을 기획. Univ Expo(이화여대) 연사.', link: '/insights/ase-project-2013' },
  { id: 'r-53', year: '2013~2015', category: '수상·활동', title: '현대엔지니어링 · 현대엠코 자산관리팀', desc: '본사와 현대카드 사옥 등 기업 부동산의 자산운영과 시설관리 실무. 공간사업의 출발점.', link: '/insights/asset-management-years' },
  { id: 'r-54', year: '2012', category: '수상·활동', title: '중앙대학교 Campus CEO 창업 아이디어 경진대회 대상', desc: '대학 창업 과정 Campus CEO에서 받은 대상. 이듬해 1월 서울시 왕중왕전 수상으로 이어짐.', link: '/insights/campus-ceo-and-my-burger' }
];

function loadUserRefs() {
  try {
    const raw = localStorage.getItem(LS_REFS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) { return []; }
}
function saveUserRefs(refs) {
  try { localStorage.setItem(LS_REFS_KEY, JSON.stringify(refs)); return true; }
  catch (_) { return false; }
}
/* 이미지 파일 → 리사이즈된 dataURL (최대 900px, JPEG) */
function fileToResizedDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read fail'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('img fail'));
      img.onload = () => {
        const max = 900;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

(function referencesModule() {
  const grid = $('#refGrid');
  if (!grid) return;

  const empty = $('#refEmpty');
  const modeEl = $('#refMode');
  const writeBtn = $('#refWriteBtn');
  const formEl = $('#refForm');
  const cancelBtn = $('#rfCancel');
  const filters = $$('#refFilters .f-chip');
  const fileInput = $('#rfImage');
  const preview = $('#rfPreview');
  const previewImg = $('#rfPreviewImg');

  let userRefs = [];
  let currentCat = '전체';
  let pendingImage = '';
  let admin = false;      // Supabase 연결 시: 관리자 계정으로 로그인한 경우만 등록·삭제

  function allRefs() {
    const merged = [...userRefs, ...SEED_REFS];
    return merged.sort((a, b) => {
      const y = (b.year || '').localeCompare(a.year || '');
      if (y !== 0) return y;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  }

  function render() {
    const refs = allRefs().filter((r) => currentCat === '전체' || r.category === currentCat);
    grid.innerHTML = '';
    if (empty) empty.hidden = refs.length > 0;

    refs.forEach((r) => {
      const card = document.createElement('article');
      card.className = 'ref-card';
      const img = r.image
        ? `<img src="${escapeHtml(r.image)}" alt="${escapeHtml(r.title)}" loading="lazy" />`
        : '<span class="mono">REFERENCE</span>';
      const isExternal = r.link && /^https?:/i.test(r.link);
      const link = r.link
        ? `<a class="ref-link" href="${escapeHtml(r.link)}"${isExternal ? ' target="_blank" rel="noopener"' : ''}>자세히 보기 ↗</a>`
        : '';
      const del = (r.userAdded || (r.remote && admin))
        ? '<button class="ref-del" type="button">삭제 (관리자)</button>'
        : '';
      card.innerHTML = `
        <div class="ref-thumb">${img}</div>
        <div class="ref-body">
          <div class="ref-meta"><span class="ref-cat">${escapeHtml(r.category)}</span><span class="ref-year">${escapeHtml(r.year || '')}</span></div>
          <h3>${escapeHtml(r.title)}</h3>
          <p class="ref-desc">${escapeHtml(r.desc || '')}</p>
          ${link}${del}
        </div>`;
      const delBtn = $('.ref-del', card);
      if (delBtn) delBtn.addEventListener('click', async () => {
        if (r.remote) {
          if (!confirm('이 레퍼런스를 삭제할까요?')) return;
          try {
            await sbDelete(COMMUNITY_BACKEND.referencesTable, `id=eq.${encodeURIComponent(r.id)}`, await Auth.token());
            userRefs = await fetchRemoteRefs();
          } catch (_) { alert('삭제하지 못했습니다.'); return; }
          render();
          return;
        }
        const code = prompt('삭제하려면 관리자 코드를 입력하세요.');
        if (code === null) return;
        if (code !== ADMIN_CODE) { alert('관리자 코드가 일치하지 않습니다.'); return; }
        userRefs = userRefs.filter((u) => u.id !== r.id);
        saveUserRefs(userRefs);
        render();
      });
      grid.appendChild(card);
    });
  }

  if (writeBtn && formEl) {
    writeBtn.addEventListener('click', () => {
      const show = formEl.hidden;
      formEl.hidden = !show;
      writeBtn.setAttribute('aria-expanded', String(show));
    });
  }
  if (cancelBtn && formEl) cancelBtn.addEventListener('click', () => { formEl.hidden = true; });

  if (fileInput) fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) { pendingImage = ''; if (preview) preview.hidden = true; return; }
    try {
      pendingImage = await fileToResizedDataUrl(file);
      if (previewImg) previewImg.src = pendingImage;
      if (preview) preview.hidden = false;
    } catch (_) {
      pendingImage = '';
      alert('이미지를 불러오지 못했습니다. 다른 파일을 시도해주세요.');
    }
  });

  if (formEl) formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!IS_REMOTE) {
      const code = $('#rfCode').value;
      if (!ADMIN_CODE || code !== ADMIN_CODE) { alert('관리자 코드가 일치하지 않습니다.'); return; }
    }

    const item = {
      id: 'ur-' + Date.now(),
      created_at: new Date().toISOString(),
      category: $('#rfCategory').value,
      year: $('#rfYear').value.trim(),
      title: $('#rfTitle').value.trim(),
      desc: $('#rfDesc').value.trim(),
      image: pendingImage || ($('#rfImageUrl').value.trim() || ''),
      link: $('#rfLink').value.trim(),
      userAdded: true
    };
    if (!item.title || !item.year) return;

    if (IS_REMOTE) {
      try {
        await sbInsert(COMMUNITY_BACKEND.referencesTable, {
          category: item.category, year: item.year, title: item.title,
          desc: item.desc, image: item.image, link: item.link
        }, { token: await Auth.token() });
        userRefs = await fetchRemoteRefs();
      } catch (_) { alert('등록에 실패했습니다. 연결 상태를 확인해주세요.'); return; }
    } else {
      userRefs.unshift(item);
      if (!saveUserRefs(userRefs)) {
        alert('브라우저 저장 공간이 부족합니다. 이미지 없이 등록하거나 이미지 URL 방식을 사용해주세요.');
        userRefs.shift();
        return;
      }
    }
    formEl.reset();
    pendingImage = '';
    if (preview) preview.hidden = true;
    formEl.hidden = true;
    if (writeBtn) writeBtn.setAttribute('aria-expanded', 'false');
    render();
  });

  async function fetchRemoteRefs() {
    const rows = await sbSelect(COMMUNITY_BACKEND.referencesTable, 'select=*&order=created_at.desc&limit=100');
    return rows.map((r) => ({ ...r, userAdded: false, remote: true }));
  }

  filters.forEach((chip) => chip.addEventListener('click', () => {
    filters.forEach((c) => c.classList.remove('is-active'));
    chip.classList.add('is-active');
    centerChip(chip);
    currentCat = chip.dataset.cat || '전체';
    render();
  }));

  (async function init() {
    if ((await cfHealth()).ok) {
      /* Cloudflare 연결: 레퍼런스 등록은 관리자 페이지(/admin)에서 */
      if (writeBtn) writeBtn.hidden = true;
      if (formEl) formEl.hidden = true;
      if (modeEl) modeEl.textContent = '';
      try {
        const res = await fetch('/api/references', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data.ok) {
          userRefs = data.refs.map((r) => ({ id: 'cf-' + r.id, year: r.year, category: r.category, title: r.title, desc: r.description, link: r.link, image: r.image, created_at: r.created_at }));
          render();
          return;
        }
      } catch (_) { /* fall through */ }
    }
    if (IS_REMOTE) {
      /* 관리자 계정일 때만 등록 버튼을 보여준다 (서버 정책으로도 막혀 있음) */
      const codeInput = $('#rfCode');
      if (codeInput) { codeInput.required = false; const lab = codeInput.closest('label'); if (lab) lab.hidden = true; }
      const lockNote = $('#rfLockNote');
      if (lockNote) lockNote.textContent = '🔒 관리자 계정으로 로그인한 상태입니다. 등록한 레퍼런스는 바로 공개됩니다.';
      await Auth.ready;
      admin = Auth.user ? await Auth.isAdmin() : false;
      if (writeBtn) writeBtn.hidden = !admin;
      if (modeEl) modeEl.textContent = admin
        ? 'LIVE — 관리자로 로그인되어 있습니다. 등록한 레퍼런스가 모든 방문자에게 공개됩니다.'
        : '';
      try { userRefs = await fetchRemoteRefs(); }
      catch (_) {
        if (modeEl) modeEl.textContent = '연결 오류 — 기본 아카이브만 표시합니다.';
        userRefs = loadUserRefs();
      }
    } else {
      if (modeEl) modeEl.textContent = '';
      userRefs = loadUserRefs();
    }
    render();
  })();
})();


/* =========================================================
   [index · media] 쇼릴 — 화면에 보일 때만 무음 자동재생
   - 동작 줄이기(reduced motion) / 데이터 절약 모드에서는 자동재생 안 함
   - 사용자가 직접 멈추면 다시 자동재생하지 않음
   ========================================================= */
(function showreelModule() {
  const reels = $$('.reel');
  if (!reels.length) return;
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);

  reels.forEach((reel) => {
    const v = $('video', reel);
    if (!v) return;
    const big = $('.reel-big', reel);
    const controls = $('.reel-controls', reel);
    const btnPlay = $('.reel-play', reel);
    const btnSound = $('.reel-sound', reel);
    const btnFull = $('.reel-full', reel);
    const chapters = $$('.reel-chapters [data-t]', reel);

    v.controls = false;                 // 자바스크립트가 동작할 때만 맞춤 컨트롤 사용
    if (big) big.hidden = false;
    if (controls) controls.hidden = false;

    const small = window.matchMedia('(max-width: 768px)').matches;
    const src = (small ? v.dataset.srcSm : v.dataset.srcLg) || v.currentSrc;
    let sourced = false;
    let userPaused = false;
    let pendingSeek = null;

    const ensureSrc = () => {
      if (sourced || !src) return;
      v.src = src;
      sourced = true;
    };
    const setSoundUI = () => {
      if (!btnSound) return;
      btnSound.setAttribute('aria-pressed', String(!v.muted));
      btnSound.textContent = v.muted ? '소리 켜기' : '소리 끄기';
    };
    const play = () => {
      ensureSrc();
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => reel.classList.remove('is-playing'));
    };

    v.addEventListener('play', () => { reel.classList.add('is-playing', 'is-started'); });
    v.addEventListener('pause', () => { reel.classList.remove('is-playing'); });
    v.addEventListener('loadedmetadata', () => {
      if (pendingSeek !== null) { v.currentTime = pendingSeek; pendingSeek = null; }
    });
    v.addEventListener('timeupdate', () => {
      let active = null;
      chapters.forEach((c) => { if (v.currentTime + 0.05 >= parseFloat(c.dataset.t)) active = c; });
      chapters.forEach((c) => c.classList.toggle('is-active', c === active));
    });

    if (big) big.addEventListener('click', () => {
      userPaused = false;
      v.muted = false; setSoundUI();
      play();
    });
    if (btnPlay) btnPlay.addEventListener('click', () => {
      if (v.paused) { userPaused = false; play(); }
      else { userPaused = true; v.pause(); }
    });
    if (btnSound) btnSound.addEventListener('click', () => {
      v.muted = !v.muted; setSoundUI();
      if (v.paused) { userPaused = false; play(); }
    });
    if (btnFull) btnFull.addEventListener('click', () => {
      const frame = $('.reel-frame', reel);
      if (frame && frame.requestFullscreen) frame.requestFullscreen().catch(() => {});
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    });
    chapters.forEach((c) => c.addEventListener('click', () => {
      const t = parseFloat(c.dataset.t) || 0;
      ensureSrc();
      if (v.readyState >= 1) v.currentTime = t; else pendingSeek = t;
      userPaused = false;
      play();
    }));

    const auto = reel.dataset.autoplay === 'true' && !prefersReducedMotion && !saveData;
    if (auto && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) { if (!userPaused && v.paused) play(); }
          else if (!v.paused) v.pause();
        });
      }, { threshold: 0.45 });
      io.observe(v);
    }
    setSoundUI();
  });
})();

/* =========================================================
   [portfolio] 공간 아카이브 탐색 — 검색·필터·정렬·더 보기
   카드는 gen.py가 정적으로 만들어 두고, 여기서는 보이기/숨기기만 한다.
   ========================================================= */
(function portfolioModule() {
  const grid = $('#pfGrid');
  if (!grid) return;
  const cards = $$('.pf-card', grid);
  const order = new Map(cards.map((c, i) => [c, i]));
  const tools = $('#pfTools');
  const typeBox = $('#pfTypes');
  const search = $('#pfSearch');
  const selRegion = $('#pfRegion');
  const selBrand = $('#pfBrand');
  const selFloor = $('#pfFloor');
  const selSort = $('#pfSort');
  const chips = $$('#pfTypes .f-chip');
  const countEl = $('#pfCount');
  const emptyEl = $('#pfEmpty');
  const moreBtn = $('#pfMore');
  const resetBtn = $('#pfReset');
  const archive = $('#pf-archive');
  const PAGE = 24;
  let limit = PAGE;
  let type = '';

  if (tools) tools.hidden = false;
  if (typeBox) typeBox.hidden = false;

  const val = (el) => (el ? el.value : '');
  const setVal = (el, v) => {
    if (!el) return;
    const ok = !v || Array.from(el.options).some((o) => o.value === v);
    el.value = ok ? v : '';
  };
  const setType = (t) => {
    type = t || '';
    chips.forEach((c) => {
      const on = (c.dataset.type || '') === type;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-pressed', String(on));
    });
  };

  function matches(c) {
    const d = c.dataset;
    if (type && d.type !== type) return false;
    const r = val(selRegion); if (r && d.region !== r) return false;
    const b = val(selBrand); if (b && d.group !== b) return false;
    const f = val(selFloor);
    if (f === 'off') { if (d.floor !== 'basement' && d.floor !== 'upper') return false; }
    else if (f && d.floor !== f) return false;
    const q = val(search).trim().toLowerCase();
    if (q) {
      const terms = q.split(/\s+/);
      if (!terms.every((t) => d.q.includes(t))) return false;
    }
    return true;
  }

  function writeURL() {
    const p = new URLSearchParams();
    if (val(search).trim()) p.set('q', val(search).trim());
    if (val(selRegion)) p.set('region', val(selRegion));
    if (val(selBrand)) p.set('brand', val(selBrand));
    if (val(selFloor)) p.set('floor', val(selFloor));
    if (type) p.set('type', type);
    if (val(selSort)) p.set('sort', val(selSort));
    const qs = p.toString();
    try {
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + (location.hash || ''));
    } catch (_) { /* file:// 등 */ }
  }

  function apply(resetLimit) {
    if (resetLimit) limit = PAGE;
    const list = cards.filter(matches);
    const sort = val(selSort);
    if (sort === 'size') list.sort((a, b) => (+b.dataset.size || 0) - (+a.dataset.size || 0) || order.get(a) - order.get(b));
    else if (sort === 'name') list.sort((a, b) => a.dataset.name.localeCompare(b.dataset.name, 'ko'));
    else if (sort === 'region') list.sort((a, b) => (+a.dataset.ri - +b.dataset.ri) || a.dataset.area.localeCompare(b.dataset.area, 'ko') || a.dataset.name.localeCompare(b.dataset.name, 'ko'));
    else list.sort((a, b) => order.get(a) - order.get(b));

    const frag = document.createDocumentFragment();
    list.forEach((c) => frag.appendChild(c));
    cards.forEach((c) => { if (!list.includes(c)) frag.appendChild(c); });
    grid.appendChild(frag);

    cards.forEach((c) => { c.hidden = true; });
    list.slice(0, limit).forEach((c) => { c.hidden = false; });

    const spaces = list.reduce((s, c) => s + (+c.dataset.spaces || 1), 0);
    const shown = Math.min(limit, list.length);
    if (countEl) {
      countEl.innerHTML = '<strong>' + list.length + '곳</strong> · 공간 ' + spaces + '개' +
        (shown < list.length ? ' · ' + shown + '곳 표시 중' : '');
    }
    if (emptyEl) emptyEl.hidden = list.length > 0;
    if (moreBtn) {
      const rest = list.length - shown;
      moreBtn.hidden = rest <= 0;
      moreBtn.textContent = '더 보기 (' + rest + '곳 남음)';
    }
    const active = Boolean(type || val(selRegion) || val(selBrand) || val(selFloor) || val(search).trim());
    if (resetBtn) resetBtn.hidden = !active;
    writeURL();
  }

  function readURL(url) {
    const p = new URLSearchParams(url.search);
    if (search) search.value = p.get('q') || '';
    setVal(selRegion, p.get('region') || '');
    setVal(selBrand, p.get('brand') || '');
    setVal(selFloor, p.get('floor') || '');
    setVal(selSort, p.get('sort') || '');
    setType(p.get('type') || '');
  }

  const scrollToArchive = () => {
    if (archive) archive.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  let timer = null;
  if (search) search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => apply(true), 160); });
  [selRegion, selBrand, selFloor, selSort].forEach((el) => { if (el) el.addEventListener('change', () => apply(true)); });
  chips.forEach((c) => c.addEventListener('click', () => {
    setType(c.dataset.type || '');
    if (typeof centerChip === 'function') centerChip(c);
    apply(true);
  }));
  if (moreBtn) moreBtn.addEventListener('click', () => { limit += PAGE; apply(false); });
  if (resetBtn) resetBtn.addEventListener('click', () => {
    if (search) search.value = '';
    [selRegion, selBrand, selFloor, selSort].forEach((el) => setVal(el, ''));
    setType('');
    apply(true);
  });

  // 분포 막대 → 아래 목록 필터
  $$('.pf-bar').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.pfFilter;
    const v = b.dataset.pfValue;
    if (kind === 'region') setVal(selRegion, v);
    if (kind === 'type') setType(v);
    apply(true);
    scrollToArchive();
  }));

  // 같은 페이지 안의 필터 링크는 새로고침 없이 처리
  $$('a[href^="/portfolio?"], a[href^="portfolio.html?"]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const url = new URL(a.getAttribute('href'), location.href);
    readURL(url);
    apply(true);
    scrollToArchive();
  }));

  readURL(new URL(location.href));
  apply(true);
})();

/* ---------- 인사이트 주제 필터 ---------- */
(function () {
  const wrap = document.getElementById('inFilters');
  const grid = document.getElementById('inGrid');
  if (!wrap || !grid) return;
  const chips = Array.from(wrap.querySelectorAll('.f-chip'));
  const cards = Array.from(grid.querySelectorAll('.in-card'));
  const empty = document.getElementById('inEmpty');

  function apply(cat) {
    let shown = 0;
    cards.forEach((c) => {
      const on = !cat || c.dataset.cat === cat;
      c.hidden = !on;
      if (on) shown += 1;
    });
    chips.forEach((b) => {
      const on = (b.dataset.cat || '') === cat;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (empty) empty.hidden = shown > 0;
  }

  chips.forEach((b) => b.addEventListener('click', () => {
    const cat = b.dataset.cat || '';
    apply(cat);
    try {
      const url = new URL(location.href);
      if (cat) url.searchParams.set('topic', cat); else url.searchParams.delete('topic');
      history.replaceState(null, '', url);
    } catch (e) { /* 무시 */ }
  }));

  let initial = '';
  try { initial = new URL(location.href).searchParams.get('topic') || ''; } catch (e) { initial = ''; }
  if (initial && !chips.some((b) => b.dataset.cat === initial)) initial = '';
  apply(initial);
})();

/* =========================================================
   [login] 로그인 · 회원가입 · 비밀번호 찾기
   ========================================================= */
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function setBusy(form, busy, label) {
  const b = form && form.querySelector('button[type="submit"]');
  if (!b) return;
  if (busy) { b.dataset.label = b.textContent; b.textContent = label || '처리 중…'; b.disabled = true; }
  else { b.textContent = b.dataset.label || b.textContent; b.disabled = false; }
}

(function loginModule() {
  const card = $('.auth-card');
  if (!card || !$('#loginForm')) return;
  const msg = $('#authMsg');
  const params = new URLSearchParams(location.search);
  const next = safeNext(params.get('next'), '/account');

  function say(html, kind = 'info') {
    msg.innerHTML = html;
    msg.className = 'auth-msg is-' + kind;
    msg.hidden = false;
  }
  function clearMsg() { msg.hidden = true; }

  /* 탭 전환 */
  function show(pane) {
    $$('.auth-tab').forEach((t) => {
      const on = t.dataset.pane === pane;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
    $$('.auth-pane').forEach((p) => { p.hidden = p.id !== 'pane-' + pane; });
    clearMsg();
  }
  $$('[data-pane]').forEach((el) => el.addEventListener('click', () => show(el.dataset.pane)));
  const startPane = (location.hash || '').replace('#', '');
  if (['signup', 'reset', 'login'].includes(startPane)) show(startPane);

  /* 회원 기능이 아직 연결되지 않은 경우 */
  const submits = $$('.auth-form button[type="submit"]');
  submits.forEach((b) => { b.disabled = true; });
  const CF = Boolean(Auth.cf);
  let captchas = {};
  Auth.ready.then(() => {
    if (!Auth.enabled) {
      say('회원 기능을 준비하고 있습니다. 문의는 <a href="/contact">문의하기</a>에서 바로 남기실 수 있습니다.', 'info');
      return;
    }
    submits.forEach((b) => { b.disabled = false; });
    if (Auth.hashError) say(escapeHtml(Auth.hashError), 'err');
    else if (Auth.user) say(`이미 <strong>${escapeHtml(Auth.displayName())}</strong>님으로 로그인되어 있습니다. <a href="/account">마이페이지로 가기</a>`, 'ok');
    if (CF) {
      /* 메일 인증 대신: 비밀번호 찾기는 운영자에게 요청 → 임시 비밀번호 안내 */
      const help = $('#pane-reset .auth-help');
      if (help) help.textContent = '가입한 이메일을 남겨 주시면 운영자가 확인한 뒤 임시 비밀번호를 그 이메일로 보내드립니다. 로그인한 다음 마이페이지에서 새 비밀번호로 바꿔 주세요.';
      const rb = $('#resetForm button[type="submit"]');
      if (rb) rb.textContent = '임시 비밀번호 요청';
      ['#signupForm', '#resetForm'].forEach((sel) => {
        const f = $(sel);
        if (!f) return;
        addHoneypot(f);
        mountTurnstile(f).then((c) => { captchas[sel] = c; });
      });
    }
  });
  const cap = (sel) => captchas[sel] || { token: () => '', reset: () => {} };

  /* 간편 로그인 버튼 (site-config.js 의 socialLogin) — Supabase 회원 기능에서만 */
  const SOCIAL_LABEL = { kakao: '카카오로 시작하기', google: 'Google로 시작하기', naver: '네이버로 시작하기' };
  const supported = CF ? [] : SOCIAL_LOGIN.filter((p) => SOCIAL_LABEL[p] && p !== 'naver');
  if (supported.length) {
    $('#socialBox').hidden = false;
    $('#socialBtns').innerHTML = supported.map((p) =>
      `<a class="btn-social is-${p}" href="${escapeHtml(Auth.oauthUrl(p, next))}">${SOCIAL_LABEL[p]}</a>`).join('');
  }

  /* 로그인 */
  const loginForm = $('#loginForm');
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#lgEmail').value.trim();
    const pass = $('#lgPass').value;
    if (!EMAIL_RULE.test(email) || !pass) { say('이메일과 비밀번호를 입력해 주세요.', 'err'); return; }
    setBusy(loginForm, true, '로그인 중…');
    try {
      await Auth.signIn(email, pass);
      location.href = next;
    } catch (err) {
      const text = authMessage(err);
      if (/메일 인증/.test(text)) {
        say(escapeHtml(text) + ' <button type="button" class="link-btn" id="resendBtn">인증 메일 다시 받기</button>', 'err');
        $('#resendBtn').addEventListener('click', async () => {
          try { await Auth.resend(email); say('인증 메일을 다시 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요.', 'ok'); }
          catch (e2) { say(escapeHtml(authMessage(e2)), 'err'); }
        });
      } else {
        say(escapeHtml(text), 'err');
      }
    } finally { setBusy(loginForm, false); }
  });

  /* 전체 동의 */
  const all = $('#agAll');
  const items = $$('.ag-item');
  if (all) {
    all.addEventListener('change', () => items.forEach((i) => { i.checked = all.checked; }));
    items.forEach((i) => i.addEventListener('change', () => { all.checked = items.every((x) => x.checked); }));
  }

  /* 회원가입 */
  const signupForm = $('#signupForm');
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#suName').value.trim();
    const email = $('#suEmail').value.trim();
    const pass = $('#suPass').value;
    const pass2 = $('#suPass2').value;
    const type = $('#suType').value;
    const phone = $('#suPhone').value.trim();
    if (name.length < 2) { say('이름을 2자 이상 입력해 주세요.', 'err'); $('#suName').focus(); return; }
    if (!EMAIL_RULE.test(email)) { say('이메일 주소를 다시 확인해 주세요.', 'err'); $('#suEmail').focus(); return; }
    if (!PASSWORD_RULE.test(pass)) { say('비밀번호는 영문과 숫자를 섞어 8자 이상으로 정해 주세요.', 'err'); $('#suPass').focus(); return; }
    if (pass !== pass2) { say('비밀번호 확인이 일치하지 않습니다.', 'err'); $('#suPass2').focus(); return; }
    if (!type) { say('회원 유형을 선택해 주세요.', 'err'); $('#suType').focus(); return; }
    if (phone && !/^[0-9+\-\s()]{8,20}$/.test(phone)) { say('휴대폰 번호를 숫자와 하이픈(-)으로 입력해 주세요.', 'err'); $('#suPhone').focus(); return; }
    if (!$('#agAge').checked || !$('#agTerms').checked || !$('#agPrivacy').checked) { say('필수 항목에 모두 동의해 주세요.', 'err'); return; }

    setBusy(signupForm, true, '가입 중…');
    try {
      const r = await Auth.signUp(email, pass, {
        name, member_type: type, phone, marketing: $('#agMarketing').checked,
        agreed_terms: true, agreed_privacy: true, agreed_at: new Date().toISOString(),
        hp: honeypotValue(signupForm), turnstile: cap('#signupForm').token()
      });
      if (r.session) { Track.event('conv', '회원가입'); location.href = '/account?welcome=1'; return; }
      signupForm.reset();
      say(r.existing
        ? '이미 가입된 이메일일 수 있습니다. 로그인하거나 비밀번호 찾기를 이용해 주세요.'
        : `<strong>${escapeHtml(email)}</strong>로 인증 메일을 보냈습니다. 메일의 <strong>가입 확인</strong> 링크를 누르면 가입이 끝납니다. 메일이 보이지 않으면 스팸함도 확인해 주세요.`,
        r.existing ? 'err' : 'ok');
    } catch (err) {
      cap('#signupForm').reset();
      say(escapeHtml(authMessage(err)), 'err');
    } finally { setBusy(signupForm, false); }
  });

  /* 비밀번호 찾기 */
  const resetForm = $('#resetForm');
  resetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#rsEmail').value.trim();
    if (!EMAIL_RULE.test(email)) { say('이메일 주소를 다시 확인해 주세요.', 'err'); return; }
    setBusy(resetForm, true, '보내는 중…');
    try {
      await Auth.recover(email, { hp: honeypotValue(resetForm), turnstile: cap('#resetForm').token() });
      say(CF
        ? '요청을 받았습니다. 가입된 이메일이면 운영자가 확인한 뒤 임시 비밀번호를 보내드립니다. (보통 영업일 1일 안)'
        : '가입된 이메일이라면 비밀번호 재설정 링크가 도착합니다. 메일의 링크를 누르면 새 비밀번호를 정할 수 있습니다.', 'ok');
      resetForm.reset();
      cap('#resetForm').reset();
    } catch (err) {
      cap('#resetForm').reset();
      say(escapeHtml(authMessage(err)), 'err');
    } finally { setBusy(resetForm, false); }
  });
})();

/* =========================================================
   [account] 마이페이지 — 내 정보 · 비밀번호 · 내 문의 · 내 글 · 관리자 문의함 · 탈퇴
   ========================================================= */
const INQUIRY_STATUS = ['접수', '진행중', '완료'];

(function accountModule() {
  const main = $('#accMain');
  if (!main) return;
  const guest = $('#accGuest');
  const msg = $('#accMsg');
  const params = new URLSearchParams(location.search);

  function say(html, kind = 'info') {
    msg.innerHTML = html;
    msg.className = 'auth-msg is-' + kind;
    msg.hidden = false;
    msg.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
  }
  const statusBadge = (st) => `<span class="st-badge st-${INQUIRY_STATUS.indexOf(st)}">${escapeHtml(st || '접수')}</span>`;

  const CF = Boolean(Auth.cf);

  async function loadInquiries() {
    const box = $('#myInquiries');
    try {
      const rows = CF
        ? (await Auth.myInquiries()).map((r) => ({ ...r, inquiry_type: r.type }))
        : await sbSelect(COMMUNITY_BACKEND.inquiriesTable,
          `user_id=eq.${Auth.user.id}&select=id,created_at,inquiry_type,message,status,reply&order=created_at.desc&limit=50`, await Auth.token());
      box.innerHTML = rows.length ? rows.map((r) => `
        <li class="acc-item">
          <div class="acc-item-head">${statusBadge(r.status)}<span class="mono">${escapeHtml(r.inquiry_type || '문의')}</span><span class="acc-date mono">${formatDate(r.created_at)}</span></div>
          <p class="acc-item-text">${escapeHtml(r.message || '')}</p>
          ${r.reply ? `<div class="acc-reply"><span class="mono">답변</span><p>${escapeHtml(r.reply)}</p></div>` : ''}
        </li>`).join('')
        : '<li class="acc-empty">아직 보낸 문의가 없습니다. 로그인한 상태에서 문의하면 여기에서 진행 상황을 볼 수 있습니다.</li>';
    } catch (_) { box.innerHTML = '<li class="acc-empty">문의 내역을 불러오지 못했습니다.</li>'; }
  }

  async function loadPosts() {
    const box = $('#myPosts');
    try {
      const rows = await sbSelect(COMMUNITY_BACKEND.table,
        `user_id=eq.${Auth.user.id}&select=id,created_at,category,title&order=created_at.desc&limit=50`, await Auth.token());
      box.innerHTML = rows.length ? rows.map((r) => `
        <li class="acc-item acc-item-row">
          <span class="post-cat mono">${escapeHtml(r.category || '기타')}</span>
          <a href="/community">${escapeHtml(r.title || '')}</a>
          <span class="acc-date mono">${formatDate(r.created_at)}</span>
        </li>`).join('')
        : '<li class="acc-empty">아직 쓴 글이 없습니다.</li>';
    } catch (_) { box.innerHTML = '<li class="acc-empty">글 목록을 불러오지 못했습니다.</li>'; }
  }

  /* 알림함 — 관리자가 보낸 알림. 열어 보면 읽음으로 표시 */
  async function loadNotices() {
    const box = $('#myNotices');
    if (!box) return;
    try {
      const t = await Auth.token();
      const [rows, reads] = await Promise.all([
        sbSelect('notices', 'select=id,created_at,title,body,link,kind&order=created_at.desc&limit=50', t),
        sbSelect('notice_reads', `user_id=eq.${Auth.user.id}&select=notice_id&limit=500`, t).catch(() => [])
      ]);
      const read = new Set(reads.map((r) => r.notice_id));
      const unread = rows.filter((n) => !read.has(n.id));
      $('#ntCount').textContent = unread.length ? `새 알림 ${unread.length}` : '';
      box.innerHTML = rows.length ? rows.map((n) => `
        <li class="acc-item${read.has(n.id) ? '' : ' is-unread'}">
          <div class="acc-item-head">${read.has(n.id) ? '' : '<span class="st-badge">NEW</span>'}${n.kind === 'ad' ? '<span class="mono">소식</span>' : '<span class="mono">안내</span>'}<span class="acc-date mono">${formatDate(n.created_at)}</span></div>
          <p class="acc-item-title">${escapeHtml(n.title || '')}</p>
          <p class="acc-item-text">${escapeHtml(n.body || '')}</p>
          ${n.link && /^https?:\/\//.test(n.link) ? `<p class="acc-item-link"><a href="${escapeHtml(n.link)}">바로 가기 →</a></p>` : ''}
        </li>`).join('') : '<li class="acc-empty">받은 알림이 없습니다.</li>';
      if (unread.length) {
        await fetch(`${sbUrl('notice_reads')}?on_conflict=notice_id,user_id`, {
          method: 'POST',
          headers: sbHeaders({ Prefer: 'resolution=ignore-duplicates,return=minimal' }, t),
          body: JSON.stringify(unread.map((n) => ({ notice_id: n.id, user_id: Auth.user.id })))
        }).catch(() => null);
        refreshUnread(true);
      }
    } catch (_) { box.innerHTML = '<li class="acc-empty">알림을 불러오지 못했습니다.</li>'; }
  }

  async function paint() {
    await Auth.ready;
    if (!Auth.enabled) {
      guest.hidden = false;
      guest.querySelector('p').textContent = '회원 기능을 준비하고 있습니다. 문의는 문의하기에서 바로 남기실 수 있습니다.';
      return;
    }
    if (Auth.hashError) say(escapeHtml(Auth.hashError), 'err');
    if (!Auth.user) {
      main.hidden = true;
      guest.hidden = false;
      return;
    }
    guest.hidden = true;
    main.hidden = false;

    const p = await Auth.getProfile(true);
    const meta = Auth.user.user_metadata || {};
    const name = (p && p.name) || Auth.displayName();
    $('#accTitle').innerHTML = `${escapeHtml(name)}님의 <span class="accent">마이페이지</span>`;
    $('#pfName').value = name;
    $('#pfEmail').value = Auth.user.email || '';
    $('#pfType').value = (p && p.member_type) || meta.member_type || '';
    $('#pfPhone').value = (p && p.phone) || meta.phone || '';
    $('#pfMarketing').checked = Boolean(p ? p.marketing : meta.marketing);

    if (Auth.event === 'recovery' || params.get('reset')) {
      $('#accReset').hidden = false;
      $('#npPass').focus();
    } else if (Auth.event === 'signup' || params.get('welcome')) {
      say(`가입을 환영합니다, <strong>${escapeHtml(name)}</strong>님. 이제 문의 진행 상황을 이곳에서 확인하고 커뮤니티에 글을 남길 수 있습니다.`, 'ok');
    }
    if (params.get('welcome') || params.get('reset')) history.replaceState(null, '', location.pathname + location.hash);

    if (CF) {
      /* Cloudflare 회원 기능: 알림함·내 글 대신 문의 진행 상황 중심 */
      ['#my-notices', '#my-posts'].forEach((sel) => { const el = $(sel); if (el) el.hidden = true; });
      const cur = $('#cpCurrentWrap');
      if (cur) { cur.hidden = false; $('#cpCurrent').required = true; }
      loadInquiries();
      return;
    }
    loadNotices();
    loadInquiries();
    loadPosts();
    if (p && p.role === 'admin') $('#adminBox').hidden = false;
  }

  /* 내 정보 저장 */
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = $('#pfName').value.trim();
    const phone = $('#pfPhone').value.trim();
    if (name.length < 2) { say('이름을 2자 이상 입력해 주세요.', 'err'); return; }
    if (phone && !/^[0-9+\-\s()]{8,20}$/.test(phone)) { say('휴대폰 번호를 숫자와 하이픈(-)으로 입력해 주세요.', 'err'); return; }
    setBusy(form, true, '저장 중…');
    try {
      await Auth.updateProfile({ name, member_type: $('#pfType').value || null, phone: phone || null, marketing: $('#pfMarketing').checked });
      $('#accTitle').innerHTML = `${escapeHtml(name)}님의 <span class="accent">마이페이지</span>`;
      say('내 정보를 저장했습니다.', 'ok');
    } catch (_) { say('저장하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'err'); }
    finally { setBusy(form, false); }
  });

  /* 비밀번호 변경 · 재설정 */
  async function changePassword(form, a, b) {
    const p1 = $(a).value; const p2 = $(b).value;
    if (!PASSWORD_RULE.test(p1)) { say('비밀번호는 영문과 숫자를 섞어 8자 이상으로 정해 주세요.', 'err'); return false; }
    if (p1 !== p2) { say('비밀번호 확인이 일치하지 않습니다.', 'err'); return false; }
    const current = $('#cpCurrent') ? $('#cpCurrent').value : '';
    if (CF && form.id === 'passForm' && !current) { say('지금 쓰는 비밀번호를 입력해 주세요.', 'err'); return false; }
    setBusy(form, true, '저장 중…');
    try { await Auth.updatePassword(p1, current); form.reset(); say('새 비밀번호를 저장했습니다. 다음 로그인부터 새 비밀번호를 사용해 주세요.', 'ok'); return true; }
    catch (err) { say(escapeHtml(authMessage(err)), 'err'); return false; }
    finally { setBusy(form, false); }
  }
  $('#passForm').addEventListener('submit', (e) => { e.preventDefault(); changePassword(e.currentTarget, '#cpPass', '#cpPass2'); });
  $('#resetPassForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await changePassword(e.currentTarget, '#npPass', '#npPass2')) $('#accReset').hidden = true;
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await Auth.signOut();
    location.href = '/';
  });

  $('#deleteBtn').addEventListener('click', async () => {
    const typed = prompt('탈퇴하면 되돌릴 수 없습니다. 계속하려면 "탈퇴"라고 입력해 주세요.');
    if (typed === null) return;
    if (typed.trim() !== '탈퇴') { alert('"탈퇴"를 정확히 입력해 주세요.'); return; }
    let pw = '';
    if (CF) {
      pw = prompt('본인 확인을 위해 비밀번호를 입력해 주세요.');
      if (pw === null) return;
    }
    try {
      await Auth.deleteAccount(pw);
      alert('탈퇴 처리되었습니다. 그동안 함께해 주셔서 감사합니다.');
      location.href = '/';
    } catch (err) { say(err && err.friendly ? escapeHtml(err.friendly) : '탈퇴를 처리하지 못했습니다. 문의하기로 요청해 주시면 바로 처리해 드리겠습니다.', 'err'); }
  });

  paint();
})();

/* ---------- 패밀리 사이트 — 용도별 찾기 (/network) ---------- */
(function networkFinder() {
  const wrap = document.getElementById('netFinder');
  if (!wrap) return;
  const chips = Array.from(wrap.querySelectorAll('.f-chip'));
  const cards = Array.from(document.querySelectorAll('.net-card, .net-item'));
  const result = document.getElementById('netResult');
  function apply(use, scroll) {
    let n = 0;
    cards.forEach((c) => {
      const on = !use || (c.dataset.uses || '').split(' ').includes(use);
      c.classList.toggle('is-dim', !on);
      c.classList.toggle('is-match', Boolean(use) && on);
      if (on) n += 1;
    });
    chips.forEach((b) => {
      const on = (b.dataset.use || '') === use;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // 그룹 안에 맞는 카드가 하나도 없으면 그룹째 접기
    document.querySelectorAll('section[id^="group-"]').forEach((sec) => {
      const any = Array.from(sec.querySelectorAll('.net-card, .net-item')).some((c) => !c.classList.contains('is-dim'));
      sec.classList.toggle('is-empty', Boolean(use) && !any);
    });
    if (result) {
      const label = use ? (chips.find((b) => b.dataset.use === use) || {}).textContent : '';
      result.textContent = use ? `${label} — 맞는 곳 ${n}개` : '';
    }
    if (use && scroll) {
      const first = cards.find((c) => c.classList.contains('is-match'));
      if (first) first.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
    }
  }
  chips.forEach((b) => b.addEventListener('click', () => {
    const use = b.dataset.use || '';
    apply(use, true);
    try {
      const url = new URL(location.href);
      if (use) url.searchParams.set('use', use); else url.searchParams.delete('use');
      history.replaceState(null, '', url);
    } catch (_) { /* ignore */ }
  }));
  let start = '';
  try { start = new URL(location.href).searchParams.get('use') || ''; } catch (_) { start = ''; }
  if (start && !chips.some((b) => b.dataset.use === start)) start = '';
  apply(start, false);
})();

/* ---------------------------------------------------------
   주소 끝의 #faq-n · 질문 링크로 오면 그 질문을 펼친다 (글 위쪽 '이 글이 답하는 질문', 주제 가이드)
   --------------------------------------------------------- */
(function openFaqFromHash() {
  const open = () => {
    if (!location.hash) return;
    let el = null;
    try { el = document.querySelector(location.hash); } catch (_) { return; }
    if (el && el.tagName === 'DETAILS') el.open = true;
  };
  window.addEventListener('hashchange', open);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#faq-"]');
    if (a) setTimeout(open, 0);
  });
  open();
})();
