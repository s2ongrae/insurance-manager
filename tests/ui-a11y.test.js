// 코드 리뷰(2026-12-17)로 고친 것들의 회귀 검사 — 새 그룹 추가 동기화·토스트·접근성 표시 (가짜 데이터만)
const makeServer = require('./lib/ins_fake_server.js');
const { makeDevice, html } = require('./lib/ins_smoke_harness.js');
const SID = 'AKfycbUIA11YTESTUIA11Y1234567', URL1 = `https://script.google.com/macros/s/${SID}/exec`;
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ❌', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const H = html.replace(/\r\n/g, '\n');   // 줄바꿈이 CRLF 인 작업 폴더(윈도우)에서도 같은 결과

(async () => {
console.log('A) 계약 창의 "＋ 그룹": 그룹 관리 창과 같은 검사·저장 경로 (서버에도 바로 올라감)');
const S = makeServer();
const route = async (u, o) => ({ status: 200, json: async () => S.post(o.body) });
const D = makeDevice({ session: { ins_unlocked: '1' }, fetch: route,
  ls: { ins_contracts: '[]', ins_monthly: '[]', ins_groups: '{"지인":"#3B82F6"}', ins_reminders: '{}', ins_server_url: URL1, ins_server_key: S.KEY } });
ok(D.errors.length === 0, '로드 오류 없음 ' + D.errors.join('|'));
await sleep(150); await D.run('syncNow()');
D.el('new-grp-name').value = '  새 그룹  '; D.el('new-grp-color').value = '#112233';
D.run('addNewGroup()');
ok(D.get(`GROUPS['새 그룹']`) === '#112233' && D.get(`Object.keys(GROUPS).length`) === 2, '이름 앞뒤 공백을 다듬어 새 그룹이 생김');
ok(JSON.parse(D.store.get('ins_groups'))['새 그룹'] === '#112233', '이 기기에도 저장됨');
await sleep(1800);   // scheduleSave 는 1.5초 뒤 동기화
ok(JSON.parse(S.dataFile().content).groups['새 그룹'] === '#112233', '서버에도 올라감 (다음 계약 저장을 기다리지 않음)');

D.el('new-grp-name').value = '새 그룹'; D.run('addNewGroup()');
ok(/이미 있는/.test(D.el('toast').textContent) && D.get(`Object.keys(GROUPS).length`) === 2, '같은 이름은 거절');
D.el('new-grp-name').value = '__proto__'; D.run('addNewGroup()');
ok(/쓸 수 없는/.test(D.el('toast').textContent) && D.get(`Object.keys(GROUPS).length`) === 2, '__proto__ 같은 금지 이름은 거절 (예전엔 검사 없이 넣었음)');
D.el('new-grp-name').value = '가'.repeat(200); D.run('addNewGroup()');
ok(/이하로/.test(D.el('toast').textContent) && D.get(`Object.keys(GROUPS).length`) === 2, '너무 긴 이름은 거절');
D.el('new-grp-name').value = '   '; D.run('addNewGroup()');
ok(/입력/.test(D.el('toast').textContent) && D.get(`Object.keys(GROUPS).length`) === 2, '빈 이름은 거절');


console.log('B) 문서 구조: head 안에 본문이 섞이지 않음, charset 맨 앞, 막는 외부 스크립트 없음, 색인 금지');
{ const head = H.slice(H.indexOf('<head>'), H.indexOf('</head>'));
  ok(H.indexOf('</head>') > 0 && H.indexOf('</head>') < H.indexOf('id="lock-screen"'), '</head> 가 잠금 화면(div) 앞에서 닫힘');
  ok(!/<(div|section|button|main)\b/.test(head), 'head 안에 div·button 같은 본문 요소가 없음');
  ok((H.match(/<body>/g) || []).length === 1 && H.indexOf('<body>') < H.indexOf('id="lock-screen"'), '<body> 는 한 번, 잠금 화면 앞');
  ok(/<head>\s*<meta charset="UTF-8">/.test(H), 'meta charset 이 head 맨 앞');
  const ext = [...head.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)].map(m => m[0]);
  ok(ext.length === 1 && /\bdefer\b/.test(ext[0]) && /integrity="sha384-/.test(ext[0]), '외부 pdf-lib 스크립트는 defer(화면을 막지 않음) + 무결성 해시 유지');
  ok(/<meta name="robots" content="noindex/.test(head), '검색 엔진 색인 금지');
  ok(/<link rel="icon"/.test(head), '아이콘이 있어 favicon.ico 404 요청이 없음'); }

console.log('C) 모달: role=dialog · 제목 연결 · 닫기 버튼 이름 · label 연결');
{ const overlays = [...H.matchAll(/<div class="overlay" id="modal-(\w+)">\n?<div class="modal"([^>]*)>/g)];
  ok(overlays.length === 9, '정적 모달 9개 ' + overlays.length);
  ok(overlays.every(m => /role="dialog"/.test(m[2]) && /aria-modal="true"/.test(m[2])), '모든 모달이 role=dialog aria-modal');
  ok(overlays.every(m => { const id = (m[2].match(/aria-labelledby="([^"]+)"/) || [])[1]; return id && H.includes('id="' + id + '"'); }), 'aria-labelledby 가 실제 제목을 가리킴');
  const closes = [...H.matchAll(/<button class="modal-close"[^>]*>/g)];
  ok(closes.length === 9 && closes.every(m => /aria-label="닫기"/.test(m[0])), '✕ 닫기 버튼마다 이름(aria-label)');
  const staticHtml = H.slice(0, H.indexOf('<div class="toast"'));
  const labels = [...staticHtml.matchAll(/<label for="([^"]+)"/g)].map(m => m[1]);
  ok(labels.length >= 30 && labels.every(id => staticHtml.includes('id="' + id + '"')), 'label for 가 가리키는 칸이 실제로 있음 (' + labels.length + '개)');
  const bare = [...staticHtml.matchAll(/<label>([^<]+)<\/label>\s*<(?:input|select|textarea)\b/g)];
  ok(bare.length === 0, 'id 있는 입력칸 바로 앞의 label 은 for 로 이어져 있음 ' + bare.map(m => m[1]).join(',')); }

console.log('D) 토스트: 겹쳐 뜨면 새 토스트가 앞 타이머에 일찍 꺼지지 않음 + 스크린리더 알림');
{ ok(/<div class="toast" id="toast" role="status" aria-live="polite">/.test(H), '토스트에 role=status aria-live');
  const T = makeDevice({ session: { ins_unlocked: '1' }, ls: { ins_contracts: '[]', ins_monthly: '[]', ins_groups: '{}', ins_reminders: '{}' } });
  let on = false; const t = T.el('toast'); t.classList = { add() { on = true; }, remove() { on = false; }, toggle() {}, contains: () => on };
  T.run(`showToast('첫째')`); await sleep(1200); T.run(`showToast('둘째')`);
  await sleep(1250);   // 첫 토스트 시각(2.2초)을 지난 2.45초 — 예전엔 여기서 둘째가 꺼졌다
  ok(on === true && t.textContent === '둘째', '앞 토스트 타이머가 둘째를 끄지 않음');
  await sleep(1100);
  ok(on === false, '자기 시간이 지나면 꺼짐'); }

console.log('E) 탭 · 필터 칩의 상태 표시(aria)');
{ ok(/<div class="tabs" role="tablist"/.test(H) && (H.match(/<button class="tab[ "][^>]*role="tab"/g) || []).length === 4, '탭 4개 role=tab');
  const E = makeDevice({ session: { ins_unlocked: '1' }, ls: { ins_contracts: JSON.stringify([{ id: 1, pid: 'pid_a', s: '계약완료', d: '26.01.01', c: '가나다', p: '가나다', co: '가나화재', n: '보험', pr: 1000, g: '지인' }]), ins_monthly: '[]', ins_groups: '{"지인":"#3B82F6"}', ins_reminders: '{}' } });
  const mk = () => { const e = { attrs: {}, cls: new Set(), classList: { add: c => e.cls.add(c), remove: c => e.cls.delete(c) }, setAttribute: (k, v) => { e.attrs[k] = String(v); } }; return e; };
  const tabs = [mk(), mk(), mk(), mk()]; tabs[0].cls.add('on'); tabs[0].attrs['aria-selected'] = 'true';
  E.ctx.document.querySelectorAll = sel => sel === '.tab' ? tabs : [];
  E.ctx.__t = tabs[2]; E.run("switchTab('월별', __t)");
  ok(tabs[2].attrs['aria-selected'] === 'true' && tabs[2].cls.has('on') && tabs[0].attrs['aria-selected'] === 'false' && !tabs[0].cls.has('on'), '탭을 바꾸면 aria-selected 도 따라 바뀜');
  E.run('filterOpen = true; renderList()');
  let fa = E.el('filter-area').innerHTML;
  ok(/data-t="status" data-v="계약완료" aria-pressed="false"/.test(fa), '꺼진 필터 칩은 aria-pressed=false');
  E.run("toggleFilter('status','계약완료')"); fa = E.el('filter-area').innerHTML;
  ok(/data-t="status" data-v="계약완료" aria-pressed="true"/.test(fa), '켠 필터 칩은 aria-pressed=true'); }

console.log(`\n접근성·리뷰 정리 테스트: ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
