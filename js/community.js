/*
 * 커뮤니티: 전체 게시판 하나. 주제(예측·질문·정보·자유)와 종목 태그(최대 3개)를 달아 글을 씁니다.
 * - 화면: 글 목록(주제·종목으로 거르기), 글 보기와 댓글, 글쓰기 시트, 종목 화면의 '이 종목 이야기'
 * - 저장소: 지금은 미리보기(이 컴퓨터, 예시 글)만 있습니다. 서버를 붙이면 같은 모양의 API로 바꿉니다.
 * - 글에는 링크·전화번호·이메일을 쓸 수 없고, 욕설은 막습니다. 신고가 3번 쌓이면 글이 가려집니다.
 * 화면에 넣는 모든 글자는 esc()를 거칩니다(다른 사람이 쓴 글).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Community = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TOPICS = [
    { key: 'predict', name: '예측' },
    { key: 'question', name: '질문' },
    { key: 'info', name: '정보' },
    { key: 'free', name: '자유' },
  ];
  const TOPIC_NAME = new Map(TOPICS.map((t) => [t.key, t.name]));
  const MAX_LEN = 500;
  const MAX_TAGS = 3;
  const HIDE_AT = 3; // 신고 3번이면 가림

  /* ---------- 글 검사 (서버도 같은 규칙을 씁니다) ---------- */

  const LINK = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|kr|co|io|me|ly|gg|xyz|app|dev|site|link|shop|info|biz|tv)\b)/i;
  const PHONE = /(01[016789]|0[2-6][0-9]?|070)[\s.-]?\d{3,4}[\s.-]?\d{4}/;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  // 흔한 욕설. 사이에 띄어쓰기·숫자·기호를 넣어도 찾습니다. '시발점'처럼 뜻이 다른 말은 먼저 지웁니다.
  const BAD = ['시발', '씨발', '씨바', '시바', 'ㅅㅂ', 'ㅆㅂ', '병신', 'ㅂㅅ', '개새', '새끼', '좆', '존나', '좃', '지랄', 'ㅈㄹ', '미친놈', '미친년', '닥쳐', '꺼져', '느금', '니애미', '애미', '애비', '엠창', '썅', '씹'];
  const OK_WORDS = ['시발점', '시발역', '시발택시', '애비뉴'];

  function cleanText(s) {
    return String(s == null ? '' : s)
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // 결과: { text } 또는 { err: 이유 }
  function checkText(raw, max = MAX_LEN) {
    const text = cleanText(raw);
    const n = Array.from(text).length;
    if (n < 2) return { err: '두 글자 이상 써 주세요.' };
    if (n > max) return { err: `${max}자까지 쓸 수 있어요.` };
    if (EMAIL.test(text) || PHONE.test(text)) return { err: '전화번호나 이메일은 쓸 수 없어요.' }; // 이메일 주소도 링크처럼 보여서 먼저 봅니다
    if (LINK.test(text)) return { err: '링크는 붙일 수 없어요. 종목 태그로 이야기해 주세요.' };
    let flat = text.toLowerCase();
    for (const w of OK_WORDS) flat = flat.split(w).join('');
    flat = flat.replace(/[\s0-9_.,!?~\-*+/\\|'"`^()[\]{}<>@#$%&=:;]/g, '');
    if (BAD.some((w) => flat.includes(w))) return { err: '욕설이나 남을 깎아내리는 말은 쓸 수 없어요.' };
    return { text };
  }

  /* ---------- 미리보기 저장소 (이 컴퓨터, 예시 글) ---------- */

  function previewStore(opts) {
    const { M, me } = opts;
    const KEY = 'abm.preview.comm';
    const LAST = M.last;
    const listed = M.listed(LAST);
    const hot = listed.filter((s) => (s.ranks[LAST] || 99) <= 2);
    const pickHot = (i) => hot[(i * 7 + 3) % Math.max(1, hot.length)];
    const now = () => Date.now();
    // 받침에 맞는 조사 (예: 받침 있으면 '은', 없으면 '는'). 한글이 아니면 받침 없는 쪽
    const josa = (w, a, b) => {
      const c = String(w).trim().slice(-1).charCodeAt(0);
      return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b);
    };
    let db;
    try { db = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { db = null; }
    if (!db || !Array.isArray(db.posts)) {
      const a = pickHot(0), d = pickHot(3), e = pickHot(4);
      // 같은 업종의 1, 2위 (나눠 산 이야기)
      const cat = a ? a.cat : null;
      const b = listed.find((s) => s.cat !== cat && s.ranks[LAST] === 1) || null;
      const c = b ? listed.find((s) => s.cat === b.cat && s.ranks[LAST] === 2) || null : null;
      const nm = (s) => (s ? s.name : '1위 종목');
      const catName = (s) => (s ? M.catByKey.get(s.cat).name : '업종');
      const seed = [
        ['순위탐험대', 'predict', `${nm(a)}, 다음 주에 더 오를 것 같아요. 이번 주 질문 몇 개에서 새로 언급되기 시작했어요.`, [a], 38],
        ['월요일만기다림', 'question', '기준가는 월요일 아침에 바뀌는 거죠? 일요일에 산 건 어떻게 되나요?', [], 74],
        ['AI읽는사람', 'info', 'GenRank 순위는 최근 4주를 합쳐서 매긴대요. 한 주만 튄 종목은 4주 뒤에 빠지니까 조심하세요.', [], 125],
        ['조용한매수', 'predict', c ? `${catName(b)}에서 ${nm(b)}, ${nm(c)} 둘 다 담았어요. 같은 업종 안에서 1, 2위가 자주 바뀌는 편이라 나눠 샀어요.` : `${josa(nm(b), '을', '를')} 조금 담았어요. 1위 자리가 자주 바뀌는 업종이라 조심스럽게요.`, [b, c], 210],
        ['첫주차', 'free', '첫 주에 AI 지수보다 1%p 앞섰어요. 생각보다 재밌네요.', [], 320],
        ['데이터덕후', 'info', `${josa(nm(d), '은', '는')} AI마다 의견이 갈려요. 종목 화면 아래에 AI별 의견이 있으니 보고 사세요.`, [d], 460],
        ['반대로간다', 'predict', `${josa(nm(e), '은', '는')} 지난주에 많이 올라서 이번 주는 쉬어 갈 것 같아요.`, [e], 610],
      ];
      db = { seq: 100, posts: [], comments: [] };
      seed.forEach(([nick, topic, body, stocks, ago], i) => {
        const id = ++db.seq;
        db.posts.push({ id, nick, topic, body, at: now() - ago * 60000, stocks: stocks.filter(Boolean).map((s, k) => ({ id: s.id, held: (i + k) % 2 === 0 })), reports: 0, mine: false, removed: false });
      });
      const p1 = db.posts[1];
      db.comments.push({ id: ++db.seq, post: p1.id, nick: 'AI읽는사람', body: '네, 월요일 아침에 새 결과가 들어오면 바뀌어요. 일요일은 휴장이라 못 사요.', at: p1.at + 9 * 60000, mine: false, reports: 0, removed: false });
      db.comments.push({ id: ++db.seq, post: p1.id, nick: '월요일만기다림', body: '감사해요!', at: p1.at + 15 * 60000, mine: false, reports: 0, removed: false });
      save();
    }
    function save() { try { sessionStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* 미리보기라 저장 못 해도 됨 */ } }
    const visible = (p) => !p.removed && p.reports < HIDE_AT;
    const count = (pid) => db.comments.filter((c) => c.post === pid && !c.removed && c.reports < HIDE_AT).length;
    const out = (p) => Object.assign({}, p, { comments: count(p.id) });
    const delay = (v) => new Promise((r) => setTimeout(() => r(v), 120));
    const fail = (msg) => Promise.reject(Object.assign(new Error(msg), { status: 400 }));

    return {
      kind: 'preview',
      list({ topic, stock, before } = {}) {
        let L = db.posts.filter(visible).sort((x, y) => y.id - x.id);
        if (topic) L = L.filter((p) => p.topic === topic);
        if (stock) L = L.filter((p) => p.stocks.some((t) => t.id === stock));
        if (before) L = L.filter((p) => p.id < before);
        const page = L.slice(0, 20);
        return delay({ posts: page.map(out), next: L.length > 20 ? page[page.length - 1].id : null });
      },
      get(id) {
        const p = db.posts.find((x) => x.id === id);
        if (!p || p.removed) return Promise.reject(Object.assign(new Error('지워졌거나 없는 글이에요.'), { status: 404 }));
        if (p.reports >= HIDE_AT) return Promise.reject(Object.assign(new Error('신고가 많아 가려진 글이에요.'), { status: 410 }));
        const comments = db.comments.filter((c) => c.post === id && !c.removed && c.reports < HIDE_AT).sort((a, b) => a.id - b.id);
        return delay({ post: out(p), comments });
      },
      create({ body, topic, stocks }) {
        const chk = checkText(body);
        if (chk.err) return fail(chk.err);
        if (!TOPIC_NAME.has(topic)) return fail('주제를 골라 주세요.');
        const pf = me().pf;
        const p = { id: ++db.seq, nick: me().nick, topic, body: chk.text, at: now(), stocks: (stocks || []).slice(0, MAX_TAGS).map((id) => ({ id, held: !!(pf && pf.pos[id]) })), reports: 0, mine: true, removed: false };
        db.posts.push(p);
        save();
        return delay({ post: out(p) });
      },
      remove(id) { const p = db.posts.find((x) => x.id === id && x.mine); if (p) { p.removed = true; save(); } return delay({ ok: true }); },
      report(id) { const p = db.posts.find((x) => x.id === id); if (p && !p.mine) { p.reports++; save(); } return delay({ ok: true }); },
      comment(id, body) {
        const chk = checkText(body, 300);
        if (chk.err) return fail(chk.err);
        const c = { id: ++db.seq, post: id, nick: me().nick, body: chk.text, at: now(), mine: true, reports: 0, removed: false };
        db.comments.push(c);
        save();
        return delay({ comment: c });
      },
      removeComment(id) { const c = db.comments.find((x) => x.id === id && x.mine); if (c) { c.removed = true; save(); } return delay({ ok: true }); },
      reportComment(id) { const c = db.comments.find((x) => x.id === id); if (c && !c.mine) { c.reports++; save(); } return delay({ ok: true }); },
      // 미리보기: 가끔 다른 사람이 새 글을 쓴 것처럼 (실시간 알림 화면 확인용)
      simulate(onPost) {
        const pool = [
          ['주말투자자', 'question', '휴장인 일요일에도 실시간 가격은 움직이나요?'],
          ['순위탐험대', 'predict', `${hot[5] ? hot[5].name : '이 종목'} 이번 주 AI 답변에 자주 나와요. 조금 담아 봤어요.`, hot[5]],
          ['AI읽는사람', 'info', '평일 가격은 참가자 거래로 움직이고, 순위는 기준가로만 매긴대요.'],
          ['첫주차', 'free', '실시간으로 숫자 바뀌는 거 보는 재미가 있네요.'],
        ];
        let i = 0;
        const t = setInterval(() => {
          const [nick, topic, body, s] = pool[i++ % pool.length];
          const p = { id: ++db.seq, nick, topic, body, at: now(), stocks: s ? [{ id: s.id, held: true }] : [], reports: 0, mine: false, removed: false };
          db.posts.push(p);
          save();
          onPost(out(p));
        }, 45000);
        return () => clearInterval(t);
      },
    };
  }

  /* ---------- 화면 ---------- */

  // deps: { V, M, CFG, store, me(): { nick, pf } | null, toast, openSheet, closeSheet, render, isStart() }
  function create(deps) {
    const { V, M, store } = deps;
    const { esc, won, ICON, link } = V;
    const state = { topic: '', fresh: 0, cache: null };
    const subs = new Set();

    function ago(t) {
      const s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return '방금';
      if (s < 3600) return `${Math.floor(s / 60)}분 전`;
      if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
      if (s < 172800) return '어제';
      const d = new Date(t + 9 * 3600e3);
      return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
    }
    // 닉네임 첫 글자 동그라미: 색은 닉네임으로 정해서 같은 사람은 늘 같은 색
    const FAMS = ['sand', 'teal', 'slate', 'mauve', 'sage', 'stone'];
    function who(nick) {
      let h = 0;
      for (const ch of String(nick)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
      return `<span class="who-pic" data-fam="${FAMS[h % FAMS.length]}" aria-hidden="true">${esc(Array.from(String(nick || '?'))[0])}</span>`;
    }
    const bodyHtml = (t) => esc(t).replace(/\n/g, '<br>');
    function tagChips(post) {
      if (!post.stocks || !post.stocks.length) return '';
      return `<div class="post-tags">${post.stocks.map((t) => {
        const s = M.stockById.get(t.id);
        if (!s) return '';
        return `<a class="tag" href="${esc(link.stock(s))}">${V.pic(s.cat)}<span>${esc(s.name)}</span>${t.held ? '<em>보유</em>' : ''}</a>`;
      }).join('')}</div>`;
    }
    function postItem(p, full) {
      const href = link.community('/p/' + p.id);
      return `<li class="post" data-post="${p.id}">
        <div class="post-head">${who(p.nick)}
          <p class="post-who"><strong>${esc(p.nick)}</strong><span>${esc(ago(p.at))}</span></p>
          <span class="topic-chip" data-topic="${esc(p.topic)}">${esc(TOPIC_NAME.get(p.topic) || '자유')}</span>
          <button class="icon-btn sm" type="button" data-action="comm-menu" data-kind="post" data-id="${p.id}" data-mine="${p.mine ? 1 : 0}" aria-label="글 메뉴">${ICON.more}</button>
        </div>
        ${full ? `<p class="post-body">${bodyHtml(p.body)}</p>` : `<a class="post-body" href="${esc(href)}">${bodyHtml(p.body)}</a>`}
        ${tagChips(p)}
        ${full ? '' : `<a class="post-foot" href="${esc(href)}">${ICON.comment}<span>댓글 <span class="num">${p.comments || 0}</span></span></a>`}
      </li>`;
    }

    function previewNote() {
      return store.kind === 'preview' ? '<p class="notice" role="note">미리보기예요. 이 컴퓨터에만 있는 예시 글이고, 다른 사람에게 보이지 않아요.</p>' : '';
    }

    // 목록: parts = ['community'] | ['community', 's', 종목]
    function viewFeed(parts) {
      const stockId = parts[1] === 's' ? parts[2] : null;
      const s = stockId ? M.stockById.get(stockId) : null;
      const chips = [{ key: '', name: '전체' }].concat(TOPICS).map((t) => `<button type="button" class="chip" data-action="comm-topic" data-topic="${t.key}" aria-pressed="${state.topic === t.key}">${esc(t.name)}</button>`).join('');
      return `${V.topbar('커뮤니티', s ? link.community() : null)}${previewNote()}
        ${V.cols(`<section class="sec comm-head">
          ${s ? `<p class="comm-filter">${V.pic(s.cat)}<strong>${esc(s.name)}</strong> 이야기만 보는 중 <a class="link-btn small" href="${esc(link.community())}">전체 보기</a></p>` : '<p class="comm-lead">종목 예측과 궁금한 점을 나눠요. 주제와 종목 태그를 달면 찾기 쉬워요.</p>'}
          <div class="chips-row" role="group" aria-label="주제로 거르기">${chips}</div>
        </section>
        <button type="button" class="new-posts" data-action="comm-fresh" hidden>새 글 보기</button>
        <section class="sec feed" aria-live="polite"><ul class="posts" data-slot="feed"><li class="post-skel" aria-hidden="true"></li><li class="post-skel" aria-hidden="true"></li></ul>
          <button type="button" class="btn block soft" data-action="comm-more" hidden>더 보기</button>
        </section>`, `<section class="sec comm-rules">
          <h2 class="sec-title">함께 지켜요</h2>
          <ul class="plain small">
            <li>링크, 전화번호, 이메일은 쓸 수 없어요.</li>
            <li>욕설과 남을 깎아내리는 말은 막혀요.</li>
            <li>신고가 ${HIDE_AT}번 쌓이면 글이 가려져요.</li>
            <li>투자 권유가 아니라 게임 이야기예요. 가상 돈으로만 해요.</li>
          </ul>
        </section>`)}
        <button type="button" class="fab" data-action="comm-write"${stockId ? ` data-stock="${esc(stockId)}"` : ''}>${ICON.pencil}<span>글쓰기</span></button>
        ${V.tabbar('community')}`;
    }

    function viewPost(id) {
      return `${V.topbar('글', link.community())}${previewNote()}
        <section class="sec post-full" data-slot="post" data-id="${id}"><p class="empty">불러오는 중이에요.</p></section>
        <section class="sec comments" data-slot="comments" hidden></section>
        ${V.tabbar('community')}`;
    }

    function view(parts) {
      if (parts[1] === 'p' && Number(parts[2])) return viewPost(Number(parts[2]));
      return viewFeed(parts);
    }

    let nextCursor = null;
    async function loadFeed(root, parts, more) {
      const ul = root.querySelector('[data-slot="feed"]');
      if (!ul) return;
      const stock = parts[1] === 's' ? parts[2] : null;
      try {
        const r = await store.list({ topic: state.topic || null, stock, before: more ? nextCursor : null });
        nextCursor = r.next;
        const html = r.posts.map((p) => postItem(p)).join('');
        if (more) ul.insertAdjacentHTML('beforeend', html);
        else ul.innerHTML = html || `<li class="empty-post"><p class="empty">${state.topic ? '이 주제의 글이 아직 없어요.' : '아직 글이 없어요.'} 첫 글을 써 보세요.</p></li>`;
        const btn = root.querySelector('[data-action="comm-more"]');
        if (btn) btn.hidden = !r.next;
      } catch (e) {
        ul.innerHTML = `<li><p class="empty">${esc(e.message || '글을 불러오지 못했어요.')}</p></li>`;
      }
    }

    async function loadPost(root, id) {
      const box = root.querySelector('[data-slot="post"]');
      const cbox = root.querySelector('[data-slot="comments"]');
      if (!box) return;
      try {
        const r = await store.get(id);
        box.innerHTML = `<ul class="posts">${postItem(r.post, true)}</ul>`;
        cbox.hidden = false;
        cbox.innerHTML = `<h2 class="sec-title">댓글 <span class="num">${r.comments.length}</span></h2>
          ${r.comments.length ? `<ul class="cmts">${r.comments.map((c) => `<li class="cmt">${who(c.nick)}
            <div class="cmt-main"><p class="post-who"><strong>${esc(c.nick)}</strong><span>${esc(ago(c.at))}</span></p><p class="cmt-body">${bodyHtml(c.body)}</p></div>
            <button class="icon-btn sm" type="button" data-action="comm-menu" data-kind="comment" data-id="${c.id}" data-mine="${c.mine ? 1 : 0}" aria-label="댓글 메뉴">${ICON.more}</button>
          </li>`).join('')}</ul>` : '<p class="empty">첫 댓글을 남겨 보세요.</p>'}
          ${deps.me() ? `<form class="cmt-form" data-form="comment" data-id="${id}" novalidate>
            <label class="visually-hidden" for="cmt-in">댓글</label>
            <textarea id="cmt-in" name="body" rows="1" maxlength="300" placeholder="댓글을 남겨 보세요"></textarea>
            <button class="btn small" type="submit">등록</button>
          </form><p class="form-error" id="cmt-err" role="alert"></p>` : `<p class="small muted">댓글을 쓰려면 <a href="${esc(link.start(''))}" data-action="start">먼저 시작해 주세요</a>.</p>`}`;
      } catch (e) {
        box.innerHTML = `<p class="empty">${esc(e.message)}</p><a class="btn block soft" href="${esc(link.community())}">목록으로</a>`;
        cbox.hidden = true;
      }
    }

    // 종목 화면의 '이 종목 이야기' (최근 3개)
    async function loadStockTalk(slot) {
      const id = slot.dataset.id;
      const s = M.stockById.get(id);
      if (!s) return;
      slot.innerHTML = `<div class="sec-head"><h2 class="sec-title">이 종목 이야기</h2><button type="button" class="link-btn small" data-action="comm-write" data-stock="${esc(id)}">글쓰기</button></div><ul class="posts" data-slot="talk"></ul>`;
      try {
        const r = await store.list({ stock: id });
        const ul = slot.querySelector('[data-slot="talk"]');
        ul.innerHTML = r.posts.length
          ? r.posts.slice(0, 3).map((p) => postItem(p)).join('')
          : `<li class="empty-post"><p class="empty">아직 ${esc(s.name)} 이야기가 없어요. 첫 글을 써 보세요.</p></li>`;
        if (r.posts.length > 3) slot.insertAdjacentHTML('beforeend', `<a class="btn block soft" href="${esc(link.community('/s/' + encodeURIComponent(id)))}">${esc(s.name)} 이야기 모두 보기</a>`);
      } catch (e) { /* 이야기를 못 불러와도 종목 화면은 그대로 */ }
    }

    function after(root, parts) {
      if (parts && parts[0] === 'community') {
        if (parts[1] === 'p') loadPost(root, Number(parts[2]));
        else { state.fresh = 0; loadFeed(root, parts); }
      }
      root.querySelectorAll('[data-slot="stock-talk"]').forEach(loadStockTalk);
    }

    /* ---------- 글쓰기 시트 ---------- */

    function openWriter(opener, preStock) {
      const me = deps.me();
      if (!me) { deps.toast('글을 쓰려면 먼저 시작해 주세요.'); return; }
      let tags = preStock && M.stockById.has(preStock) ? [preStock] : [];
      let topic = '';
      const tagHtml = () => tags.map((id) => {
        const s = M.stockById.get(id);
        return `<span class="tag on">${V.pic(s.cat)}<span>${esc(s.name)}</span><button type="button" data-untag="${esc(id)}" aria-label="${esc(s.name)} 태그 빼기">${ICON.close}</button></span>`;
      }).join('');
      deps.openSheet(`<h2 id="sheet-title">글쓰기</h2>
        <form data-form="post" novalidate>
          <div class="chips-row" role="radiogroup" aria-label="주제">${TOPICS.map((t) => `<button type="button" class="chip" role="radio" aria-checked="false" data-topic="${t.key}">${esc(t.name)}</button>`).join('')}</div>
          <label class="visually-hidden" for="post-in">내용</label>
          <textarea id="post-in" name="body" rows="5" maxlength="${MAX_LEN}" placeholder="이번 주 어떤 종목이 오를 것 같나요? 이유를 함께 쓰면 더 좋아요."></textarea>
          <p class="count small muted"><span id="post-n">0</span>/${MAX_LEN}</p>
          <div class="tag-pick">
            <div class="tag-list" id="tag-list">${tagHtml()}</div>
            <label class="visually-hidden" for="tag-in">종목 태그 찾기</label>
            <input id="tag-in" type="search" autocomplete="off" placeholder="종목 태그 달기 (${MAX_TAGS}개까지)" aria-describedby="tag-help">
            <ul class="tag-hits" id="tag-hits" role="listbox" aria-label="찾은 종목"></ul>
            <p class="small muted" id="tag-help" style="margin:6px 0 0">가진 종목을 태그하면 '보유' 표시가 붙어요.</p>
          </div>
          <p class="form-error" id="post-err" role="alert"></p>
          <button class="btn block" type="submit" id="post-go" disabled>올리기</button>
        </form>`, (sheet) => {
        const ta = sheet.querySelector('#post-in');
        const go = sheet.querySelector('#post-go');
        const err = sheet.querySelector('#post-err');
        const tagIn = sheet.querySelector('#tag-in');
        const hits = sheet.querySelector('#tag-hits');
        const NEED_TOPIC = '위에서 주제를 하나 골라 주세요.';
        const update = () => {
          sheet.querySelector('#post-n').textContent = Array.from(ta.value).length;
          const enough = cleanText(ta.value).length >= 2;
          go.disabled = !topic || !enough;
          // 글을 썼는데 주제를 안 골랐으면 왜 못 올리는지 알려 줌
          if (!topic && enough) err.textContent = NEED_TOPIC;
          else if (err.textContent === NEED_TOPIC) err.textContent = '';
        };
        sheet.querySelector('[role="radiogroup"]').addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-topic]');
          if (!b) return;
          topic = b.dataset.topic;
          sheet.querySelectorAll('[role="radiogroup"] [data-topic]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
          update();
        });
        ta.addEventListener('input', () => { err.textContent = ''; update(); });
        // 이번 주 상장 종목을 먼저, 그다음 나머지
        const listedIds = new Set(M.listed(M.last).map((x) => x.id));
        const pool = [...M.stockById.values()].sort((x, y) => (listedIds.has(y.id) ? 1 : 0) - (listedIds.has(x.id) ? 1 : 0));
        tagIn.addEventListener('input', () => {
          const q = tagIn.value.trim().toLowerCase();
          if (!q) { hits.innerHTML = ''; return; }
          const found = pool.filter((s) => s.name.toLowerCase().includes(q) && !tags.includes(s.id)).slice(0, 6);
          hits.innerHTML = found.map((s) => `<li><button type="button" role="option" data-tag="${esc(s.id)}">${V.pic(s.cat)}<span>${esc(s.name)}</span><small>${esc(M.catByKey.get(s.cat).name)}</small></button></li>`).join('')
            || '<li class="small muted" style="padding:8px 4px">찾는 종목이 없어요.</li>';
        });
        sheet.addEventListener('click', (ev) => {
          const add = ev.target.closest('[data-tag]');
          const del = ev.target.closest('[data-untag]');
          if (add) {
            if (tags.length >= MAX_TAGS) { err.textContent = `태그는 ${MAX_TAGS}개까지 달 수 있어요.`; return; }
            tags.push(add.dataset.tag);
            tagIn.value = '';
            hits.innerHTML = '';
            tagIn.focus();
          } else if (del) {
            tags = tags.filter((t) => t !== del.dataset.untag);
          } else return;
          sheet.querySelector('#tag-list').innerHTML = tagHtml();
        });
        let busy = false;
        sheet.querySelector('form').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (busy) return;
          const chk = checkText(ta.value);
          if (chk.err) { err.textContent = chk.err; return; }
          busy = true;
          go.disabled = true;
          try {
            await store.create({ body: chk.text, topic, stocks: tags });
            deps.closeSheet();
            deps.toast('글을 올렸어요');
            if (deps.onPosted) deps.onPosted();
          } catch (e) {
            busy = false;
            go.disabled = false;
            err.textContent = e.message;
          }
        });
        setTimeout(() => ta.focus(), 50);
      }, opener);
    }

    function openMenu(el) {
      const kind = el.dataset.kind;
      const id = Number(el.dataset.id);
      const mine = el.dataset.mine === '1';
      deps.openSheet(`<h2 id="sheet-title" class="visually-hidden">${kind === 'post' ? '글' : '댓글'} 메뉴</h2>
        <div class="menu-list">
          ${mine ? `<button type="button" class="menu-item danger" data-menu="remove">${kind === 'post' ? '글' : '댓글'} 지우기</button>` : `<button type="button" class="menu-item" data-menu="report">신고하기</button>`}
          <button type="button" class="menu-item" data-action="close-sheet">닫기</button>
        </div>
        ${mine ? '' : `<p class="small muted" style="margin:10px 4px 0">신고가 ${HIDE_AT}번 쌓이면 가려져요. 신고한 사람은 밝히지 않아요.</p>`}`, (sheet) => {
        sheet.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-menu]');
          if (!b) return;
          try {
            if (b.dataset.menu === 'remove') {
              if (!window.confirm(`이 ${kind === 'post' ? '글' : '댓글'}을 지울까요?`)) return;
              await (kind === 'post' ? store.remove(id) : store.removeComment(id));
              deps.toast('지웠어요');
              deps.closeSheet();
              if (kind === 'post' && location.hash.startsWith('#/community/p/')) location.hash = '#/community';
              else deps.render();
            } else {
              await (kind === 'post' ? store.report(id) : store.reportComment(id));
              deps.closeSheet();
              deps.toast('신고했어요. 살펴볼게요.');
            }
          } catch (e) { deps.toast(e.message); }
        });
      }, el);
    }

    // 버튼 처리. 처리했으면 true
    function action(a, el, root, parts) {
      if (a === 'comm-topic') {
        state.topic = el.dataset.topic;
        root.querySelectorAll('[data-action="comm-topic"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.topic === state.topic)));
        loadFeed(root, parts);
        return true;
      }
      if (a === 'comm-more') { loadFeed(root, parts, true); return true; }
      if (a === 'comm-fresh') {
        state.fresh = 0;
        el.hidden = true;
        loadFeed(root, parts);
        return true;
      }
      if (a === 'comm-write') { openWriter(el, el.dataset.stock); return true; }
      if (a === 'comm-menu') { openMenu(el); return true; }
      return false;
    }

    async function submitComment(form) {
      const err = document.getElementById('cmt-err');
      const ta = form.querySelector('textarea');
      const chk = checkText(ta.value, 300);
      if (chk.err) { err.textContent = chk.err; return; }
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await store.comment(Number(form.dataset.id), chk.text);
        deps.render();
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
      }
    }

    // 다른 사람이 새 글을 썼을 때 (서버 알림 또는 미리보기)
    function onNewPost(post) {
      for (const f of subs) f(post);
      const root = document.getElementById('app');
      const pill = root.querySelector('.new-posts');
      if (pill) {
        state.fresh++;
        pill.hidden = false;
        pill.textContent = `새 글 ${state.fresh}개 보기`;
      }
      root.querySelectorAll('[data-slot="stock-talk"]').forEach((slot) => {
        if (post.stocks.some((t) => t.id === slot.dataset.id)) loadStockTalk(slot);
      });
    }
    let stopSim = null;
    if (store.simulate) stopSim = store.simulate(onNewPost);

    return { view, after, action, submitComment, openWriter, TOPICS, stop: () => stopSim && stopSim() };
  }

  return { create, checkText, cleanText, previewStore, TOPICS, MAX_LEN, MAX_TAGS, HIDE_AT };
});
