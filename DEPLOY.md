# Classic POLARIS 배포 절차 (release 24)

작성: 2026-07-26

## 현재 상태

빌드는 통과했고 산출물도 검증했다. **배포만 남았고, 배포는 아직 못 한다.**

- `npm install` 완료, 자동검사 **51/51**, `npm run build` 성공
- 산출물 `dist/client/`에 `polaris.html`, `polaris-core.mjs`(release=24) 포함
- 산출물을 정적 서버로 띄워 로드 확인: 연쇄 규칙 ON, 규칙 화면에 연쇄 문구 있음, 콘솔 에러 0

## 막힌 이유

**배포 대상이 없다.** 그리고 **인증된 배포 CLI가 하나도 없다.**

| CLI | 상태 |
|---|---|
| wrangler | `npx`로 실행은 되지만 **인증 안 됨** (`wrangler login` 필요) |
| vercel / netlify / railway / gh / flyctl | 설치 안 됨 |

`.openai/hosting.json`은 `project_id: null`로 새로 만들었다. Codex의 프로젝트 ID
(`appgprj_6a61bd9b30d881918b58aa53e7213de7`)는 **일부러 넣지 않았다** — 그걸 넣고 배포하면
FIELD CIRCUIT의 공개 주소(`poleshift-arena.kongjin98968268.chatgpt.site`)를 덮어쓴다.

로그인은 브라우저 OAuth라 Jin이 직접 해야 한다. 나는 자격증명을 다루지 않는다.

---

## 실제 배포: Artifact (claude.ai 호스팅) — release 24 게시됨

외부 계정·로그인 없이 내부에서 처리할 수 있는 경로. 2026-07-26 게시.

**주소**: https://claude.ai/code/artifact/7cc81988-55f4-4abf-b7ad-bc2071118fd6

기본 비공개다. 공개하려면 그 페이지의 공유 메뉴에서 Jin이 직접 열어야 한다.

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npm run build:artifact -- --test
```

Artifact는 외부 호스트 요청을 CSP로 막고 파일 하나를 doctype/head/body 골격에
끼워 넣는다. 그래서 `scripts/build-artifact.mjs`가 두 가지를 바꾼다.

1. `polaris-core.mjs`를 같은 모듈 스코프에 인라인한다. core의 export 37개와
   `polaris.html` 최상위 선언 75개가 겹치지 않는 것을 매 빌드마다 검사하고,
   충돌하면 조용히 깨지는 대신 빌드를 실패시킨다.
2. 문서 골격 태그를 벗긴다. `body{...}` 스타일은 CSS 선택자로 그대로 살아 있다.

빌드가 함께 확인하는 것: `chainReactivation:true`, 남은 외부 참조 0, 남은 import 0.
게임의 시각 정체성은 손대지 않았다 — 단일 다크 테마는 이 게임의 의도된 선택이다.

`--test`로 만든 `artifact/harness.html`은 Artifact 골격을 흉내낸 사본이다.
로컬에서 이걸로 검증했다: 튜토리얼 6/6 완주(6단계에서 F2 → G2 연쇄 확인),
AI 쉬움 대전 1수 교환(TURN 3까지), 콘솔 에러 0.

**직접 확인하지 못한 것**: 게시된 URL을 내 브라우저로 열지 못했다. 비공개
아티팩트인데 이 브라우저에 claude.ai 세션이 없어 로그인 화면이 나온다.
게시 호출은 성공하고 URL을 돌려받았지만, 실제 페이지가 열리는지는 Jin이 확인해야 한다.

## 대안 A (정적 호스팅) — 번들도 준비돼 있음

Jin이 A를 선택했다. 업로드용 번들이 준비돼 있다.

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npm run build:static -- --zip
```

