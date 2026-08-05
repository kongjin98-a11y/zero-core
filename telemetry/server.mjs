// ZERO CORE 텔레메트리 수집 서버 (Railway)
//
// 목적: 실플레이어 데이터. 지금까지 모든 판단이 평가자 1명의 플레이 위에
// 서 있었다 — 사람 50명이면 이탈 턴·실승률·표시 추종률이 실제로 보인다.
//
// 원칙(평가자 합의, DESIGN_A11Y_CHARACTER.md):
//   · 개인 식별자·원시 키 입력·접근성 설정 결합 금지
//   · 게임의 RNG 순서에 영향 없음(게임 쪽은 읽기 전용 + sendBeacon)
//   · 수집 실패가 게임을 멈추지 않음(게임 쪽 fire-and-forget)
//
// Railway 배포:
//   1) 이 폴더를 루트로 새 서비스 생성 (Node 18+)
//   2) Postgres 플러그인 추가 → DATABASE_URL 자동 주입
//   3) 환경변수 ALLOW_ORIGINS 설정 (쉼표 구분, 예: https://xxx.itch.io)
//   4) 배포 후 GET /health 확인 → 그 URL을 게임의 TELEMETRY_URL에 넣는다
//
// 로컬: DATABASE_URL=... node server.mjs

import http from "node:http";
import pg from "pg";

const PORT = process.env.PORT || 3000;
const ALLOW = (process.env.ALLOW_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "off" ? false : { rejectUnauthorized: false },
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS match_event (
  id          BIGSERIAL PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  build       TEXT NOT NULL,
  kind        TEXT NOT NULL,        -- 'end' | 'abandon'
  match_key   TEXT NOT NULL,        -- 판 단위 임시 난수(비영속·비식별)
  mode        TEXT,
  difficulty  TEXT,
  persona     TEXT,                 -- 캐릭터 AI 도입 대비(현재 'classic')
  first_player SMALLINT,
  turns       SMALLINT,
  result      TEXT,                 -- 'win' | 'loss' | 'draw' | 'abandon'
  reason      TEXT,
  payload     JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS match_event_build_idx ON match_event (build, received_at DESC);
`;

// 스키마가 없으면 만든다(첫 배포에서 별도 마이그레이션 단계를 없앤다).
let ready = pool.query(SCHEMA).catch((error) => {
  console.error("schema init failed", error);
  throw error;
});

const ALLOWED_KIND = new Set(["end", "abandon"]);
const MAX_BODY = 8 * 1024;

// 받아들일 키 화이트리스트. 정의에 없는 필드는 조용히 버린다 —
// 클라이언트가 실수로 뭔가 더 보내도 저장되지 않게.
const PAYLOAD_KEYS = new Set([
  "turns", "result", "reason", "mode", "difficulty", "persona", "firstPlayer",
  "stockUsed", "flipsUsed", "ringScore", "coreStage",
  "crisisCount", "crisisBlocked", "conversions",
  "attackTurns", "tacticalRealized", "winContrib",
  "markerTurns", "markerFollowed", "markerIgnored",
  "coreHold", "coreLost", "ringBackfire",
  "ringExposedTurns", "ringAvoidableTurns", "ringSafeChoices",
  "ringRiskyChoices", "ringRiskyFell",
  "mismatchMarker", "mismatchSafe", "mismatchDefense",
  "inputDevice", "abandonTurn", "rematch", "durationSec",
]);

function pick(body) {
  const out = {};
  for (const [key, value] of Object.entries(body || {})) {
    if (!PAYLOAD_KEYS.has(key)) continue;
    if (typeof value === "object" && value !== null) {
      // 얕은 객체(자원 사용량 등)만 허용, 중첩은 자른다.
      out[key] = Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => typeof v === "number" || typeof v === "string")
          .slice(0, 12),
      );
    } else if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

function cors(req, res) {
  const origin = req.headers.origin;
  // ALLOW가 비어 있으면(초기 설정 전) 모든 오리진을 허용하지 않는다 —
  // 실수로 열린 채 운영되지 않게.
  if (origin && ALLOW.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  if (req.method === "GET" && req.url === "/health") {
    try {
      await ready;
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM match_event");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, events: rows[0].n }));
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: String(error.message || error) }));
    }
    return;
  }

  // 읽기 전용 집계. 개인 식별자 없음 — payload의 집계값만 낸다.
  // Jin과 Claude가 SQL 없이 curl 한 줄로 재대결률·난이도 분포를 본다.
  if (req.method === "GET" && req.url === "/stats") {
    try {
      await ready;
      const [kinds, ends, abandons, markers, rematch] = await Promise.all([
        pool.query(
          "SELECT kind, count(*)::int AS n FROM match_event GROUP BY 1 ORDER BY 1"),
        pool.query(
          `SELECT coalesce(difficulty,'?') AS difficulty,
                  coalesce(result,'?') AS result, count(*)::int AS n,
                  round(avg(turns)::numeric, 1) AS avg_turns
           FROM match_event WHERE kind='end' GROUP BY 1,2 ORDER BY 1,2`),
        pool.query(
          `SELECT count(*)::int AS n,
                  round(avg((payload->>'abandonTurn')::int)::numeric, 1) AS avg_turn
           FROM match_event WHERE kind='abandon'`),
        pool.query(
          `SELECT coalesce(sum((payload->>'markerFollowed')::int), 0)::int AS followed,
                  coalesce(sum((payload->>'markerTurns')::int), 0)::int AS shown
           FROM match_event WHERE kind='end'`),
        pool.query(
          `SELECT count(*) FILTER (WHERE (payload->>'rematch')::boolean)::int AS yes,
                  count(*)::int AS total
           FROM match_event WHERE kind='end'`),
      ]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        byKind: kinds.rows,
        endsByDifficulty: ends.rows,
        abandons: abandons.rows[0],
        marker: markers.rows[0],
        rematch: rematch.rows[0],
      }));
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: String(error.message || error) }));
    }
    return;
  }

  if (req.method !== "POST" || req.url !== "/e") {
    res.writeHead(404); res.end(); return;
  }

  let raw = "";
  let tooBig = false;
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > MAX_BODY) { tooBig = true; req.destroy(); }
  });
  req.on("end", async () => {
    if (tooBig) { res.writeHead(413); res.end(); return; }
    try {
      await ready;
      const body = JSON.parse(raw || "{}");
      if (!ALLOWED_KIND.has(body.kind)) { res.writeHead(400); res.end(); return; }
      const payload = pick(body);
      await pool.query(
        `INSERT INTO match_event
           (build, kind, match_key, mode, difficulty, persona,
            first_player, turns, result, reason, payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          String(body.build || "unknown").slice(0, 32),
          body.kind,
          String(body.matchKey || "").slice(0, 64),
          payload.mode ?? null,
          payload.difficulty ?? null,
          payload.persona ?? "classic",
          Number.isInteger(payload.firstPlayer) ? payload.firstPlayer : null,
          Number.isInteger(payload.turns) ? payload.turns : null,
          payload.result ?? null,
          (payload.reason ?? "").slice(0, 120) || null,
          payload,
        ],
      );
      res.writeHead(204); res.end();
    } catch (error) {
      console.error("ingest failed", error);
      res.writeHead(500); res.end();
    }
  });
});

server.listen(PORT, () => console.log(`telemetry listening on ${PORT}`));
