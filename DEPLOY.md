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

## 후보 A — 정적 호스팅 (권장, 가장 단순)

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
