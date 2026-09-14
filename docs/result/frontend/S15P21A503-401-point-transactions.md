# S15P21A503-401 — 지갑 내역을 me/point-transactions 하나로 바꾸기 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-401](https://ssafy.atlassian.net/browse/S15P21A503-401) |
| 계획서 | [`docs/plan/frontend/S15P21A503-401-point-transactions.md`](../../plan/frontend/S15P21A503-401-point-transactions.md) |
| 브랜치 | `feature/S15P21A503-401-point-transactions` (`develop` `6d0eecc` 기준) |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다 (모킹 PG)` |

**한 줄 결과** — 지갑 내역이 **요청 하나**로 채워진다. 임시 병합 파일이 사라지고 필터·정렬·
쪽 나누기가 서버 몫으로 돌아갔다. 갈아타면서 조용히 깨질 뻔한 것 둘을 함께 막았다(§3).

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **원장 (`point_transactions`)** | 충전·인출이 **한 표에** 쌓이는 DB 테이블. `direction` 이 둘을 가른다 |
| **지갑 내역** | 내 정보 화면의 표. 그 원장을 보여준다 |
| **`historySource.ts`** | 원장 API 가 없던 때 프론트가 두 API 를 받아 합치던 임시 파일. **이번에 삭제** |
| **`BURNED`** | 인출 상태 하나. 체인은 태웠고 지급이 남은 단계 |

---

## 1. 배경 — 예고된 삭제였다

`-350` 에서 이 표를 만들 때 원장을 통째로 주는 API 가 없었다. 있는 것은 인출 전용
`GET /me/withdrawals` 뿐이었다. 그래서 `historySource.ts` 가 **두 소스를 각각 300건까지 받아
로컬에서 합치고** 필터·정렬·쪽 나누기를 했다. 그 파일 머리말에 이렇게 적어 두었다.

> 🔴 **백엔드가 원장 목록을 내주면 이 파일은 사라진다.**

`-205` 가 `GET /me/point-transactions` 를 냈고, 이번에 지웠다.

### 1-1. 무엇을 잃고 있었나

| | 전 | 후 |
|---|---|---|
| 조회 요청 수 | 소스마다 최대 3번 (전체 축이면 **최대 6번**) | **1번** |
| 볼 수 있는 범위 | **최근 300건까지.** 그보다 오래된 것은 오류도 없이 그냥 없었다 | 서버가 페이지로 준다 |
| 필터·정렬·쪽 | 프론트가 전부 받아서 직접 | 서버 |

### 1-2. HTTP 경로는 이미 짜여 있었다

`chargeApi.ts` 의 요청 함수가 다섯 축(`direction`·`asset`·`status`·`q`·페이지)을 이미 전부
실어 보내고 있었다. BE 쿼리 DTO 와 한 줄씩 대조했고 **이름·값이 전부 맞았다.**

그래서 이 작업은 "새 API 를 붙이는" 일이 아니라 **임시 코드를 걷어내는** 일이었다.

---

## 2. 구조 — 무엇이 어디로 갔나

```
[전]  WalletHistory ─→ historySource.ts ─┬─→ chargeAdapter.getCharges     (최대 3쪽)
                        (합치기·필터·정렬)  └─→ withdrawalAdapter.getWithdrawals (최대 3쪽)

[후]  WalletHistory ─→ chargeAdapter.getPointTransactions   ← 한 번
                          ├ http  : GET /me/point-transactions (서버가 다 한다)
                          └ mock  : 충전 줄 + 인출 줄을 여기서 모아 필터·정렬·쪽 나누기
