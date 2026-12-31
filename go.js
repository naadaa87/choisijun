/* 본부 '관리자' 버튼이 여는 화면 — 로그인돼 있으면 해당 사이트 관리자로 바로 넘어갑니다 */
(() => {
  const $ = (id) => document.getElementById(id);
  const to = new URLSearchParams(location.search).get('to') || '';
  const say = (title, msg) => { $('title').textContent = title; $('msg').textContent = msg; };
  const post = async (path, body) => {
    const r = await fetch('/api/admin/' + path, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    return { status: r.status, ...d };
  };

  async function open() {
    if (to === 'choisijun') {
      const s = await (await fetch('/api/admin/session', { credentials: 'same-origin' })).json();
      if (s.authed) return location.replace('/admin' + (/^#[a-z-]{1,20}$/.test(location.hash) ? location.hash : ''));
      return askLogin();
    }
    const d = await post('sso', { to });
    if (d.status === 401) return askLogin();
    if (!d.ok) return say('열지 못했습니다', d.error || '잠시 뒤에 다시 눌러 주세요.');
    say(d.name + ' 관리자 여는 중', '잠시만 기다려 주세요.');
    const f = document.createElement('form');
    f.method = 'POST'; f.action = d.url;
    const i = document.createElement('input');
    i.type = 'hidden'; i.name = 'ticket'; i.value = d.ticket;
    f.append(i); document.body.append(f); f.submit();
  }
  function askLogin() {
    say('한 번만 로그인해 주세요', '로그인하면 12시간 동안 다른 관리자도 바로 열립니다.');
    $('login').hidden = false;
    $('pw').focus();
  }
  const lost = () => say('연결하지 못했습니다', '인터넷 연결을 확인한 뒤 새로고침해 주세요.');

  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true; $('err').hidden = true;
    try {
      const d = await post('login', { password: $('pw').value });
      if (!d.ok) { $('err').textContent = d.error || '로그인하지 못했습니다.'; $('err').hidden = false; return; }
      $('pw').value = ''; $('login').hidden = true;
      await open();
    } catch (_) { lost(); } finally { btn.disabled = false; }
  });
  // 뒤로 가기로 돌아왔을 때 다시 넘어가지 않고 안내만
  addEventListener('pageshow', (e) => { if (e.persisted) say('관리자 열기', '본부에서 버튼을 다시 눌러 주세요.'); });
  open().catch(lost);
})();
