# ZERO CORE 텔레메트리 (Railway)

실플레이어 데이터를 받는 최소 수집기. **게임 로직과 완전히 분리**돼 있고,
서버가 죽어도 게임은 영향받지 않는다(게임 쪽 fire-and-forget).

## 배포 (Railway)

1. Railway에서 **New Project → Deploy from GitHub repo**(또는 이 폴더를
   업로드). 루트 디렉터리를 `polaris/telemetry`로 지정.
2. **Add Postgres** 플러그인 → `DATABASE_URL`이 자동 주입된다.
   테이블은 첫 기동 때 자동 생성되므로 마이그레이션 단계가 없다.
3. 변수 추가:
   - `ALLOW_ORIGINS` — 게임을 올린 오리진(쉼표 구분).
     예: `https://<계정>.itch.io,https://html-classic.itch.zone`
     (itch.io는 게임을 `itch.zone` 하위에서 iframe으로 띄운다 —
     실제 오리진을 브라우저 개발자도구 Network에서 확인해 넣을 것)
   - 비워 두면 **어떤 오리진도 허용하지 않는다**(실수 방지).
4. 배포 후 `https://<서비스>/health` 가 `{"ok":true,"events":0}` 이면 정상.
5. 그 서비스 URL을 게임의 `TELEMETRY_URL`(public/polaris.html 상단
   상수)에 넣고 다시 빌드한다. **비워 두면 텔레메트리는 꺼진 상태다.**

## 엔드포인트

- `POST /e` — 이벤트 1건(JSON). 화이트리스트에 없는 필드는 버린다.
- `GET /health` — 상태 + 누적 건수
- `GET /stats` — 읽기 전용 집계(개인정보 없음): kind별 건수 ·
  난이도×결과 분포(평균 턴) · 이탈 수/평균 이탈 턴 · 마커 노출/추종
  합계 · 재대결률. SQL 없이 curl 한 줄로 TODO의 판단 규칙
  (재대결률 낮으면 캐릭터 AI 착수)을 확인하는 용도.

## 수집·비수집 (평가자 합의)

수집: 빌드·모드·난이도·성격(캐릭터 대비)·선후공·턴 수·승패와 경로·
자원 사용·코어/링아웃 지표·마커 노출과 추종·무결성 카운터·입력 장치·
이탈 턴·재대결·플레이 시간.

**비수집: 원시 키 입력·개인 식별자·접근성 설정.** `match_key`는 판마다
새로 만드는 난수이고 어디에도 저장되지 않는다(같은 판의 abandon/end를
잇는 용도). IP는 저장하지 않는다.

## 조회 예

```sql
-- 난이도별 실승률
SELECT difficulty, result, count(*)
FROM match_event WHERE kind='end' GROUP BY 1,2 ORDER BY 1,2;

-- 이탈 지점(어느 턴에서 그만두나)
SELECT width_bucket((payload->>'abandonTurn')::int, 1, 30, 10) AS bucket,
       count(*)
FROM match_event WHERE kind='abandon' GROUP BY 1 ORDER BY 1;

-- 마커 추종률
SELECT sum((payload->>'markerFollowed')::int) AS followed,
       sum((payload->>'markerTurns')::int)    AS shown
FROM match_event WHERE kind='end';
```

## 주의

- 아티팩트(claude.ai) 게시본은 외부 요청이 CSP로 차단되므로 텔레메트리가
  **작동하지 않는다**. 정적 빌드(itch.io 등)에서만 동작한다.
- 게임 쪽은 `navigator.sendBeacon`을 쓴다 — 탭을 닫아도 이탈 이벤트가
  전송된다. 실패해도 예외를 삼킨다.
