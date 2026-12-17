// 코드 리뷰(2026-12-17)로 고친 것들의 회귀 검사 — 새 그룹 추가 동기화·토스트·접근성 표시 (가짜 데이터만)
const makeServer = require('./lib/ins_fake_server.js');
const { makeDevice, html } = require('./lib/ins_smoke_harness.js');
const SID = 'AKfycbUIA11YTESTUIA11Y1234567', URL1 = `https://script.google.com/macros/s/${SID}/exec`;
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ❌', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

console.log(`\n접근성·리뷰 정리 테스트: ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
