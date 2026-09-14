# [S15P21A503-354] 선반영 충전의 Soft/Hard Balance 정책 설계 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-354](https://ssafy.atlassian.net/browse/S15P21A503-354) — `[BE] 선반영 충전의 Soft/Hard Balance 정책 설계` |
| **상위 에픽** | [S15P21A503-1](https://ssafy.atlassian.net/browse/S15P21A503-1) `[PLAN] 기획 구체화` |
| **관련** | [S15P21A503-269](https://ssafy.atlassian.net/browse/S15P21A503-269) Slice 1.0.3 · 후속 [355](https://ssafy.atlassian.net/browse/S15P21A503-355)~[363](https://ssafy.atlassian.net/browse/S15P21A503-363) |
| **브랜치** | `docs/S15P21A503-354-soft-hard-balance-policy` (`origin/develop` 기준) |
| **담당** | 이정태 · **우선순위** High |

---

## 완료 기준 (티켓 명시)

다음 여섯 가지를 **문서화**한다.

1. 로컬 확정 모사 방식
2. 예약 배정 규칙
3. 복구 / 환불 / 한도 정책
4. 기존 잔액 구조 이관
5. 회계 불변식
6. 로컬 검증 기준

**본 티켓의 산출물은 문서뿐이다.** Amoy RPC 검증·배포·실측·체인 간 데이터 이전은 후속 작업이며 착수·완료 조건이 아니다. 코드·스키마 변경은 [355](https://ssafy.atlassian.net/browse/S15P21A503-355)부터 시작한다.

---

## 1. 왜 이 작업이 필요한가 (배경)

### 1-1. 지금은 충전이 **체인 확정까지 사용자를 붙잡아 둔다**

현재 충전 흐름은 [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts)가 잡아 둔 순서를 따른다.

```
① INSERT point_transactions (status=PAID)
② adminTx.mint(지갑, 금액)      ← 응답은 여기서 바로 돌아간다
③ txHash 기록 → 즉시 응답
       ⋯ 채굴 ⋯
④ 인덱서가 Transfer(from=0x0) 를 보고 COMPLETED + users.pointBalance 증가
```

**잔액이 느는 지점은 ④ 하나뿐이다.** `users.pointBalance` 주석이 *"표시용 선반영 잔액 — 원본은 체인 balanceOf"* 라고 못 박았고, `createCharge` 는 의도적으로 잔액을 늘리지 않는다 — 결제 성공만으로 늘리면 민팅이 실패했을 때 DB 잔액이 체인보다 앞서 나가기 때문이다.

문제는 **사용자가 충전 후 ④까지 아무것도 못 한다**는 것이다. 로컬은 즉시 채굴이라 티가 안 나지만, Polygon Amoy 로 옮기면 이 대기가 그대로 드러나고 경기 마감 직전 참여가 불가능해진다.

### 1-2. 앞서 나가는 것을 허용하되, **인출은 막아야 한다**

[269](https://ssafy.atlassian.net/browse/S15P21A503-269)가 정한 답이 Soft/Hard 분리다. 결제 검증만 통과하면 **Soft** 를 즉시 지급해 베팅 접수·예약에 쓰게 하고, 체인 최종 확정을 확인한 뒤 **Hard** 로 전환해 온체인 전송과 인출을 허용한다.

Soft 를 인출에 쓰면 안 되는 이유는 명확하다 — **체인에 아직 그 토큰이 없다.** 소각할 수 없는 토큰을 소각하려 들면 컨트랙트가 되돌린다. 베팅은 다르다. 접수는 DB 가 하고 온체인 전송은 나중이므로, 전송 시점까지 Hard 만 확보되면 된다.

### 1-3. 잔액 칸이 **하나뿐**이라 이 구분이 표현되지 않는다

`users.pointBalance` 하나가 지금 세 가지 역할을 겸한다.

| 역할 | 현재 위치 |
|---|---|
| 체인 잔액의 투영 | 민팅·정산 수령 확정 시 증가 ([`transfer.ts:132`](../../../be/src/indexer/handlers/transfer.ts) · [`claim.ts:142`](../../../be/src/indexer/handlers/claim.ts)) |
| 사용 잠금 | 베팅 접수·인출 접수 시 **즉시 차감** ([`bets.service.ts:274`](../../../be/src/modules/bets/bets.service.ts) · [`withdrawals.service.ts:476`](../../../be/src/modules/point-transactions/withdrawals.service.ts)) |
| 화면 표시 | `GET /api/v1/me` ([`users.service.ts:60`](../../../be/src/modules/users/users.service.ts)) |

칸이 하나라서 *"확정된 1000 중 300 이 베팅에 묶였다"* 와 *"미확정 1000 이 있다"* 가 **같은 숫자로 보인다.** 후속 티켓 아홉 개(355~363)가 전부 이 구분 위에 서 있으므로, 구현을 시작하기 전에 **상태 전이·함수 계약·API 응답 필드·회계 불변식**을 확정해 두 담당자가 같은 계약을 보고 병렬로 움직일 수 있게 해야 한다. 이것이 이 티켓이다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 2-1. 잔액을 건드리는 지점은 **일곱 군데뿐이다**

운영 코드 전수 검색(`pointBalance`, 생성물·테스트 제외):

| # | 방향 | 위치 | 언제 |
|---|---|---|---|
| 1 | `+` | [`indexer/handlers/transfer.ts:132`](../../../be/src/indexer/handlers/transfer.ts) | 민팅 확정 |
| 2 | `+` | [`indexer/handlers/claim.ts:142`](../../../be/src/indexer/handlers/claim.ts) | 정산 상금 수령 |
| 3 | `+` | [`indexer/handlers/bet.ts:230`](../../../be/src/indexer/handlers/bet.ts) | 온체인 베팅 거절 → 환불 |
| 4 | `+` | [`relayer.service.ts:317`](../../../be/src/relayer/relayer.service.ts) | 만료 베팅 거절 → 환불 |
| 5 | `+` | [`withdrawals.service.ts:619`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 인출 전송 실패 → 복구 |
| 6 | `−` | [`bets.service.ts:274`](../../../be/src/modules/bets/bets.service.ts) | 베팅 접수 |
| 7 | `−` | [`withdrawals.service.ts:476`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 인출 접수 |

**차감 두 곳(6·7)이 전부 같은 장치를 쓴다** — `updateMany` + `where: { pointBalance: { gte: amount } }`. 판정과 차감이 한 문장이라 DB 가 직렬화하고, 동시 요청 둘이 같은 잔액을 읽어 둘 다 통과하는 일이 없다. **이 장치가 Soft/Hard 로 확장돼야 할 원형이다.**

### 2-2. 이미 있는 재료

| 재료 | 위치 | 이 설계에서의 쓸모 |
|---|---|---|
| 충전별 원장 | `point_transactions` (`paymentId` UNIQUE) | Soft 지급 단위이자 중복 결제 차단 |
| 민팅 확정 핸들러 | [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) `confirmMint` | Soft→Hard 전환이 붙을 자리 |
| 확정 대기 상수 | `CHAIN_CONFIRMATIONS` (기본 5) | 로컬 최종 확정 모사의 기준값 |
| 미전송 복구 | `recoverUnsentCharges` + `CHARGE_REMINT_AFTER_MINUTES` | 장애 복구 정책의 기존 뼈대 |
| 만료 거절·환불 | `relayer.service.ts` `expireStaleBets` (`deadline ≤ now + 여유`) | 미전송 대기 종료 시점의 기존 구현 |
| 베팅 재활용 | `insertOrRecycleBet` ([-315](https://ssafy.atlassian.net/browse/S15P21A503-315), 방금 develop 에 들어옴) | 예약 해제와 상호작용 확인 필요 |

### 2-3. 없는 것

- Soft/Hard 구분 칸 · 예약(잠금) 칸 — `users` 에 `pointBalance` 하나뿐이다
- 예약의 **출처**(Soft 에서 잠갔나 Hard 에서 잠갔나) 기록 — `bets`·`point_transactions` 어디에도 없다
- **최종 확정 판정** — `confirmMint` 은 로그를 본 즉시 확정한다. 재조직을 고려하지 않는다
- 미확정 충전 **한도** — 무제한으로 Soft 를 쌓을 수 있으면 체인이 죽었을 때 손실이 무한하다

### 2-4. 확정된 사항 (티켓 A/A/A)

이 셋은 이미 사용자가 정했다. 문서는 이것을 **재논의하지 않고 구체화만** 한다.

| 항목 | 확정 |
|---|---|
| 확정 기준 | 민팅 성공 · 지갑 · 금액 · **체인 최종 확정** 네 가지를 모두 확인 |
| 예약 순서 | **Hard 우선**, 부족분만 Soft 예약 |
| 대기 한도 | `min(경기 마감, 서명 만료) − 전송 여유`. 별도 최대 대기시간 없음. **전송 후 결과 불명은 예약 유지** |

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. 산출물

| 파일 | 내용 |
|---|---|
| `docs/plan/backend/S15P21A503-354-soft-hard-balance-policy.md` | 이 문서 |
| `docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md` | **정책 정본.** 아래 §3-2 의 9개 절 |
| `docs/adr/0009-soft-hard-balance.md` | 잔액 구조를 두 칸으로 쪼갠 **결정 자체**의 기록 (Q4 확정) |

**코드·스키마는 건드리지 않는다.** 결과 문서가 355~363 의 입력이 된다.

### 3-2. 결과 문서의 목차 — 완료 기준 6개와의 대응

| 절 | 내용 | 완료 기준 |
|---|---|---|
| §0 | 개념 정리 — Soft / Hard / 예약 / 가용액 / 최종 확정 | — |
| §1 | **잔액·예약 모델** — 칸 구성과 상태 전이표 | 5 |
| §2 | **회계 불변식** I1~I9 와 각각을 지키는 지점 | 5 |
| §3 | **예약 배정 규칙** — Hard 우선 · 전환은 `deadline` 순 · 회수는 LIFO | 2 |
| §4 | **로컬 최종 확정 모사** — 판정 포트와 재조직 모사 | 1 |
| §5 | **복구 · 환불 · 한도** — 5종 장애 분류와 각각의 처리 | 3 |
| §6 | **기존 잔액 구조 이관** — 이관 공식과 롤백 | 4 |
| §7 | **함수·API 계약** — 두 담당자가 합의할 경계 | — (티켓 본문의 2인 분담 요구) |
| §8 | **로컬 검증 기준** — 363 이 실행할 시나리오 목록 | 6 |

### 3-3. 핵심 설계안 (결과 문서에서 확정할 내용의 요지)

계획 단계에서 이미 고른 방향이다. **§4 의 열린 질문에서 뒤집힐 수 있는 부분을 표시했다.**

**(a) 칸 구성** — 집계는 `users` 에, 출처는 각 원장 줄에.

```
users        softBalance · hardBalance · softReserved · hardReserved   (4칸)
bets         reservedSoft · reservedHard                              (2칸)
point_transactions
             reservedHard        (인출 줄의 예약 출처)
             softGranted         (충전 줄이 아직 Soft 로 남긴 금액)   ← 충전별 연결
```

- `Reserved` 는 **추가 잔액이 아니라 잠금**이다. `softBalance` 는 예약분을 포함한다.
- 가용 베팅액 = `(soft − softReserved) + (hard − hardReserved)`
- 가용 인출액 = `hard − hardReserved`
- 판정은 전부 기존 방식 그대로 — 조건부 `updateMany` 한 문장. 읽고 비교하지 않는다.

**(b) 충전별 연결은 `softGranted` 한 칸으로 한다.** 별도 연결 테이블을 두지 않는다. 이 칸이 *"이 충전이 아직 Soft 로 남긴 금액"* 이라 전환·회수가 각 충전 줄에서 0 으로 수렴하고, 재처리해도 두 번 빠지지 않는다(멱등).

**(c) 예약 배정** — Hard 우선(확정), 부족분 Soft. 개별 예약을 특정 충전에 묶지는 않고 **순서 규칙**으로 정한다.

| 상황 | 대상 선택 | 근거 |
|---|---|---|
| Soft→Hard 전환 | 대기 베팅 **만료가 빠른 것부터**(`deadline` 오름차순) | 가장 먼저 죽을 베팅부터 살려야 구제 건수가 는다 |
| Soft 회수(충전 실패) | 예약 **최근 것부터**(LIFO · `createdAt`) | 실패한 충전에 기대어 생긴 예약이 최근 것이다 |

**(d) 최종 확정 모사** — `confirmMint` 이 즉시 확정하지 않고, `블록 확인 수 ≥ CHAIN_CONFIRMATIONS` **그리고** 그 높이의 블록 해시가 그대로인지를 확인한 뒤 전환한다. 로컬은 Hardhat 의 `evm_snapshot`/`evm_revert` 로 재조직을 만들어 검증한다. **확인 불가 시 보류한다 — 임의 블록 수로 대체하지 않는다.**

**(e) 이관 공식** — 사용자별로 다음을 한 트랜잭션에.

```
hardBalance   := pointBalance + (미결 베팅 예약액 + 미결 인출 예약액)
hardReserved  := 미결 베팅 예약액 + 미결 인출 예약액
softBalance   := 0
softReserved  := 0
```

미결 = `bets.status = QUEUED` · 인출 줄 `status ∈ {REQUESTED, BURNED}`.
이관 직후 **가용 베팅액·가용 인출액이 이관 전 `pointBalance` 와 정확히 같다** — 이것이 "중복 계산 없이 이관"의 검증식이다. 이관 전에 이미 `PAID` 로 떠 있는 충전은 `softGranted = 0` 이라 확정 시 Soft 를 깎지 않고 Hard 만 늘린다(= 기존 동작 그대로).

---

## 4. 열린 질문 — **사용자 확정 완료 (2026-09-08)**

| # | 질문 | **확정** | 결과 문서 반영 위치 |
|---|---|---|---|
| Q1 | `users.pointBalance` 를 없앨 것인가 | **제거하고 가용액을 파생 계산.** 정본이 둘이 되는 것을 막는다. `GET /me` 의 `pointBalance` 필드명은 유지해 FE 호환을 지킨다 | §1 · §6 |
| Q2 | 미확정(Soft) 한도 | **사용자별 Soft 총액 상한 + 미확정 충전 건수 상한.** 둘 다 환경변수 | §5-3 |
| Q3 | 확정 실패 시 환불 | **상태만 기록, 실제 환불은 운영이 처리.** 예약 해제·Soft 회수는 자동 | §5-2 |
| Q4 | ADR 도 남길 것인가 | **남긴다.** `docs/adr/0009-soft-hard-balance.md` 를 함께 만든다 | 산출물에 추가 (§3-1) |

Q4 확정에 따라 §3-1 의 산출물이 **세 개**가 된다 — 계획서 · 결과 문서 · ADR-0009.

---

## 5. 검증 — 문서만 바뀌는 티켓이다

| 단계 | 확인 방법 |
|---|---|
| 완료 기준 6개가 모두 절로 존재하는가 | §3-2 대응표를 결과 문서 머리에 싣고 대조 |
| 회계 불변식이 **기존 코드의 7개 지점**과 빠짐없이 대응하는가 | §2-1 표의 7행 각각에 새 규칙을 붙여 표로 확인 |
| 이관 공식이 중복 계산을 만들지 않는가 | 이관 전후 가용액이 같다는 등식으로 검증 (§3-3 (e)) |
| 355~363 이 이 문서만으로 착수 가능한가 | 각 티켓의 완료 기준을 문서의 절 번호로 역매핑 |
| `pnpm lint` · `pnpm typecheck` | **실행 대상이 아니다** — `docs/` 하위 마크다운 2개만 바뀐다 |

---

## 6. 하지 않을 것

- **코드·스키마·마이그레이션 변경.** `be/prisma/schema.prisma` 와 `be/src/**` 는 이 티켓에서 한 줄도 건드리지 않는다. 전부 355 이후다
- **Amoy RPC 최종 확정 조회 연동·배포·지연 실측.** 후속 체인 전환 작업이다 (Sepolia 는 제외)
- **체인 간 데이터 이전 정책.** 269 가 별도 결정으로 분리했다
- **FE 화면 설계.** 362 가 소비할 **응답 필드 계약**까지만 정하고 화면은 정하지 않는다
- **컨트랙트 변경 제안.** 민팅 식별은 기존 이벤트·전송 식별정보 영속화로 푸는 것을 우선 검토한다(357 범위). 컨트랙트를 고쳐야 한다는 결론이 나오면 **별도 티켓으로 올린다**
- 다른 파트(FE·AI·인프라) 문서 수정
