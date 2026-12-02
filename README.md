# 뉴스 팩토리 (news-factory)

이 프로젝트는 광주광역시와 전라남도 지역의 소식을 자동으로 모아서 읽기 좋은 기사로 만들어주는 똑똑한 로봇 기자 시스템입니다.

## 이 프로젝트가 하는 일

우리 동네의 새로운 소식은 보통 시청이나 군청 홈페이지의 보도자료 게시판에 올라옵니다. 하지만 27개나 되는 지자체 홈페이지를 매일 하나씩 방문해서 확인하는 일은 매우 번거롭습니다.

뉴스 팩토리는 마치 성실한 기자처럼 정해진 시간마다 이 사이트들을 대신 방문합니다. 홈페이지에 올라온 복잡한 공문서 형태의 보도자료를 읽고, 인공지능(AI)을 사용해서 사람들이 읽기 편한 뉴스 기사로 다시 작성합니다. 이렇게 만들어진 기사들은 다른 서비스에서도 사용할 수 있도록 깔끔하게 정리되어 제공됩니다.

## 어떻게 동작하나요?

뉴스 팩토리는 다음과 같은 단계를 거쳐 일을 합니다.

1. 자동 시작: 정해진 시간(아침, 점심, 저녁)이 되면 컴퓨터가 자동으로 수집 로봇을 깨웁니다.
2. 정보 수집: 사이트마다 작업이 큐(Cloudflare Queues)에 쌓이고, 로봇이 광주와 전남의 27개 관공서 홈페이지를 방문해서 새로운 글이 있는지 확인하고 내용을 가져옵니다. 이 과정을 크롤링이라고 부릅니다.
3. 저장: 가져온 원본 글들을 안전하게 데이터베이스 창고에 차곡차곡 쌓아둡니다.
4. 기사 작성: 수집한 보도자료 본문을 정리해 기사로 저장합니다(현재는 AI 재작성 없이 본문을 그대로 정리하는 방식).
5. 배달: 완성된 기사들은 필요한 사람들이 언제든지 가져갈 수 있도록 문을 열어둡니다. 이것을 API라고 합니다.

## 사용된 기술

컴퓨터를 잘 모르는 친구들도 이해할 수 있게 간단히 설명해 드릴게요.

* Next.js 16.1.6 (React 19): 웹사이트의 뼈대와 화면을 만드는 가장 현대적인 도구입니다.
* TypeScript: 프로그램 코드를 짤 때 실수를 줄여주는 똑똑한 언어입니다.
* Cloudflare(Workers, D1, R2, Queues, Images, Cron Triggers): 앱 실행, 데이터베이스, 이미지 저장, 사이트별 수집 작업 분배, 정기 실행을 모두 맡습니다. `@opennextjs/cloudflare`로 Next.js를 배포합니다.
* Tailwind CSS v4: 웹사이트의 색깔이나 모양을 예쁘게 꾸며주는 도구입니다.
* Cheerio: 홈페이지에 있는 글자들 중에서 필요한 내용만 쏙쏙 뽑아오는 분석 도구입니다.
* p-limit: 너무 많은 정보를 한꺼번에 요청해서 상대방 웹사이트가 힘들어하지 않게 조절해주는 장치입니다.
* bcryptjs: 비밀번호를 암호로 바꿔서 아무도 볼 수 없게 보호하는 보안 기술입니다.

## 수집 대상 사이트 (27개)

뉴스 팩토리는 다음 지역의 소식들을 모으고 있습니다.

### 광주 지역 (6개)
광주광역시, 동구, 서구, 남구, 북구, 광산구

### 전남 지역 (1개)
전라남도

### 전남 시, 군 지역 (20개)
목포시, 여수시, 순천시, 나주시, 광양시, 담양군, 곡성군, 구례군, 고흥군, 보성군, 화순군, 장흥군, 강진군, 해남군, 영암군, 완도군, 진도군, 신안군, 영광군, 무안군

## 프로젝트 구조

컴퓨터 안의 폴더들이 어떤 역할을 하는지 알려드릴게요.

