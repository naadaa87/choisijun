/* =========================================================
   처리 현황 알림 — 각 사이트 관리자에서 문의 상태가 바뀌면 본부가 알 수 있게 메일로 알린다
   - 최시준 님은 문의를 각 홈페이지 관리자(또는 메일)에서 직접 확인·회신한다
   - 매시간 새 문의 알림과 같이 돌면서, 이미 알린 문의의 '지금 상태'를 지난번과 비교한다
     지금 상태 = 사이트 DB 의 status 값 + choisijun.com 관리자 '전체 문의'의 표시(lead_marks)
   - 바뀐 문의가 있으면 한 통으로 묶어 NOTIFY_TO 로 보낸다. 본부(claude.ai)의 정기 작업이
     이 메일을 읽어 문의함의 진행 상황을 고친다. 고객에게는 아무것도 가지 않는다
   - 처음 보는 문의(지난 상태가 없는 것)는 메일 없이 지금 상태만 적어 둔다

   메일 본문의 기계용 부분 (한 줄에 문의 하나, 칸은 | 로 나눔)
     STATUS v1
     사이트 이름 | 접수번호 | 접수 시각(YYYY-MM-DD HH:mm, 한국) | 분류 | 사이트 상태 | 관리자 표시
   분류: open(아직) · seen(확인함) · replied(회신함) · done(처리 완료) · hold(보류) · closed(취소·스팸)
   ========================================================= */
import { MARK_STATES } from '../../functions/_lib/leads.js';

const MAX_LINES = 60;

/** 사이트 상태 + 관리자 표시 → 분류 하나 */
export function classify(raw, markState) {
  if (markState === 'spam') return 'closed';
  if (markState && ['seen', 'replied', 'done', 'hold'].includes(markState)) return markState;
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'open';
  if (/cancel|reject|spam|취소|거절|반려|무효/.test(s)) return 'closed';
  if (/repl|answer|답변|회신/.test(s)) return 'replied';
  if (/done|closed|resolved|complete|finish|confirm|paid|won|contract|완료|확정|계약|종료|처리됨/.test(s)) return 'done';
  if (/hold|보류|wait.*customer/.test(s)) return 'hold';
  if (/repl|answer|contact|consult|quote|progress|답변|회신|연락|상담|견적|진행/.test(s)) return 'replied';
  if (/seen|read|check|확인/.test(s)) return 'seen';
  return 'open';
}

const kst = (ms) => {
  if (!ms) return '';
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const cell = (v) => String(v == null ? '' : v).replace(/[|\r\n]+/g, ' ').trim();
const KO = { open: '아직 처리 전', seen: '확인함', replied: '회신함', done: '처리 완료', hold: '보류', closed: '취소·스팸' };

/** lead_notified 에 st 칸이 없으면 만든다 (이미 있으면 조용히 넘어감) */
export async function ensureStatusColumn(DB) {
  await DB.prepare('ALTER TABLE lead_notified ADD COLUMN st TEXT').run().catch(() => null);
}

/** 항목마다 지금 상태 글자 (비교용) */
export function stateOf(it, marks) {
  const m = marks[it.key];
  const cls = classify(it.raw, m && m.state);
  return { cls, sig: `${cls}|${cell(it.raw)}|${m ? m.state : ''}`, mark: m };
}

export async function readMarks(DB) {
  const rows = ((await DB.prepare('SELECT k, state, replied_at FROM lead_marks').all().catch(() => null)) || {}).results || [];
  return Object.fromEntries(rows.map((r) => [r.k, r]));
}

/**
 * 이미 알린 문의의 상태를 지난번과 비교해 바뀐 것만 돌려준다.
 * prev: { key → 지난 sig 또는 null }
 */
export function diffStatus(items, prev, marks) {
  const changed = [];
  const updates = [];
  for (const it of items) {
    if (!(it.key in prev)) continue;                 // 아직 lead_notified 에 없는 문의는 새 문의 알림이 맡는다
    const now = stateOf(it, marks);
    const before = prev[it.key];
    if (before === now.sig) continue;
    updates.push([now.sig, it.key]);
    if (before == null) continue;                    // 처음 보는 상태는 기록만
    const was = String(before).split('|')[0];
    if (was === now.cls) continue;                   // 분류가 같으면(표기만 바뀜) 알리지 않음
    changed.push({ it, cls: now.cls, was, mark: now.mark });
  }
  return { changed, updates };
}

export function statusMail(env, changed) {
  const list = changed.slice().sort((a, b) => (a.it.siteName || '').localeCompare(b.it.siteName || '', 'ko') || (a.it.at || 0) - (b.it.at || 0)).slice(0, MAX_LINES);
  const subject = `[처리 현황] 문의 ${changed.length}건 상태가 바뀌었습니다`;
  const human = list.map((c, i) => `${i + 1}. [${c.it.siteName}] ${c.it.name || '이름 없음'} · ${c.it.kind || c.it.label} — ${KO[c.was] || c.was} → ${KO[c.cls] || c.cls}${c.it.status ? ` (사이트 표시: ${c.it.status})` : ''}`);
  const machine = list.map((c) => [c.it.siteName, c.it.ref, kst(c.it.at), c.cls, c.it.raw, c.mark ? (MARK_STATES[c.mark.state] || c.mark.state) : ''].map(cell).join(' | '));
  const text = [
    '각 홈페이지 관리자에서 상태가 바뀐 문의입니다. 본부 문의함이 이 메일을 읽어 진행 상황을 고칩니다.',
    '',
    ...human,
    changed.length > list.length ? `… 외 ${changed.length - list.length}건은 다음 알림에 이어집니다.` : '',
    '',
    `전체 문의에서 보기: ${env.ADMIN_URL}`,
    '',
    'STATUS v1',
    ...machine,
    '--',
    '본부가 읽는 상태 알림입니다. 고객에게는 가지 않습니다.'
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  return { subject, text, shown: list };
}
