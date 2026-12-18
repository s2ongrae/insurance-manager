// 균형 잡힌 무료 체험 & 경쟁사 방어 모듈 테스트 (TDD)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeDevice } = require('./lib/ins_smoke_harness.js');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; console.log('  ❌', msg); }
}

console.log('1) 무료 체험 할당량 & 대량 내보내기 게이팅 (index.html)');
{
  const D = makeDevice();
  ok(D.errors.length === 0, '앱 로드 오류 없음: ' + D.errors.join('|'));

  // 1-1. 미인증 체험 사용자는 5건까지 마찰 없이 허용
  const q0 = D.run(`checkTrialQuota({ verificationStatus: 'unverified', analysisCount: 0 })`);
  ok(q0 && q0.allowed === true && q0.remaining === 5 && q0.limit === 5, '분석 0건일 때 체험 허용 (잔여 5건)');

  const q4 = D.run(`checkTrialQuota({ verificationStatus: 'unverified', analysisCount: 4 })`);
  ok(q4 && q4.allowed === true && q4.remaining === 1, '분석 4건일 때 5번째 체험 허용 (잔여 1건)');

  const q5 = D.run(`checkTrialQuota({ verificationStatus: 'unverified', analysisCount: 5 })`);
  ok(q5 && q5.allowed === false && q5.remaining === 0 && q5.reason === 'trial_quota_exceeded', '분석 5건 초과(6번째) 시 체험 한도 도달 차단');

  const qNext5 = D.run(`checkTrialQuota({ verificationStatus: 'unverified', analysisCount: 5 }, { nextCount: 5 })`);
  ok(qNext5 && qNext5.allowed === true, 'nextCount=5 검증은 상한(5건) 이내로 허용');

  const qNext6 = D.run(`checkTrialQuota({ verificationStatus: 'unverified', analysisCount: 5 }, { nextCount: 6 })`);
  ok(qNext6 && qNext6.allowed === false, 'nextCount=6 검증은 상한 초과로 차단');

  // 1-2. 인증된 설계사(verified_planner / verified)는 무제한 허용
  const qVer = D.run(`checkTrialQuota({ verificationStatus: 'verified_planner', analysisCount: 120 })`);
  ok(qVer && qVer.allowed === true && qVer.unlimited === true, 'verified_planner는 120건 이상도 무제한 허용');

  const qVerAlias = D.run(`checkTrialQuota({ verificationStatus: 'verified', analysisCount: 50 })`);
  ok(qVerAlias && qVerAlias.allowed === true && qVerAlias.unlimited === true, 'verified 상태도 무제한 허용');

  // 1-3. 대량 내보내기(CSV/JSON/PDF/sync)는 verified_planner만 허용
  for (const fmt of ['csv', 'json', 'pdf', 'sync']) {
    const bUnv = D.run(`canExportBulk({ verificationStatus: 'unverified' }, '${fmt}')`);
    ok(bUnv && bUnv.allowed === false && bUnv.reason === 'verification_required', `미인증 사용자는 ${fmt} 대량 내보내기/무제한 동기화 차단`);

    const bPend = D.run(`canExportBulk({ verificationStatus: 'pending_review' }, '${fmt}')`);
    ok(bPend && bPend.allowed === false, `검토 대기(pending_review) 상태도 ${fmt} 대량 내보내기 차단`);

    const bVer = D.run(`canExportBulk({ verificationStatus: 'verified_planner' }, '${fmt}')`);
    ok(bVer && bVer.allowed === true, `verified_planner는 ${fmt} 대량 내보내기/무제한 동기화 허용`);
  }
}

