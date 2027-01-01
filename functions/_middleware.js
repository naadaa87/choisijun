/* AI 에이전트가 Accept: text/markdown 으로 요청하면 같은 주소의 마크다운 판(/md/…md)을 돌려준다.
   브라우저와 검색 로봇은 이 헤더를 보내지 않으므로 평소 화면은 그대로다.
   마크다운 판이 없거나 무슨 문제가 생기면 언제나 원래 응답으로 넘긴다. */
const SKIP = /^\/(api|admin|go|md|assets|content|data|tools|setup|fragments|functions|notify)(\/|$)/;

export async function onRequest(context) {
  const { request, next, env } = context;
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const accept = request.headers.get('Accept') || '';
    if (!/\btext\/markdown\b/i.test(accept)) return next();

    const url = new URL(request.url);
    let path = url.pathname;
    if (SKIP.test(path)) return next();
    if (/\.[a-z0-9]{2,5}$/i.test(path) && !/\.html$/i.test(path)) return next();   // 이미지·스크립트 등
    path = path.replace(/\.html$/i, '').replace(/\/+$/, '');
    const name = path === '' ? '/index' : path;

    const res = await env.ASSETS.fetch(new URL('/md' + name + '.md', url.origin).toString());
    if (!res.ok) return next();
    const text = await res.text();
    if (!text || text.trimStart().startsWith('<')) return next();   // 404 화면 같은 HTML이 돌아온 경우

    return new Response(request.method === 'HEAD' ? null : text, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Vary': 'Accept',
        'Cache-Control': 'public, max-age=300',
        'X-Robots-Tag': 'noindex',
        'Link': '<' + url.origin + (path || '/') + '>; rel="canonical"',
        'X-Markdown-Tokens': String(Math.ceil(text.length / 2)),
      },
    });
  } catch (_) {
    return next();
  }
}
