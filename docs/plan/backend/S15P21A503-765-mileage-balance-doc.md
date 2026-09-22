# [S15P21A503-765] 마일리지 잔액 설명 API 문서 갱신 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-765](https://ssafy.atlassian.net/browse/S15P21A503-765) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) |
| 브랜치 | `docs/S15P21A503-765-mileage-balance-doc` (`develop` 기준) |
| 담당 · SP | 이예준 · 1 · **High** |
| 근거 | [`adr/0016-nft-mint-mileage-deduction.md`](../../adr/0016-nft-mint-mileage-deduction.md) §맥락 ② |

**완료 기준(티켓 원문)**

1. `my-raffle-entries.controller.ts` 와 `users.controller.ts` 의 잔액 설명을 NFT 지출까지 포함하도록 고친다
2. 사용자가 어디를 봐야 NFT 지출을 확인할 수 있는지 문서에 적는다

---

## 1. 왜 지금인가

현재 배포된 Swagger 가 **`적립 합 − 응모 지출 합 = 잔액`** 을 약속한다. NFT 발행 차감
([-760](https://ssafy.atlassian.net/browse/S15P21A503-760))이 배포되는 순간 이 등식이 깨지고,
사용자는 **두 화면을 다 합쳐도 설명되지 않는 차액**을 본다.

🔴 **그래서 이 티켓이 `-760` 보다 먼저 머지돼야 한다.** 순서가 뒤집히면 그 사이 배포된 문서가
거짓이 된다.

## 2. 현재 상태 — 🔴 티켓이 말한 2곳이 아니라 **5곳**이다

grep 으로 확인했다. 같은 거짓말이 다섯 군데에 적혀 있다.

| # | 위치 | 성격 |
|---|---|---|
| 1 | [`my-raffle-entries.controller.ts:66-67`](../../../be/src/modules/raffle-events/my-raffle-entries.controller.ts#L66-L67) | **Swagger** (티켓 명시) |
| 2 | [`users.controller.ts:199-200`](../../../be/src/modules/users/users.controller.ts#L199-L200) | **Swagger** (티켓 명시) |
| 3 | [`users/dto/list-my-mileage-grants.query.dto.ts:19`](../../../be/src/modules/users/dto/list-my-mileage-grants.query.dto.ts#L19) | JSDoc |
| 4 | [`users/dto/my-mileage-grants.response.dto.ts:56`](../../../be/src/modules/users/dto/my-mileage-grants.response.dto.ts#L56) | JSDoc |
| 5 | [`users/users.service.ts:343`](../../../be/src/modules/users/users.service.ts#L343) | JSDoc |

**다섯 곳을 전부 고친다.** 2곳만 고치면 나머지 3곳이 같은 거짓을 계속 말한다 — 완료 기준 2가
말하는 *"사용자가 어디를 봐야 하는지"* 를 코드 주석만 읽는 사람도 알아야 한다.

## 3. 무엇을 할 것인가

바뀌는 문장의 뼈대는 하나다.

```
이전:  적립 합 − 응모 지출 합              = 잔액
이후:  적립 합 − 응모 지출 합 − NFT 발행 지출 = 잔액
```

- **응모 지출**은 지금처럼 `GET /users/{userId}/entries` 가 `quantity × entryPrice` 로 보여준다
- **NFT 발행 지출**은 `nft_mints.spentMileage` 에 스냅샷으로 남는다
  ([ADR-0016](../../adr/0016-nft-mint-mileage-deduction.md) §결정 1). 사용자가 볼 화면은
  [-764](https://ssafy.atlassian.net/browse/S15P21A503-764) 가 만든다
- 두 지출의 **성격이 다르다**는 것을 적는다 — 응모는 역산, NFT 는 스냅샷

⚠️ **`-764` 가 아직 없으므로 "조회 API 가 있다" 고 단정하지 않는다.** *"발행 지출은
`nft_mints.spentMileage` 에 남는다"* 까지만 적고, 조회 경로는 `-764` 가 그 API 를 만들 때
적는다. **없는 엔드포인트를 문서에 적는 것이 안 적는 것보다 나쁘다**
([`readme-routes.spec.ts`](../../../be/src/modules/readme-routes.spec.ts) 가 세운 원칙).

## 4. 검증

| 단계 | 방법 |
|---|---|
| 1. 다섯 곳이 모두 바뀌었다 | 고친 뒤 같은 grep 을 다시 돌려 옛 문장이 0건인지 확인 |
| 2. 없는 엔드포인트를 적지 않았다 | `npx jest src/modules/readme-routes.spec.ts` |
| 3. 회귀 | `npx jest` (be 전체) — 설명 문자열을 단언하는 스펙이 있는지 확인 |
| 4. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

## 5. 하지 않을 것

- **`nft_mints` 조회 API 를 만들지 않는다** (`-764`).
- **차감 로직을 건드리지 않는다** (`-760`).
- **ADR-0008 본문을 고치지 않는다** — ADR-0016 이 이미 포인터를 달았다.
- **응모 역산 방식을 바꾸지 않는다.**

## 6. 열린 질문

### 6-1. 다섯 곳 전부 고치는 것에 동의하는가 🟡

티켓은 2곳(Swagger)만 적었다. 나머지 3곳은 JSDoc 이라 사용자에게 보이지는 않지만 **같은
거짓을 말한다.** 3곳을 남기면 다음 사람이 그것을 읽고 잘못 안다. **다섯 곳 다 고치기를
제안한다** — 문장 한 줄씩이라 분량 차이가 거의 없다.
