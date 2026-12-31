/* =========================================================
   통합 관리자 로그인 — 이 홈페이지 관리자로 로그인하면 다른 사이트 관리자도 바로 엽니다.
   · /go?to=<이름> → POST /api/admin/sso → 60초짜리 서명된 표 → 해당 사이트가 표를 확인하고 자기 로그인 쿠키를 줍니다.
   · 서명 키는 처음 쓸 때 만들어 admin_flags 에 암호화해 둡니다. ADMIN_PASSWORD 를 바꾸면 키도 새로 만들어집니다.
   · 표를 받을 주소는 아래 목록에 있는 곳뿐입니다. 비밀번호는 어디에도 보내지 않습니다.
   ========================================================= */
import { json, fail, sha256, nowIso } from './core.js';

/** 이름: [화면에 보일 이름, 표를 받는 주소] */
export const SSO_SITES = {
  ssople: ['쏘플파티룸', 'https://ssople.com/api/admin/sso'],
  megaspot: ['메가스팟', 'https://megaspot.kr/api/admin/sso'],
  gongbaek: ['공백', 'https://vacancy.co.kr/api/auth/sso'],
  orbis: ['오르비스', 'https://orbis-estate.com/api/admin/sso'],
  mezzanine: ['메자닌', 'https://mezzanine.life/api/admin/sso'],
  coremood: ['코어무드', 'https://coremood.kr/api/admin/sso']
};
const TICKET_MS = 60_000;
const FLAG = 'sso_key';
const EC = { name: 'ECDSA', namedCurve: 'P-256' };

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function wrapKey(env) {
  const raw = unb64u(b64u(await crypto.subtle.digest('SHA-256', enc.encode(`sso-wrap|${env.ADMIN_PASSWORD}|${env.SESSION_SECRET || ''}`))));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function readKey(DB, env) {
  const row = await DB.prepare('SELECT v FROM admin_flags WHERE k = ?').bind(FLAG).first();
  if (!row) return { raw: null, key: null };
  try {
    const { iv, data, pub } = JSON.parse(row.v);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await wrapKey(env), unb64u(data));
    return { raw: row.v, key: { priv: JSON.parse(new TextDecoder().decode(plain)), pub } };
  } catch (_) { return { raw: row.v, key: null }; }   // 비밀번호가 바뀌어 풀리지 않음 → 새로 만듦
}

async function signingKey(DB, env) {
  const cur = await readKey(DB, env);
  if (cur.key) return cur.key;
  const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await wrapKey(env), enc.encode(JSON.stringify(priv)));
  const v = JSON.stringify({ iv: b64u(iv), data: b64u(data), pub: { kty, crv, x, y } });
  // 동시에 두 번 눌러도 키는 하나만 남게
  if (cur.raw === null) await DB.prepare('INSERT OR IGNORE INTO admin_flags (k, v, at) VALUES (?, ?, ?)').bind(FLAG, v, nowIso()).run();
  else await DB.prepare('UPDATE admin_flags SET v = ?, at = ? WHERE k = ? AND v = ?').bind(v, nowIso(), FLAG, cur.raw).run();
  const saved = await readKey(DB, env);
  if (!saved.key) throw new Error('sso_key');
  return saved.key;
}

/** GET /api/sso/key — 확인용 공개 키 (비밀 아님) */
export async function ssoPublicKey(DB, env) {
  if (!env.ADMIN_PASSWORD) return fail('준비되지 않았습니다.', 503);
  const { key } = await readKey(DB, env);
  return key ? json({ ok: true, key: key.pub }) : fail('아직 만들어진 키가 없습니다.', 404);
}

/** POST /api/admin/sso { to } — 로그인한 관리자에게만 (호출하는 쪽에서 확인) */
export async function ssoTicket(DB, env, to) {
  const site = Object.hasOwn(SSO_SITES, to) ? SSO_SITES[to] : null;
  if (!site) return fail('자동 로그인을 연결하지 않은 사이트입니다.', 404, { code: 'unknown_site' });
  const { priv } = await signingKey(DB, env);
  const key = await crypto.subtle.importKey('jwk', priv, EC, false, ['sign']);
  const body = b64u(enc.encode(JSON.stringify({ aud: to, exp: Date.now() + TICKET_MS, n: (await sha256(crypto.randomUUID())).slice(0, 16) })));
  const sig = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode('sso.' + body)));
  return json({ ok: true, name: site[0], url: site[1], ticket: `${body}.${sig}` });
}
