# S15P21A503-709 인출 내역에 잔액 회수 예정 시각 안내 — 계획서

|           |                                                                                            |
| --------- | ------------------------------------------------------------------------------------------ |
| 티켓      | [S15P21A503-709](https://ssafy.atlassian.net/browse/S15P21A503-709)                        |
| 브랜치    | `feature/S15P21A503-709-withdrawal-recover-by-notice` (`origin/develop` `9060c7a8` 기준)   |
| 담당      | 임지영 · SP 2 · Medium                                                                     |
| 상위 에픽 | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97)                          |
| 관련      | [S15P21A503-613](https://ssafy.atlassian.net/browse/S15P21A503-613) (BE, `recoverBy` 신설) |

**완료 기준**

- `recoverBy` 가 있으면 인출 내역에 회수 예정을 안내한다 (예: "N분 뒤 자동으로 돌아옵니다")
- `recoverBy` 가 `null` 이면 그 안내를 그리지 않는다 — 회수 대상이 아니라는 뜻이지 "안 돌아온다" 가 아니다
- 예정 시각이 지나도 상태가 그대로면 화면이 깨지지 않는다 (배출기 주기만큼 늦을 수 있다)

---

## 1. 왜 이 작업이 필요한가

인출을 접수하면 **금액이 곧바로 묶인다.** 차감이 아니라 예약이고, 잔액이 실제로 주는 것은
소각 확정 하나뿐이다 (`withdrawals.service.ts`, S15P21A503-355).

문제는 **접수와 전송 사이**다. 배출기(`withdrawal-send.scheduler.ts`)가 아직 집어가지 않은
건은 `REQUESTED` + `txHash` 가 `null` 인 채로 있고, 이 동안 화면이 사용자에게 말해 주는 것은
`처리 중` 넉 자뿐이다. **내 돈이 왜 묶였고 언제 돌아오는지** 알 수 없다.

BE 가 `-613` 에서 그 답을 필드 하나로 내려 주기로 했다 — `recoverBy`. 서명 마감 시각이며,
이 시각이 지나면 그 접수는 더 보낼 수 없어 배출기가 수 초 안에 `FAILED` 로 확정하고 예약을
푼다. 즉 **"늦어도 이때쯤 돌아온다"** 는 예정이다. 이 티켓은 그 값을 화면에 옮기는 일이다.

## 2. 🔴 먼저 짚어야 할 것 — "인출 내역" 화면은 `recoverBy` 를 받지 못한다

여기가 이 티켓의 실제 난점이다. **화면이 보는 API 와 `recoverBy` 가 붙은 API 가 다르다.**

| 화면                                                         | 파일                                                  | 읽는 API                                    | `recoverBy`                       |
| ------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------- | --------------------------------- |
| 내 정보 > 내역 표 (사용자가 "인출 내역" 이라 부르는 그 화면) | `point-charge/components/WalletHistory.tsx`           | `GET /users/{id}/point-transactions` (원장) | ❌ **없다**                       |
| 인출 확인 화면 (접수 직후 폴링)                              | `point-withdrawal/components/WithdrawConfirmPage.tsx` | `GET /users/{id}/withdrawals/{id}` (단건)   | ✅ 있다                           |
| — (화면 없음)                                                | `withdrawalAdapter.getWithdrawals`                    | `GET /users/{id}/withdrawals` (목록)        | ✅ 있다 · **아무 화면도 안 쓴다** |

확인한 근거:

- `be/.../dto/my-point-transactions.response.dto.ts` 에 `recoverBy` 칸이 없다. 원장 DTO 는
  `id · direction · status · amount · createdAt · chainId · txHash · failReason` 뿐이다.
- `recoverBy` 는 `my-withdrawals.response.dto.ts` 와 `withdrawals.service.ts` 에만 있다.
- FE 에서 `getWithdrawals`(목록)를 부르는 컴포넌트는 없다 (`grep` 결과 `mockChargeAdapter`
  의 목업 공유용 `readMockWithdrawalRows` 뿐).

**다행인 것 하나** — 두 API 의 `id` 는 같은 원장 줄 ID 다. BE DTO 가 _"같은 줄을 두 경로에서
볼 수 있다. 의도된 중복이다"_ 라고 적어 두었다. 그래서 FE 가 `id` 로 이어 붙일 수는 있다.

## 3. 그래서 선택지가 갈린다 — 여기서 결정이 필요하다

### 갈림길 ①: `recoverBy` 를 내역 표까지 어떻게 나를 것인가

| 안                                      | 방법                                                                                                                                                   | 장점                                                                                                  | 대가                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **A. 줄 단위 단건 조회 (추천)**         | 내역 표에 `WITHDRAW` + `REQUESTED` + `txHash === null` 인 줄이 있을 때만 그 줄의 `getWithdrawal(userId, id)` 를 **한 번** 불러 `recoverBy` 를 캐시한다 | BE 대기 없음 · 대상 줄이 보통 0~1건이라 요청이 거의 안 는다 · `recoverBy` 는 안 변해서 id 당 1회면 끝 | 같은 줄을 두 API 로 읽는다 · 요청이 한 겹 는다                                         |
| B. 목록 조회 병합                       | `GET /users/{id}/withdrawals?page=1&size=N` 을 같이 읽어 `id` 로 병합                                                                                  | 요청이 1회로 고정                                                                                     | **쪽이 어긋난다** — 원장 3쪽의 줄이 인출 목록 1쪽에 없을 수 있다. 조용히 안내가 빠진다 |
| C. BE 에 원장 DTO `recoverBy` 추가 요청 | 원장 응답에 칸 하나 추가                                                                                                                               | 제일 깔끔. FE 는 그리기만                                                                             | **BE 티켓이 필요하고 이 티켓이 막힌다** (다른 파트 영역)                               |

A 를 추천한다. 실패해도 **안내가 안 보일 뿐 틀린 값이 나오지 않는다** — 조회가 깨지면
그 줄은 지금과 똑같이 `처리 중` 으로 남는다. 다만 장기적으로 옳은 것은 C 라서,
**A 로 진행하되 BE 에 C 를 제안하는 코멘트를 `-613` 에 남기는 것**을 같이 제안한다.

### 갈림길 ②: 어디에 그릴 것인가

1. **내역 표만** — 티켓 문구 그대로
2. **내역 표 + 인출 확인 화면 (추천)** — 확인 화면은 `receipt` 에 `recoverBy` 가 **이미 들어
   있어서** 파서 한 줄과 문구 한 줄이면 끝난다. 접수 직후 그 화면을 보고 있는 사람이 바로
   이 안내가 필요한 사람이다
3. 확인 화면만 — 작업은 가장 작지만 티켓이 말한 "내역" 이 빠진다

### 갈림길 ③: 문구 형태

`app/datetime.ts` 의 `remainingTime()` 을 재사용한다 (베팅·응모 카운트다운과 같은 규칙).

| 상황                   | 문구                                                                          |
| ---------------------- | ----------------------------------------------------------------------------- |
| 남아 있음              | `약 12분 뒤 자동으로 돌아옵니다`                                              |
| 지났음 (`closed`)      | `곧 자동으로 돌아옵니다` — **실패로 단정하지 않는다.** 배출기 주기만큼 늦는다 |
| 못 읽음 (`unreadable`) | 아무것도 안 그린다                                                            |

## 4. 무엇을 할 것인가 — 파일 단위

```
fe/src/features/point-withdrawal/model/types.ts        WithdrawalReceipt 에 recoverBy 추가
fe/src/features/point-withdrawal/api/withdrawalApi.ts  parseWithdrawalReceipt 에 recoverBy 파싱
fe/src/features/point-withdrawal/index.ts              (필요 시) 타입 재수출
fe/src/features/point-charge/components/WalletHistory.tsx
                                                       대상 줄의 recoverBy 조회·캐시 + 상태 칸 안내
fe/src/features/point-withdrawal/components/WithdrawConfirmPage.tsx
                                                       (갈림길 ② 가 2번이면) 대기 문구에 예정 시각 한 줄
fe/src/features/point-withdrawal/adapters/mockWithdrawalAdapter.ts
                                                       🔴 목업에 "아직 안 나간 건" 을 만든다
```

### 4-1. 타입·파서

`recoverBy: string | null` 을 `WithdrawalReceipt` 에 넣는다. 접수 응답(`POST`)에도
들어오는지 확인되지 않았으므로 **없으면 `null`** 로 맞춘다 (`optionalString` 재사용).

### 4-2. 내역 표

- 대상 줄: `direction === 'WITHDRAW' && status === 'REQUESTED' && txHash === null`
- 그 줄의 `id` 마다 `withdrawalAdapter.getWithdrawal(userId, id, signal)` 을 **한 번만** 부르고
  `Map<id, string | null>` 에 담는다. 이미 읽은 id 는 다시 묻지 않는다
- 실패는 삼킨다 — 안내가 없는 것이 내역 표가 죽는 것보다 낫다
- 표시 자리는 **상태 칸에 이어 붙인다** (`실패 · 사유` 와 같은 방식). 행 높이가 `h-20` 으로
  고정돼 있고 칸이 전부 한 줄(`truncate`)이라, 아랫줄을 깔면 그 행만 키가 커진다

### 4-3. 목업 — 지금 목업으로는 이 안내를 한 번도 볼 수 없다

`mockWithdrawalAdapter` 는 접수하자마자 `txHash` 를 채운다(`MOCK_TX_HASH`). BE 규칙상
`txHash` 가 있으면 `recoverBy` 는 `null` 이라, **목업만 돌리면 이 화면은 영원히 안 나온다.**
씨앗 줄 `id: '39'`(REQUESTED)도 `txHash` 가 있다.

그래서 목업에 **"아직 배출기가 집지 않은 건"** 을 만든다.

- 씨앗에 `REQUESTED` + `txHash: null` + `recoverBy: (지금 + N분)` 줄을 **한 줄** 넣는다
- 접수 직후 첫 조회 한두 번은 `txHash` 없이 `recoverBy` 를 주고, 그 뒤 전송된 것으로 바꾼다
  (실서버의 접수 → 전송 순서와 같아진다)

## 5. 검증

문서만 바뀌는 티켓이 아니므로 아래를 돌린다.

| 단계                            | 확인 방법                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------ |
| 1. 타입·파서                    | `pnpm --filter fe typecheck` 통과                                              |
| 2. 내역 표에 안내가 뜬다        | 목업으로 내 정보 > 내역, 인출 필터 → 대상 줄에 `약 N분 뒤 자동으로 돌아옵니다` |
| 3. 대상이 아닌 줄에는 안 뜬다   | 같은 표의 `COMPLETED` · `FAILED` · `txHash` 있는 `REQUESTED` 줄에 문구 없음    |
| 4. 예정 시각이 지나도 안 깨진다 | 목업 `recoverBy` 를 과거로 두고 → `곧 자동으로 돌아옵니다`, 표는 그대로        |
| 5. 요청이 늘지 않는다           | 네트워크 탭에서 같은 `withdrawals/{id}` 가 **폴링마다 반복되지 않음** 확인     |
| 6. 좁은 화면                    | 375px 에서 표 가로 스크롤 안에서 잘리지 않음                                   |
| 7. MR 직전 1회                  | `pnpm lint` · `pnpm typecheck` · `pnpm fe:build`                               |

## 6. 하지 않을 것

- **BE 코드를 고치지 않는다.** 원장 DTO 에 `recoverBy` 를 넣는 것은 BE 파트 결정이다 (갈림길 ① C)
- `getWithdrawals`(인출 목록 API)를 쓰는 **별도 인출 내역 화면을 새로 만들지 않는다.** 원장
  표와 내용이 겹친다
- 남은 시간을 1초마다 갱신하지 않는다. 표는 이미 3초 주기로 다시 읽고, 분 단위 표기면 충분하다
- 안내를 배너·모달로 키우지 않는다. 줄 안에서 끝낸다
- 인출 취소 기능을 만들지 않는다 (없는 기능이고 이 티켓 범위 밖)

## 7. 열린 질문 — 착수 전에 답이 필요하다

> **2026-09-17 결정** (담당자 확인): ① **A** — 줄 단위 단건 조회 · ② **내역 표 + 인출 확인
> 화면** · ③ `약 12분 뒤 자동으로 돌아옵니다` · ④ 목업에 "아직 안 나간 건" **추가**.

1. **갈림길 ①** — A(줄 단위 단건 조회)로 갈까, 아니면 BE 에 원장 `recoverBy` 를 요청하고
   이 티켓을 잠시 세울까?
2. **갈림길 ②** — 내역 표만? 내역 표 + 인출 확인 화면?
3. **갈림길 ③** — `약 12분 뒤 자동으로 돌아옵니다` 문구가 맞나? "자동으로" 를 뺄지,
   "묶인 포인트" 를 명시할지 (예: `묶인 포인트는 약 12분 뒤 돌아옵니다`)
4. 목업에 "아직 안 나간 건" 을 넣는 것에 동의하는지. 이 변경 없이는 **연동 전까지 이 화면을
   한 번도 볼 수 없다**
