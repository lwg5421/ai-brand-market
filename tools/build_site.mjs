// 정적 사이트 만들기: _site/ 에 페이지마다 HTML을 미리 그려 둡니다.
//
//   node tools/build_site.mjs                       # _site/
//   node tools/build_site.mjs --site https://예시/   # 배포 주소를 바꿔서 (기본: 환경 변수 SITE_URL, 없으면 js/config.js의 siteUrl)
//   node tools/build_site.mjs --server              # 서버(Cloudflare Worker)와 같이 배포할 사이트: 기록을 서버에 두고 주간 순위를 엶
//   python tools/make_og.py --pages                 # 그다음 페이지마다 공유 미리보기 그림(_site/og/…)
//
// 만드는 것
//   index.html            첫 화면 (처음 온 사람용 내용 + 이번 주 시장)
//   c/{업종}/              업종 페이지
//   c/{업종}/{브랜드}/      종목 페이지
//   q/{질문}/              질문 페이지 (AI마다 꼽은 브랜드와 순서)
//   sitemap.xml, robots.txt, 404.html, og-pages.json(공유 그림 목록)
//
// 페이지 내용은 브라우저와 같은 코드(js/views.js)로 그립니다. 검색엔진과 자바스크립트 없이 연 사람도 내용을 읽을 수 있고,
// 브라우저에서는 js/app.js가 내 기록에 맞춰 다시 그립니다.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
const opt = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

const load = (file, name) => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx);
  return ctx.window[name];
};
const CFG0 = require('../js/config.js');
const Engine = require('../js/engine.js');
const Views = require('../js/views.js');
const Predict = require('../js/predict.js');
const DATA = load('data/market.js', 'MARKET_DATA');
const BAL = fs.existsSync(path.join(ROOT, 'data/balance.js')) ? load('data/balance.js', 'BALANCE_BY_CAT') : null;
const CFG = Engine.rules(CFG0, BAL);
let SITE = opt('--site') || process.env.SITE_URL || CFG.siteUrl;
const SERVER_MODE = process.argv.includes('--server');
if (!SITE.endsWith('/')) SITE += '/';

const M = Engine.createMarket(DATA, CFG);
const viewsAt = new Map();
const V = (depth) => {
  if (!viewsAt.has(depth)) viewsAt.set(depth, Views.create({ DATA, CFG, E: Engine, M, Predict, root: depth ? '../'.repeat(depth) : './', server: SERVER_MODE, prerender: true }));
  return viewsAt.get(depth);
};
const V0 = V(0);
const { esc } = V0;
const LAST = M.last;
const asOf = DATA.weeks[LAST];
// 예시 데이터에는 실제 브랜드 이름과 지어낸 순위가 함께 있습니다. 검색엔진에 실제 순위처럼 올라가지 않게 막습니다.
const NOINDEX = V0.IS_SAMPLE;

/* ---------- 파일 ---------- */

