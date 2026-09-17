# S15P21A503-710 접수 완료 후 남는 잔액 부족 안내 제거 — 계획서

|           |                                                                              |
| --------- | ---------------------------------------------------------------------------- |
| 티켓      | [S15P21A503-710](https://ssafy.atlassian.net/browse/S15P21A503-710)          |
| 브랜치    | `bugfix/S15P21A503-710-stale-balance-warning` (`origin/develop` `f3362ee6` 기준) |
| 담당      | 임지영 · SP 1 · High                                                         |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521)          |

**완료 기준**

- 접수 성공 후 붉은 검증 문구와 입력칸 빨간 테두리가 사라진다
- 두 화면(베팅 전용 화면 · 이벤트 상세 인라인 폼)이 같게 동작한다
- `betAmount.ts` 의 검증 문구와 접수됨 카드 문구는 바꾸지 않는다

---

## 1. 무엇이 문제인가

베팅이 **접수된 뒤** 성공 카드 바로 위에 이 문구가 남는다.

> 보유 포인트가 4,250 P 입니다. 충전 후 다시 시도해 주세요.

같은 화면이 동시에 두 가지를 주장한다 — 아래 카드는 "10,000 P 베팅이 접수되었습니다",
위 문구는 "실패했으니 충전하라".

### 왜 그런가

접수가 성공하면 훅이 잔액을 **접수 응답 값으로 갈아탄다.** 그 값은 *예약이 빠진 가용 베팅액*
이라 방금 건 금액만큼 줄어 있다.

```
useBetSubmission.ts:295   setBalance(receipt.pointBalance)     // 14,250 → 4,250
useBetSubmission.ts:181   checkBetAmount(input, { pointBalance: balance })
                          //  input 은 "10000" 그대로다
betAmount.ts:97           amount > pointBalance → INVALID
useBetSubmission.ts:186   reason = INVALID && isDirty ? check.reason : null
                          //  isDirty 는 handleSubmit 이 진입하며 세웠다 → 문구가 뜬다
```

**보유 잔액의 절반을 넘게 걸면 항상 재현된다** (`amount > balance - amount`).

### 증상이 셋이다

| | |
|---|---|
| 화면 | 성공 카드 위에 붉은 실패 문구 |
| 스크린리더 | 검증 문구는 `role="alert"`, 접수됨 카드는 `role="status"` → **거짓 오류 쪽을 먼저 읽는다** |
| 입력칸 | `aria-invalid` → `aria-invalid:border-failed` 로 잠긴 칸이 빨갛게 된다 |

## 2. 왜 훅에서 고치나

문구를 그리는 코드는 두 곳(`PlaceBetPage`·`PublicEventDetail` 인라인 폼)이지만 **판정은 한 곳**
(`useBetSubmission`)이다. 화면에서 각자 막으면 한쪽만 고쳐지는 날 갈라진다 — 훅이 이미
`canEditAmount` 를 두 화면에 나눠 주는 이유와 같다.

## 3. 무엇을 할 것인가

`fe/src/features/bets/hooks/useBetSubmission.ts` **한 파일, `reason` 한 줄.**

```diff
- const reason = check.kind === 'INVALID' && isDirty ? check.reason : null
+ // canEditAmount 뒤로 옮긴다
+ const reason = check.kind === 'INVALID' && isDirty && canEditAmount ? check.reason : null
```

`reason` 계산이 `canEditAmount`(229번째 줄) 보다 위에 있으므로 **선언 순서를 옮긴다.**

### 왜 `submit.kind !== 'placed'` 가 아니라 `canEditAmount` 인가

`canEditAmount` 가 거짓인 상태는 넷이다.

| 상태 | 지금 | 고친 뒤 |
|---|---|---|
| 접수 완료 | 🔴 거짓 오류 | 사라진다 |
| 진행 중(서명·접수) | 문구 없음(`VALID` 라서) | 그대로 |
| 터미널 실패(마감·중복) | 잠긴 칸에 "값을 고쳐라" | 사라진다 (실패 카드가 사유를 이미 말한다) |
| 이미 참여 | 문구 없음(`isDirty` 거짓) | 그대로 |

규칙 한 줄로 정리된다 — **입력칸을 고칠 수 없는 상태에서 값을 고치라고 하지 않는다.**
`placed` 만 막으면 터미널 실패의 같은 문제가 남고, 나중에 잠금 사유가 하나 더 생기면 또 빠뜨린다.

### 문구가 사라진 자리

`reason` 이 `null` 이 되면 그 자리에 원래 안내줄이 돌아온다.

> 100 ~ 100,000 P · 보유 4,250 P

접수 후의 **정확한** 값이다(예약이 빠진 가용액). 아래 접수됨 카드의 "지금 쓸 수 있는 잔액" 과
같은 수라 어긋나지 않는다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` — MR 직전 한 번 |
| 2 | dev 서버에서 **정상 검증이 살아 있는지** — 잔액 초과·범위 밖·문자 입력에 문구가 그대로 뜬다 (회귀 확인) |
| 3 | 접수 완료 상태 — **아래 ⚠️ 참고** |

⚠️ **접수 성공 상태를 헤드리스로 만들 수 없다.** `handleSubmit` 이 `signTypedData` 로 MetaMask
서명을 거치고(`VITE_BETS_ADAPTER=mock` 이어도 서명은 실제 지갑이 한다), 브라우저 자동화로는
지갑 창을 통과하지 못한다. 2번까지는 내가 확인하고, **3번은 사용자가 지갑을 연결한 채
"보유액 절반을 넘는 금액"으로 한 번 걸어 확인**해야 한다. 결과 문서에 그대로 적는다.

## 5. 하지 않을 것

- `betAmount.ts` 의 검증 문구 수정 — 문구 자체는 맞다. **띄우는 조건**이 틀렸다
- 접수 후 입력칸 비우기 — 사용자가 얼마를 걸었는지 화면에서 사라진다
- 접수됨 카드 손대기 — `S15P21A503-711` 의 몫이다. 이 브랜치는 훅만 건드린다
- 잔액 재조회 — 접수 응답 값이 이미 확정된 값이다(`-355`)

## 6. 열린 질문

없다. 파일 하나·조건 하나다.
