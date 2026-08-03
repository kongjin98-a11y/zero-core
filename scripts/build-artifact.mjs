// Classic POLARIS → 단일 파일 Artifact 변환기
//
// Artifact는 외부 호스트 요청을 CSP로 막고, 파일 하나를 doctype/head/body 골격에
// 끼워 넣어 게시한다. 그래서 두 가지를 바꿔야 한다.
//   1. polaris-core.mjs를 별도 파일로 불러올 수 없으므로 같은 모듈 스코프에 인라인한다.
//      (core의 export 이름 37개와 polaris.html 최상위 선언 75개가 겹치지 않는 것을
//       확인했다. 아래에서 매번 다시 검사한다.)
//   2. doctype/html/head/body 태그는 골격이 이미 제공하므로 벗겨낸다.
//      body 스타일은 CSS 선택자(body{...})로 그대로 살아 있다.
//
// 게임의 시각 정체성(다크 네이비·금색 코어·적청 극성)은 손대지 않는다.
// 단일 다크 테마는 이 게임의 의도된 선택이다.
//
//   node scripts/build-artifact.mjs        -> artifact/polaris.html
//   node scripts/build-artifact.mjs --test -> 검증용 골격까지 씌운 사본도 함께

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(root, "public");
const outDir = resolve(root, "artifact");

const IMPORT_RE = /import\s*\{[\s\S]*?\}\s*from\s*'\.\/polaris-core\.mjs\?release=(\d+)';/;

