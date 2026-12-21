// 여러 예시 세계에서 밸런스 절차를 검증합니다. 결과: docs/밸런스_검증.md
//
//   node tools/check_worlds.mjs
//
// 세계마다 tools/make_sample.mjs로 26주 데이터를 만들고, 게임과 같은 절차를 그대로 적용합니다.
//   1) 전체 데이터로 흐름 계수와 업종 민감도를 맞추고 B1~B10 판정
//   2) 앞 절반으로 다시 맞추고 뒤 절반에서 B1~B10 판정
// 개발 세계(시드 52, 11~30)는 규칙 값을 고르는 데 썼고, 처음 보는 세계(시드 301~320)는 고른 뒤에 한 번만 돌렸습니다.
// 처음 보는 세계는 한 번 보면 그 뒤로는 '본' 세계라서, 규칙을 바꿀 때마다 새 시드를 씁니다. 지난 이력은 아래 HISTORY에 남깁니다.
// 규칙 값은 js/config.js 그대로 씁니다.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'tools', 'cache', 'worlds');
mkdirSync(CACHE, { recursive: true });

const ALL = [
  ...[52, ...Array.from({ length: 20 }, (_, i) => 11 + i)].map((seed) => ({ seed, kind: '개발' })),
  ...Array.from({ length: 20 }, (_, i) => 301 + i).map((seed) => ({ seed, kind: '처음 보는' })),
];
// 지난 처음 보는 세계 판정 (지우지 않고 남깁니다: 몇 번 시도했는지가 결과를 믿을 수 있는지에 영향을 주기 때문입니다)
const HISTORY = [
  ['2026-12-21', '시드 101~110', "흐름 계수만('ar'), 기준 B1~B7", '7/10'],
  ['2026-12-21', '시드 201~210', "두 예측 섞기('blend'), 섞는 비중을 세계마다 다시 맞춤, 큰 움직임 3배 규칙, 기준 B1~B10", '2/10 (13주로 다시 맞춘 비중이 크게 흔들림 → 비중을 개발 세계 21개 평균으로 고정). 고정한 뒤 같은 세계를 다시 보니 4/10이었지만, 이미 본 세계라 판정에 쓰지 않음'],
];
// --only 개발 : 규칙을 고르는 동안에는 개발 세계만 봅니다 (처음 보는 세계를 들여다보며 고르면 그 세계도 "본" 세계가 됩니다)
const onlyAt = process.argv.indexOf('--only');
const ONLY = onlyAt >= 0 ? process.argv[onlyAt + 1] : null;
const WORLDS = ONLY ? ALL.filter((w) => w.kind === ONLY) : ALL;
const WRITE_DOC = !ONLY && !process.argv.includes('--no-docs');
// --model window4|ar : 시세 모형을 바꿔서 확인 (규칙을 고르는 실험용)
const modelAt = process.argv.indexOf('--model');
const EXTRA = modelAt >= 0 ? ['--model', process.argv[modelAt + 1]] : [];
if (process.argv.includes('--cat-window')) EXTRA.push('--cat-window');
if (process.argv.includes('--tune-blend')) EXTRA.push('--tune-blend');
process.argv.forEach((a, i) => { if (a === '--set') EXTRA.push('--set', process.argv[i + 1]); });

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
    '--balance', join(CACHE, `balance${w.seed}.js`), '--no-docs', '--json', ...EXTRA]).trim().split('\n');
  const j = JSON.parse(out[out.length - 1]);
  rows.push({ ...w, j });
  const bad = (part) => Object.entries(part.checks).filter(([, ok]) => !ok).map(([k]) => `${k} ${part.values[k]}`).join(' / ');
  process.stdout.write(`시드 ${w.seed}: ${j.pass ? '통과' : '실패'}${j.pass ? '' : `\n   전체: ${bad(j.full) || '-'}\n   뒤 절반: ${bad(j.wf) || '-'}`}\n`);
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
md.push('세계마다 예시 데이터(26주)를 새로 만들고 게임과 같은 절차를 적용했습니다. 전체 기간과 "앞 절반으로 맞추고 뒤 절반에서 판정" 둘 다 B1~B10을 통과해야 통과입니다. 개발 세계(시드 52, 11~30)는 규칙 값을 고르는 데 썼고, 처음 보는 세계(시드 301~320)는 규칙 값을 고른 뒤 한 번만 돌렸습니다.');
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
md.push('## 처음 보는 세계 이력');
md.push('');
md.push('규칙을 바꾼 뒤 처음 보는 세계로 확인한 기록입니다. 한 번 본 세계는 판정에 다시 쓰지 않습니다. 몇 번 시도했는지 숨기면 결과가 실제보다 좋아 보이므로 모두 남깁니다(Bailey & López de Prado 2014).');
md.push('');
md.push(line(['날짜', '세계', '규칙', '결과']));
md.push(line(['---', '---', '---', '---']));
for (const h of HISTORY) md.push(line(h));
if (!ONLY) md.push(line([new Date().toISOString().slice(0, 10), '시드 301~320', '지금 규칙 (js/config.js)', count('처음 보는')]));
md.push('');
if (WRITE_DOC) writeFileSync(join(ROOT, 'docs', '밸런스_검증.md'), md.join('\n'));
const fails = {};
for (const r of rows) for (const part of [r.j.full, r.j.wf]) for (const [k, ok] of Object.entries(part.checks)) if (!ok) fails[k] = (fails[k] || 0) + 1;
console.log(`\n개발 ${count('개발')}, 처음 보는 ${count('처음 보는')}${WRITE_DOC ? ' → docs/밸런스_검증.md' : ''}`);
console.log('못 넘은 기준(전체·뒤 절반 합계): ' + (Object.entries(fails).map(([k, n]) => `${k} ${n}번`).join(', ') || '없음'));
if (rows[0] && rows[0].j.params && rows[0].j.params.blend != null) console.log('섞는 비중(전체/뒤 절반): ' + rows.map((r) => `${r.seed} ${r.j.params.blend}/${r.j.wfParams ? r.j.wfParams.blend : '-'}`).join(', '));
console.log('4주 상관: ' + rows.map((r) => `${r.seed} ${r.j.full.rhos[3].toFixed(3)}/${r.j.wf.rhos[3].toFixed(3)}`).join(', '));
