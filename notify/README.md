# choisijun-notify — 새 문의 메일 알림 · 일일 리포트

주력 사이트에 새 문의가 들어오면 **naadaa87@gmail.com** 으로 한 건마다 메일 한 통을 보냅니다.

- 확인 주기: 매시 정각 (Cloudflare 크론). 한 번 설정하면 Cloudflare 가 알아서 돌립니다.
- 읽는 곳: 관리자 '전체 문의'와 같은 곳 (각 사이트 D1 · 프빗·한탕 KV · 최시준 대신 접수). `../functions/_lib/leads.js` 를 그대로 씁니다.
- 보내는 방법: Cloudflare Email Routing (`send_email` 바인딩). 보내는 주소 alert@choisijun.com, 받는 주소는 Email Routing 의 '확인된 주소'여야 합니다.
- 고객이 이메일을 남긴 문의는 메일에 바로 '답장'하면 고객에게 갑니다.
- 이미 보낸 문의는 choisijun-db `lead_notified` 표에 남겨 두 번 보내지 않습니다. 처음 실행할 때는 그동안 쌓인 문의를 메일 없이 '보낸 것'으로만 표시합니다.
- 한 번에 15통을 넘으면 나머지는 한 통으로 묶습니다. 7일보다 오래된 문의는 새로 알리지 않습니다.

## 일일 리포트 (매일 아침 8시)

같은 받는 주소로 전날을 정리한 메일을 한 통 보냅니다. 코드는 `src/digest.js`, 메일 원문 만들기는 `src/mime.js`.

| 들어가는 것 | 어디서 읽나 |
|---|---|
| 01 사이트별 KPI — 방문자·페이지뷰·클릭(예약·연락·신청)·문의, 전일·7일 평균, 주요 유입, 이번 달 누적과 지난달 같은 기간 | `xpv`·`xev`(k1.js 방문 수집), `pv`·`ev`(choisijun.com 자체), 각 사이트 문의 저장소 |
| 02 어제 들어온 문의 — 문의마다 사이트·이름·연락처·내용·상태, 회신 전 문의 수와 오래 기다린 순서 | 관리자 '전체 문의'와 같은 곳 + `lead_marks`(회신 표시) |
| 03 특이사항 — 첫 화면 접속 안 됨, 방문 0명·급증·급감, 3일 넘은 회신 전 문의, 문의 저장소 읽기 실패, 기한 지난 할 일, 인사이트 글 미발행, '점검 필요' 사이트 | `sites` 접속 점검 결과, 방문 통계, `site_tasks`, choisijun.com RSS |
| 04 진행·변동 — 어제 GitHub 커밋(저장소별), 새 저장소, 할 일 완료·추가·상태 변경, 운영 현황·단계 변화, 발행 글, 검색 점검 | GitHub 공개 API·커밋 피드, `site_tasks`, `sites`(전날과 비교), `site_seo` |

대상은 관리자 '전체 사이트'(D1 `sites`)에 있는 홈페이지·플랫폼 전체입니다. 기본 목록은 `functions/_lib/sites-seed.js` 이고, 새 저장소가 생기면 여기에 한 줄 더하면 다음 리포트부터 들어갑니다(리포트가 돌 때 빠진 사이트를 D1에 넣음). 단계가 내부용·보관·미배포인 곳은 방문 집계에서 빼고 접속 점검·GitHub 변경만 봅니다. 도메인을 새로 연결했으면 `SEED_FIXES` 에도 한 줄 더해야 방문 수집이 새 주소를 알아봅니다.

무료 요금제 한도(호출 한 번에 CPU 10ms·외부 요청 50개) 안에서 돌도록 밤사이 매시 정각에 나눠 모읍니다 (DIGEST_HOUR 8시 기준).

- 00~04시 GitHub: 관리 목록의 저장소마다 커밋 피드(`github.com/<저장소>/commits.atom`)를 읽어 어제 변경을 `admin_flags` 의 `digest_gh` 에 쌓습니다. 다섯 번에 나눠 읽습니다.
- 05~07시 접속 점검: 사이트 첫 화면을 한 번씩 열어 '운영 현황'의 접속 상태(`sites.chk_*`)를 새로 고칩니다. 세 번에 나눠 엽니다.
- 07시 준비: 이번 달 문의 수를 세어 `digest_prep` 에 둡니다.
- 08시 보내기: 나머지를 읽어 메일을 만들고 보냅니다. 실패하면 9시·10시에 한 번씩 다시 보냅니다. 같은 날 두 번 가지 않습니다.

손으로 돌려 보기 (POST, 하루 횟수 제한 있음 — 정기 발송에는 영향 없음)

- `/digest/github?part=0~4` GitHub · `/digest/health?part=0~2` 접속 점검 · `/digest/prep` 준비 · `/digest/test` 지금 기준 '어제' 리포트를 한 통 보내기

GitHub 는 로그인 없이 공개 저장소의 커밋 피드만 읽습니다(GitHub API 는 로그인 없이 쓰면 Cloudflare 쪽에서 한도에 자주 걸려 쓰지 않음). 비공개 저장소까지 넣으려면 Cloudflare → Workers → choisijun-notify → Settings → Variables and secrets 에 `GITHUB_TOKEN`(Secret, 저장소 읽기 권한) 을 넣으면 API 로 읽습니다.

