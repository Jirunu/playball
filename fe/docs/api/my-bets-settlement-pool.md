# [FE→BE 요청] `me/claims` 에 정산 근거 3종 (`totalPool` · `winnerPool` · `rake`)

> 작성: 임지영 (FE) · 2026-09-08 · 대상 티켓 [S15P21A503-399](https://ssafy.atlassian.net/browse/S15P21A503-399) `[FE] 확장된 me/claims 계약 반영`
> 받는 쪽: BE · 관련 BE 티켓 [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) `내 수령 목록 확장`
> 앞 요청: [`my-bets.md`](./my-bets.md) — **반영 완료로 닫혔습니다. 감사합니다.**
> ✅ **이 요청도 [S15P21A503-408](https://ssafy.atlassian.net/browse/S15P21A503-408) 로 반영 완료입니다.** 아래 BE 회신을 봐 주세요.

---

## ✅ BE 회신 — 반영했습니다 (S15P21A503-408)

**§3 의 응답 모양 그대로 냅니다.** `GET /api/v1/me/claims` 목록 항목과
`GET /api/v1/me/claims/{eventId}` 단건 양쪽에 `totalPool` · `winnerPool` · `rake` 가
정수 문자열로 들어갔습니다. `-344` 의 산정 근거 표를 걷어내지 않으셔도 됩니다.

**§4 의 두 방법 중 A(컬럼 추가)를 골랐습니다.** `betting_events` 에 `BigInt?` 세 컬럼을
더하고, `settle.ts` 가 이미 하던 상태 전이 `update` 에 값을 함께 실었습니다 — 쿼리가 늘지
않고, 조회도 이미 있던 `event` 조인에 컬럼 셋을 더한 것이 전부입니다.

**§6 의 질문 — `rake` 는 전체 수수료 금액이 맞습니다.** 비율이 아닙니다. 읽으신 대로
`netPool = totalPool - rake` 가 근거이고, 화면의 `수수료 500 P` 표기 그대로 두시면 됩니다.

⚠️ **한 가지 덧붙입니다 — 적중자가 0명이면 `rake` 가 `totalPool` 과 같을 수 있습니다.**
나눠 줄 상대가 없어 전액이 수수료로 남는 경우입니다. 그때 `winnerPool` 은 `"0"` 이고요.
두 값이 같다고 버그가 아니니 화면에서 걸러내지 마세요.

**`null` 과 `"0"` 은 요청하신 대로 구분합니다.** 정산 전·취소는 `null`, 정산됐고 실제로
0이면 `"0"` 입니다 (`payoutAmount` 와 같은 규칙). 세 필드는 함께 채워지므로 **셋 다 `null`
이거나 셋 다 값이 있습니다** — 하나만 비는 경우는 없습니다.

> 🔎 **마이그레이션 이전에 정산된 경기는 세 칸이 `null` 로 보일 수 있습니다.** 컬럼이
> 없던 시절에 처리된 행이라 값이 안 남았습니다. `pnpm replay` 로 원장에서 다시 채우는
> 것이 보충 절차인데 실행 시점이 아직 정해지지 않았습니다. 붙이실 때 과거 경기가 비어
> 있으면 그 이유입니다 — 새로 정산되는 경기는 바로 값이 옵니다.

---

## 0. 한 줄 요청

`GET /api/v1/me/claims` 항목에 **`totalPool` · `winnerPool` · `rake`** 를 정수 문자열로
넣어 주세요. 화면이 "이 배당금이 어떻게 나왔는지" 를 보여주는 유일한 자리인데, 지금은
채울 값이 없습니다.

## 1. 어디에 쓰나

[S15P21A503-344](https://ssafy.atlassian.net/browse/S15P21A503-344) 가 참가 내역의 각 줄에
**산정 근거 표**를 붙였습니다.

```
수령 가능        2,375 P
├ 전체 풀       10,000 P   ← totalPool
├ 승자 측 풀     4,000 P   ← winnerPool
└ 수수료           500 P   ← rake
```

`payoutAmount` 하나만 보여주면 사용자는 "왜 2,375인지" 를 알 수 없습니다. 블록체인으로
투명하게 처리한다고 해 놓고 결과 숫자만 던지는 셈이 됩니다.

## 2. 지금 상태 — 화면이 조용히 빕니다

프론트 파서는 세 필드를 **없어도 되는 값**으로 읽습니다(`optionalNullableString`). 그래서
목록이 죽지는 않지만, 실서버에 붙이면 세 칸이 전부 `확인할 수 없음` 으로 뜹니다.

**오류가 안 나서 더 위험합니다.** 화면은 멀쩡하고 표도 그려지는데 내용만 없어서, 붙이는
사람이 "원래 이런 화면인가" 하고 지나갑니다.

## 3. 요청하는 응답 모양

`MyClaimItemDto` 에 세 필드를 더해 주세요. **정수 문자열**입니다 (uint256 정밀도).

```jsonc
{
  "eventId": "12",
  "payoutAmount": "2375",
  "totalPool": "10000",   // 추가
  "winnerPool": "4000",   // 추가
  "rake": "500",          // 추가
  // …
}
```

**정산 전·취소된 경기는 `null`** 로 주세요. `"0"` 과 구분되어야 합니다 —
`payoutAmount` 가 이미 같은 규칙이라 화면도 같은 방식으로 읽습니다.

## 4. 값은 이미 체인에서 받고 있습니다

새로 계산할 것이 없습니다. `EventSettled` 로그가 세 값을 그대로 싣고 있고, 인덱서가 이미
꺼내 쓰고 있습니다.

```
be/src/clients/chain/watched-events.ts:46
  event EventSettled(uint256 indexed eventId, uint8 winningOptionIndex,
                     uint256 totalPool, uint256 winnerPool, uint256 rake)

be/src/indexer/handlers/settle.ts:41
  const { eventId, winningOptionIndex, totalPool, winnerPool, rake } = …
  → netPool = totalPool - rake, payoutAmount = amount * netPool / winnerPool
```

**다만 계산에만 쓰고 버립니다.** `betting_events` 에 대응 컬럼이 없어서, 응답에 실으려면
어딘가에서 다시 읽어야 합니다.

### 방법이 두 가지로 보입니다 — 판단은 BE 쪽에 맡깁니다

| | 방법 A — 컬럼 추가 | 방법 B — `chain_events` 에서 읽기 |
|---|---|---|
| 내용 | `betting_events` 에 `totalPool`·`winnerPool`·`rake` (`BigInt?`) 3컬럼. `settle.ts` 1번 단계 `update` 에 함께 저장 | 이미 저장된 `chain_events.args` JSON 에서 `EventSettled` 를 찾아 꺼냄 |
| 마이그레이션 | 필요 | 불필요 |
| 조회 | 조인 없이 바로 | 이벤트별 JSON 조회 1회 추가 |
| 과거 데이터 | 이미 정산된 건은 `null` (백필하려면 별도 작업) | 과거 건도 나옴 |

프론트가 요구하는 것은 **응답 필드 3개**뿐이라 어느 쪽이든 같습니다.

## 5. 안 된다면 — 프론트가 할 일

**프론트에서 계산하지는 않겠습니다.** 파리뮤추얼 나눗셈을 프론트가 다시 구현하면 내림
처리 한 자리만 어긋나도 *받지 못할 금액*을 사용자에게 보여주게 됩니다. 온체인이 정본인
값을 화면이 짐작하는 모양이 됩니다.

대신 **`-344` 의 산정 근거 표를 걷어내고 `payoutAmount` 만 보여주겠습니다.** 그쪽이
"모르는 것을 안 보여주는" 정직한 화면입니다. 회신 주시면 그대로 하겠습니다.

## 6. 확인만 부탁드리는 것 하나

`rake` 가 **전체 수수료 금액**이 맞나요? 화면에는 `수수료 500 P` 로 그리고 있습니다.
비율(`5%`)이라면 표기를 바꿔야 합니다.

`settle.ts:107` 의 `netPool = totalPool - rake` 로 보아 금액으로 읽었습니다.
