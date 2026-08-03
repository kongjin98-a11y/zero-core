// i18n 추출기 — public/polaris.html의 사용자 노출 한국어를 찾아
// 키 후보와 함께 목록으로 낸다. **파일을 고치지는 않는다**(--write 없이는).
//
// 왜 스크립트인가: 대상이 327곳이라 손으로 하면 실수가 섞이고, 무엇보다
// '무엇이 남았는지'를 사람이 셀 수 없다. 추출을 기계가 하면 진행률과
// 누락이 늘 계산 가능하다.
//
// 사용:
//   node scripts/i18n-extract.mjs            → 요약 + 미처리 목록
//   node scripts/i18n-extract.mjs --json out.json
//
// 판정 규칙(보수적으로):
//   · 주석 줄(//, *, <!--)은 설계 기록이므로 제외
//   · 이미 t(...)나 data-i18n으로 처리된 줄은 '완료'로 센다
//   · HTML 영역과 JS 영역을 나눠 보고한다(처리 방식이 다르므로)

import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../public/polaris.html", import.meta.url);
const src = readFileSync(path, "utf8");
const lines = src.split("\n");
const KO = /[가-힣]/;
const scriptStart = lines.findIndex((l) => l.includes('<script type="module"'));

// 이미 처리된 표시: data-i18n 속성이 있거나 t('...') 호출이 있는 줄
const isHandled = (l) => /data-i18n(-title|-aria|-html)?=/.test(l) || /\bt\('[\w.]+'/.test(l);

// 주석은 설계 기록이라 번역 대상이 아니다. 한 줄 주석뿐 아니라
// CSS/JS 블록 주석(/* … */)도 상태를 따라가며 걸러야 한다 — 안 그러면
// 진행률이 주석 때문에 부풀어 무엇이 남았는지 못 믿게 된다.
// 번역 '원본'인 STRINGS·RULES 정의부도 대상에서 뺀다(거기 한글은 값이다).
const html = [];
const js = [];
const done = [];
let inBlockComment = false;
let inTable = false;

// data-i18n-html 블록은 여러 줄이다 — 여는 줄에만 속성이 있고 안쪽
// 본문은 런타임에 통째로 교체된다. 닫는 태그까지 '처리됨'으로 본다.
let inI18nBlock = false;

lines.forEach((line, index) => {
  const trimmed = line.trim();
  const wasInComment = inBlockComment;
  if (inBlockComment) {
    if (trimmed.includes("*/")) inBlockComment = false;
  } else if (/\/\*/.test(trimmed) && !/\*\//.test(trimmed)) {
    inBlockComment = true;
  }
  // 번역 '원본' 정의부(값이 한글인 게 정상)
  if (/^const (RULES_KO|RULES_EN|STRINGS|AI_LEVEL_LABELS_BY_LANG)\s*=/.test(trimmed)) inTable = true;
  const leavingTable = inTable && /^\}[,;)]?$/.test(trimmed);

  const wasInI18nBlock = inI18nBlock;
  if (/data-i18n-html=/.test(trimmed)) inI18nBlock = true;
  else if (inI18nBlock && /<\/(p|div|span)>/.test(trimmed)) inI18nBlock = false;

  // 줄 끝 주석(// …)의 한글은 코드가 아니라 기록이다. 떼고 판정한다.
  const code = trimmed.replace(/\/\/.*$/, "");
  if (!KO.test(code)) { if (leavingTable) inTable = false; return; }

  const skip = wasInComment || inBlockComment
    || /^(\/\/|\*|<!--)/.test(trimmed)
    || (/\/\*/.test(trimmed) && /\*\//.test(trimmed) && !/content:/.test(trimmed))
    || inTable || wasInI18nBlock;
  if (leavingTable) inTable = false;
  if (skip) return;

  const entry = { line: index + 1, text: trimmed };
  if (isHandled(line)) { done.push(entry); return; }
  (index < scriptStart ? html : js).push(entry);
});

// JS 쪽은 처리 방식이 갈린다: 보간이 있으면 자리표시자 설계가 필요하다.
const jsTemplate = js.filter((e) => e.text.includes("`") || e.text.includes("${"));
const jsPlain = js.filter((e) => !jsTemplate.includes(e));

const total = html.length + js.length + done.length;
const pct = total ? ((done.length / total) * 100).toFixed(1) : "0.0";

console.log(`i18n 진행률: ${done.length}/${total} (${pct}%)`);
console.log(`  남은 HTML 마크업     ${html.length}`);
console.log(`  남은 JS 일반 문자열  ${jsPlain.length}`);
console.log(`  남은 JS 보간 문자열  ${jsTemplate.length}  ← 자리표시자 설계 필요`);

const args = process.argv.slice(2);
const jsonAt = args.indexOf("--json");
if (jsonAt >= 0 && args[jsonAt + 1]) {
  writeFileSync(
    args[jsonAt + 1],
    JSON.stringify({ html, jsPlain, jsTemplate, done: done.length, total }, null, 2),
  );
  console.log(`\n→ ${args[jsonAt + 1]}`);
} else if (args.includes("--list")) {
  const show = (title, rows) => {
    if (!rows.length) return;
    console.log(`\n---- ${title} ----`);
    rows.forEach((e) => console.log(`  ${String(e.line).padStart(4)}  ${e.text.slice(0, 100)}`));
  };
  show("HTML 마크업", html);
  show("JS 일반", jsPlain);
  show("JS 보간", jsTemplate);
}
