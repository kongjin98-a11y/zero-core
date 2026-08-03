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

const isComment = (l) => /^\s*(\/\/|\*|<!--)/.test(l.trim());
// 이미 처리된 표시: data-i18n 속성이 있거나 t('...') 호출이 있는 줄
const isHandled = (l) => /data-i18n(-title|-aria|-html)?=/.test(l) || /\bt\('[\w.]+'/.test(l);

const html = [];
const js = [];
const done = [];

lines.forEach((line, index) => {
  if (!KO.test(line)) return;
  if (isComment(line)) return;
  const entry = { line: index + 1, text: line.trim() };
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