// 시험을 함께 돌릴 때(tests/run_all.py)는 한 번 만든 _site를 모두가 읽습니다. 하나가 다시 만들면 다른 시험이 읽던 파일이 사라집니다.
if (process.env.SITE_BUILT === '1' && fs.existsSync(path.join(OUT, 'index.html'))) process.exit(0);
fs.rmSync(OUT, { recursive: true, force: true });
const write = (rel, text) => {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const copy = (rel) => {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), f);
};
for (const f of ['css/app.css', 'js/config.js', 'js/engine.js', 'js/pics.js', 'js/predict.js', 'js/views.js', 'js/card.js', 'js/live.js', 'js/community.js', 'js/practice.js', 'js/app.js', 'js/vendor/qrcode.js', 'js/vendor/LICENSE-qrcode-generator.txt', 'data/market.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'fonts/abm-sans.woff2', 'fonts/abm-sans-more.woff2', 'fonts/OFL.txt']) copy(f);
if (BAL) copy('data/balance.js');
// 브라우저가 첫 화면을 열 때마다 시세 8천 개와 시장 천여 개를 다시 세지 않게, 같은 코드로 센 값을 같이 둡니다.
// 데이터나 규칙이 다르면 열쇠(Engine.preKey)가 달라 쓰지 않습니다. 내용이 바뀌면 주소의 ?v=도 바뀝니다.
const PRE_JS = `// 자동 생성 파일입니다 (tools/build_site.mjs). GenRank.com 측정 결과로 이 게임이 계산한 값
window.MARKET_PRE = ${JSON.stringify({
  key: Engine.preKey(DATA, CFG),
  price: DATA.stocks.map((s) => DATA.weeks.map((_, w) => M.price(s, w))),
  predict: V0.PD ? V0.PD.pre() : null,
})};
`;
write('data/pre.js', PRE_JS);
const PRE_V = crypto.createHash('sha256').update(PRE_JS).digest('hex').slice(0, 10);
fs.writeFileSync(path.join(OUT, '.nojekyll'), ''); // GitHub Pages가 _로 시작하는 파일을 숨기지 않게

/* ---------- 페이지 틀 ---------- */

const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%2315171c'/%3E%3Cpath d='M7 21l6-6 4 4 8-9' fill='none' stroke='%23e0323c' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";
const jsonScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
// PC 오른쪽 '보유 종목' 칸 자리를 첫 화면 전에 잡아 둡니다 (규칙은 js/app.js와 같음: 시작했거나 관심·최근 본 종목이 있으면 막대, 1600px 이상이고 닫아 두지 않았으면 칸까지).
// 스타일 파일보다 앞에 둬야 스타일을 기다리느라 페이지 읽기가 멈추지 않습니다 (뒤에 두면 인라인 스크립트가 스타일을 기다림).
const PANEL_BOOT = "(function(){var c=document.documentElement.classList,g=function(k){try{return localStorage.getItem(k)}catch(e){return null}};if(!(g('ai-brand-market.v1')||g('abm.watch')||g('abm.recent')))return;c.add('has-rail');if(g('abm.panel')!=='closed'&&matchMedia('(min-width: 1600px)').matches)c.add('rp-open','rp-push')})()";
// 데이터 파일(압축해 약 0.3MB)이 오기 전의 두 가지 일. 알림은 읽던 화면을 밀거나 가리지 않게 맨 위 막대 안에 띄우고(css #slow-note), 다 받아 그리면(js/app.js) 사라집니다.
//  1. 8초 안에 오지 않으면 받는 중이라고 알립니다.
//  2. 그 전에 사기 같은 버튼을 누르면 바로 알리고 기억해 두었다가(EARLY), 다 받으면 js/app.js가 대신 눌러 줍니다. 느린 휴대폰에서 화면이 보인 뒤 2~3초 동안 눌러도 잃어버리지 않습니다.
const SLOW_NOTE = "(function(d,r){function say(){if(r.dataset.ready||d.getElementById('slow-note'))return;var p=d.createElement('p');p.id='slow-note';p.className='toast show';p.setAttribute('role','status');p.textContent='데이터를 받는 중이에요. 조금만 기다려 주세요.';d.body.appendChild(p)}setTimeout(say,8000);d.addEventListener('click',function(e){var b=!r.dataset.ready&&e.target.closest('button[data-action]');if(!b)return;if(window.EARLY)window.EARLY.classList.remove('is-wait');window.EARLY=b;b.classList.add('is-wait');say()})})(document,document.documentElement)";

// 글꼴: Pretendard에서 이 사이트가 쓰는 글자만 담은 한 파일 (tools/make_font.py). 둘째 파일은 새 글자가 나올 때만 받습니다.
// 다른 글꼴로 먼저 그렸다가 바뀌면 줄이 다시 접혀 화면이 밀립니다. 그래서 글꼴이 오고 지난 답 줄을 맞출 때까지(READY), 길어야 0.3초만 첫 표시를 기다립니다(늦으면 기기 글꼴로 먼저).
// 0.3초를 넘겨 기기 글꼴로 먼저 보일 때도 줄이 다르게 접히지 않도록, 기기 글꼴의 크기를 이 글꼴의 글자 폭에 맞춥니다(ABM Wait: 맑은 고딕은 86%, Noto Sans는 97%. 애플 기기의 기본 글꼴은 폭이 거의 같아 그대로).
// 조각 19개를 CDN에서 받던 때는 조각이 올 때마다 화면 전체를 다시 계산했습니다.
const waitFace = (name, adjust, thin, bold) => [[thin, '45 599'], [bold, '600 930']].map(([names, weight]) => `@font-face{font-family:"${name}";src:${names.map((x) => `local("${x}")`).join(',')};font-weight:${weight};size-adjust:${adjust}%}`).join('');
const WAIT_FACES = waitFace('ABM Wait M', 86, ['Malgun Gothic', 'MalgunGothic'], ['Malgun Gothic Bold', 'MalgunGothicBold'])
  + waitFace('ABM Wait N', 97, ['Noto Sans CJK KR', 'NotoSansCJKkr-Regular', 'Noto Sans KR'], ['Noto Sans CJK KR Bold', 'NotoSansCJKkr-Bold', 'Noto Sans KR Bold']);
const fontHead = (root) => `<link rel="preload" href="${root}fonts/abm-sans.woff2" as="font" type="font/woff2" crossorigin>
  <style>@font-face{font-family:"ABM Sans";src:url("${root}fonts/abm-sans.woff2") format("woff2");font-weight:45 930;font-display:swap}@font-face{font-family:"ABM Sans More";src:url("${root}fonts/abm-sans-more.woff2") format("woff2");font-weight:45 930;font-display:swap}${WAIT_FACES}.font-wait body{visibility:hidden}</style>
  <script>(function(d,h){var n=0,t=setTimeout(go,300);h.classList.add('font-wait');function go(){clearTimeout(t);h.classList.remove('font-wait')}window.READY=function(){if(++n===2)go()};d.fonts&&d.fonts.load?d.fonts.load('700 16px "ABM Sans"').then(READY,READY):READY()})(document,document.documentElement)</script>`;
// 본문 바로 뒤: 글꼴까지 오면 첫 화면을 보여 줍니다.
// 주소에 #이 있거나 새로 고침·뒤로 가기로 왔으면 스크롤 자리가 맞아야 하므로 아래 칸도 처음부터 다 계산합니다(settling 없앰).
const FIT_FIRST = `(function(a,n){if(location.hash||(n&&n.type!=='navigate'))a.classList.remove('settling')})(document.getElementById('app'),performance.getEntriesByType&&performance.getEntriesByType('navigation')[0]);READY()`;

function page({ rel, depth, kind, key, id, slug, body, meta, og, crumbs, hasCta }) {
  const root = depth ? '../'.repeat(depth) : './';
  const url = SITE + rel;
  const ld = crumbs && crumbs.length ? `<script type="application/ld+json">${jsonScript({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + href })),
  })}</script>` : '';
  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <script>${PANEL_BOOT}</script>
  <title>${esc(meta.title)}</title>
  <meta name="description" content="${esc(meta.description)}">
  <link rel="canonical" href="${esc(url)}">${NOINDEX ? '\n  <meta name="robots" content="noindex">' : ''}
  <meta name="theme-color" content="#f4f5f8">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="AI 브랜드 증시">
  <meta property="og:locale" content="ko_KR">
  <meta property="og:title" content="${esc(meta.title)}">
  <meta property="og:description" content="${esc(meta.description)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:image" content="${esc(SITE + og)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(meta.title)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="${ICON}">
  <link rel="manifest" href="${root}manifest.webmanifest">
  <link rel="apple-touch-icon" href="${root}icons/apple-touch-icon.png">
  ${fontHead(root)}
  <link rel="stylesheet" href="${root}css/app.css">
  ${ld}
</head>
<body>
  <main id="app" class="app${hasCta ? ' has-cta' : ''} settling" data-page="${kind === 'stock' ? 'stock' : ''}">${body}</main>
  <script>${FIT_FIRST}</script>
  <div id="sheet-root"></div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <noscript><p class="notice" style="margin:0">사고팔기와 내 자산은 자바스크립트를 켜야 쓸 수 있어요.</p></noscript>
  <script>${SLOW_NOTE}</script>
  <script>window.PAGE = ${jsonScript({ kind, key, id, slug, root })}; window.SITE = ${jsonScript({ api: SERVER_MODE })};</script>
  <script src="${root}js/config.js"></script>
  <script src="${root}data/market.js"></script>
  ${BAL ? `<script src="${root}data/balance.js"></script>` : ''}
  <script src="${root}data/pre.js?v=${PRE_V}"></script>
  <script src="${root}js/engine.js"></script>
  <script src="${root}js/pics.js"></script>
  <script src="${root}js/predict.js"></script>
  <script src="${root}js/views.js"></script>
  <script src="${root}js/card.js"></script>
  <script src="${root}js/live.js"></script>
  <script src="${root}js/community.js"></script>
  <script src="${root}js/practice.js"></script>
  <script src="${root}js/app.js"></script>
</body>
</html>
`;
  write(rel ? rel + 'index.html' : 'index.html', html);
  pages.push({ rel, og });
}

/* ---------- 페이지 만들기 ---------- */

const pages = [];
const ogList = []; // make_og.py가 그릴 그림
const priceSeries = (s) => V0.priceSeries(s, LAST).slice(-12).map((p) => p.v);

// 첫 화면
page({ rel: '', depth: 0, kind: 'home', body: V0.viewHomeGuest({ tab: 'up' }), meta: V0.meta('home'), og: 'og/home.png' });
// 첫 화면의 공유 그림: 첫 화면 맨 위와 같은 질문·물음·보기·값 (데이터가 바뀌면 같이 바뀜)
{
  const mk = V0.PD && V0.heroMarket();
  const ch = V0.PD && V0.PD.churnSpan(1, LAST);
  ogList.push({
    file: 'og/home.png', kind: 'home', title: '다음 주 AI의 답을 미리 사는 증시',
    sub: ch && ch.n ? `같은 질문에도 AI의 첫 번째 답은 매주 10개 중 ${Math.round(ch.share * 10)}개꼴로 바뀌어요.` : '', rule: [V0.PD_SAY.stake, V0.PD_SAY.give],
    ...(mk ? { q: mk.q.text, ask: `다음 주 ${V0.aiName(mk.mi)}의 첫 번째 답은?`, opts: mk.opts.map((o) => ({ name: o.name, tag: V0.pdWho(mk, o), px: o.px })) } : {}),
  });
}

// AI 변덕 지수 (측정 주가 모자라면 만들지 않음)
const VX = V0.vixData();
if (VX) {
  const rel = V0.link.paths.vix();
  page({
    rel, depth: 1, kind: 'vix', og: 'og/vix.png',
    body: V(1).viewVix(V(1).guestCtx()),
    meta: V0.meta('vix'),
    crumbs: [['AI 브랜드 증시', ''], ['AI 변덕 지수', rel]],
  });
  ogList.push({
    file: 'og/vix.png', kind: 'AI 변덕 지수', title: `AI 변덕 지수 ${VX.now.v.toFixed(1)} (지난주 ${VX.prev.v.toFixed(1)})`,
    sub: `같은 질문을 같은 AI에게 다시 물은 ${VX.now.n.toLocaleString('ko-KR')}쌍 가운데 ${VX.now.ch.toLocaleString('ko-KR')}쌍의 첫 번째 답이 바뀌었어요`, week: V0.measured(LAST),
    rows: V0.PD.vixByAi(LAST).sort((a, b) => b.v - a.v || a.mi - b.mi).slice(0, 4).map((x) => ({ name: V0.aiName(x.mi), note: x.v.toFixed(1) })),
  });
}

// AI끼리 따라가는 답 (막대를 그릴 만큼 센 칸이 모자라면 만들지 않음)
const SP = V0.spreadStats();
if (SP) {
  const rel = V0.link.paths.spread();
  page({
    rel, depth: 1, kind: 'spread', og: 'og/spread.png',
    body: V(1).viewSpread(V(1).guestCtx()),
    meta: V0.meta('spread'),
    crumbs: [['AI 브랜드 증시', ''], ['AI끼리 따라가는 답', rel]],
  });
  const pc = (b) => `${Math.round((b.win / b.n) * 100)}%`;
  ogList.push({
    file: 'og/spread.png', kind: 'AI끼리 따라가는 답', title: 'AI는 다른 AI를 따라간다',
    sub: `지난주 다른 AI가 먼저 말한 브랜드를 다음 주 따라 말한 비율 (${SP.sp.n.toLocaleString('ko-KR')}건)`, week: V0.measured(LAST), max: 1, // 비율이라 칸 전체가 100%
    bars: SP.bins.slice().reverse().map((b) => ({ name: b.k === 0 ? '아무 AI도 안 말함' : `다른 AI ${b.k}곳${b.k === SP.top.k && b.k === DATA.models.length - 1 ? ' 모두' : ''}`, v: b.win / b.n, text: pc(b) })),
  });
}
// 업종
for (const c of DATA.categories) {
  const rel = V0.link.paths.cat(c.key);
  const og = `og/c/${c.key}.png`;
  const top = M.ranking(c.key, LAST).filter((s) => s.ranks[LAST] <= CFG.listTop);
  page({
    rel, depth: 2, kind: 'cat', key: c.key, og,
    body: V(2).viewCategory(V(2).guestCtx(), c.key),
    meta: V0.meta('cat', c.key),
    crumbs: [['AI 브랜드 증시', ''], [c.name, rel]],
  });
  // 공유 그림: 그 업종 질문의 다음 주 시장(업종 페이지 맨 위 카드와 같은 것). 없으면 시세 1~3위
  const cmk = V0.PD && V0.catMarket(c.key);
  ogList.push(cmk ? ogMarket(og, '업종', c.name, cmk, `‘${cmk.q.text}’ 다음 주 ${V0.aiName(cmk.mi)}의 첫 번째 답은?`) : {
    file: og, kind: '업종', title: c.name, sub: c.question || '', week: V0.measured(LAST),
    rows: top.slice(0, 3).map((s) => ({ name: s.name, price: V0.won(M.price(s, LAST)), change: M.change(s, LAST) })),
  });
}

// 종목
for (const s of DATA.stocks) {
  if (!M.catByKey.has(s.cat) || M.price(s, LAST) == null) continue;
  const c = M.catByKey.get(s.cat);
  const rel = V0.link.paths.stock(s);
  const og = `og/c/${s.cat}/${V0.slugOf(s)}.png`;
  page({
    rel, depth: 3, kind: 'stock', key: s.cat, id: s.id, og, hasCta: true,
    body: V(3).viewStock(V(3).guestCtx(), s.id),
    meta: V0.meta('stock', s.id),
    crumbs: [['AI 브랜드 증시', ''], [c.name, V0.link.paths.cat(s.cat)], [s.name, rel]],
  });
  const rank = s.ranks[LAST];
  ogList.push({
    file: og, kind: c.name, title: s.name, week: V0.measured(LAST),
    price: V0.won(M.price(s, LAST)), change: M.change(s, LAST),
    sub: rank != null ? `${V0.IS_SAMPLE ? '예시 순위' : 'GenRank'} ${rank}위` : '순위권 밖', series: priceSeries(s),
  });
}

// 질문
for (const q of DATA.questions || []) {
  const c = M.catByKey.get(q.cat);
  const rel = V0.link.paths.question(q.slug);
  const og = `og/q/${q.slug}.png`;
  page({
    rel, depth: 2, kind: 'question', slug: q.slug, og,
    body: V(2).viewQuestion(q.slug),
    meta: V0.meta('question', q.slug),
    crumbs: [['AI 브랜드 증시', ''], ...(c ? [[c.name, V0.link.paths.cat(q.cat)]] : []), ['질문', rel]],
  });
  // 공유 그림: 이 질문에서 값이 가장 고르게 나뉜 AI의 다음 주 시장. 시장이 없으면 여러 AI가 함께 꼽은 브랜드
  const pq = V0.PD && V0.PD.bySlug.get(q.slug);
  const qmk = pq ? DATA.models.map((_, mi) => V0.PD.market(pq, mi, V0.PD.NEXT)).filter(Boolean)
    .sort((a, b) => Math.max(...a.opts.map((o) => o.px)) - Math.max(...b.opts.map((o) => o.px)))[0] : null;
  ogList.push(qmk ? ogMarket(og, c ? `${c.name} 질문` : '질문', q.text, qmk, `다음 주 ${V0.aiName(qmk.mi)}의 첫 번째 답은?`) : {
    file: og, kind: c ? `${c.name} 질문` : '질문', title: q.text, week: q.week ? `${V0.weekDate(q.week)} 주 답변` : V0.measured(LAST),
    rows: V0.agreeList(q).slice(0, 3).map((e) => ({ name: e.name, note: `AI ${e.n}곳이 꼽음` })),
  });
}

// 공유 그림 한 장: 다음 주 AI의 답 보기와 값 (tools/make_og.py가 그림)
function ogMarket(file, kind, title, mk, who) {
  return { file, kind, title, who, week: `${V0.weekDate(V0.PD.weekOf(V0.PD.NEXT))} 주 예측, 맞으면 1만 원`, opts: mk.opts.map((o) => ({ name: o.name, px: o.px })) };
}

// 찾을 수 없는 주소 (어느 깊이에서 열릴지 몰라서 절대 경로를 씁니다)
// GitHub Pages는 /저장소이름/ 아래, 서버(Cloudflare Worker)는 도메인 맨 앞(/)에서 열립니다.
const base = SERVER_MODE ? '/' : new URL(SITE).pathname;
write('404.html', `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>찾을 수 없어요 | AI 브랜드 증시</title><meta name="robots" content="noindex">${fontHead(base)}<link rel="stylesheet" href="${base}css/app.css"></head>
<body><main class="app"><section class="sec" style="padding-top:48px"><h1>찾을 수 없는 주소예요</h1>
<p>종목이 순위권 밖으로 나갔거나 주소가 바뀌었을 수 있어요.</p><a class="btn block" href="${base}">시장으로 가기</a></section></main><script>READY()</script></body></html>
`);

// 검색엔진용 목록
const lastmod = asOf;
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${esc(SITE + p.rel)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n')}
</urlset>
`);
write('robots.txt', NOINDEX
  ? '# 예시 데이터로 만든 사이트라 검색엔진에 올리지 않습니다. 실제 데이터로 다시 만들면 열립니다.\nUser-agent: *\nDisallow: /\n'
  : `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
write('og-pages.json', JSON.stringify({ sample: V0.IS_SAMPLE, items: ogList }, null, 1));

console.log(`_site/ 에 페이지 ${pages.length}개 (업종 ${DATA.categories.length}, 종목 ${pages.filter((p) => p.rel.split('/').length === 4).length}, 질문 ${(DATA.questions || []).length}), 주소 ${SITE}`);
if (NOINDEX) console.log('예시 데이터라서 검색엔진에 올리지 않게 했어요(noindex). 실제 데이터(node tools/fetch_genrank.mjs)로 다시 만들면 풀립니다.');
console.log(`공유 그림 ${ogList.length}개는 python tools/make_og.py --pages 로 그립니다.`);
