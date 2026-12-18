// AI 기능(리모델링 브리핑·카톡 화법, 병력→고지의무 구조화), PII 마스킹, 컴플라이언스 필터, 토큰·크레딧(1P=1원) 테스트
const { makeDevice } = require('./lib/ins_smoke_harness.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ❌', m); } };

const base = {
  ins_contracts: JSON.stringify([
    { id: 1, g: '가나다', c: '홍길동', i: '홍길동', co: '삼성화재', n: '기존종합보험', s: '계약완료', pr: 120000, d: '2020-01' },
    { id: 2, g: '가나다', c: '홍길동', i: '홍길동', co: 'DB손해보험', n: '신규건강보험', s: '가입 예정', pr: 95000, d: '2026-12' }
  ]),
  ins_monthly: '[]',
  ins_groups: '{}',
  ins_coverages: JSON.stringify({
    '홍길동': {
      policies: {
        '1': { id: 1, items: [{ name: '일반암진단비', amount: 3000, unit: '만원', price: 25000 }, { name: '상해사망', amount: 10000, unit: '만원', price: 5000 }] },
        '2': { id: 2, items: [{ name: '일반암진단비', amount: 5000, unit: '만원', price: 30000 }, { name: '뇌혈관질환진단비', amount: 2000, unit: '만원', price: 15000 }] }
      },
      remodel: {
        roles: { '1': 'before', '2': 'after' }
      }
    }
  })
};

