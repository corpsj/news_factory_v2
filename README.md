# 뉴스 팩토리 (news-factory)

이 프로젝트는 광주광역시와 전라남도 지역의 소식을 자동으로 모아서 읽기 좋은 기사로 만들어주는 똑똑한 로봇 기자 시스템입니다.

## 이 프로젝트가 하는 일

우리 동네의 새로운 소식은 보통 시청이나 군청 홈페이지의 보도자료 게시판에 올라옵니다. 하지만 27개나 되는 지자체 홈페이지를 매일 하나씩 방문해서 확인하는 일은 매우 번거롭습니다.

뉴스 팩토리는 마치 성실한 기자처럼 정해진 시간마다 이 사이트들을 대신 방문합니다. 홈페이지에 올라온 복잡한 공문서 형태의 보도자료를 읽고, 인공지능(AI)을 사용해서 사람들이 읽기 편한 뉴스 기사로 다시 작성합니다. 이렇게 만들어진 기사들은 다른 서비스에서도 사용할 수 있도록 깔끔하게 정리되어 제공됩니다.

## 어떻게 동작하나요?

뉴스 팩토리는 다음과 같은 단계를 거쳐 일을 합니다.

1. 자동 시작: 정해진 시간(아침, 점심, 저녁)이 되면 GitHub Actions가 수집 로봇을 깨웁니다.
2. 정보 수집: 로봇이 광주와 전남의 27개 관공서 홈페이지를 방문해서 새로운 글이 있는지 확인하고 내용을 가져옵니다. 이 과정을 크롤링이라고 부릅니다.
3. 저장: 가져온 원본 글들을 안전하게 데이터베이스 창고에 차곡차곡 쌓아둡니다.
4. 기사 작성: 수집한 보도자료 본문을 정리해 기사로 저장합니다(현재는 AI 재작성 없이 본문을 그대로 정리하는 방식).
5. 배달: 완성된 기사들은 필요한 사람들이 언제든지 가져갈 수 있도록 문을 열어둡니다. 이것을 API라고 합니다.

## 사용된 기술

컴퓨터를 잘 모르는 친구들도 이해할 수 있게 간단히 설명해 드릴게요.

