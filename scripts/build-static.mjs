// Classic POLARIS 정적 배포 번들 생성기
//
// 게임은 완전히 정적이다. app/page.tsx는 /polaris.html을 iframe으로 띄우는 한 줄이고
// 규칙·AI는 public/polaris-core.mjs 하나에 다 들어 있다. 그래서 정적 호스트에
// 폴더 하나만 올리면 끝이다.
//
// 정적 호스트는 / 를 index.html로 찾으므로 polaris.html을 index.html로도 넣는다.
// 두 파일은 같은 내용이라 어느 주소로 들어와도 같은 게임이 열린다.
//
//   node scripts/build-static.mjs            -> static-dist/ 생성
//   node scripts/build-static.mjs --zip      -> static-dist.zip 까지
//   node scripts/build-static.mjs --crazygames [--zip]
//       -> crazygames-dist/ 생성. 차이 둘:
//          ① SDK v3 스크립트 + init 부트스트랩을 <head>에 주입
//             (게임 쪽 훅 cgGameplayStart/Stop은 SDK 없으면 no-op)
//          ② TELEMETRY_URL을 비운다 — 자체 수집을 끄면 개인정보
//             처리방침 표시 요건이 발생하지 않는다(제출요건 §2-6)
//
// 검증은 아래로 한다 (하위 경로 호스팅까지 확인하려면 /polaris/ 로 접근):
//   cd static-dist && python3 -m http.server 8779

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(root, "public");
const CRAZYGAMES = process.argv.includes("--crazygames");
const outDir = resolve(root, CRAZYGAMES ? "crazygames-dist" : "static-dist");

// 게임에 실제로 필요한 것만 담는다. 스타터에서 남은 svg들은 넣지 않는다.
const FILES = [
  "polaris.html",
  "polaris-core.mjs",
  "favicon.svg",
  "og.png",
];

function main() {
  let html = readFileSync(resolve(publicDir, "polaris.html"), "utf8");
  if (CRAZYGAMES) {
    if (!html.includes("cgGameplayStart")) {
      throw new Error("게임에 CrazyGames 훅이 없다. polaris.html을 확인하라.");
    }
    // SDK는 CrazyGames 배포본에서만. init은 다른 SDK 호출보다 먼저여야
    // 하므로 head에서 바로 시작한다(게임 훅은 사용자 클릭 후라 충분).
    // init은 body가 생긴 뒤에 — head에서 즉시 부르면 SDK가 DOM을
    // 붙이려다 appendChild(null)로 죽고 미초기화 상태로 남는다(실측).
    html = html.replace("<head>", `<head>
<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>
<script>window.__cgReady=new Promise((done)=>{const go=async()=>{try{await window.CrazyGames.SDK.init();
// 로딩 이벤트를 안 보내면 QA 도구가 '메뉴 대기 시간'까지 로드로 잰다
// (실측 41.6초로 표기됨 — 실제 로드는 0.1MB/즉시). 게임은 정적이라
// init 완료 즉시 플레이 가능 상태다.
window.CrazyGames.SDK.game.loadingStart();window.CrazyGames.SDK.game.loadingStop();}catch(e){}done();};document.readyState==='loading'?document.addEventListener('DOMContentLoaded',go):go();});</script>`);
    // 자체 텔레메트리 제거 — SDK 분석이 있고, 수집을 끄면 개인정보
    // 방침 표시 요건이 없다.
    html = html.replace(/const TELEMETRY_URL='[^']*';/, "const TELEMETRY_URL='';");
    if (!/const TELEMETRY_URL='';/.test(html)) {
      throw new Error("TELEMETRY_URL 비우기에 실패했다.");
    }
  }

  // 배선 확인 — 규칙이 꺼진 채로 배포되는 사고를 막는다.
  if (!html.includes("chainReactivation:true")) {
    throw new Error("연쇄 재활성화가 꺼져 있다. GAME_RULES를 확인하라.");
  }
  const release = html.match(/polaris-core\.mjs\?release=(\d+)/)?.[1];
  if (!release) throw new Error("release 번호를 찾을 수 없다.");

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  for (const name of FILES) {
    const from = resolve(publicDir, name);
    if (!existsSync(from)) throw new Error(`빠진 파일: ${name}`);
    copyFileSync(from, resolve(outDir, name));
  }
  // 정적 호스트의 기본 진입점. (--crazygames면 주입된 html이 진입점이
  // 되고 polaris.html 사본도 같은 내용으로 맞춘다.)
  writeFileSync(resolve(outDir, "index.html"), html);
  if (CRAZYGAMES) writeFileSync(resolve(outDir, "polaris.html"), html);

  const sizes = ["index.html", ...FILES].map((name) => {
    const bytes = statSync(resolve(outDir, name)).size;
    return `  ${name.padEnd(18)} ${(bytes / 1024).toFixed(1)} KB`;
  });

  console.log(`release ${release} 정적 번들 생성: ${CRAZYGAMES ? "crazygames-dist/" : "static-dist/"}`);
  console.log(sizes.join("\n"));

  if (process.argv.includes("--zip")) {
    const zipPath = resolve(root, CRAZYGAMES ? "crazygames-dist.zip" : "static-dist.zip");
    rmSync(zipPath, { force: true });
    // itch.io 업로드용. 윈도우에는 zip 명령이 없으므로 PowerShell로
    // 갈아탄다(작업 환경이 맥↔윈도우를 오간다).
    if (process.platform === "win32") {
      execFileSync("powershell", [
        "-NoProfile", "-Command",
        `Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zipPath}' -Force`,
      ]);
    } else {
      execFileSync("zip", ["-qr", zipPath, "."], { cwd: outDir });
    }
    console.log(
      `\nzip: ${CRAZYGAMES ? "crazygames-dist.zip" : "static-dist.zip"} (${(statSync(zipPath).size / 1024 / 1024).toFixed(2)} MB)`,
    );
  }
}

main();