(async () => {
  console.log('1) PII 마스킹 (maskPiiForAi) — 이름·주민번호·생년월일·연락처·주소·증권번호');
  let D = makeDevice({ session: { ins_unlocked: '1' }, ls: base });
  ok(D.errors.length === 0, '앱 로드 오류 없음');
  ok(D.get(`typeof maskPiiForAi === 'function'`), 'maskPiiForAi 함수 존재');
  ok(D.get(`typeof filterAiCompliance === 'function'`), 'filterAiCompliance 함수 존재');
  ok(D.get(`typeof buildRemodelBriefPrompt === 'function'`), 'buildRemodelBriefPrompt 함수 존재');
  ok(D.get(`typeof generateRemodelBrief === 'function'`), 'generateRemodelBrief 함수 존재');
  ok(D.get(`typeof parseMedicalMemoPrompt === 'function'`), 'parseMedicalMemoPrompt 함수 존재');
  ok(D.get(`typeof structureMedicalMemo === 'function'`), 'structureMedicalMemo 함수 존재');
  ok(D.get(`typeof AI_CREDIT_CONFIG === 'object' && AI_CREDIT_CONFIG.unitKrw === 1`), 'AI_CREDIT_CONFIG 존재 및 1P = 1원');

  const rawText = '계약자: 홍길동 (800315-1234567), 생년월일 1980-03-15, 연락처 010-1234-5678, 주소 대전광역시 유성구 유성대로 123번길 45, 증권번호 P-2020-99887766';  // 가짜 시험 값 privacy-guard: allow
  const masked = D.run(`maskPiiForAi(${JSON.stringify(rawText)}, { names: ['홍길동'] })`);
  ok(masked && typeof masked.text === 'string', 'maskPiiForAi 결과 객체 반환');
  ok(!masked.text.includes('홍길동'), '성명 마스킹됨');
  ok(!masked.text.includes('800315-1234567') && masked.text.includes('******-*******'), '주민번호 마스킹됨');  // 가짜 시험 값 privacy-guard: allow
  ok(!masked.text.includes('1980-03-15'), '생년월일 마스킹됨');
  ok(!masked.text.includes('010-1234-5678'), '연락처 마스킹됨');  // 가짜 시험 값 privacy-guard: allow
  ok(!masked.text.includes('유성대로 123번길 45'), '주소 마스킹됨');
  ok(!masked.text.includes('P-2020-99887766'), '증권번호 마스킹됨');
  ok(masked.count >= 5, '탐지된 PII 건수 기록 (' + masked.count + ')');

  const maskedObj = D.run(`maskPiiForAi({ customerName: '김철수', phone: '010-9876-5432', policyNo: 'ABC-123456-01', note: '김철수 고객님 750505-1111222 상담' }, { names: ['김철수'] })`);  // 가짜 시험 값 privacy-guard: allow
  ok(!JSON.stringify(maskedObj.data).includes('김철수') && !JSON.stringify(maskedObj.data).includes('010-9876-5432') && !JSON.stringify(maskedObj.data).includes('750505-1111222'), '객체 재귀 PII 마스킹 동작');  // 가짜 시험 값 privacy-guard: allow

  console.log('2) 컴플라이언스 가드레일 (filterAiCompliance) — 금지어 치환 및 설계사 검수 고지');
  const dirty = '이 상품은 100% 보장되며 무조건 지급됩니다. 확정 지급 조건이라 기존 보험 갈아타기 하시면 손해 없음입니다.';
  const filtered = D.run(`filterAiCompliance(${JSON.stringify(dirty)})`);
  ok(filtered.flagged === true && filtered.violations.length >= 5, '금지어 5종 모두 탐지 (' + filtered.violations.join(',') + ')');
  ok(!/100%\s*보장|무조건\s*지급|확정\s*지급|갈아타기|손해\s*없음/.test(filtered.text), '금지어 5종 모두 제거/치환됨');
  ok(filtered.text.includes('참고용 AI 요약') && filtered.text.includes('담당 설계사'), '필수 설계사 검수 안내 문구 삽입됨');

  const clean = D.run(`filterAiCompliance('보장 공백을 확인해 보세요.')`);
  ok(clean.flagged === false && clean.violations.length === 0, '정상 문구는 위반 없음 처리');
  ok(clean.text.includes('참고용 AI 요약'), '정상 문구에도 필수 고지 자동 삽입');

  console.log('3) AI 기능 #1 — 1분 리모델링 브리핑 & 카톡 화법 (로컬 폴백 + Gemini Mock)');
  const promptInfo = D.run(`buildRemodelBriefPrompt(buildRemodel('홍길동'), { customerName: '홍길동', age: 46, focus: '암/뇌혈관 보강' })`);
  ok(promptInfo && typeof promptInfo.prompt === 'string', '프롬프트 생성됨');
  ok(!promptInfo.prompt.includes('홍길동'), '프롬프트에 고객 실명 미포함 (마스킹 적용)');
  ok(promptInfo.prompt.includes('100% 보장') || promptInfo.prompt.includes('금지'), '프롬프트에 컴플라이언스 제약 포함');

  const fbBrief = await D.run(`generateRemodelBrief('홍길동', { customerName: '홍길동' })`);
  ok(fbBrief.mode === 'fallback', 'API 키 미설정 시 로컬 폴백 템플릿 실행');
  ok(typeof fbBrief.briefing === 'string' && fbBrief.briefing.includes('월 보험료'), '1분 브리핑 본문 생성');
  ok(typeof fbBrief.kakaoMessage === 'string' && fbBrief.kakaoMessage.includes('참고용 AI 요약'), '카톡 화법 + 필수 고지 포함');
  ok(!fbBrief.kakaoMessage.includes('홍길동'), '카톡 화법에 실명 노출 안 됨 (고객A 등 가명 사용)');

  let apiCalls = [];
  const mockFetch = async (url, opts) => {
    apiCalls.push({ url: String(url), opts });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{
          finishReason: 'STOP',
          content: {
            parts: [{
              text: JSON.stringify({
                briefing: '월 보험료가 25,000원 줄고 암 진단비가 2,000만원 늘어나며 100% 보장됩니다.',
                kakaoMessage: '안녕하세요 고객A님, 갈아타기 시 손해 없음으로 안내드립니다.',
                objectionHandlers: ['기존 계약 해지 전 신규 인수 확정 우선 확인']
              })
            }]
          }
        }],
        usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 350 }
      })
    };
  };
  D = makeDevice({
    session: { ins_unlocked: '1' },
    ls: Object.assign({}, base, { ins_gemini_key: 'SYNTHETIC-BYOD-KEY', ins_ai_provider: 'gemini' }),
    fetch: mockFetch
  });
  const byodBrief = await D.run(`generateRemodelBrief('홍길동', { customerName: '홍길동' })`);
  ok(byodBrief.mode === 'byod' && byodBrief.creditCost === 0, 'BYOD 키 사용 시 mode=byod, 크레딧 차감 0P');
  ok(apiCalls.length === 1 && apiCalls[0].url.includes('gemini-2.5-flash:generateContent'), 'gemini-2.5-flash 엔드포인트 호출');
  ok(!apiCalls[0].url.includes('SYNTHETIC-BYOD-KEY') && apiCalls[0].opts.headers['x-goog-api-key'] === 'SYNTHETIC-BYOD-KEY', 'API 키는 URL이 아닌 헤더로만 전송');
  ok(apiCalls[0].opts.credentials === 'omit' && apiCalls[0].opts.redirect === 'error', '보안 fetch 옵션 유지');
  ok(byodBrief.compliance.flagged === true && !/100%\s*보장|갈아타기|손해\s*없음/.test(byodBrief.briefing + byodBrief.kakaoMessage), 'AI 응답 후처리 컴플라이언스 필터 작동');

  console.log('4) AI 기능 #2 — 병력 메모 → 5·10·10~3·1·5 고지의무 구조화');
  const memoPrompt = D.run(`parseMedicalMemoPrompt('홍길동(800315-1234567) 2개월 전 위내시경 용종 제거 시술, 4년 전 고혈압 진단 후 혈압약 복용 중, 8년 전 맹장수술 입원', { names: ['홍길동'] })`);  // 가짜 시험 값 privacy-guard: allow
  ok(!memoPrompt.prompt.includes('홍길동') && !memoPrompt.prompt.includes('800315-1234567'), '병력 프롬프트에서도 PII 마스킹');  // 가짜 시험 값 privacy-guard: allow

  const medRes = await D.run(`structureMedicalMemo('2개월 전 위내시경 용종 제거 시술, 4년 전 고혈압 진단 후 혈압약 복용 중, 8년 전 맹장수술 입원')`);
  ok(medRes.mode === 'fallback', '키 미설정 시 결정적 키워드 폴백 동작');
  ok(medRes.flags['3개월'] === true && medRes.flags['1년'] === true, '2개월 전 시술 → 3개월/1년 플래그 활성');
  ok(medRes.flags['5년'] === true && medRes.flags['10년'] === true, '4년·8년 전 이력 → 5년/10년 플래그 활성');
  ok(medRes.flags['중대질병'] === true, '고혈압 → 중대질병(10대질병) 플래그 활성');
  ok(medRes.summary.includes('참고용 AI 요약') && !/무조건|100%/.test(medRes.summary), '병력 요약에도 필수 고지 포함 및 단정 표현 없음');

  const medClean = await D.run(`structureMedicalMemo('특이 병력 없음, 최근 건강검진 정상')`);
  ok(medClean.flags['3개월'] === false && medClean.flags['5년'] === false && medClean.flags['10년'] === false && medClean.flags['중대질병'] === false, '특이 병력 없으면 모든 고지 플래그 false');

  console.log('5) 토큰·크레딧 미터링 (AI_CREDIT_CONFIG, BYOD vs Platform Credits)');
  ok(D.get(`AI_CREDIT_CONFIG.actions.customer_qa.points === 15`), 'customer_qa 15P');
  ok(D.get(`AI_CREDIT_CONFIG.actions.medical_memo.points === 50`), 'medical_memo 50P');
  ok(D.get(`AI_CREDIT_CONFIG.actions.remodel_brief.points === 60`), 'remodel_brief 60P');
  ok(D.get(`AI_CREDIT_CONFIG.actions.claim_check.points === 600`), 'claim_check 600P');

  D = makeDevice({ session: { ins_unlocked: '1' }, ls: base });
  const initBal = D.get(`getAiCreditState().balance`);
  ok(initBal === 5000, '기본 월 크레딧 5,000P 초기화');
  const charge1 = D.run(`chargeAiCredits('remodel_brief', { mode: 'platform', inputTokens: 4500, outputTokens: 1800 })`);
  ok(charge1.charged === 60 && D.get(`getAiCreditState().balance`) === 4940, '플랫폼 크레딧 모드 시 60P 차감 (5000→4940)');
  ok(D.get(`getAiCreditState().usedPoints`) === 60, '월 누적 사용 포인트 60P 기록');
  const est = D.run(`estimateAiTokenCost('gemini-2.5-flash', 4500, 1800)`);
  ok(est.krw > 7 && est.krw < 9, 'Gemini 2.5 Flash 토큰 실원가 추산 (~7.93원)');

  console.log('6) UI 통합 — AI 설정 모달 및 보장분석 AI 도우미·크레딧 미터');
  D.run(`openFreeLLMSettings()`);
  const settingsHtml = D.get(`document.body.children[document.body.children.length-1].innerHTML`);
  ok(settingsHtml.includes('무료 키 사용 시') && settingsHtml.includes('1P = 1원'), 'AI 설정 모달에 무료 키 PII 경고 및 크레딧(1P=1원) 미터 표시');

  D.run(`renderCovDetail('홍길동')`);
  const covHtml = D.get(`document.getElementById('cov-detail').innerHTML`);
  ok(covHtml.includes('ai-brief-btn') && covHtml.includes('ai-med-btn'), '보장분석 화면에 AI 리모델링 브리핑 및 병력 구조화 UI 렌더링');
  await D.run(`runUiRemodelBrief('홍길동')`);
  ok(D.get(`document.getElementById('ai-brief-out').innerHTML`).includes('참고용 AI 요약'), 'UI 버튼 실행 시 브리핑 및 고지 출력');
  D.run(`document.getElementById('ai-med-input').value='2개월 전 위내시경 용종 제거, 4년 전 고혈압 투약'`);
  await D.run(`runUiMedicalMemo('홍길동')`);
  ok(D.get(`document.getElementById('ai-med-out').innerHTML`).includes('3개월: 확인') && D.get(`document.getElementById('ai-med-out').innerHTML`).includes('중대질병: 확인'), 'UI 병력 구조화 결과 출력');

  console.log(`\nAI 기능·크레딧 테스트: ${pass}건 통과, ${fail}건 실패`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