console.log('2) 가입 위험도 & 일회용/경쟁사 도메인 분류기 + 설계사 등록번호 검증');
{
  const D = makeDevice();

  // 2-1. 일회용 이메일 도메인 차단
  for (const em of ['test@mailinator.com', 'abc@10minutemail.com', 'foo@yopmail.com', 'sub@sub.guerrillamail.com']) {  // 가짜 시험 값 privacy-guard: allow
    const r = D.run(`classifySignupRisk({ email: ${JSON.stringify(em)} })`);
    ok(r && r.action === 'block' && r.risk === 'high' && r.reason === 'disposable_email', `일회용 이메일 차단: ${em}`);
  }

  // 2-2. 일반 개인 이메일(naver, gmail, daum, kakao, hanmail)은 차단 없이 허용
  for (const em of ['planner@naver.com', 'user@gmail.com', 'agent@daum.net', 'kim@kakao.com', 'lee@hanmail.net']) {  // 가짜 시험 값 privacy-guard: allow
    const r = D.run(`classifySignupRisk({ email: ${JSON.stringify(em)}, recentTrialCount: 1 })`);
    ok(r && r.action === 'allow' && r.risk === 'low', `일반 개인 이메일 정상 허용: ${em}`);
  }

  // 2-3. 인증된 GA 도메인은 허용
  const rGa = D.run(`classifySignupRisk({ email: 'agent@trusted-ga.co.kr', verifiedGaDomains: ['trusted-ga.co.kr'] })`);  // 가짜 시험 값 privacy-guard: allow
  ok(rGa && rGa.action === 'allow' && rGa.reason === 'verified_ga_domain', '인증된 GA 도메인은 즉시 허용');

  // 2-4. 의심스러운 IT/인슈어테크/경쟁사 도메인은 block 대신 manual_review 큐로 라우팅
  for (const em of ['spy@bomapp.co.kr', 'dev@insurtech-labs.io', 'pm@banksalad.com', 'qa@acme-software.dev']) {  // 가짜 시험 값 privacy-guard: allow
    const r = D.run(`classifySignupRisk({ email: ${JSON.stringify(em)} })`);
    ok(r && r.action === 'manual_review' && r.risk === 'medium' && r.reason === 'suspicious_competitor_domain', `경쟁사/IT 의심 도메인 manual_review 라우팅: ${em}`);
  }

  // 2-5. 반복 체험 핑거프린트는 manual_review로 라우팅
  const rFp = D.run(`classifySignupRisk({ email: 'normal@naver.com', fingerprint: 'fp_abc123', recentTrialCount: 3 })`);  // 가짜 시험 값 privacy-guard: allow
  ok(rFp && rFp.action === 'manual_review' && rFp.reason === 'repeated_trial_fingerprint', '반복 체험 핑거프린트(3회 이상) manual_review 라우팅');

  // 2-6. 잘못된 이메일 형식 차단
  const rBad = D.run(`classifySignupRisk({ email: 'not-an-email' })`);
  ok(rBad && rBad.action === 'block' && rBad.reason === 'invalid_email', '잘못된 이메일 형식 차단');

  // 2-7. 생·손보협회 모집인 등록번호 형식 검증
  ok(D.run(`isValidPlannerRegNo('202301234567')`) === true, '12자리 숫자 등록번호 유효');
  ok(D.run(`isValidPlannerRegNo('2024-0123-4567')`) === true, '하이픈 포함 12자리 등록번호 유효');
  ok(D.run(`isValidPlannerRegNo('1999123456')`) === true, '10자리 숫자 등록번호 유효');
  ok(D.run(`isValidPlannerRegNo('12345')`) === false, '너무 짧은 번호 무효');
  ok(D.run(`isValidPlannerRegNo('000000000000')`) === false, '모두 같은 숫자 무효');
  ok(D.run(`isValidPlannerRegNo('123456789012')`) === false, '단순 연속 숫자 무효');
  ok(D.run(`isValidPlannerRegNo('2024ABCD1234')`) === false, '영문 포함 번호 무효');

  // 2-8. 검증 상태 전이 (unverified / pending_review / verified)
  const stUnv = D.run(`resolveVerificationStatus({ regNo: '', riskAction: 'allow' })`);
  ok(stUnv === 'unverified', '등록번호 없으면 unverified');
  const stPend = D.run(`resolveVerificationStatus({ regNo: '202301234567', riskAction: 'manual_review' })`);
  ok(stPend === 'pending_review', 'manual_review 대상이면 pending_review');
  const stVer = D.run(`resolveVerificationStatus({ regNo: '202301234567', riskAction: 'allow', adminApproved: true })`);
  ok(stVer === 'verified', '유효 번호 + 승인 시 verified');
}

console.log('3) 리포트 계정 워터마킹 (applyReportWatermark)');
{
  const D = makeDevice();
  const meta = { accountId: 'acct_9912', email: 'planner@naver.com', regNo: '202301234567', issuedAt: '2026-12-17T00:00:00Z' };  // 가짜 시험 값 privacy-guard: allow

  // 3-1. 객체 리포트 워터마킹 (민감 정보 마스킹 포함)
  const objOut = D.run(`applyReportWatermark({ title: '보장분석 리포트', items: [1, 2] }, ${JSON.stringify(meta)})`);
  ok(objOut && objOut._watermark && objOut._watermark.accountId === 'acct_9912', '객체 리포트에 _watermark.accountId 포함');
  ok(objOut._watermark.issuedAt === '2026-12-17T00:00:00Z', '발급 시각 메타데이터 포함');
  ok(objOut._watermark.emailMasked && !objOut._watermark.emailMasked.includes('planner@'), '이메일은 마스킹 처리');
  ok(objOut._watermark.regNoMasked && !objOut._watermark.regNoMasked.includes('0123'), '등록번호 가운데 자리 마스킹 처리');
  ok(typeof objOut.watermarkFooter === 'string' && objOut.watermarkFooter.includes('acct_9912'), 'watermarkFooter 문자열 포함');

  // 3-2. HTML 문자열 리포트 워터마킹
  const htmlOut = D.run(`applyReportWatermark('<html><body><h1>리포트</h1></body></html>', ${JSON.stringify(meta)})`);
  ok(typeof htmlOut === 'string' && htmlOut.includes('</body>') && htmlOut.includes('acct_9912') && htmlOut.includes('2026-12-17'), 'HTML 리포트 </body> 앞에 워터마크 푸터/메타 삽입');

  // 3-3. CSV/텍스트 리포트 워터마킹
  const csvOut = D.run(`applyReportWatermark('고객명,보험료\\n홍길동,100000', ${JSON.stringify(meta)})`);
  ok(typeof csvOut === 'string' && csvOut.includes('acct_9912') && csvOut.startsWith('고객명,보험료'), 'CSV 리포트 본문 유지 + 하단 워터마크 추가');
}

