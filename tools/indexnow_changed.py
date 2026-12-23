#!/usr/bin/env python3
"""직전 커밋과 sitemap.xml 을 비교해, 새로 생기거나 수정일이 바뀐 주소만 빙(IndexNow)에 알린다.
사용: python3 tools/indexnow_changed.py [비교할 커밋]   (GitHub Actions 가 push 때마다 실행)
키는 비밀번호가 아니라 사이트 루트에 공개된 확인용 파일이다.
"""
import json, re, subprocess, sys, time, urllib.error, urllib.request

HOST = 'choisijun.com'
KEY = '4e802235f2e5fd1078c45fb381ede353'
ENDPOINTS = ['https://www.bing.com/indexnow', 'https://api.indexnow.org/indexnow']


def urls(xml):
    return dict(re.findall(r'<loc>([^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>', xml))


def main():
    base = sys.argv[1] if len(sys.argv) > 1 and set(sys.argv[1]) != {'0'} else 'HEAD^'
    now = urls(open('sitemap.xml', encoding='utf-8').read())
    try:
        old = urls(subprocess.run(['git', 'show', f'{base}:sitemap.xml'], capture_output=True, text=True, check=True).stdout)
    except subprocess.CalledProcessError:
        old = {}
    changed = [u for u, d in now.items() if old.get(u) != d]
    if not changed:
        print('바뀐 주소 없음')
        return
    print(f'{len(changed)}개 알림:', *changed, sep='\n  ')
    body = json.dumps({'host': HOST, 'key': KEY, 'keyLocation': f'https://{HOST}/{KEY}.txt', 'urlList': changed}).encode()
    for ep in ENDPOINTS:
        for wait in (0, 60, 180):
            time.sleep(wait)
            req = urllib.request.Request(ep, data=body, headers={'Content-Type': 'application/json; charset=utf-8'})
            try:
                code = urllib.request.urlopen(req, timeout=30).status
            except urllib.error.HTTPError as e:
                code = e.code
            except OSError as e:
                code = str(e)
            print(ep, code)
            if code in (200, 202):
                return
            if code != 429:
                break
    print('::warning::빙이 이번 알림을 받지 않았습니다. 다음 글을 올릴 때 다시 보냅니다.')


if __name__ == '__main__':
    main()
