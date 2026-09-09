# S15P21A503-407 — 참가 내역 실제 적립 마일리지 제공 계획

## 1. 티켓

- 링크: [S15P21A503-407](https://ssafy.atlassian.net/browse/S15P21A503-407)
- 제목: **[BE] 참가 내역에 실제 적립 마일리지 제공**
- 브랜치: `feature/S15P21A503-407-claims-mileage-amount`
- 기준 커밋: `327d805` — 앞선 develop pull 결과를 유지하고 373번 브랜치의 이름만 변경
- 담당: 조은진. Jira 로그인 계정과 담당자의 accountId 일치를 확인했다.
- 상태: 이미 `진행 중`이므로 이번 작업에서는 Jira를 변경하지 않았다.
- 상위 에픽: [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) — [DEV] 1.7 사용자가 정산 결과를 수령한다.
- 선행: S15P21A503-406 — [BE] 프론트 API 요청 문서 확인 (열린 요청 2건), 완료
- 스토리 포인트: 2

완료 기준 원문:

> 적중·미적중·적중자 0명도 실제 적립 기록이 있으면 금액을 반환하고, 기록이 없으면 null을 반환한다. 취소·정산 전·적립 없음과 목록/단건 일관성을 검증하고 API 계약에 반영한다.

기존 `Bet.mileageGrant` 관계를 사용하며 스키마·적립 로직은 변경하지 않는다. 배포 대상이나 목표 릴리스는 미정이고 스프린트 미지정 백로그로 등록된 티켓이다.

## 2. 왜 필요한가

참가 내역은 `GET /api/v1/me/claims`를 사용하지만 실제 적립 마일리지가 응답에 없다. 마일리지 적립 내역 API는 `betId`, 참가 내역은 `eventId`를 제공하므로 FE가 두 목록을 정확하게 결합하기 어렵다. 제목으로 연결하거나 베팅액의 10%를 다시 계산하면 실제 적립 기록과 다른 값을 표시할 수 있다.

참가 내역 항목에 `mileageAmount: string | null`을 추가해 DB에 기록된 금액을 그대로 전달한다. 수령 가능 여부나 적중 여부로 마일리지 존재를 추측하지 않는다.

## 3. 현재 상태

- `claims.service.ts`의 `CLAIM_SELECT`와 `toClaimItem`을 목록·단건 조회가 공유한다. 현재 조회와 매퍼에는 `mileageGrant`가 없다.
- `dto/my-claims.response.dto.ts`의 `MyClaimItemDto`가 목록 항목·단건의 공통 응답이다.
- Prisma의 `Bet.mileageGrant`는 선택적 1:1 관계이고, `MileageGrant.amount`는 BigInt다. 새 테이블·컬럼·마이그레이션이 필요 없다.
- 인덱서 `settle.ts`는 적중자 0명 분기에서도 마일리지 적립을 처리한다. `mileage.ts`는 CONFIRMED 베팅을 대상으로 하며 계산 결과가 0 이하이면 기록을 생성하지 않는다.
- 따라서 `payoutAmount === 0`, `isHit === false` 또는 적중자 0명이라는 이유로 `mileageAmount`를 null 처리하면 안 된다.
- `fe/docs/api/my-bets-mileage.md`의 §2-1과 §4에는 아직 ‘적중자 0명은 미적립’이라는 잘못된 전제가 남아 있다. 계약 설명에서 정정할 필요가 있다.
- 기존 단위 테스트에 `listMyClaims / getMyClaim` 구간이 있고, `be/test/claim.e2e-spec.ts`에 실제 DB 조회 및 목록·단건 필드 동등성 검증이 있다.
- e2e 정리는 현재 bet부터 삭제한다. 적립 픽스처 추가 시 이 테스트 소유의 mileageGrant를 먼저 지워 FK 오류와 테스트 간 오염을 막아야 한다.
- 기존 변경 `contracts/deployments/31337.json`과 미추적 `.agents/skills/claude-work-rule/`는 보존하며 본 티켓에 포함하지 않는다.

## 4. 파일별 작업

| 파일 | 변경 내용 |
|---|---|
| `be/src/modules/claims/claims.service.ts` | 공통 CLAIM_SELECT에 `mileageGrant: { select: { amount: true } }` 추가. toClaimItem 입력에 관계 타입을 추가하고 `row.mileageGrant?.amount.toString() ?? null`로 매핑 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | 필수 응답 필드 `mileageAmount!: string | null` 추가. Swagger에 `type: String`, `nullable: true`, 금액 예시와 실제 기록 기준 설명 명시 |
| `be/src/modules/claims/claims.service.spec.ts` | 기존 조회 픽스처에 관계를 명시하고 실제 기록 반환·부재 null·큰 정수 보존 및 목록/단건 공통 동작 검증 추가 |
| `be/test/claim.e2e-spec.ts` | 테스트 소유 베팅의 실제 MileageGrant 픽스처 추가, 목록·단건 응답 검증 및 제한된 범위의 정리 순서 보완 |
| `docs/api_convention.md` | 참가 내역 목록·단건의 mileageAmount 계약을 해당 API 설명에 간결하게 반영 |
| `fe/docs/api/my-bets-mileage.md` | 이번 BE 응답 계약과 직접 관련된 §2-1·§4의 적중자 0명 전제를 정정하고 407번 계약을 연결. FE 코드·화면은 변경하지 않음 |
| `docs/result/backend/S15P21A503-407-claims-mileage-amount.md` | 구현 후 구조 → 코드 → 검증 → 남은 위험 순서로 결과 기록 |

새 엔드포인트와 행별 추가 쿼리는 만들지 않는다. 공통 relation select를 사용해 기존 페이지 조회·인증·필터·정렬·수령 판정 동작을 유지한다. 적립액을 재계산하거나 DB에 기록하는 로직을 추가하지 않는다.

### 응답 의미

| 기록과 상황 | mileageAmount |
|---|---|
| 적중, 실제 적립 기록 존재 | 기록의 amount를 정수 문자열로 반환 |
| 미적중, 실제 적립 기록 존재 | 동일하게 기록 금액 반환 |
| 적중자 0명, 실제 적립 기록 존재 | 동일하게 기록 금액 반환 |
| 정산됐지만 적립 기록 없음 | null |
| 취소·정산 전·미체결이고 적립 기록 없음 | null |
| 기록에 금액 0이 존재하는 경우 | 문자열 `"0"` 보존. 기록 부재와 구분 |

취소나 정산 전이라는 상태가 null의 직접 판정 기준은 아니다. API는 관계의 존재 여부만 읽는다. 0원 기록은 현재 적립기가 만들지 않지만, 매핑이 존재하는 값을 임의로 지우지 않는지 단위 테스트로 확인한다.

## 5. 검증 계획

1. **회귀 재현 → 단위 테스트**
   - 목록과 단건에 대해 적립 있음/없음을 검증한다.
   - 베팅액의 10%와 다른 기록 금액을 사용해 API가 재계산하지 않음을 확인한다.
   - 적중·미적중·적중자 0명에 해당하는 데이터를 사용하며 payoutAmount/claimStatus가 적립액을 가리지 않는지 확인한다.
   - `9007199254740993n` 같은 안전 정수 범위 밖 값의 문자열 보존과 0 기록/부재 차이를 확인한다.
   - 실행: `pnpm --filter be test --runInBand claims.service.spec.ts`

2. **실제 관계 조회 → e2e**
   - db-test(5443)에서 MileageGrant를 실제 생성하고 목록·단건의 금액 및 필드 동등성을 확인한다.
   - 적중자 0명은 모든 참여자가 패배 선택지에 있는 정산 이벤트로 구성한다. 적립 알고리즘 자체는 변경하지 않는다.
   - 취소·정산 전·정산 후 기록 없음과 QUEUED/REJECTED 조회에서 null을 확인한다.
   - 기존 사용자 범위·상태·페이지·수령 회귀 테스트를 함께 실행한다.
   - 실행: `pnpm --filter be test:e2e --runInBand claim.e2e-spec.ts`
   - 기존 test:e2e 스크립트가 테스트 DB 동기화를 수행한다. 개발 DB에 테스트를 실행하지 않는다. DB 등 환경 제약으로 실행하지 못하면 결과에 명시한다.

3. **API 계약 → DTO·문서 대조**
   - 목록·단건에서 필드가 누락되지 않고 string 또는 null인지 확인한다.
   - Swagger의 필수 nullable 문자열 정의와 문서 설명이 실제 응답과 일치하는지 확인한다.
   - 잘못된 ‘적중자 0명은 미적립’ 설명이 해당 계약 문서에서 제거되었는지 확인한다.

4. **MR 직전 → 정적 검사·diff 검토**
   - 루트에서 `pnpm lint`, `pnpm typecheck`를 각각 한 번 실행한다.
   - 모듈 경계 변경이 없으므로 depcruise는 기본 실행 대상이 아니다. 구현 중 경계 변경이 필요해지면 계획을 갱신하고 실행한다.
   - FE 코드·env·번들 변경이 없으므로 fe:build는 실행 대상이 아니다.
   - `git diff --check`, `git status`, 변경 diff로 범위·생성물·비밀값·기존 사용자 변경 혼입을 확인한다.

## 6. 하지 않을 것

- Prisma 스키마·마이그레이션 변경, 마일리지 지급률·적립 로직 수정 또는 재적립
- totalPool·winnerPool·rake 추가 (406번의 다른 요청)
- FE 파서·목업·화면 구현, 적립 이력 API 병합, 잔액 상태 변경
- 새 의존성·추상화 도입, 무관한 README의 오래된 설명 일괄 수정
- 요청하지 않은 Jira 필드 변경, 커밋·push·MR·팀 메시지 발송

## 7. 열린 질문과 위험

- 구현 방향을 막는 질문은 없다. 실제 기록을 제공한다는 기준이 티켓에서 확정되어 있다.
- 계약 정정을 위해 FE 요청 문서 한 파일만 최소 변경하는 범위를 계획에 포함했다. FE 동작 변경은 후속 FE 작업이다.
- 과거 기록이 누락된 데이터는 null로 보인다. 이 티켓에서 추정값으로 보완하거나 백필하지 않는다.
- 테스트 픽스처는 다른 테스트와 공유하는 DB를 사용하므로 소유 데이터만 정리한다.
- 목표 릴리스·스프린트는 이번 작업에서 임의 지정하지 않는다.

## 8. 계획 단계 결과

- 407번 티켓 및 406번 선행 티켓 확인, 로그인 계정과 담당자 일치 확인 완료
- 브랜치 이름 변경 완료. Jira는 이미 진행 중이어서 변경 없음
- 계획서만 추가했으며 구현·테스트는 아직 수행하지 않음
- 사용자 계획 확인 후 구현 시작
