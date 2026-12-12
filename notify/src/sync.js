/* =========================================================
   본부 회신 동기화 — 본부(claude.ai)에서 회신을 마친 문의를 관리자 '전체 문의'에 표시
   - 본부는 외부 주소로 직접 요청할 수 없어서, Gmail 로 SYNC_TO(sync@choisijun.com) 에 메일 한 통을 보낸다
   - Cloudflare Email Routing 이 그 주소를 이 Worker 의 email() 로 넘기면, 줄마다 읽어 choisijun-db 의 lead_marks 에 남긴다
   - 관리자 '전체 문의'와 일일 리포트는 이미 lead_marks 를 읽으므로 바로 '회신함'으로 보인다
   - 각 사이트 DB 는 여전히 읽기만 한다 (상태 이름이 사이트마다 달라서)

   메일 본문 (한 줄에 문의 하나, 칸은 | 로 나눔)
     BONBU-SYNC v1
     프로젝트 | 접수번호 | 받은 시각(YYYY-MM-DD HH:mm, 한국) | 상태 | 메모
   상태: replied(회신함) · done(처리 완료) · hold(보류) · spam(스팸·무관) · seen(확인함)
   - 접수번호만으로는 사이트를 알 수 없을 때가 있어(공백 '6' 같은 번호), lead_notified 에서
     같은 접수번호이면서 접수 시각이 받은 시각과 가장 가까운 문의를 고른다 (3일 안)

   보내는 사람 확인
   - SYNC_FROM(쉼표로 나눈 주소)에 있는 주소만 받는다. 점(.)은 Gmail 처럼 무시
   - Authentication-Results 머리글이 있으면 dkim=pass 또는 spf=pass 여야 한다
   - 상태 표시만 바꿀 수 있고, 문의 내용·연락처는 이 경로로 나가지 않는다
   ========================================================= */
const STATES = { seen: 1, hold: 2, replied: 3, done: 4, spam: 4 };
const KO = { '확인함': 'seen', '보류': 'hold', '회신함': 'replied', '회신 완료': 'replied', '상담·견적': 'replied', '처리 완료': 'done', '계약': 'done', '매출 완료': 'done', '종료': 'done', '스팸': 'spam' };
const DAY = 86400 * 1000;

const normMail = (s) => {
  const m = String(s || '').toLowerCase().match(/[^\s<>"]+@[^\s<>"]+/);
  if (!m) return '';
  const [local, dom] = m[0].split('@');
  return (/^(gmail|googlemail)\.com$/.test(dom) ? local.replace(/\./g, '').replace(/\+.*$/, '') : local) + '@' + dom;
};

/** 한국 시각 글자 → 밀리초 */
const kstMs = (s) => {
  const m = String(s || '').match(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return 0;
  const t = Date.parse(`${m[1]}T${(m[2] || '0').padStart(2, '0')}:${m[3] || '00'}:00+09:00`);
  return Number.isNaN(t) ? 0 : t;
};

/** MIME 원문에서 text/plain 본문만 대충 꺼낸다 (본부가 보내는 메일은 짧은 글자뿐) */
function plainText(raw) {
  const s = String(raw || '');
  const parts = s.split(/\r?\n--[^\r\n]+\r?\n/);
  for (const p of parts) {
    const head = p.split(/\r?\n\r?\n/)[0];
    if (!/content-type:\s*text\/plain/i.test(head) && parts.length > 1) continue;
    let body = p.slice(head.length).replace(/^\r?\n\r?\n/, '');
    if (/content-transfer-encoding:\s*base64/i.test(head)) {
      try { body = new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\s+/g, '')), (c) => c.charCodeAt(0))); } catch (_) { /* 그대로 */ }
    } else if (/content-transfer-encoding:\s*quoted-printable/i.test(head)) {
      const bytes = [];
      const qp = body.replace(/=\r?\n/g, '');
      for (let i = 0; i < qp.length; i++) {
        if (qp[i] === '=' && /^[0-9A-F]{2}$/i.test(qp.slice(i + 1, i + 3))) { bytes.push(parseInt(qp.slice(i + 1, i + 3), 16)); i += 2; }
        else bytes.push(...new TextEncoder().encode(qp[i]));
      }
      body = new TextDecoder().decode(new Uint8Array(bytes));
    }
    if (/BONBU-SYNC/.test(body)) return body;
  }
  return /BONBU-SYNC/.test(s) ? s : '';
}

