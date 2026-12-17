// 랜딩 페이지(PlannerBook) 구조·강점·서비스 흐름·모바일 UX·보안 격리 회귀 테스트
const { makeDevice, html } = require('./lib/ins_smoke_harness.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ❌', m); } };

console.log('A) 히어로 섹션 · 신뢰 배지 · CTA');
{
  ok(/id="landing-screen"/.test(html), 'landing-screen 루트 컨테이너 존재');
  ok(html.includes('오픈 베타 무료 시작하기 · 2027.1.31까지 전 기능 무료'), '히어로 기본 CTA 문구 포함');
  ok(html.includes('내 Drive에만 저장 (BYOD 무저장)'), '신뢰 배지 1: 내 Drive에만 저장 (BYOD 무저장)');
  ok(html.includes('매월 1일 제도·약관 최신화'), '신뢰 배지 2: 매월 1일 제도·약관 최신화');
  ok(html.includes('30개 보험사 청구·동의 원스톱'), '신뢰 배지 3: 30개 보험사 청구·동의 원스톱');
}

console.log('B) 한눈에 보는 4단계 서비스 흐름도');
{
  const steps = [
    '고객 링크·본인인증',
    '보장분석 간편/상세',
    '실손·고지 체크',
    '카톡 1탭 공유·팩스/PDF'
  ];
  steps.forEach((s, i) => ok(html.includes(s), `서비스 흐름 ${i + 1}단계(${s}) 포함`));
}

console.log('C) 강점·차별화 비교 그리드');
{
  ok(html.includes('서버 DB 무저장 보안'), '강점 1: 서버 DB 무저장 보안');
  ok(html.includes('간편') && html.includes('상세') && html.includes('같이 보기'), '강점 2: 간편/상세/같이 보기 전환');
  ok(html.includes('카톡 1탭 안내문'), '강점 3: 카톡 1탭 안내문');
  ok(html.includes('33,000원/월'), '강점 4: 33,000원/월 정가 대비 오픈 베타 무료 안내');
}

console.log('D) 모바일 UX · 터치 타겟(44px+) · 폰트 크기(12px+) · 금지 문구 차단');
{
  const lpStyleMatch = html.match(/<style id="landing-style">([\s\S]*?)<\/style>/);
  ok(!!lpStyleMatch, 'landing-style 전용 스타일 블록 존재');
  const lpCss = lpStyleMatch ? lpStyleMatch[1] : '';
  ok(/min-height:\s*4[4-9]px|min-height:\s*5\dpx/.test(lpCss), '모바일 터치 타겟 44px 이상 규칙 존재');
  ok(!/word-break:\s*break-(all|word)/.test(lpCss), 'landing-style 에 break-all/break-word 없음');
  const smallFonts = [...lpCss.matchAll(/font-size:\s*([\d.]+)px/g)].filter(m => parseFloat(m[1]) < 12);
  ok(smallFonts.length === 0, 'landing-style 에 12px 미만 폰트 없음');
  ok(!/100%\s*보장|무조건\s*승인|법적\s*효력\s*보장/.test(html), '과장·금지 문구 없음');
}

console.log('E) 런타임 상태 격리 (랜딩 ↔ PIN 잠금 ↔ 앱 ↔ 고객 링크)');
{
  const C = [{ id: 1, s: '계약완료', d: '26.01.01', c: '비공개고객', p: '비공개고객', co: 'A', n: 'B', pr: 1000, g: '' }];
  const D = makeDevice({ ls: { ins_contracts: JSON.stringify(C), ins_monthly: '[]', ins_groups: '{}' } });
  ok(D.errors.length === 0, '일반 로드 오류 없음 ' + D.errors.join('|'));
  ok(D.el('landing-screen').style.display !== 'none', '잠금 전 초기 화면은 랜딩 페이지 표시');
  ok(D.el('lock-screen').style.display === 'none', '초기 로드 시 PIN 잠금 오버레이는 숨김');
  ok(D.el('app-wrap').style.display !== 'block' && !D.el('list-results').innerHTML.includes('비공개고객'), '잠금 전에는 고객 데이터 미렌더');

  D.run('openPinLock()');
  ok(D.el('lock-screen').style.display === 'flex', 'CTA/로그인 클릭 시 PIN 잠금 화면 표시');

  D.run('closePinLock()');
  ok(D.el('lock-screen').style.display === 'none' && D.el('landing-screen').style.display !== 'none', 'PIN 화면 닫기 시 랜딩으로 복귀');

  D.run('setLandingPreviewMode("detail")');
  ok(D.get('window._lpPreviewMode') === 'detail', '랜딩 미리보기 모드 전환(간편/상세/같이 보기)');

  D.run('unlock()');
  ok(D.el('landing-screen').style.display === 'none', '잠금 해제 후 랜딩 화면 숨김');
  ok(D.el('lock-screen').style.display === 'none', '잠금 해제 후 PIN 화면 숨김');
  ok(D.el('app-wrap').style.display === 'block', '잠금 해제 후 앱 화면 표시');

  const DCust = makeDevice({ hash: '#view=홍길동&t=tok&s=AbCdEfGhIjKlMnOpQrStUvWxYz' });
  ok(DCust.errors.length === 0, '고객 링크 로드 오류 없음 ' + DCust.errors.join('|'));
  ok(DCust.el('landing-screen').style.display === 'none', '고객 전용 링크(#view=)에서는 랜딩 화면 숨김');
}

console.log(`\n랜딩 페이지 테스트: ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