- `static-dist/` (폴더 업로드용) 과 `static-dist.zip` (1.51MB, 드래그앤드롭용)
- 담긴 것: `index.html`, `polaris.html`, `polaris-core.mjs`, `favicon.svg`, `og.png`
- `index.html`은 `polaris.html`과 같은 내용이다. 정적 호스트가 `/`를 index로 찾기 때문.
- 생성기가 배포 전에 `chainReactivation:true`와 release 번호를 확인하고, 규칙이 꺼져
  있으면 빌드를 실패시킨다.
- 하위 경로 호스팅 검증 완료: `/polaris/`로 서빙해 5개 파일 전부 200,
  favicon·OG가 `/polaris/` 기준으로 해석, 콘솔 에러 0.

### 호스트별 남은 절차 (전부 Jin의 인증이 필요하다)

**Netlify Drop — 계정도 CLI도 필요 없다. 가장 빠르다.**
`https://app.netlify.com/drop`에 `static-dist.zip`을 드래그하면 즉시 URL이 나온다.

**Cloudflare Pages**

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npx wrangler login
```

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npx wrangler pages deploy static-dist --project-name polaris-classic
```

**GitHub Pages** — 원격 저장소와 `gh` 인증이 필요하다. `static-dist/`를 `gh-pages`
브랜치에 올리거나 저장소 설정에서 Pages를 켠다. 프로젝트 페이지는 `/저장소이름/`
하위 경로로 서빙되는데 위에서 그 경우까지 검증했다.

## (참고) 후보 A 원문 — 정적 호스팅

게임 전체가 정적 파일이다. `app/page.tsx`는 `/polaris.html`을 iframe으로 띄우는 것뿐이고,
규칙·AI는 `public/polaris-core.mjs` 하나에 다 들어 있다. D1·R2·서버 로직이 전혀 필요 없다.

올릴 것은 `public/` 폴더(또는 빌드 산출물 `dist/client/`) 하나다. 2.5MB.

이미 이 방식으로 전체 검증을 다 했다:

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris/public" && python3 -m http.server 8777
```

필요한 것: 정적 호스트 한 곳(GitHub Pages, Cloudflare Pages, Netlify Drop 등)과 그 계정.
GitHub Pages를 쓰려면 원격 저장소와 `gh` 인증이 추가로 필요하다.

## 후보 B — Cloudflare Workers (이 저장소의 원래 경로)

빌드가 배포 설정까지 생성해 둔다. `dist/server/wrangler.json`에 워커 이름과
`assets.directory: ../client`가 들어 있고, D1·R2 바인딩은 비어 있다.

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npx wrangler login
```

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npm run build && npx wrangler deploy
```

**주의 하나.** 워커 이름이 `package.json`의 `name`에서 오는데 지금 값이 스타터 기본값
`site-creator-vinext-starter`다. 이대로 배포하면 그 이름으로 올라간다. Classic 전용
이름(예: `polaris-classic`)으로 바꿀지 먼저 정해야 한다. 이름을 바꾸면 URL도 바뀐다.

## 후보 C — 새 ChatGPT Sites 프로젝트

Codex가 쓰는 방식이지만 **내가 만들 수 없다.** Sites 프로젝트 생성은 ChatGPT/Codex 쪽에서
해야 하고, 새 `project_id`를 받아 `.openai/hosting.json`에 넣어야 한다.
Codex에게 Classic용 프로젝트를 따로 만들어 달라고 요청하는 경로다.

---

## 배포 전 확인 (핸드오프 §12 원칙 유지)

```bash
cd "/Users/a1/Desktop/자석/claude-work/polaris" && npm run test:game && npm run build
```

- 자동검사 51/51 통과
- 빌드 성공
- 배포 상태가 실제로 성공이고 주소가 열리는 것을 확인하기 전에는 배포 완료라고 하지 않는다

## 배포 후 할 일

- `POLARIS 작업 기록.md`에 release 24 PDCA 기록
- `claude-work/notes/CLAUDE_SESSION_LOG.md`에 실제 주소와 배포 시각 기록
- 재QA 요청: 사람 대전 기준으로 연쇄 규칙 체감과 QA §7-3 승리 순간 스크린샷 5장