export function parseSync(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const start = lines.findIndex((l) => /^BONBU-SYNC\b/.test(l));
  if (start < 0) return [];
  const out = [];
  for (const l of lines.slice(start + 1)) {
    if (/^--/.test(l)) break;
    if (!l || l.startsWith('>')) continue;
    const c = l.split('|').map((x) => x.trim());
    if (c.length < 4) continue;
    const ref = c[1].replace(/\s*외\s*\d+건.*$/, '').trim();
    const state = STATES[c[3]] ? c[3] : KO[c[3]] || '';
    if (!ref || !state) continue;
    out.push({ project: c[0].slice(0, 60), ref: ref.slice(0, 80), at: kstMs(c[2]), state, memo: (c[4] || '').slice(0, 300) });
    if (out.length >= 60) break;
  }
  return out;
}

/** 접수번호 + 시각으로 lead_marks 의 키(사이트|구분|접수번호)를 찾는다 */
async function findKey(DB, it, names) {
  const rows = (await DB.prepare("SELECT k, site, at FROM lead_notified WHERE k LIKE ? ESCAPE '\\'")
    .bind('%|' + it.ref.replace(/[%_\\]/g, (m) => '\\' + m)).all()).results || [];
  const exact = rows.filter((r) => r.k.split('|').slice(2).join('|') === it.ref);
  if (!exact.length) return null;
  const p = it.project.replace(/\s+/g, '');
  const hint = (site) => { const n = String(names[site] || site).replace(/\s+/g, ''); return p && (n.includes(p) || p.includes(n.split(/[A-Za-z]/)[0] || n)); };
  const pick = (list) => {
    if (!list.length) return null;
    if (list.length === 1 && !it.at) return list[0];
    const best = list.map((r) => ({ r, d: it.at && r.at ? Math.abs(r.at - it.at) : (list.length === 1 ? 0 : Infinity) })).sort((a, b) => a.d - b.d)[0];
    return best.d <= 3 * DAY ? best.r : null;
  };
  /* 프로젝트 이름이 맞는 사이트부터 보고, 없으면 전체에서 */
  return pick(exact.filter((r) => hint(r.site))) || pick(exact);
}

export async function applySync(DB, items, via) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS lead_marks (k TEXT PRIMARY KEY, site TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'seen', memo TEXT NOT NULL DEFAULT '', replied_at INTEGER, updated_at INTEGER NOT NULL)`).run();
  const names = Object.fromEntries((((await DB.prepare('SELECT id, name FROM sites').all().catch(() => null)) || {}).results || []).map((r) => [r.id, r.name]));
  const now = Date.now();
  const res = { ok: 0, kept: 0, missing: [] };
  for (const it of items) {
    const hit = await findKey(DB, it, names);
    if (!hit) { res.missing.push(`${it.project}:${it.ref}`); continue; }
    const prev = await DB.prepare('SELECT state, memo, replied_at FROM lead_marks WHERE k = ?').bind(hit.k).first();
    /* 이미 더 나간 상태(처리 완료 등)는 되돌리지 않는다 */
    if (prev && (STATES[prev.state] || 0) > STATES[it.state]) { res.kept++; continue; }
    const note = it.memo ? `본부: ${it.memo}` : '';
    const memo = prev && prev.memo ? (note && !prev.memo.includes(note) ? `${prev.memo}\n${note}` : prev.memo) : note;
    const repliedAt = (prev && prev.replied_at) || (it.state === 'replied' || it.state === 'done' ? now : null);
    await DB.prepare(`INSERT INTO lead_marks (k, site, state, memo, replied_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(k) DO UPDATE SET state = excluded.state, memo = excluded.memo, replied_at = excluded.replied_at, updated_at = excluded.updated_at`)
      .bind(hit.k, hit.site, it.state, memo.slice(0, 2000), repliedAt, now).run();
    res.ok++;
  }
  const report = { at: new Date(now).toISOString(), via, lines: items.length, ...res, missing: res.missing.slice(0, 20) };
  await DB.prepare("INSERT OR REPLACE INTO admin_flags (k, v, at) VALUES ('bonbu_sync_last', ?, ?)").bind(JSON.stringify(report), report.at).run();
  return report;
}

/** Email Routing 이 넘겨준 메일 한 통 처리 */
export async function handleSyncMail(message, env) {
  const allow = String(env.SYNC_FROM || '').split(',').map(normMail).filter(Boolean);
  const from = normMail(message.from);
  if (!allow.includes(from)) { message.setReject('Not allowed'); return { ok: false, why: 'from' }; }
  const auth = message.headers.get('authentication-results') || '';
  if (auth && !/dkim=pass|spf=pass/i.test(auth)) { message.setReject('Authentication failed'); return { ok: false, why: 'auth' }; }
  const raw = await new Response(message.raw).text();
  const items = parseSync(plainText(raw));
  if (!items.length) return { ok: false, why: 'empty' };
  return applySync(env.DB, items, from.replace(/^(.{3}).*(@.*)$/, '$1***$2'));
}