## 바꾸고 싶을 때

| 바꿀 것 | 고칠 곳 |
|---|---|
| 받는 주소 | `wrangler.toml` 의 `NOTIFY_TO` 와 `[[send_email]] destination_address` (새 주소는 Cloudflare → Email Routing → Destination addresses 에서 먼저 확인) |
| 리포트 시각 | `wrangler.toml` 의 `DIGEST_HOUR` (한국 시각, 8~23 권장). GitHub·접속 점검·준비는 그 8~1시간 전에 자동으로 맞춰집니다 |
| 확인 주기 | `wrangler.toml` 의 `crons`. 일일 리포트가 정시에 맞춰 돌기 때문에 `"0 * * * *"`(매시 정각)은 그대로 두는 것이 좋습니다 |
| 연결 사이트 | 홈페이지 `../wrangler.toml` 과 이 폴더 `wrangler.toml` 의 `[[d1_databases]]` 를 같이 고치고, `leads.js` 의 LEAD_SOURCES 에 추가 |

## 상태 보기

Worker 주소(`https://choisijun-notify.<계정>.workers.dev/`)를 열면 마지막 확인 결과(확인한 문의 수·보낸 메일 수)와 일일 리포트·준비·접속 점검의 마지막 실행 결과(숫자만)가 보입니다. 문의 내용은 나오지 않습니다.
관리자 '전체 문의' 위쪽 안내 줄에도 마지막 확인 시각과 보낸 메일 수가 나옵니다.

## 본부 회신 동기화 (sync@choisijun.com)

본부(claude.ai 종합 관리 화면)에서 문의에 회신을 마치면, 관리자 '전체 문의'에도 '회신함'으로 보이게 하는 연결입니다. 코드는 `src/sync.js`.

- 본부는 외부 주소로 직접 요청을 보낼 수 없어서, Gmail 로 `sync@choisijun.com` 에 짧은 메일을 한 통 보냅니다.
- Email Routing 이 그 메일을 이 Worker 의 `email()` 로 넘기면, 줄마다 읽어 choisijun-db `lead_marks` 에 남깁니다. 관리자 화면과 일일 리포트는 이미 이 표를 읽습니다.
- 각 사이트 DB 는 여전히 읽기만 합니다.
- `SYNC_FROM` 에 적힌 주소에서 온 메일만 받고, 상태 표시(확인함·회신함·처리 완료·보류·스팸)만 바꿀 수 있습니다. 이미 '처리 완료'인 문의를 '회신함'으로 되돌리지는 않습니다.

메일 본문 형식 (한 줄에 문의 하나)

```
BONBU-SYNC v1
메가스팟 | MS-2612-VUTS | 2026-12-02 18:00 | replied | 문자 회신 12/12
공백 | 6 | 2026-12-02 15:00 | replied | 메일 회신(spaceblank0100) 12/12
```

칸 순서: 프로젝트 · 접수번호 · 본부가 받은 시각(한국) · 상태 · 메모. 접수번호가 '6'처럼 짧으면 `lead_notified` 에서 접수 시각이 가장 가까운 문의(3일 안)를 고릅니다.

처음 한 번만 할 일

1. 이 Worker 배포 (`npx wrangler deploy`, 이 폴더에서)
2. Cloudflare → choisijun.com → Email → Email Routing → Routing rules → Create address: `sync` → 동작 'Send to a Worker' → `choisijun-notify`
3. Worker 주소를 열어 `bonbuSync` 에 마지막 처리 결과(줄 수·반영·못 찾음)가 나오는지 확인

## 처리 현황 알림 (본부 문의함 진행 상황)

문의는 각 홈페이지 관리자나 메일에서 직접 확인·회신합니다. 그 결과를 본부 문의함이 알 수 있게, 매시간 새 문의 알림과 함께 이미 알린 문의의 상태를 지난번과 비교합니다. 코드는 `src/status.js`.

- 비교하는 값: 각 사이트 DB 의 `status`(읽기만 함) + 관리자 '전체 문의'의 표시(`lead_marks`). 마지막 값은 `lead_notified.st` 에 둡니다(처음 돌 때 칸을 만듭니다).
- 분류(아직·확인함·회신함·처리 완료·보류·취소)가 바뀐 문의가 있으면 `[처리 현황] 문의 n건 상태가 바뀌었습니다` 메일을 한 통 보냅니다. 바뀐 게 없으면 메일은 가지 않습니다. 한 통에 60건까지, 나머지는 다음 시간에 이어집니다.
- 처음 배포한 뒤 첫 실행은 지금 상태를 적어 두기만 하고 메일을 보내지 않습니다.
- 메일 끝의 `STATUS v1` 아래 줄(사이트 | 접수번호 | 접수 시각 | 분류 | 사이트 상태 | 관리자 표시)을 본부 정기 작업이 읽습니다. 고객에게는 아무것도 가지 않습니다.
