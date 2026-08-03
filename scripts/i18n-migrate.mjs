// i18n 자동 이관기 — 남은 한국어 문자열을 t() 호출로 바꾸고
// STRINGS 뼈대를 뽑는다. 손으로 짝을 맞추면 느리고 빠뜨린다.
//
// 안전장치:
//   · 문자 단위로 훑어 문자열 경계를 정확히 잡는다(따옴표 이스케이프·
//     템플릿 안의 ${} 중첩까지). 정규식으로 문자열을 자르지 않는다.
//   · 주석·STRINGS/RULES 정의부·console.* 인자는 건드리지 않는다
//     (앞의 둘은 번역 원본, 마지막은 개발자용 로그다).
//   · 템플릿의 ${expr}는 순서대로 {a},{b},{c}… 자리표시자가 되고
//     expr은 t()의 두 번째 인자로 넘어간다 — 어순이 바뀌어도 안전하다.
//
// 사용:
//   node scripts/i18n-migrate.mjs --dry     기본. 무엇이 바뀔지만 출력
//   node scripts/i18n-migrate.mjs --write   실제 반영 + STRINGS 뼈대 출력

import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../public/polaris.html", import.meta.url);
const src = readFileSync(path, "utf8");
const KO = /[가-힣]/;
const write = process.argv.includes("--write");

const scriptStart = src.indexOf('<script type="module"');
const head = src.slice(0, scriptStart);
let js = src.slice(scriptStart);

// 건드리지 않을 구간(번역 원본 정의부)의 오프셋을 미리 잡아 둔다.
const guarded = [];
for (const name of ["RULES_KO", "RULES_EN", "STRINGS", "AI_LEVEL_LABELS_BY_LANG"]) {
  const at = js.indexOf(`const ${name}=`);
  if (at < 0) continue;
  // 정의 끝: 같은 열의 `};` 또는 `;` 로 끝나는 줄
  const endRe = name.startsWith("RULES") ? /\n(?=const |\/\/)/g : /\n\};/g;
  endRe.lastIndex = at;
  const m = endRe.exec(js);
  guarded.push([at, m ? m.index + (name.startsWith("RULES") ? 1 : 3) : js.length]);
}
const inGuarded = (i) => guarded.some(([a, b]) => i >= a && i < b);

// console.* 호출 구간도 제외한다(개발자용 로그).
const consoleRanges = [];
for (const m of js.matchAll(/console\.\w+\(/g)) {
  let depth = 1, i = m.index + m[0].length;
  while (i < js.length && depth > 0) {
    if (js[i] === "(") depth++;
    else if (js[i] === ")") depth--;
    i++;
  }
  consoleRanges.push([m.index, i]);
}
const inConsole = (i) => consoleRanges.some(([a, b]) => i >= a && i < b);

// ── 문자 단위 스캔: 문자열 리터럴의 정확한 경계를 잡는다 ──
const found = [];
let i = 0;
while (i < js.length) {
  const c = js[i];
  // 주석 건너뛰기
  if (c === "/" && js[i + 1] === "/") { const nl = js.indexOf("\n", i); i = nl < 0 ? js.length : nl; continue; }
  if (c === "/" && js[i + 1] === "*") { const end = js.indexOf("*/", i); i = end < 0 ? js.length : end + 2; continue; }
  if (c !== "'" && c !== '"' && c !== "`") { i++; continue; }

  const quote = c;
  const start = i;
  i++;
  let depth = 0;
  while (i < js.length) {
    const ch = js[i];
    if (ch === "\\") { i += 2; continue; }
    if (quote === "`" && ch === "$" && js[i + 1] === "{") { depth++; i += 2; continue; }
    if (quote === "`" && ch === "}" && depth > 0) { depth--; i++; continue; }
    if (ch === quote && depth === 0) { i++; break; }
    if (ch === "\n" && quote !== "`") break; // 비정상 — 안전하게 중단
    i++;
  }
  const raw = js.slice(start, i);
  if (KO.test(raw) && !inGuarded(start) && !inConsole(start)) {
    found.push({ start, end: i, raw, quote });
  }
}

// ── 치환문 만들기 ──
const table = [];
let seq = 0;
const edits = [];
for (const f of found) {
  const body = f.raw.slice(1, -1);
  const key = `m.${String(++seq).padStart(3, "0")}`;
  if (f.quote !== "`") {
    table.push({ key, ko: body });
    edits.push({ start: f.start, end: f.end, text: `t('${key}')` });
    continue;
  }
  // 템플릿: ${expr} → {a},{b},… 로 바꾸고 expr을 인자로 모은다
  const names = [];
  const exprs = [];
  let ko = "";
  let j = 0;
  while (j < body.length) {
    if (body[j] === "\\") { ko += body.slice(j, j + 2); j += 2; continue; }
    if (body[j] === "$" && body[j + 1] === "{") {
      let d = 1, k = j + 2;
      while (k < body.length && d > 0) {
        if (body[k] === "{") d++;
        else if (body[k] === "}") d--;
        if (d > 0) k++;
      }
      const name = String.fromCharCode(97 + names.length);
      names.push(name);
      exprs.push(body.slice(j + 2, k));
      ko += `{${name}}`;
      j = k + 1;
      continue;
    }
    ko += body[j];
    j++;
  }
  table.push({ key, ko });
  const args = names.length
    ? `,{${names.map((n, idx) => `${n}:${exprs[idx]}`).join(",")}}`
    : "";
  edits.push({ start: f.start, end: f.end, text: `t('${key}'${args})` });
}

console.log(`발견: ${found.length}곳 (일반 ${found.filter((f) => f.quote !== "`").length} · 템플릿 ${found.filter((f) => f.quote === "`").length})`);

if (!write) {
  console.log("\n---- 미리보기(앞 12개) ----");
  table.slice(0, 12).forEach((e, n) => console.log(`  ${e.key}  ${e.ko.slice(0, 78)}`));
  console.log("\n실제 반영: --write");
} else {
  for (const e of edits.slice().reverse()) {
    js = js.slice(0, e.start) + e.text + js.slice(e.end);
  }
  writeFileSync(path, head + js);
  const skeleton = table
    .map((e) => `  '${e.key}':{ko:${JSON.stringify(e.ko)},en:${JSON.stringify(e.ko)}},`)
    .join("\n");
  writeFileSync(new URL("../i18n-skeleton.txt", import.meta.url), skeleton);
  console.log(`\n반영 완료. STRINGS 뼈대 → i18n-skeleton.txt (${table.length}개)`);
  console.log("※ en 값은 ko 복사본이다 — 번역으로 덮어써야 검사가 통과한다.");
}