* app/: 우리가 실제로 보는 웹사이트 화면들이 들어있는 폴더입니다.
* components/: 화면을 구성하는 작은 부품들이 모여 있습니다.
* lib/: 정보를 수집하거나 인공지능에게 일을 시키는 핵심 기능들이 들어 있습니다.
* scripts/: 자동으로 일을 처리할 때 사용하는 도구 모음입니다.
* public/: 이미지나 로고 같은 파일들이 보관되어 있습니다.

## 시작하기 (로컬 실행 방법)

Node.js 22 이상이 필요합니다.

```bash
npm install
cp .dev.vars.example .dev.vars          # 값을 채웁니다
npx wrangler d1 migrations apply news-factory --local
npm run preview                          # 빌드 후 로컬 workerd에서 실행 (D1·R2·Queue·Images 로컬 에뮬레이션)
```

주소: http://localhost:8787 (비밀번호 화면 → 관리자 화면 `/admin`)

검증: `npm run typecheck`, `npm run lint`, `npm test` (D1 호환 계층은 node:sqlite로 실제 스키마에 대해 시험합니다).
사이트 파서 점검: `npm run verify:sites`, `npm run verify:parsers`.

## Cloudflare 배포

구성: Worker 하나가 웹(Next.js)·Cron Trigger·Queue 소비자를 모두 맡습니다. (`wrangler.jsonc`, `cloudflare/worker.ts`)

| 바인딩 | 용도 |
| --- | --- |
| `DB` (D1 `news-factory`) | 보도자료·기사·클라이언트·수집 로그·수집 설정 (`migrations/`) |
| `MEDIA` (R2 `news-factory-media`) | 수집한 보도 이미지. `/media/<경로>` 로 서빙, API 응답에서는 절대 주소로 바뀝니다 |
| `IMAGES` | 이미지를 1920px 이내 WebP로 변환 (실패하면 원본 저장) |
| `CRAWL_QUEUE` (Queue `news-factory-crawl`) | 사이트당 메시지 1건 = 수집 작업 1건 |
| `NEXT_INC_CACHE_R2_BUCKET` | OpenNext 증분 캐시 |

수집 흐름: Cron Trigger가 **매시 정각** 실행 → 설정(`crawl_settings.schedule_hours`, KST, 기본 6·12·18시)에 맞는 시각이면 활성 사이트마다 큐에 작업을 넣음 → 소비자가 사이트 하나씩 수집·이미지 저장·기사 생성 후 `crawl_logs`에 기록.
수동 수집은 관리자 화면 `수집` 메뉴(사이트·기간 선택) 또는 `POST /api/admin/trigger-crawl`(siteIds, maxPages, limitPerSite, dateRange), 자동화는 `GET /api/cron/crawl` + `Authorization: Bearer $CRON_SECRET`.

**Workers Paid($5/월) 필요**: 수집·파싱이 요청당 CPU 10ms(무료 한도)를 넘고, 큐 소비자의 CPU 한도를 늘려 쓰기 때문입니다.

최초 1회:
```bash
npx wrangler d1 create news-factory            # 출력된 database_id를 wrangler.jsonc에 입력
npx wrangler r2 bucket create news-factory-media
npx wrangler r2 bucket create news-factory-opennext-cache
npx wrangler queues create news-factory-crawl
npx wrangler d1 migrations apply news-factory --remote
npm run deploy                                  # 첫 배포 후에 시크릿을 등록할 수 있습니다
for k in SITE_PASSWORD AUTH_SECRET CRON_SECRET; do npx wrangler secret put $k; done
```
`AUTH_SECRET`은 `openssl rand -hex 32` 같은 임의 문자열입니다. 배포는 이후 `npm run deploy` 입니다.

기존 Supabase 데이터 이전(1회):
```bash
export SUPABASE_URL=... SUPABASE_SERVICE_KEY=...
node scripts/migrate-from-supabase.mjs db    ./export     # data.sql 생성 (Supabase는 읽기만)
node scripts/migrate-from-supabase.mjs media ./export     # 이미지 내려받기
npx wrangler d1 execute news-factory --remote --file export/data.sql
node scripts/upload-media.mjs ./export --remote           # R2 업로드
```

알려진 제약: Workers는 인증서가 잘못된 사이트에 접속할 수 없습니다(예전 `ALLOW_INSECURE_TLS` 없음). 해당 사이트는 `crawl_logs`에 실패로 남습니다.
