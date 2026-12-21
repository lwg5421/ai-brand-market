// 여러 예시 세계에서 밸런스 절차를 검증합니다. 결과: docs/밸런스_검증.md
//
//   node tools/check_worlds.mjs
//
// 세계마다 tools/make_sample.mjs로 26주 데이터를 만들고, 게임과 같은 절차를 그대로 적용합니다.
//   1) 전체 데이터로 흐름 계수와 업종 민감도를 맞추고 B1~B7 판정
//   2) 앞 절반으로 다시 맞추고 뒤 절반에서 B1~B7 판정
// 개발 세계(시드 52, 11~18)는 규칙 값을 고르는 데 썼고, 처음 보는 세계(시드 101~110)는 고른 뒤에 한 번만 돌렸습니다.
// 규칙 값은 js/config.js 그대로 씁니다.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'tools', 'cache', 'worlds');
mkdirSync(CACHE, { recursive: true });

const WORLDS = [
  ...[52, 11, 12, 13, 14, 15, 16, 17, 18].map((seed) => ({ seed, kind: '개발' })),
  ...[101, 102, 103, 104, 105, 106, 107, 108, 109, 110].map((seed) => ({ seed, kind: '처음 보는' })),
];

const node = (args) => {
  try {
    return execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    return e.stdout || ''; // 기준을 통과하지 못하면 종료 코드가 1입니다
  }
};

const rows = [];
for (const w of WORLDS) {
  const file = join(CACHE, `seed${w.seed}.js`);
  node(['tools/make_sample.mjs', '--seed', String(w.seed), '--weeks', '26', '--out', file]);
  const out = node(['tools/simulate.js', '--data', file, '--calibrate', '--calibrate-cats', '--refit',
    '--balance', join(CACHE, `balance${w.seed}.js`), '--no-docs', '--json']).trim().split('\n');
  const j = JSON.parse(out[out.length - 1]);
  rows.push({ ...w, j });
  process.stdout.write(`시드 ${w.seed}: ${j.pass ? '통과' : '실패'}\n`);
}

const failed = (r) => Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k).join(', ') || '없음';
const line = (cols) => '| ' + cols.join(' | ') + ' |';
const count = (kind) => {
  const xs = rows.filter((r) => r.kind === kind);
  return `${xs.filter((r) => r.j.pass).length}/${xs.length}`;
};
const md = [];
md.push('# 밸런스 검증: 여러 세계');
md.push('');
md.push(`개발 세계 ${count('개발')} 통과, 처음 보는 세계 ${count('처음 보는')} 통과.`);
md.push('');
md.push('세계마다 예시 데이터(26주)를 새로 만들고 게임과 같은 절차를 적용했습니다. 전체 기간과 "앞 절반으로 맞추고 뒤 절반에서 판정" 둘 다 B1~B7을 통과해야 통과입니다. 개발 세계는 규칙 값을 고르는 데 썼고, 처음 보는 세계는 규칙 값을 고른 뒤 한 번만 돌렸습니다.');
md.push('');
md.push(`- 실행: \`node tools/check_worlds.mjs\` (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`);
md.push('- 예시 데이터는 GenRank의 계산 방식(AI별 언급을 4주 합산)을 흉내 낸 것이고 실제 순위가 아닙니다. 실제 데이터가 오면 같은 절차로 다시 판정합니다.');
md.push('');
md.push(line(['세계', '구분', '판정', '전체 기간에서 못 넘은 기준', '뒤 절반에서 못 넘은 기준', '가장 뚜렷한 공략법 (전체 / 뒤 절반)']));
md.push(line(['---', '---', '---', '---', '---', '---']));
for (const r of rows) {
  md.push(line([`시드 ${r.seed}`, r.kind, r.j.pass ? '✅ 통과' : '❌ 실패', failed(r.j.full), failed(r.j.wf),
    `${r.j.full.values.B2.replace('가장 뚜렷한 것: ', '')} / ${r.j.wf.values.B2.replace('가장 뚜렷한 것: ', '')}`]));
}
md.push('');
writeFileSync(join(ROOT, 'docs', '밸런스_검증.md'), md.join('\n'));
console.log(`\n개발 ${count('개발')}, 처음 보는 ${count('처음 보는')} → docs/밸런스_검증.md`);
