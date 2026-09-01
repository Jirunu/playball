# S15P21A503-118 아이디·닉네임 중복 확인 연동

## 현재 상태

- 프런트 구현: 완료
- 변경 파일: `src/features/auth/components/SignupInformationStep.tsx`
- 새 의존성: 없음
- 정적 diff 검사: `git diff --check` 통과
- lint, typecheck, build: 현재 worktree와 원본 체크아웃에 `node_modules`가 없어 미실행

## 구현 범위

- 회원가입 정보 입력 단계에서 `loginId`와 `nickname`을 독립적으로 확인한다.
- 화면은 `authAdapter` 싱글턴의 `checkAvailability`만 호출한다.
- 형식 검증을 통과하지 못한 값은 서버에 요청하지 않는다.
- 미확인, 확인 중, 중복, 실패, 확인 후 변경 상태에서는 지갑 연결 단계로 진행하지 않는다.
- 요청 취소와 필드별 요청 번호 비교를 함께 사용해 이전 응답이 최신 입력 상태를 덮지 못하게 한다.
- 새 의존성은 추가하지 않는다.

## 확인된 계약

- `GET /api/v1/auth/availability?field=loginId|nickname&value=...`
- 성공 데이터: `{ available: boolean }`
- 중복은 오류가 아니라 HTTP 200의 `available: false`다.
- query는 auth API 계층에서 `URLSearchParams`로 인코딩한다.
- 백엔드는 값을 trim하거나 소문자로 정규화하지 않으며 PostgreSQL UNIQUE 판정과 같은 원문을 비교한다.
- 최종 가입 경쟁에서 발생하는 중복은 `USER_LOGIN_ID_DUPLICATED` 또는
  `USER_NICKNAME_DUPLICATED`로 별도 처리해야 한다.

## 상태 및 접근성

각 필드는 `unchecked`, `checking`, `available`, `unavailable`, `error` 상태를 독립적으로 가진다.
입력값이 바뀌면 해당 필드만 `unchecked`로 돌아가며 다른 필드의 결과는 유지된다.

입력에는 설명, 형식 오류, 중복 확인 상태를 `aria-describedby`로 연결한다. 비동기 상태 문구는
`aria-live="polite"`로 알리고, 중복과 요청 실패는 `aria-invalid`로도 표시한다. 단계 진행이 막히면
기존 회원가입 폼 정책대로 첫 번째 문제 입력으로 focus를 옮긴다.

## 리드 확인이 필요한 사항

1. 정보 입력 단계에서 지갑 단계로 이동했다가 돌아오면 중복 확인 결과를 보존할지 결정이 필요하다.
   현재 구현은 정보 입력 컴포넌트가 다시 마운트될 때 재확인을 요구한다. 최신성을 우선하고 상태
   소유 범위를 작게 유지하는 선택이다.
2. availability 결과는 가입 성공을 예약하지 않는다. 확인 직후 다른 사용자가 먼저 가입할 수 있으므로
   최종 `signUp`의 두 중복 에러 코드를 정보 입력 필드에 되돌려 표시하는 책임을 가입 제출 티켓에
   포함해야 한다.
3. mock adapter는 즉시 응답하므로 응답 순서 역전 검증에는 HTTP 환경의 네트워크 throttling 또는
   지연을 제어할 수 있는 검증 환경이 필요하다.
4. 백엔드는 대소문자와 앞뒤 공백을 그대로 비교한다. 제품 정책상 정규화가 필요하다면 프런트만
   변경해서는 안 되며 가입 API와 DB 판정까지 함께 합의해야 한다.

## 남은 위험

- 중복 확인과 최종 가입 사이의 TOCTOU 경쟁은 UI 중복 확인으로 제거할 수 없다. DB UNIQUE 제약과
  최종 가입 오류 매핑이 최종 방어선이다.
- 네트워크 실패는 사용 가능으로 간주하지 않으므로 일시 장애 동안 다음 단계 진행이 차단된다.
- 컴포넌트 재진입 시 재확인은 안전하지만 사용자 경험상 반복 요청으로 느껴질 수 있다.
- `aria-live` 실제 읽기 순서는 브라우저와 스크린리더 조합에 따라 다를 수 있어 수동 접근성 확인이
  필요하다.

## 검증 기준

- loginId와 nickname 각각의 사용 가능, 중복, 실패 결과가 식별 가능하게 표시된다.
- 한 필드를 수정해도 다른 필드의 확인 상태는 유지된다.
- 확인 중 수정, 빠른 연속 클릭, 늦은 이전 응답이 최신 상태를 변경하지 않는다.
- 로컬 형식 오류가 있으면 adapter가 호출되지 않는다.
- 두 필드가 현재 값으로 `available`인 경우에만 다음 단계로 이동한다.
- 키보드 focus, 상태 문구, 좁은 화면과 긴 오류 문구를 확인한다.

의존성 설치 후 저장소 루트에서 다음 명령을 실행해야 한다.

```powershell
pnpm --filter fe lint
pnpm --filter fe typecheck
pnpm fe:build
```
