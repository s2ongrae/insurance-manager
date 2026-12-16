# AGENTS.md — insurance-manager (Antigravity · 코드 에이전트 공통)

전체 상세 규격은 [`CLAUDE.md`](CLAUDE.md)에 있으며, 충돌 시 `CLAUDE.md`와 실제 코드가 우선한다.

## 공통 작업 규칙
1. 작업 시작 전 항상 `git pull --ff-only`로 최신을 확인한다.
2. 작업 전 `CLAUDE.md`와 이 `AGENTS.md`를 먼저 읽고 규격(`npm test`, 고객 링크 6필드 제한, 개인정보 보호, 한국어 라벨)을 따른다.
3. 작업이 끝나면 `npm test` 통과를 확인하고 `git push`까지 진행한다. (회사 PC·집 노트북 둘 다 개발·push, 충돌 시 임의로 덮지 않고 보고)
4. API 키, 토큰, 비밀번호, 고객/보험 개인정보는 코드·문서·테스트·커밋에 절대 넣지 않는다(공개 저장소).
5. 보고는 한국어 반말/구어체, 간결하게 결과 중심으로 한다.

## 프로젝트 맥락 (요약)
- **개인용 vs 판매용 분리**: 이 저장소(`insurance-manager`)는 개인용으로 그대로 유지한다. 판매용은 개발자가 별도 저장소에서 작업하며, `insurance-pro`는 GitHub 아카이브(읽기 전용) 상태다. 둘을 합치지 않는다.
- **작업공간 분리**: 보험 프로젝트는 `C:\dev` 세션에서 작업하고, 포털/회의실(`s2ongrae.github.io`)은 별도 세션(cwd `s2ongrae.github.io`)으로 분리한다.

## 스킬 및 참고 문서
- 프로젝트 스킬: `.agents/skills/` (`ecc-healthcare-phi-compliance`, `ecc-verification-loop`)
- ECC 스킬 선정·갱신 안내: `.claude/skills/ECC.md`
