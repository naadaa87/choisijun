/* GET /api/sso/key — 통합 관리자 로그인의 확인용 공개 키 */
import { db, notReady } from '../../_lib/core.js';
import { ssoPublicKey } from '../../_lib/sso.js';

export async function onRequestGet({ env }) {
  const DB = await db(env).catch(() => null);
  return DB ? ssoPublicKey(DB, env) : notReady();
}