* Next.js 16.1.6 (React 19): 웹사이트의 뼈대와 화면을 만드는 가장 현대적인 도구입니다.
* TypeScript: 프로그램 코드를 짤 때 실수를 줄여주는 똑똑한 언어입니다.
* Cloudflare(Workers, D1, R2): 앱 실행, 데이터베이스, 이미지 저장을 맡습니다(무료 플랜). `@opennextjs/cloudflare`로 Next.js를 배포합니다.
* GitHub Actions: 하루 세 번 수집 파이프라인(`scripts/run-pipeline.ts`)을 실행합니다. 저장은 배포된 앱의 인증된 API를 거쳐 D1·R2에 들어갑니다.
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
npm run preview                          # 빌드 후 로컬 workerd에서 실행 (D1·R2 로컬 에뮬레이션)
```

주소: http://localhost:8787 (비밀번호 화면 → 관리자 화면 `/admin`)

로컬 앱에 수집을 돌려 보려면(다른 터미널):
```bash
NF_URL=http://localhost:8787 CRON_SECRET=<.dev.vars의 값> ALLOW_INSECURE_TLS=1 npx tsx scripts/run-pipeline.ts --sites damyang --max-pages 1 --limit 3
```

검증: `npm run typecheck`, `npm run lint`, `npm test` (D1 호환 계층은 node:sqlite로 실제 스키마에 대해 시험합니다).
사이트 파서 점검: `npm run verify:sites`, `npm run verify:parsers`.

## 구조와 배포 (Cloudflare 무료 플랜)

| 구성 | 역할 |
| --- | --- |
| Worker (`wrangler.jsonc`) | 관리자 화면, `/api/v1/*`(클라이언트용 API), `/media/*`(이미지), `/api/admin/*` |
| `DB` (D1 `news-factory`) | 보도자료·기사·클라이언트·수집 로그·수집 설정 (`migrations/`) |
| `MEDIA` (R2 `news-factory-media`) | 수집한 보도 이미지. `/media/<경로>` 로 서빙, API 응답에서는 절대 주소로 바뀝니다 |
| `NEXT_INC_CACHE_R2_BUCKET` | OpenNext 증분 캐시 |
| GitHub Actions `cron-pipeline.yml` | 매일 KST 06·12·18시(UTC 21·3·9시) 수집 + 수동 실행(사이트·페이지·기간 입력). `scripts/run-pipeline.ts`가 크롤링·이미지 변환(sharp)을 하고, 결과를 앱의 `/api/admin/db`·`/api/admin/media/*`(Bearer `CRON_SECRET`)로 저장 |
| GitHub Actions `keepalive.yml` | 저장소가 60일 동안 조용해도 예약 실행이 꺼지지 않게 유지 |

웹앱과 수집기는 같은 질의 계층(`src/lib/db`)을 쓰므로 Actions에는 Cloudflare API 토큰이 필요 없고, 시크릿은 `NF_URL`·`CRON_SECRET` 두 개뿐입니다.
관리자 화면의 `수집` 버튼은 GitHub 워크플로를 실행시킵니다(Worker 시크릿 `GITHUB_TOKEN`, 선택 `GITHUB_REPO`).

최초 1회:
```bash
npx wrangler d1 create news-factory            # 출력된 database_id를 wrangler.jsonc에 입력
npx wrangler r2 bucket create news-factory-media
npx wrangler r2 bucket create news-factory-opennext-cache
npx wrangler d1 migrations apply news-factory --remote
npm run deploy
for k in SITE_PASSWORD AUTH_SECRET CRON_SECRET PUBLIC_BASE_URL; do npx wrangler secret put $k; done   # AUTH_SECRET·CRON_SECRET은 openssl rand -hex 32
```
GitHub 저장소 시크릿(같은 `CRON_SECRET` 값을 씁니다):
```bash
gh secret set NF_URL --repo kjtimes7037-dev/news_factory_v2 --body "https://news-factory.<계정>.workers.dev"
gh secret set CRON_SECRET --repo kjtimes7037-dev/news_factory_v2
npx wrangler secret put GITHUB_TOKEN   # (선택) Actions: Read and write 권한의 fine-grained 토큰, 관리자 화면 수집 버튼용
```

기존 Supabase 데이터 이전(1회):
```bash
export SUPABASE_URL=... SUPABASE_SERVICE_KEY=...
node scripts/migrate-from-supabase.mjs db    ./export     # data.sql 생성 (Supabase는 읽기만)
node scripts/migrate-from-supabase.mjs media ./export     # 이미지 내려받기
node scripts/upload-media.mjs ./export --remote           # R2 업로드
npm run import:d1                                         # D1 가져오기: 하루 쓰기 한도(10만 행) 때문에 며칠에 걸쳐 이어서 실행
```
`import:d1`은 최신 글부터 넣고 진행 상태를 `export/import-state.json`에 저장합니다. 하루 예산(기본 90,000행)이 차거나 D1 한도 오류가 나면 안전하게 멈추고 남은 예상 행 수·일수를 출력하니, 다음 날 같은 명령을 다시 실행하면 이어서 합니다(`--plan`은 쓰기 없이 예상만 출력). 수집 로그는 최근 7일치만 옮깁니다.
쓰기를 줄이려고 `migrations/0003`에서 쓰이지 않는 보조 인덱스 4개를 뺐습니다. 인덱스를 나중에 만드는 방식은 행당 1쓰기라 총량이 같아서(원격 측정) 쓰지 않습니다.

알려진 제약
* API 키: 새로 발급하는 키는 SHA-256 해시로 저장합니다. Supabase 시절의 bcrypt 키는 무료 플랜의 CPU 한도(10ms) 안에 검증할 수 없으므로 관리자 화면에서 키를 다시 발급해야 합니다(Workers Paid로 올리면 그대로 동작).
* 수집은 Actions(Node)에서 돌기 때문에 인증서가 잘못된 사이트도 `ALLOW_INSECURE_TLS=1`로 접속합니다. 남구청(`nam-gu`)은 사이트 자체가 404를 돌려주는 상태입니다.
