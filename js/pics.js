/*
 * 업종 그림 (목록 앞의 동그란 그림)
 * - 업종마다 선 그림 하나. 같은 분야(sector)는 같은 색 계열을 씁니다.
 * - 색은 6가지 계열만, 채도를 낮춘 차분한 톤입니다. 빨강·파랑 계열은 피했습니다(오름·내림 색과 헷갈리지 않게).
 * - 새 업종이 데이터에 생기면 그 분야의 기본 그림을 씁니다.
 * 그림은 24×24 칸에 선(stroke)으로 그렸습니다. 모두 이 저장소에서 새로 그린 것입니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PICS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 분야 → 색 계열 (css/app.css의 .pic[data-fam] 색과 짝)
  const FAMILY = {
    services: 'sand',         // 서비스: 외식, 은행, 카드
    'digital-assets': 'sand', // 디지털 자산: 돈과 가까워서 같은 계열
    software: 'teal',         // 앱·플랫폼
    content: 'teal',          // 영화 등 콘텐츠: 화면으로 보는 것
    products: 'slate',        // 물건
    people: 'mauve',          // 사람
    events: 'mauve',          // 이벤트
    places: 'sage',           // 장소
    animals: 'sage',          // 동물·자연
    organizations: 'stone',   // 조직
  };

  const dot = (cx, cy, r = 1.15) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

  // 업종 키 → 그림 (path 등 SVG 조각)
  const CAT = {
    // 서비스
    'services-restaurant-brands': '<path d="M6 3.5v5a2 2 0 0 0 4 0v-5M8 10.5v10"/><path d="M17.5 20.5v-17c-2 .9-3.3 3.4-3.3 7.2 0 1.3.7 2.3 1.9 2.3h1.4"/>',
    'services-financial-banks': '<path d="M3.5 9.5L12 4l8.5 5.5"/><path d="M5.5 10v7.5M9.8 10v7.5M14.2 10v7.5M18.5 10v7.5"/><path d="M3.5 20h17"/>',
    'services-financial-creditcards': '<rect x="3" y="5.5" width="18" height="13" rx="2.2"/><path d="M3 10h18"/><path d="M6.5 14.8h4"/>',
    // 소프트웨어
    'software-entertainment-videostreaming': '<rect x="3" y="4.5" width="18" height="12.5" rx="2.2"/><path d="M10.2 8.4v4.7l4-2.35z" fill="currentColor"/><path d="M8.5 20.5h7"/>',
    'software-entertainment-live': `${dot(12, 12, 1.9)}<path d="M8.6 8.6a4.8 4.8 0 0 0 0 6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M5.8 5.8a8.8 8.8 0 0 0 0 12.4M18.2 5.8a8.8 8.8 0 0 1 0 12.4"/>`,
    'software-ecommerce-platforms': '<path d="M5.2 8h13.6l-1 12.5H6.2z"/><path d="M9 10.5V7a3 3 0 0 1 6 0v3.5"/>',
    // 제품
    'products-pets-toys': '<circle cx="12" cy="12" r="8.3"/><path d="M5.6 6.8c2.9 1.6 2.9 8.8 0 10.4M18.4 6.8c-2.9 1.6-2.9 8.8 0 10.4"/>',
    'products-baby-boardgames': `<rect x="4" y="4" width="16" height="16" rx="3.5"/>${dot(8.6, 8.6)}${dot(12, 12)}${dot(15.4, 15.4)}`,
    'products-vehicles-cars': '<path d="M3.5 16.5v-3.3c0-.6.4-1.1 1-1.3l1.2-.4 2.2-3.6c.4-.6 1-.9 1.7-.9h4.8c.7 0 1.3.3 1.7.9l2.4 3.5 1.6.5c.5.2.9.7.9 1.3v3.3"/><path d="M3.5 16.5h1.7M9.3 16.5h5.4M18.8 16.5h1.7"/><circle cx="7.2" cy="16.5" r="2"/><circle cx="16.8" cy="16.5" r="2"/><path d="M7.6 11.5h9"/>',
    // 콘텐츠
    'content-film-korean': '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M8.5 3.5v17M15.5 3.5v17"/><path d="M4.5 8h4M4.5 12h4M4.5 16h4M15.5 8h4M15.5 12h4M15.5 16h4"/>',
    // 사람
    'content-music-trot': '<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M6.2 11a5.8 5.8 0 0 0 11.6 0"/><path d="M12 16.8v3.7M9 20.5h6"/>',
    'people-sports': '<path d="M8.2 3.5l2.6 6M15.8 3.5l-2.6 6M8.2 3.5h7.6"/><circle cx="12" cy="15" r="5.5"/><circle cx="12" cy="15" r="2.3"/>',
    // 장소
    'places-travel-attractions': '<path d="M12 20.8s-6.3-5.4-6.3-10.6a6.3 6.3 0 0 1 12.6 0c0 5.2-6.3 10.6-6.3 10.6z"/><circle cx="12" cy="10.2" r="2.3"/>',
    // 디지털 자산
    'digital-crypto': '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.3l4 2.35v4.7L12 16.7l-4-2.35v-4.7z"/>',
    // 이벤트
    'events-cultural': '<path d="M3.5 8.6V7a1.5 1.5 0 0 1 1.5-1.5h14A1.5 1.5 0 0 1 20.5 7v1.6a2.4 2.4 0 0 0 0 4.8V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17v-1.6a2.4 2.4 0 0 0 0-4.8z"/><path d="M14.5 6.5v1.6M14.5 11.2v1.6M14.5 15.9v1.6"/>',
    'events-professional': '<rect x="3.5" y="4" width="17" height="11.5" rx="1.8"/><path d="M12 15.5v3M8 20.5l4-2 4 2"/><path d="M7.8 12v-2.2M11 12V7.8M14.2 12V9.4"/>',
    'events-entertainment': '<path d="M12 3.8l2.5 5.1 5.6.8-4.05 3.95.95 5.55L12 16.6l-5 2.6.95-5.55L3.9 9.7l5.6-.8z"/>',
    'events-sports': '<path d="M8 4h8v5.5a4 4 0 0 1-8 0z"/><path d="M8 6H5.8a2.6 2.6 0 0 0 2.5 4.3M16 6h2.2a2.6 2.6 0 0 1-2.5 4.3"/><path d="M12 13.5v3.5M8.5 20.5h7M9.8 17h4.4v3.5H9.8z"/>',
    'events-gaming': `<path d="M7.5 7.5h9a4.5 4.5 0 0 1 4.5 4.5v1.8a3 3 0 0 1-5.4 1.8L14.5 14h-5l-1.1 1.6A3 3 0 0 1 3 13.8V12a4.5 4.5 0 0 1 4.5-4.5z"/><path d="M7.8 9.8v3.4M6.1 11.5h3.4"/>${dot(15.6, 10.4, 1)}${dot(17.6, 12.4, 1)}`,
    // 조직
    'orgs-communities': '<path d="M4.5 4.5h10a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h-1A1.5 1.5 0 0 1 3 11.5V6a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M18.5 9h1A1.5 1.5 0 0 1 21 10.5V16a1.5 1.5 0 0 1-1.5 1.5h-1v3L15 17.5h-4a1.5 1.5 0 0 1-1.5-1.5v-.5"/>',
    'orgs-education': '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.6v4.2c0 1.5 2.5 2.9 5.5 2.9s5.5-1.4 5.5-2.9v-4.2"/><path d="M21.5 9.5v5"/>',
    'orgs-companies': '<path d="M5 20.5V4.8a1 1 0 0 1 1-1h7.5a1 1 0 0 1 1 1v15.7"/><path d="M14.5 9.5h3.5a1 1 0 0 1 1 1v10"/><path d="M3 20.5h18"/><path d="M8.2 7.5h3M8.2 11h3M8.2 14.5h3"/>',
    'orgs-brands': '<path d="M3.6 12.4V4.6a1 1 0 0 1 1-1h7.8a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-7.8 7.8a1 1 0 0 1-1.4 0L3.9 13.1a1 1 0 0 1-.3-.7z"/><circle cx="8.2" cy="8.2" r="1.6"/>',
    'orgs-media': '<path d="M4 4.5h12.5v14.3c0 .9.7 1.7 1.7 1.7H5.5A1.5 1.5 0 0 1 4 19z"/><path d="M16.5 8.5H20v10.3a1.7 1.7 0 0 1-1.7 1.7"/><path d="M7.3 8.5h5.9M7.3 12h5.9M7.3 15.5h3.8"/>',
    'orgs-nonprofit': '<path d="M12 19.8s-7.3-4.4-7.3-9.6A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.3 2.6c0 5.2-7.3 9.6-7.3 9.6z"/>',
    'orgs-sports': '<path d="M12 3.5l7.3 2.8v5.2c0 4.6-3.1 7.7-7.3 9.1-4.2-1.4-7.3-4.5-7.3-9.1V6.3z"/><path d="M5 10.5h14"/><path d="M12 10.5v9.6"/>',
    'orgs-government': '<path d="M3.5 20.5h17"/><path d="M5.5 20.5v-7M9.8 20.5v-7M14.2 20.5v-7M18.5 20.5v-7"/><path d="M4 13h16"/><path d="M7 13a5 5 0 0 1 10 0"/><path d="M12 8V3.5h3.2l-.8 1.1.8 1.1H12"/>',
    // 동물
    'animals-dogs': `<path d="M7.3 8.6C7.3 6.4 9.4 5 12 5s4.7 1.4 4.7 3.6v4.9c0 3-2.1 5.5-4.7 5.5s-4.7-2.5-4.7-5.5z"/><path d="M7.3 8.6C5.2 8 3.9 10.1 4.1 13c.1 1.5 1.1 2.1 2.1 1.6M16.7 8.6c2.1-.6 3.4 1.5 3.2 4.4-.1 1.5-1.1 2.1-2.1 1.6"/>${dot(10, 11.2, 0.95)}${dot(14, 11.2, 0.95)}<path d="M11 14.6h2l-1 1.1z" fill="currentColor"/>`,
    'animals-cats': `<path d="M12 19.8c-4.2 0-6.8-2.4-6.8-6.2V4.8l3.8 3h5.6l3.8-3v8.8c0 3.8-2.6 6.2-6.4 6.2z"/>${dot(9.8, 12.2, 0.95)}${dot(14.2, 12.2, 0.95)}<path d="M11 14.9h2l-1 1z" fill="currentColor"/><path d="M3 14.5h3.2M17.8 14.5H21"/>`,
    'animals-plants': '<path d="M12 20.5V11.8"/><path d="M12 11.8c0-4 2.5-6.6 7-6.6 0 4-2.5 6.6-7 6.6z"/><path d="M12 14.6c0-3.4-2.2-5.6-6-5.6 0 3.4 2.2 5.6 6 5.6z"/>',
  };

  // 분야 기본 그림 (새 업종용)
  const SECTOR = {
    services: '<path d="M4 9.5l1.5-5h13l1.5 5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 12v8.5h13V12"/><path d="M10 20.5v-5h4v5"/>',
    software: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    products: '<path d="M12 3.5l8 4v9l-8 4-8-4v-9z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>',
    content: '<circle cx="12" cy="12" r="8.5"/><path d="M10.3 8.6v6.8l5.6-3.4z" fill="currentColor"/>',
    people: '<circle cx="12" cy="8" r="3.8"/><path d="M4.8 20.5a7.2 7.2 0 0 1 14.4 0"/>',
    places: CAT['places-travel-attractions'],
    'digital-assets': CAT['digital-crypto'],
    events: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M8 14h3"/>',
    organizations: CAT['orgs-companies'],
    animals: `<circle cx="12" cy="15.4" r="3.6"/>${dot(6.6, 10.4, 1.7)}${dot(10, 6.8, 1.7)}${dot(14, 6.8, 1.7)}${dot(17.4, 10.4, 1.7)}`,
  };

  const GENERIC = '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>';

  function family(sector) { return FAMILY[sector] || 'stone'; }

  // 그림 SVG (색은 css가 정함: currentColor)
  function svg(catKey, sector) {
    const body = CAT[catKey] || SECTOR[sector] || GENERIC;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  return { svg, family, FAMILY, CAT, SECTOR };
});
