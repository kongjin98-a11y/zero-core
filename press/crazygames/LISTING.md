# CrazyGames 리스팅 자료 (ZERO CORE)

커버 3종은 이 폴더에 (규격: 1920×1080 / 800×1200 / 800×800,
텍스트는 제목만 — 요건 §4 준수). 재생성: cover.html을 헤드리스
크롬으로 각 창 크기 스크린샷 (`?wide|tall|square`).

## Description (영문, 제출 폼용)

ZERO CORE is a turn-based strategy game of magnetic push and pull.

Place + and − magnets on a 7×7 grid: like poles repel, opposite
poles attract — and every move can ripple into chain reactions
across the board. Take the golden Zero Core at the center and hold
it through one enemy turn, or knock four enemy magnets off the
board to win.

No luck, no energy meters. Both sides get the same magnets and
just three FLIPs — pure positional play. A built-in coach shows
force previews, danger warnings and attack openings, and the
replay viewer highlights the exact counter-move that beat you.

- Interactive 6-step tutorial (skippable)
- Three AI difficulties — from forgiving to genuinely brutal
- Local 2-player on one screen
- Full keyboard support
- Replay viewer with tactical annotations
- English / Korean

## Controls (영문)

Mouse / touch: pick + , − or FLIP, hover (or tap once) to preview
forces, click (or tap again) to play.

Keyboard: Arrow keys — move cursor · Enter / Space — confirm ·
P or 1 — place + · M or 2 — place − · F or 3 — FLIP · Esc — cancel.

## Category / Tags 제안

Category: Puzzle / Board — Strategy.
Tags: strategy, board, turn-based, puzzle, chess-like, magnets,
2-player, abstract, logic.

## 제출 메모

- 파일: `crazygames-dist.zip` (SDK v3 + init 주입, 자체 텔레메트리
  제거 — 개인정보 방침 표기 불필요 상태)
- gameplayStart(새 판 시작)·gameplayStop(승패·무승부) 배선됨
  — Basic + Full Launch 이벤트 요건 충족
- 성능: 어려움 AI 수당 p90 211ms(M계열 맥) — 크롬북 환산 1~2.5초,
  턴제라 허용 판단. 심사 지적 시 응수 스캔 상한(top-12)을 더 조인다
- 미결: 실기기 모바일 탭 확인(touch-action 신규) · Chrome/Edge 확인 ·
  오디오 없음(요건 아님, 지적 시 최소 효과음 검토)