```

| 파일 | 변경 |
|---|---|
| `point-charge/lib/historySource.ts` | 🗑️ **삭제** (146줄) |
| `point-charge/components/WalletHistory.tsx` | 어댑터 직접 호출. 상태 문구가 방향을 본다 |
| `point-charge/model/types.ts` | `PointTransactionsQuery`·`PointTransactionsPage` 로 개명. 줄의 `status` 를 원장 5종으로 |
| `point-charge/api/chargeApi.ts` | 공통 칸 파서를 떼어 단건·목록이 **다른 상태 집합**을 쓰게 |
| `point-charge/adapters/*` | `getCharges` → `getPointTransactions`. 목업이 인출 줄을 포함 |
| `point-withdrawal/adapters/mockWithdrawalAdapter.ts` | 접수 줄을 모듈 수준으로 + 읽기 함수. `BURNED` 씨앗 한 줄 |
| `fe/docs/api/my-point-transactions.md` | ✅ 반영 완료로 닫음 |

---

## 3. 🔴 갈아타면서 조용히 깨질 뻔한 것 둘

**계획 단계에서 코드를 대조하다 찾았다. 티켓에 없던 내용이고, 둘 다 오류 없이 잘못 보인다.**

### 3-1. `BURNED` 한 줄이 목록 전체를 죽인다

| | 값 |
|---|---|
| 원장 전체 (`POINT_TRANSACTION_STATUSES`) | `REQUESTED` `PAID` **`BURNED`** `COMPLETED` `FAILED` |
| 프론트 `ChargeStatus` | `REQUESTED` `PAID` `COMPLETED` `FAILED` |

전에는 인출을 `toHistoryRow` 가 충전 어휘로 **옮겨 담아서** 표에 `BURNED` 가 올 일이 없었다.
원장을 그대로 읽기 시작하면 서버 값이 그대로 온다. 파서가 모르는 상태를 거부하므로 **그 한
줄 때문에 내역이 통째로 안 뜬다** — `CANCELED`/`CANCELLED` 로 목록이 죽었던 것과 같은 종류다.

BE 문서는 *"`BURNED` 는 실제 흐름에 나타나지 않는다"* 고 적었다. **지금은** 안 온다는 뜻이지
계약에서 빠진 것이 아니다.

**한 것**

- **목록 줄만** 원장 5종으로 넓혔다. 충전 단건(`ChargeResult`)은 4종 그대로다 — 거기에
  `BURNED` 가 올 일이 없고, 넓히면 충전 화면이 있을 수 없는 상태를 처리해야 한다
- 두 파서가 공통 칸을 나눠 쓰도록 `parseLedgerFields` 를 뗐다. 상태만 각자 검사한다
- **상태 필터에서는 `BURNED` 를 뺐다.** 고르면 늘 빈 목록이 되는 필터를 두면 사용자가 자기
  내역이 사라졌다고 읽는다. **줄을 그리는 쪽은 5종을 전부 안다** — 오지 않는 것과 못 읽는
  것은 다르다
- 목업 인출 씨앗에 **`BURNED` 한 줄**을 남겼다. 그 경로를 늘 밟아 두려는 것이다

### 3-2. 인출의 "돈이 이미 나갔다" 가 사라질 뻔했다

지우는 코드 안에 이런 주석이 있었다.

> 인출의 `REQUESTED` 는 *접수만 된 상태가 아니라* **차감까지 끝나고 소각 확정을 기다리는**
> 상태여서, 충전의 `REQUESTED`(접수됨)가 아니라 **`PAID`(처리 중)** 에 대응한다.
> 여기서 `REQUESTED` 로 옮기면 돈이 이미 빠졌다는 사실이 화면에서 사라진다.

**그 변환이 바로 이번에 지운 코드다.** 그냥 지웠으면 인출 줄이 `접수됨` 으로 표시되고,
사용자는 아직 취소할 수 있는 단계로 읽는다. BE DTO 도 같은 경고를 적어 두었다.

**한 것** — 값이 아니라 **문구가 방향을 본다.**

```ts
function statusLabel(row) {
  if (row.direction === 'WITHDRAW' && row.status === 'REQUESTED') return '처리 중'
  return STATUS_LABELS[row.status]
}
```

값을 손대지 않는 것이 중요하다. 목업이나 화면이 상태를 바꿔 담으면 **필터·검색이 서버와
어긋난다** — `?status=REQUESTED` 로 걸렀는데 화면에는 다른 것이 보이게 된다.

---

## 4. 그 밖의 판단

### 4-1. 이름을 바꿨다 — 담당자 결정

통합 원장을 다루는데 이름이 `getCharges`·`ChargeHistoryQuery` 였다. **이제 충전만이 아니라서**
목록 경로만 개명했다(`getPointTransactions`·`PointTransactionsQuery`·`PointTransactionsPage`).
`features/point-ledger` 로 분리하는 것은 범위를 넘어 하지 않았다.

### 4-2. 검색 규칙을 서버와 맞췄다

BE 는 **해시는 부분 일치, 금액은 완전 일치**다(`amount` 가 BIGINT 라 캐스팅을 피했다).
목업은 둘 다 부분 일치였다 — 그대로 두면 `100` 으로 `10000` 이 걸리는 목업과 안 걸리는 서버가
갈려 **붙이는 날 "검색이 안 된다"** 로 보인다. 목업을 서버 규칙으로 맞췄다.

**프론트가 다시 거르지는 않는다.** 거르면 서버가 센 건수와 화면 건수가 어긋난다. 대신
라벨을 `검색 (금액 전체·트랜잭션)` 으로 고쳐 **완전 일치라는 사실을 화면에 적었다.**

### 4-3. 목업도 원장 하나가 됐다

실서버는 표가 하나라 인출을 신청하면 지갑 내역에 바로 나온다. 목업이 두 곳으로 나뉘어 있으면
**"인출했는데 내역에 없다"** 가 된다 — `-384` 에서 수령 상태로 겪은 것과 같다.

인출 목업의 접수 줄이 **인스턴스 필드**라 밖에서 읽을 수 없었다. `readMockClaimState`(`-384`)·
`readMockMileageGrants`(`-400`)와 같은 방법으로 모듈 수준으로 올리고 읽기 함수를 열었다.
인출 목록(`getWithdrawals`)도 같은 함수를 쓴다 — 두 곳이 각자 만들면 한쪽만 갱신되는 순간이
생긴다.

**병합이 목업 안으로 들어간 것은 후퇴가 아니다.** 전에는 *화면이* 두 API 를 합쳤고, 이제는
*서버 역할을 하는 목업이* 자기 원장을 조립한다. 화면은 요청을 한 번만 낸다.

---

## 5. 검증

### 5-1. 정적 검사 — 각 1회

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm --filter fe lint` | ✅ 통과 (oxlint) |
| `pnpm fe:build` | ✅ 통과 (339 modules) |

### 5-2. 화면 — dev 서버 `mock`, `yebin` 계정 `/me`

| 확인 | 결과 |
|---|---|
| 통합 목록 | ✅ 충전·인출이 한 표에 **최신순으로 섞여** 나온다 (20개씩 = 21줄) |
| 인출 `REQUESTED` | ✅ `접수됨` 이 아니라 **`처리 중`** (§3-2) |
| **`BURNED` 줄** | ✅ 20,000 P 줄이 `처리 중` 으로 뜨고 **목록이 죽지 않는다** (§3-1) |
| 상태 필터 옵션 | ✅ `ALL`·`REQUESTED`·`PAID`·`COMPLETED`·`FAILED` — `BURNED` 없음 |
| 구분 필터 | ✅ `충전` 선택 시 충전 12건만, 3쪽 |
| 상태 필터 | ✅ `실패` 선택 시 충전·인출의 실패 건이 함께 |
| 검색 완전 일치 | ✅ `25000` → 1건, **`250` → `조건에 맞는 내역이 없습니다`** (§4-2) |
| 쪽 크기 | ✅ 5·10·20 전환 시 건수가 따라감 |
| 마일리지 회귀 | ✅ `-400` 의 탭 그대로 (총 10건) |
| 콘솔 오류 | ✅ 새 탭에서 **0건** |

### 5-3. 확인하지 못한 것

- **"요청 1건" 을 네트워크로 세지 못했다.** `mock` 어댑터라 HTTP 요청이 아예 나가지 않는다.
  구조로만 확인했다 — 화면이 어댑터를 한 번 부르고, 여러 쪽을 도는 반복문이 있던 파일은
  삭제됐다
- **`http` 어댑터 실연동** — `-399`·`-400` 과 같은 이유(BE·DB·체인). 계약은 BE 쿼리 DTO 와
  응답 DTO 를 직접 읽어 맞췄다
- **300건 초과 데이터** — 목업 규모가 21건이라 "오래된 내역이 보인다" 를 실제로 재현할 수 없다

---

## 6. 아직 안 끝난 것 / 남은 위험

### 완료 기준

| 기준 | 결과 |
|---|---|
| 지갑 내역 표가 한 번의 요청으로 채워진다 | ✅ (세는 방법은 §5-3) |
| 300건 상한과 로컬 병합 코드가 사라진다 | ✅ `historySource.ts` 삭제 |
| 쪽 나누기와 필터를 서버가 한다 | ✅ 다섯 축 모두 |

**세 기준을 다 채웠다.** `-399`·`-400` 과 달리 BE 에 남긴 요청이 없다.

### 남은 것

| | 내용 |
|---|---|
| `features/point-charge` 라는 폴더 이름 | 이제 원장 전체를 다룬다. `point-ledger` 분리는 별도 판단 |
| `GET /me/withdrawals` 중복 | 인출 화면이 쓴다. BE 가 *"의도된 중복"* 이라고 적었다 — 그대로 둔다 |
| 참가 내역 마일리지 칸 | `-400` 의 BE 회신 대기 |
