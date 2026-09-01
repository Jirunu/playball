# [S15P21A503-227] 합의 가이드 확정분 반영 작업 계획

| | |
|---|---|
| **티켓** | [S15P21A503-227](https://ssafy.atlassian.net/browse/S15P21A503-227) — `[BE] 합의 가이드 확정분을 공유 패키지와 환경변수에 반영` |
| **브랜치** | `chore/S15P21A503-227-align-consensus-guide` |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위 · SP** | High · 2 |

**완료 기준** — 네 값이 Phase 0 합의 가이드와 일치하고 기존 테스트가 통과한다.

---

## 2. 왜 이 작업이 필요한가

`-154`(공유 패키지)와 `-155`(환경변수)를 **합의 가이드가 확정되기 전에** 만들었다. 그때는
근거가 티켓 문구와 스키마 주석뿐이라 몇 가지를 직접 정했는데, 가이드가 다르게 확정했다.

### 2-1. 이미 다른 사람이 걸렸다

`-156`(시드 스크립트) 결과 문서가 이 불일치를 적어 두고 있다.

> 실행 가이드 `1-2` "bets **3상**" | `@app/shared` 는 **4상** — `EXPIRED` 추가 |
> 185·189 담당이 알아야 한다

**추측이 아니라 실제로 발생한 마찰이다.** 방치하면 `-185`(베팅 접수)·`-189`(확정/거절 핸들러)
담당자가 각자 다른 판단을 하게 된다.

### 2-2. 지금이 가장 싸다

네 값 **모두 아직 아무도 import 하지 않는다.** 소비자 티켓(`-177`·`-178`·`-179`·`-185`·`-187`)이
전부 미착수다. 코드가 붙기 시작하면 고칠 곳이 늘어난다.

---

## 3. 현재 상태 — 어긋난 네 곳

| # | 항목 | 현재 | 합의 가이드 | 근거 |
|---|---|---|---|---|
| 1 | `BET_STATUSES` | 4종 (`+EXPIRED`) | **3종** | D5 · §9 |
| 2 | `computeMetadataHash` | `abi.encode` | **`JSON.stringify({t,d,l,s})`** | D7 |
| 3 | 여유 상수 | `BETTING_CLOSE_BUFFER_MS` (ms) | **`CLOSE_MARGIN_SECONDS`** (초) | D13 |
| 4 | `issueNonce` | `randomBytes(32)` | **`randomBytes(8)`** | D6 |

### 3-1. `EXPIRED` 를 뺀 근거

`-154` 착수 시점에 이걸 넣기로 정했고, 그때 내가 든 논거는 이랬다.

> `REJECTED` 는 온체인 거절 로그가 근거인데, 만료는 체인에 도달조차 못해 로그가 없다.
> 합치면 "거절 로그 수 = 거절 건수" 가 성립하지 않는다.

**가이드 D5 가 이 문제를 다르게 풀었다** — 만료 처리의 주체를 릴레이어로 못 박고,
`REJECTED` 에 `failReason` 을 붙여 구분한다.

| 상황 | 처리 | 주체 |
|---|---|---|
| QUEUED + deadline 경과 | `REJECTED`(만료) + 잔액 복구 | 릴레이어 |
| 온체인 `BetRejected` 로그 | `REJECTED` + `failReason` | 인덱서 |

그리고 §9 FE 인계표가 **"FE는 3종만 안다"** 고 이미 적혀 있다. 4종을 내보내면 FE 화면과
어긋난다. 내 논거보다 **이미 인계 예정인 계약**이 우선한다.

### 3-2. 해시 방식을 바꾸는 근거

`abi.encode` 를 고른 이유는 "JSON 은 키 순서·공백·유니코드 이스케이프에 따라 바이트가 달라진다"
였다. 유효한 우려지만 **가이드가 키 순서를 고정(`t`·`d`·`l`·`s`)하고 공유 패키지 함수 하나를
양쪽이 import 하는 것으로 그 위험을 닫았다.**

같은 함수를 쓰는 한 JSON 직렬화의 비결정성은 실현되지 않는다. 팀 합의가 있는 사안에서 내
방식을 고집할 이유가 없다.

> ⚠️ **두 방식은 같은 입력에서 다른 해시를 낸다.** 지금 저장된 `metadataHash` 가 없으므로
> (이벤트가 하나도 생성되지 않았다) 마이그레이션이 필요 없다.

---

## 4. 무엇을 할 것인가

```text
packages/shared/src/statuses.ts            수정  EXPIRED 제거 + 주석 재작성
packages/shared/src/statuses.spec.ts       수정  EXPIRED 단정 → 3종 단정
packages/shared/src/reject-reasons.ts      수정  EXPIRED 언급 제거
packages/shared/src/metadata-hash.ts       수정  D7 JSON 방식
packages/shared/src/metadata-hash.spec.ts  수정  인코딩 관련 단정 갱신
packages/shared/src/nonce.ts               수정  randomBytes(8)
packages/shared/src/nonce.spec.ts          수정  자릿수 단정 갱신
packages/shared/README.md                  수정  해시 방식 설명

be/src/common/config/env.schema.ts         수정  CLOSE_MARGIN_SECONDS 로 개명
be/.env.example                            수정  같음 (3곳)
be/.env.test                               수정  같음
be/src/clients/chain/admin-tx.module.spec.ts  수정  BASE 의 변수명
docs/ARCHITECTURE.md                       수정  환경변수 표 + 설명 절

docs/result/backend/S15P21A503-154-shared-package.md  수정  대체 안내 한 줄
docs/result/infra/S15P21A503-155-env-schema.md        수정  같음
```

**과거 결과 문서를 다시 쓰지 않는다.** 그 문서들은 "그때 무엇을 왜 했나" 의 기록이라 사실이다.
대신 **머리말에 대체 안내 한 줄**을 넣어, 읽는 사람이 낡은 값을 그대로 쓰지 않게 한다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 상태가 3종이다 | `BET_STATUSES` 길이 3, `EXPIRED` 없음 |
| 해시가 D7 형식이다 | 손으로 계산한 `keccak256(utf8(JSON))` 과 일치 |
| 해시 결정성·정규화 유지 | `null`↔`''`, 초 절삭, 라벨 순서 민감성 — 기존 단정이 그대로 통과 |
| 논스가 uint64 범위다 | 20자리 이하, 중복 0 |
| env 개명이 빠짐없다 | `BETTING_CLOSE_BUFFER_MS` 문자열이 코드·설정에 0건 |
| 기존 테스트 무회귀 | `pnpm --filter be test` + `test:e2e` + `@app/shared test` |
| 워크스페이스 무손상 | MR 직전 1회 루트 `pnpm lint`, `pnpm typecheck` |

---

## 6. 하지 않을 것

- ~~거절 사유 숫자 코드(reason 1~9) 매핑을 넣지 않는다~~ → **작업 중 §4-5 표 원문을 받아
  범위에 포함했다** (2026-09-01). 계획 이탈이지만 이 티켓이 "범위 밖" 으로 남긴 바로 그
  항목이고, 표가 오면 채우기로 했던 것이다.
- **EIP-712 타입 구조체를 넣지 않는다.** 가이드 D1 이 `BetIntent` 를 확정했지만 그 구조체를
  쓰는 티켓(`-184`·`-185`)이 아직 없다 — "부를 쪽이 없는 것을 공유 자산으로 만들지 않는다".
- **`-153` 의 파라미터 이름을 바꾸지 않는다.** `minAmount`→`minBet` 은 읽기 편해지는 정도이고
  **셀렉터가 이미 일치**한다(타입만 보므로). 지금 건드릴 이유가 없다.
- **과거 계획·결과 문서를 다시 쓰지 않는다** (§4).
- **DB 마이그레이션을 하지 않는다.** 상태값은 `VarChar` 이고 저장된 행이 없다.

---

## 7. 열린 질문 — 없음

네 항목 모두 합의 가이드가 값을 지정했다. 판단이 필요한 지점이 없었다.

작업 중 §4-5 표가 도착해 **다섯 번째 항목(거절 사유 1~9 매핑)이 범위에 들어왔다** (§6).