console.log('4) Code.gs 서버 경계 가드 (apps-script/Code.gs)');
{
  const codeGs = fs.readFileSync(path.join(__dirname, '.build', 'code_gs.js'), 'utf8');
  const props = { SECRET_KEY: 'k'.repeat(64) };
  const ctx = {
    console,
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    DriveApp: { getFoldersByName: () => ({ hasNext: () => false, next: () => null }), createFolder: () => ({}) },
    MimeType: { PLAIN_TEXT: 'text/plain', PDF: 'application/pdf' },
    Utilities: { sleep() {}, getUuid: () => '00000000-0000-4000-8000-000000000000', formatDate: () => '2026-12-17' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ _t: t, setMimeType() { return this; }, getContent() { return this._t; } }) },
    Date
  };
  vm.createContext(ctx);
  vm.runInContext(codeGs, ctx);

  // 4-1. 서버 헬퍼 직접 검증
  const sqOk = vm.runInContext(`checkTrialQuotaServer({ verificationStatus: 'unverified', analysisCount: 3 })`, ctx);
  ok(sqOk && sqOk.allowed === true && sqOk.remaining === 2, '서버 checkTrialQuotaServer 3건 허용');

  const sqOver = vm.runInContext(`checkTrialQuotaServer({ verificationStatus: 'unverified', analysisCount: 5 })`, ctx);
  ok(sqOver && sqOver.allowed === false, '서버 checkTrialQuotaServer 5건 초과 차단');

  const sbDenied = vm.runInContext(`canExportBulkServer({ verificationStatus: 'unverified' }, 'csv')`, ctx);
  ok(sbDenied && sbDenied.allowed === false, '서버 canExportBulkServer 미인증 CSV 내보내기 차단');

  const sbAllowed = vm.runInContext(`canExportBulkServer({ verificationStatus: 'verified_planner' }, 'csv')`, ctx);
  ok(sbAllowed && sbAllowed.allowed === true, '서버 canExportBulkServer verified_planner 허용');

  const srDisp = vm.runInContext(`classifySignupRiskServer({ email: 'x@mailinator.com' })`, ctx);  // 가짜 시험 값 privacy-guard: allow
  ok(srDisp && srDisp.action === 'block', '서버 classifySignupRiskServer 일회용 메일 차단');

  const srComp = vm.runInContext(`classifySignupRiskServer({ email: 'dev@insurtech.kr' })`, ctx);  // 가짜 시험 값 privacy-guard: allow
  ok(srComp && srComp.action === 'manual_review', '서버 classifySignupRiskServer 경쟁사 도메인 manual_review');

  ok(vm.runInContext(`isValidPlannerRegNoServer('202301234567')`, ctx) === true, '서버 등록번호 검증 통과');
  ok(vm.runInContext(`isValidPlannerRegNoServer('invalid')`, ctx) === false, '서버 등록번호 검증 실패');

  // 4-2. doPost checkTrialGuard 액션 검증
  const postRes = JSON.parse(ctx.doPost({
    postData: {
      contents: JSON.stringify({
        key: 'k'.repeat(64),
        action: 'checkTrialGuard',
        trialContext: { verificationStatus: 'unverified', analysisCount: 5, exportFormat: 'csv', email: 'spy@bomapp.co.kr', regNo: '202301234567' }  // 가짜 시험 값 privacy-guard: allow
      })
    }
  }).getContent());
  ok(postRes.ok === true && postRes.quota.allowed === false && postRes.bulkExport.allowed === false && postRes.signupRisk.action === 'manual_review' && postRes.regNoValid === true, 'doPost checkTrialGuard 엔드포인트 통합 응답 정상');
}

console.log(`체험·경쟁사 방어 테스트: ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);
