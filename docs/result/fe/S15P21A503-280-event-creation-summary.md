# [S15P21A503-280] 이벤트 생성 성공 화면 입력 요약 표시 결과

- **티켓**: [S15P21A503-280](https://ssafy.atlassian.net/browse/S15P21A503-280) — `[FE] 이벤트 생성 성공 화면에 입력 요약 표시`
- **브랜치**: `feature/S15P21A503-280-event-creation-summary`
- **계획서**: [`docs/plan/fe/S15P21A503-280-event-creation-summary.md`](../../plan/fe/S15P21A503-280-event-creation-summary.md)
- **담당**: 이현우
- **상위 에픽**: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.`

**한 줄 결과**: 이벤트 생성 성공 화면에서 제출 당시 제목·선택지·일정·최소/최대 포인트를
확인할 수 있게 하고, 이벤트 번호는 인덱서 반영 후 목록에서 확인한다는 안내를 명시했다.

## 완료 기준

| 티켓 완료 기준 | 결과 |
|---|---|
| 제목·선택지 2개·경기 시작·참가 마감·최소/최대 포인트가 요약으로 보인다 | ✅ 성공 분기의 `입력 내용` 설명 목록에 7개 항목 표시 |
| 금액 표시에 `metric` 계열과 `tabular-nums`가 적용되어 있다 | ✅ 최소·최대 값에 `text-metric-sm tabular-nums` 적용 |
| 생성 응답에 이벤트 번호가 없다는 점이 화면 문구로 설명된다 | ✅ 번호 미포함과 블록체인·인덱서 반영 후 목록 확인을 명시 |

## 0. 개념 정리

- **생성 성공 응답**: 백엔드는 이벤트 번호를 기다리지 않고 `{ chainId, txHash, nonce }`를
  반환한다. 트랜잭션이 체인에 기록되고 인덱서가 읽은 뒤에야 이벤트가 목록에 나타난다.
- **입력 요약**: 서버에서 다시 조회한 이벤트가 아니라, 검증과 생성 요청을 통과한
  `BettingEventForm`의 제출 당시 값을 성공 화면에 보여 주는 영역이다.
- **`metric-sm`과 `tabular-nums`**: 포인트 같은 주요 숫자를 18px/24px·굵기 700으로 강조하고,
  숫자마다 폭이 달라지는 문제를 막는 디자인 시스템 조합이다.

## 1. 구조

이번 변경은 생성 성공 화면의 표시만 확장했다. API, adapter, 응답 모델과 폼 검증은 바뀌지 않았다.

```text
docs/
├─ plan/fe/S15P21A503-280-event-creation-summary.md
└─ result/fe/S15P21A503-280-event-creation-summary.md

fe/src/features/betting-events/
└─ components/
   └─ AdminEventCreate.tsx    생성 성공 화면의 입력 요약과 번호 안내
```

데이터 흐름은 다음과 같다.

```text
BettingEventForm
  ├─ validate(form)
  ├─ toCreateRequest(form)
  └─ adminBettingEventsAdapter.create(...)
       └─ 성공: created 설정
            ├─ form에서 입력 요약 렌더링
            └─ created.txHash 렌더링
```

성공 시 `form`을 초기화하지 않는 기존 동작을 이용하므로 목록 재조회, 응답 모델 확장 또는 별도
상태 복사가 필요 없다. 새 이벤트 만들기 버튼을 눌렀을 때만 기존처럼 `EMPTY_FORM`으로 초기화한다.

## 2. 파일별 구현

### `fe/src/features/betting-events/components/AdminEventCreate.tsx`

- 성공 제목 아래에 `입력 내용` 카드를 추가했다.
- `dl`·`dt`·`dd`를 사용해 레이블과 값을 의미상 연결했다.
- 제목은 긴 문자열 줄바꿈을 허용하고, 두 선택지는 온체인 `optionIndex`가 되는 입력 순서대로
  `선택지 1`, `선택지 2`로 표시한다.
- 경기 시작과 참가 마감은 입력한 `YYYY-MM-DD HH:mm` 값을 변형하지 않고 표시하며 숫자 폭을
  `tabular-nums`로 안정화했다.
- 최소·최대 값은 문자열을 `Number`로 변환하지 않고 그대로 표시하고,
  `text-metric-sm tabular-nums`를 적용한 뒤 `포인트` 단위를 붙였다.
- 기존 디자인 시스템의 `n-0`, `n-100`, `rounded-lg`, `shadow-raised`, body/heading 토큰만 사용했다.
  새 전역 토큰이나 공용 컴포넌트는 만들지 않았다.
- 안내 문구에 생성 응답에는 이벤트 번호가 없고, 번호는 블록체인 기록과 인덱서 반영 후 목록에서
  확인할 수 있음을 명시했다. 목록에 바로 보이지 않는 것이 실패는 아니라는 기존 설명도 유지했다.
- 트랜잭션 해시, 이벤트 목록 이동, 새 이벤트 만들기와 폼 초기화 동작은 변경하지 않았다.

## 3. 검증 결과

### 정적·빌드 검증

| 검증 | 결과 |
|---|---|
| `git diff --check` | ✅ 통과 |
| 완료 기준 문구와 클래스 `rg` 확인 | ✅ 7개 요약 레이블, 두 `text-metric-sm tabular-nums`, 번호 안내 확인 |
| `pnpm --filter fe lint` | ✅ 통과 |
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 — Vite 8.2.2, 277 modules transformed |

작업 트리에 의존성이 없어 `pnpm install --frozen-lockfile`로 저장소 lockfile에 고정된 기존
의존성만 준비했다. `package.json`과 `pnpm-lock.yaml` 변경은 없다.

### 브라우저 검증

`VITE_BETTING_EVENTS_ADAPTER=mock`, `VITE_AUTH_ADAPTER=mock`, `VITE_CHAIN_ID=31337`로 개발 서버를
실행하려 했으나 5173 포트를 다른 worktree(`68cb`)의 Vite 프로세스가 사용 중이었다. 저장소 규칙상
포트를 변경할 수 없고 다른 작업의 프로세스를 임의 종료할 수도 없어, 이 브랜치 화면의 브라우저
검증은 실행하지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

- **브라우저 수동 검증이 남아 있다.** 5173 포트가 비면 mock 환경에서 관리자 로그인 후
  `/admin/events/new`의 정상 생성 경로를 확인해야 한다.
- 특히 긴 제목·선택지·트랜잭션 해시와 큰 포인트 문자열에서 레이아웃이 깨지지 않는지,
  최소·최대 포인트의 계산 스타일에 `tabular-nums`가 반영되는지 눈으로 확인해야 한다.
- 프런트엔드 전용 테스트 스크립트가 없어 자동화된 컴포넌트·UI 테스트는 실행하지 않았다.
- 실제 `http` adapter와 백엔드 연동은 이 표시 티켓의 범위가 아니므로 검증하지 않았다.

## 5. 한 줄 요약

**생성 성공 화면이 트랜잭션 해시만 보여 주던 상태에서, 제출한 핵심 조건 전체와 이벤트 번호 확인
시점을 함께 설명하는 확인 화면으로 확장되었다.**
