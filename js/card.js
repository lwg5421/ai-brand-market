/*
 * 결과 카드 이미지 (1080×1350 PNG)
 * 공유할 때 글만 보내지 않고 성적을 한 장의 그림으로 보냅니다. 서버 없이 브라우저 캔버스로 그립니다.
 * 색은 css/app.css와 같고, 숫자 색은 한국 증시 관례(오르면 빨강, 내리면 파랑)를 따릅니다.
 */
(function (root) {
  'use strict';

  const W = 1080;
  const H = 1350;
  const PAD = 88;
  const C = {
    ink: '#15171c', ink2: '#4e5461', ink3: '#8a909c', line: '#e7e9ee', bg: '#f4f5f8',
    rise: '#e0323c', fall: '#2c64e3', warn: '#8a5a00', warnBg: '#fff4dc',
  };
  const FAMILY = '"Pretendard Variable", Pretendard, system-ui, -apple-system, "Malgun Gothic", sans-serif';
  const font = (weight, px) => `${weight} ${px}px ${FAMILY}`;
  const tone = (x) => (x > 0.00005 ? C.rise : x < -0.00005 ? C.fall : C.ink3);

  function roundRect(ctx, x, y, w, h, r) {
    const k = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.arcTo(x + w, y, x + w, y + h, k);
    ctx.arcTo(x + w, y + h, x, y + h, k);
    ctx.arcTo(x, y + h, x, y, k);
    ctx.arcTo(x, y, x + w, y, k);
    ctx.closePath();
  }

  // 폭을 넘으면 뒤를 자르고 말줄임표를 붙입니다.
  function fit(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  // 그릴 글자가 든 글꼴 조각만 받습니다. 늦으면 기본 글꼴로 그립니다.
  async function loadFonts(text) {
    if (!document.fonts || !document.fonts.load) return;
    try {
      await Promise.race([
        Promise.all([800, 700, 600, 500].map((w) => document.fonts.load(font(w, 48), text))),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch (e) {
      /* 기본 글꼴 */
    }
  }

  const FIXED_TEXT = 'AI 브랜드 증시 예시 데이터 많이 담은 종목 AI가 자주 추천하는 브랜드일수록 값이 오르는 가상 주식 게임 '
    + '데이터 출처: GenRank.com 시세는 이 게임이 계산한 가상의 값이에요. 0123456789+-.,%p원→…';

  /**
   * o = {
   *   kicker: '순위탐험대님의 8주 연습 성적', big: 0.0352, bigText: '+3.52%',
   *   money: '10,000,000원 → 10,352,000원', title: 'AI 지수를 이겼어요',
   *   bars: [['나', 0.0352, '+3.52%'], ['AI 지수', -0.0058, '-0.58%']],
   *   holdings: [{ name, sub, value, text }],  // 많이 담은 순서, 최대 3개
   *   date: '12월 20일 측정 기준', url: 'https://…', sample: false,
   * }
   */
  async function draw(o) {
    const bars = o.bars || [];
    const holdings = (o.holdings || []).slice(0, 3);
    await loadFonts([FIXED_TEXT, o.kicker, o.bigText, o.money, o.title, o.date, o.url || '', o.holdTitle || '',
      ...bars.map((b) => b[0] + b[2]), ...holdings.map((h) => h.name + h.sub + h.text)].join(' '));

    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    const right = W - PAD;

    // 로고와 이름
    ctx.save();
    ctx.translate(PAD, PAD);
    ctx.scale(56 / 32, 56 / 32);
    roundRect(ctx, 0, 0, 32, 32, 8);
    ctx.fillStyle = C.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(7, 21); ctx.lineTo(13, 15); ctx.lineTo(17, 19); ctx.lineTo(25, 10);
    ctx.strokeStyle = C.rise; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
    ctx.font = font(700, 36);
    ctx.fillStyle = C.ink;
    ctx.textAlign = 'left';
    ctx.fillText('AI 브랜드 증시', PAD + 76, PAD + 41);

    // 오른쪽 위: 예시 데이터면 그 표시, 아니면 기준 날짜
    ctx.textAlign = 'right';
    if (o.sample) {
      ctx.font = font(700, 26);
      const tw = ctx.measureText('예시 데이터').width;
      roundRect(ctx, right - tw - 36, PAD + 6, tw + 36, 46, 23);
      ctx.fillStyle = C.warnBg; ctx.fill();
      ctx.fillStyle = C.warn;
      ctx.fillText('예시 데이터', right - 18, PAD + 38);
    } else {
      ctx.font = font(600, 26);
      ctx.fillStyle = C.ink3;
      ctx.fillText(o.date || '', right, PAD + 38);
    }

    // 누구의 성적인지, 큰 수익률, 금액
    let y = PAD + 196;
    ctx.textAlign = 'left';
    ctx.font = font(600, 36);
    ctx.fillStyle = C.ink2;
    ctx.fillText(fit(ctx, o.kicker, W - PAD * 2), PAD, y);
    y += 176;
    ctx.font = font(800, 172);
    ctx.fillStyle = o.bigColor === 'ink' ? C.ink : tone(o.big);
    ctx.fillText(o.bigText, PAD - 6, y);
    y += 72;
    ctx.font = font(500, 34);
    ctx.fillStyle = C.ink2;
    ctx.fillText(o.money, PAD, y);
    y += 84;
    ctx.font = font(800, 48);
    ctx.fillStyle = C.ink;
    ctx.fillText(fit(ctx, o.title, W - PAD * 2), PAD, y);

    // 비교 막대: 가운데 0을 기준으로 오른쪽은 오름, 왼쪽은 내림
    y += 70;
    const labelW = 250;
    const valW = 190;
    const x0 = PAD + labelW;
    const x1 = right - valW;
    const mid = (x0 + x1) / 2;
    const half = (x1 - x0) / 2;
    const maxAbs = Math.max(0.01, ...bars.map((b) => Math.abs(b[1])));
    const rowH = 78;
    ctx.fillStyle = C.line;
    if (bars.length) ctx.fillRect(mid - 1, y - 8, 2, bars.length * rowH + 4);
    bars.forEach(([label, v, text], i) => {
      const cy = y + i * rowH + 30;
      ctx.textAlign = 'left';
      ctx.font = font(700, 34);
      ctx.fillStyle = C.ink;
      ctx.fillText(fit(ctx, label, labelW - 20), PAD, cy + 12);
      const len = Math.max(6, (Math.abs(v) / maxAbs) * half);
      roundRect(ctx, v >= 0 ? mid : mid - len, cy - 20, len, 40, 10);
      ctx.fillStyle = tone(v);
      ctx.fill();
      ctx.textAlign = 'right';
      ctx.font = font(700, 34);
      ctx.fillStyle = tone(v);
      ctx.fillText(text, right, cy + 12);
    });
    y += bars.length ? bars.length * rowH + 30 : 0;

    // 많이 담은 종목
    if (holdings.length) {
      y += 20;
      ctx.fillStyle = C.line;
      ctx.fillRect(PAD, y, W - PAD * 2, 2);
      y += 62;
      ctx.textAlign = 'left';
      ctx.font = font(700, 30);
      ctx.fillStyle = C.ink2;
      ctx.fillText(o.holdTitle || '많이 담은 종목', PAD, y);
      y += 24;
      holdings.forEach((h) => {
        y += 74;
        ctx.textAlign = 'left';
        ctx.font = font(700, 36);
        ctx.fillStyle = C.ink;
        ctx.fillText(fit(ctx, h.name, W - PAD * 2 - 260), PAD, y);
        ctx.font = font(500, 26);
        ctx.fillStyle = C.ink3;
        ctx.fillText(fit(ctx, h.sub, W - PAD * 2 - 260), PAD, y + 36);
        ctx.textAlign = 'right';
        ctx.font = font(700, 36);
        ctx.fillStyle = tone(h.value);
        ctx.fillText(h.text, right, y + 14);
      });
    }

    // 아래: 게임 소개, 주소, 출처
    let fy = H - PAD;
    ctx.textAlign = 'left';
    ctx.font = font(500, 24);
    ctx.fillStyle = C.ink3;
    ctx.fillText('데이터 출처: GenRank.com  시세는 이 게임이 계산한 가상의 값이에요.', PAD, fy);
    if (o.url) {
      fy -= 50;
      ctx.font = font(700, 30);
      ctx.fillStyle = C.ink;
      ctx.fillText(fit(ctx, o.url.replace(/^https?:\/\//, ''), W - PAD * 2), PAD, fy);
    }
    fy -= 48;
    ctx.font = font(600, 30);
    ctx.fillStyle = C.ink2;
    ctx.fillText('AI가 자주 추천하는 브랜드일수록 값이 오르는 가상 주식 게임', PAD, fy);
    ctx.fillStyle = C.line;
    ctx.fillRect(PAD, fy - 62, W - PAD * 2, 2);
    return cv;
  }

  function toBlob(cv) {
    return new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
  }

  root.ResultCard = { draw, toBlob, W, H };
})(typeof window !== 'undefined' ? window : this);
