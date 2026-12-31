// GitHub Pages에 서버 없는 판을 올립니다: 사이트 만들기 → 페이지마다 공유 그림 → gh-pages 가지에 올리기
//   node tools/deploy_pages.mjs           # 주소: https://<아이디>.github.io/<저장소>/
//   node tools/deploy_pages.mjs --no-og   # 공유 그림은 다시 그리지 않고 _site/og/에 있던 것을 그대로 씀
//   node tools/deploy_pages.mjs --dry     # 올리지 않고 만들기만 (만든 폴더를 알려 줌)
// 서버 없는 판: 기록은 각 기기에, 시세는 매주 GenRank.com 측정 결과로만 바뀜 (실시간 값, 지정가, 주간 순위, 기기 연결은 서버판).
// 서버판은 Cloudflare로 올립니다: npm run deploy (README "서버")
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
const has = (f) => process.argv.includes(f);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8' }).trim();

const remote = out('git', ['remote', 'get-url', 'origin']);
const m = remote.match(/github\.com[/:]([^/]+)\/([^/]+?)(\.git)?$/);
if (!m) throw new Error(`origin이 GitHub 저장소가 아니에요: ${remote}`);
const [, owner, repo] = m;
const SITE = `https://${owner.toLowerCase()}.github.io/${repo}/`;

// 1) 사이트 만들기 (build_site.mjs는 _site/를 비우고 새로 만들므로, --no-og면 공유 그림을 잠시 옮겨 둠)
const keep = has('--no-og') && fs.existsSync(path.join(OUT, 'og')) ? fs.mkdtempSync(path.join(os.tmpdir(), 'abm-og-')) : null;
if (keep) fs.renameSync(path.join(OUT, 'og'), path.join(keep, 'og'));
try {
  run('node', ['tools/build_site.mjs', '--site', SITE]);
} finally {
  if (keep) fs.renameSync(path.join(keep, 'og'), path.join(OUT, 'og'));
}
// 2) 페이지마다 공유 그림 (_site/og/…)
if (!has('--no-og')) run(process.platform === 'win32' ? 'python' : 'python3', ['tools/make_og.py', '--pages']);

// 3) 올릴 폴더: _site/ 그대로 (공유 그림을 그릴 때만 쓰는 og-pages.json은 빼고)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abm-pages-'));
const dest = path.join(dir, repo);
fs.cpSync(OUT, dest, { recursive: true, filter: (src) => path.basename(src) !== 'og-pages.json' });
fs.writeFileSync(path.join(dest, '.nojekyll'), ''); // GitHub Pages가 파일을 고치지 않고 그대로 내보내게
if (has('--dry')) {
  console.log(`올리지 않았어요. 만든 사이트: ${dest}`);
  process.exit(0);
}

// 4) gh-pages 가지에 올리기. 커밋 이름·주소는 이 저장소 설정 그대로 씀 (전역 설정의 다른 주소가 공개 기록에 남지 않게)
//    GitHub Actions(매주 자동 갱신)에서는 설정이 없으면 github-actions[bot]으로, 올리기는 그 실행에 주어진 GITHUB_TOKEN으로
const inActions = process.env.GITHUB_ACTIONS === 'true';
const cfg = (key, fallback) => {
  try { return out('git', ['config', key]); } catch (e) { if (inActions) return fallback; throw new Error(`이 저장소에 git ${key} 설정이 없어요`); }
};
const name = cfg('user.name', 'github-actions[bot]');
const email = cfg('user.email', '41898282+github-actions[bot]@users.noreply.github.com');
const pushTo = inActions && process.env.GITHUB_TOKEN ? `https://x-access-token:${process.env.GITHUB_TOKEN}@github.com/${owner}/${repo}.git` : remote;
const head = out('git', ['rev-parse', '--short', 'HEAD']);
const g = (...a) => run('git', a, { cwd: dest });
try {
  g('init', '-q', '-b', 'gh-pages');
  g('config', 'user.name', name);
  g('config', 'user.email', email);
  g('add', '-A');
  g('commit', '-q', '-m', `사이트 (main ${head})`);
  g('push', '-q', '-f', pushTo, 'gh-pages');
} finally {
  // 올린 사본(약 100MB)은 바로 치움. 두면 배포할 때마다 임시 폴더에 쌓임
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.warn(`임시 폴더를 치우지 못했어요: ${dir}`); }
}
console.log(`올렸어요: ${SITE}  (GitHub Pages가 1~2분 뒤에 새 사이트를 보여 줘요)`);