function topLevelNames(source, keywords) {
  const pattern = new RegExp(
    `^(?:${keywords})\\s+([A-Za-z_$][\\w$]*)`,
    "gm",
  );
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

// Artifact 서버가 Content-Type에 charset을 싣지 않고, 골격의 <meta charset>은
// 프레임 런타임 스크립트 뒤(프리스캔 1024바이트 밖)에 있어 브라우저가
// windows-1252로 잘못 해석할 수 있다 — r45 게시에서 실제로 한글 전체가
// 깨졌다. 헤더는 우리가 못 바꾸므로 번들을 순수 ASCII로 이스케이프해
// 어떤 인코딩 해석에도 면역으로 만든다. 문맥별 규칙이 다르다:
// CSS는 \XXXX(공백 종결), HTML은 &#x...;, JS는 \uXXXX(코드유닛 단위 —
// 서로게이트 쌍도 그대로 성립).
const NON_ASCII_CP = /[-퟿-￿]|[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
function escapeCss(text) {
  return text.replace(NON_ASCII_CP, (ch) =>
    "\\" + ch.codePointAt(0).toString(16).toUpperCase() + " ");
}
function escapeHtml(text) {
  return text.replace(NON_ASCII_CP, (ch) =>
    "&#x" + ch.codePointAt(0).toString(16).toUpperCase() + ";");
}
function escapeJs(text) {
  return text.replace(/[-￿]/g, (ch) =>
    "\\u" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0"));
}

function main() {
  const html = readFileSync(resolve(publicDir, "polaris.html"), "utf8");
  const core = readFileSync(resolve(publicDir, "polaris-core.mjs"), "utf8");

  if (!html.includes("chainReactivation:true")) {
    throw new Error("연쇄 재활성화가 꺼져 있다. GAME_RULES를 확인하라.");
  }

  const scriptOpen = '<script type="module">';
  const scriptStart = html.indexOf(scriptOpen);
  const scriptEnd = html.lastIndexOf("</script>");
  if (scriptStart < 0 || scriptEnd < 0) throw new Error("모듈 스크립트를 찾을 수 없다.");

  const gameScript = html.slice(scriptStart + scriptOpen.length, scriptEnd);
  const importMatch = gameScript.match(IMPORT_RE);
  if (!importMatch) throw new Error("polaris-core.mjs import 문을 찾을 수 없다.");
  const release = importMatch[1];

  // 한 스코프로 합치기 전에 이름 충돌을 확인한다. 충돌하면 조용히 깨지는 대신 멈춘다.
  const coreNames = topLevelNames(core, "export (?:const|function|let)");
  const gameNames = topLevelNames(
    gameScript.replace(IMPORT_RE, ""),
    "const|let|var|function|class",
  );
  const clashes = coreNames.filter((name) => gameNames.includes(name));
  if (clashes.length) {
    throw new Error(`이름 충돌로 합칠 수 없다: ${clashes.join(", ")}`);
  }

  // core는 export 키워드만 떼면 그대로 같은 스코프에서 쓸 수 있다.
  const inlinedCore = core.replace(/^export /gm, "");
  const mergedScript = gameScript.replace(
    IMPORT_RE,
    `// ---- polaris-core.mjs (release ${release}) 인라인 ----\n${inlinedCore}\n// ---- 인라인 끝 ----`,
  );

  // head의 style과 body 마크업만 남기고 문서 골격을 벗긴다.
  const headStart = html.indexOf("<style>");
  const headEnd = html.indexOf("</head>");
  const styles = html.slice(headStart, headEnd).trim();
  const bodyStart = html.indexOf("<body>") + "<body>".length;
  const bodyMarkup = html.slice(bodyStart, scriptStart).trim();

  const page = [
    // 순수 ASCII 유지(아래 인코딩 가드) — 한글 부제는 시작 화면에 있다.
    `<title>ZERO CORE - A Magnetic Strategy Game</title>`,
    escapeCss(styles),
    escapeHtml(bodyMarkup),
    scriptOpen,
    escapeJs(mergedScript),
    "</script>",
    "",
  ].join("\n");

  // 인코딩 면역 가드: 비ASCII 바이트가 하나라도 남으면 게시본이 다시
  // 깨질 수 있다. 조용히 넘어가는 대신 빌드를 멈춘다.
  const nonAscii = page.match(/[^\x00-\x7F]/g);
  if (nonAscii) {
    throw new Error(
      `비ASCII 문자 ${nonAscii.length}개가 남았다: ${[...new Set(nonAscii)].slice(0, 10).join(" ")}`,
    );
  }

  mkdirSync(outDir, { recursive: true });
  const outFile = resolve(outDir, "polaris.html");
  writeFileSync(outFile, page);

  // 남은 외부 참조가 없는지 확인한다. CSP가 막으면 조용히 실패한다.
  const external = [...page.matchAll(/(?:src|href)="(?!#)([^"]+)"/g)]
    .map((match) => match[1])
    .filter((url) => !url.startsWith("data:"));
  const moduleImports = [...page.matchAll(/from\s*['"]([^'"]+)['"]/g)]
    .map((match) => match[1]);

  console.log(`release ${release} Artifact 페이지 생성: artifact/polaris.html`);
  console.log(`  크기            ${(page.length / 1024).toFixed(1)} KB`);
  console.log(`  인라인한 core   ${(inlinedCore.length / 1024).toFixed(1)} KB`);
  console.log(`  외부 참조       ${external.length ? external.join(", ") : "없음"}`);
  console.log(`  남은 import     ${moduleImports.length ? moduleImports.join(", ") : "없음"}`);

  if (external.length || moduleImports.length) {
    throw new Error("외부 참조가 남아 있다. Artifact CSP가 이를 막는다.");
  }

  if (process.argv.includes("--test")) {
    // Artifact가 씌우는 골격을 흉내내 로컬에서 그대로 열어볼 수 있게 한다.
    const harness = `<!doctype html>\n<html lang="ko">\n<head>\n`
      + `<meta charset="UTF-8">\n`
      + `<meta name="viewport" content="width=device-width, initial-scale=1.0">\n`
      + `</head>\n<body>\n${page}\n</body>\n</html>\n`;
    writeFileSync(resolve(outDir, "harness.html"), harness);
    console.log("  검증용 골격     artifact/harness.html");
  }
}

main();
