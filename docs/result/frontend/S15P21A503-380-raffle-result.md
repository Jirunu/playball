# S15P21A503-380 — 추첨 결과 화면 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-380](https://ssafy.atlassian.net/browse/S15P21A503-380) |
| 유형 · 우선순위 · SP | 작업 · Medium · **3** |
| 상위 에픽 | [S15P21A503-103](https://ssafy.atlassian.net/browse/S15P21A503-103) `[DEV] 2.5 사용자가 추첨 결과를 확인한다.` |
| 담당 · 상태 | 이현우 · `진행 중` (머지 후 `완료`) |
| 브랜치 | `feature/S15P21A503-380-raffle-result` (**`-376` 기준**) |
| 계획서 | [`docs/plan/frontend/S15P21A503-380-raffle-result.md`](../../plan/frontend/S15P21A503-380-raffle-result.md) |

**한 줄 결과** — `/raffles/:id/result` 가 당첨자 명단과 내 결과, 추첨 근거를 보여준다.
개인 결과 **네 갈래**를 확인할 수 있도록 목업 픽스처 둘을 함께 추가했다.

---

## 0. 개념 — 개인 결과는 네 갈래이고, 판별 필드가 다르다

| 경우 | 판별 | 화면 |
|---|---|---|
| **당첨** | `myResult.isWinner === true` | 상품명 + success 칩 |
| **낙첨** | `isEntered: true`, `isWinner: false` | 중립. **빨강 아님** |
| **미참여** | `isEntered: false` | 참여하지 않았다는 사실만 |
| **비로그인** | `myResult === null` | **영역 자체가 없다** |

🔴 **미참여와 비로그인을 뭉개면 안 된다.** `myResult` 가 `null` 인데 *"응모하지 않으셨습니다"*
로 표시하면, 로그인한 미참여자와 **로그인조차 안 한 사람**이 같은 화면을 본다.

---

## 1. 구조

```
fe/src/features/raffle-events/
├── components/RaffleResultPage.tsx      ★ 신규
└── adapters/mockRaffleEventsAdapter.ts  ← DRAWN 픽스처 2개 추가 (§3-1)
fe/src/app/routes.tsx                    ← 결과 자리표시 교체 (**가드 없음**)
fe/src/features/raffle-events/index.ts   ← RaffleResultPage export
```

### 화면 구성

```
제목 + 상태 칩
├─ 내 결과      네 갈래 (§0). 비로그인이면 없다
├─ 당첨자 명단   등수 + 닉네임 · 상품 · 당첨 인원 · 총 엔트리
└─ 추첨 근거    <details> 로 접음 — 추첨 시각 · 시드 · 계산식
```

---

## 2. 코드

### 2-1. 가드를 씌우지 않는다

`routes.tsx` 에서 `AuthRouteGuard` 없이 등록했다. **비로그인도 공개 명단을 본다.**

로그인 여부는 `myResult === null` 로 드러나고, 그때 개인 영역을 **아예 렌더하지 않는다**.

### 2-2. 지어내지 않는다

- **낙첨·미참여자에게 `prize` 를 그리지 않는다.** 서버가 `null` 로 주므로 화면이 임의로
  채우지 않는다. 당첨이어도 `prize` 가 비어 있으면 **이름을 지어내지 않고** 칩만 남긴다 —
  응답이 어긋났을 때 없는 상품을 약속하는 것보다 낫다
- **당첨자 명단은 등수와 닉네임뿐이다.** `userId`·지갑 주소를 기대하는 코드를 쓰지 않았다.
  서버가 공개 응답에서 지운다(목업도 같다 — 저장소에는 `userId` 가 있지만 내보내지 않는다)

### 2-3. 추첨 전(409)은 오류가 아니다

포트 주석이 *"추첨 전에는 409 다 — 화면이 그 코드로 '아직' 을 구분한다"* 고 적어 두었다.
`notDrawn` 상태로 갈라 중립 배너로 안내한다. 사용자가 잘못한 것이 없고 기다리면 되는
상태라, 빨간 오류 화면으로 보이면 안 된다.

### 2-4. 낙첨에 빨강을 쓰지 않는다

**정상 결과이지 오류가 아니다.** `design-system.md` §7-19 가 같은 규칙을 예측 미적중에
대해 적어 두었다(`failed` 를 쓰지 않고 `n-50`/`n-500` 중립).

**상품명은 heading 이다.** 숫자가 아니라 `metric` 계열을 쓰지 않았다(§7-15).

### 2-5. 감사 로그를 접어 둔다

추첨을 온체인으로 하지 않는 대신 **시드와 계산식을 공개해** 누구나 같은 계산을 다시 돌려
확인할 수 있게 한다. 기본 노출은 과해서 `<details>` 로 접었다(티켓 🟡 권고).

시드는 66자 hex 라 `break-all` 로 줄바꿈을 허용했다 — 안 하면 카드 밖으로 넘친다.

---

## 3. 목업

### 3-1. 🔴 픽스처 두 개를 추가했다 — 없으면 완료 기준을 확인할 수 없다

기존 `DRAWN` 이벤트는 `9` 하나뿐이고 `iWon: false` · `myEntries: 5` 로 고정이라 **낙첨과
비로그인만** 볼 수 있었다. 목업 코드에도 *"당첨 화면은 `-380` 이 확인할 자리다"* 라고 적혀
있었다.

| 번호 | 무엇 | `myEntries` | `iWon` |
|---|---|---|---|
| `9` | 낙첨 (기존) | 5 | `false` |
| **`8`** | **당첨** (추가) | 3 | `true` |
| **`7`** | **미참여** (추가) | **0** | `false` |

`mockEventSeeds` 문서의 *"번호 하나가 확인할 경우 하나"* 원칙 그대로다. 공개 목록에 카드가
둘 는다 — 목업 한정이다.

---

## 4. 검증 결과

### 4-1. 목업 픽스처 7종 — 전부 통과

씨앗 배열을 읽어 네 갈래를 낼 수 있는지 대조했다.

```
읽은 픽스처:
  12  OPEN   myEntries=0  iWon=null      11  OPEN   myEntries=0  iWon=null
  10  OPEN   myEntries=4  iWon=null       9  DRAWN  myEntries=5  iWon=false
   8  DRAWN  myEntries=3  iWon=true       7  DRAWN  myEntries=0  iWon=false
```

| 확인 | 결과 |
|---|---|
| `DRAWN` 픽스처가 3개 이상 | ✅ 3개 |
| **당첨** 픽스처가 있다 (`iWon=true`, `myEntries>0`) | ✅ `8` |
| **낙첨** 픽스처가 있다 (`iWon=false`, `myEntries>0`) | ✅ `9` |
| **미참여** 픽스처가 있다 (`myEntries=0`) | ✅ `7` |
| 세 픽스처가 서로 다른 이벤트다 | ✅ |
| 미참여는 당첨일 수 없다 | ✅ |
| 진행 단계 픽스처 3개가 그대로다 | ✅ (`-376` 이 쓰는 것을 깨지 않았다) |

### 4-2. 실행한 명령

| 확인 | 결과 |
|---|---|
| `pnpm --filter fe lint` | ✅ 통과 |
| `pnpm --filter fe exec tsc -b` | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 (라우트를 건드려 실행) |

### 4-3. 🔴 실행하지 못한 것

| 항목 | 상태 |
|---|---|
| **네 갈래가 각각 다른 화면을 만드는가** | 픽스처 존재와 코드 분기만 확인. **육안 미확인** |
| 추첨 전 이벤트 진입 시 안내 | 코드 분기만 확인 (목업 `10` 이 그 경우다) |
| 감사 로그 접기·펴기, 키보드 접근 | **미확인** |
| 시드가 카드 밖으로 안 넘치는가 | **미확인** — `break-all` 을 넣었지만 눈으로 못 봤다 |
| 색·간격 | **미확인** |

---

## 5. 완료 기준 점검

| 기준 | 상태 |
|---|---|
| 낙첨·미참여·비로그인에게 **당첨 확정 정보가 노출되지 않는다** | ✅ `prize` 는 `isWinner` 일 때만. 서버도 `null` 로 준다 |
| 추첨 전 진입이 안내로 막힌다 | ✅ 409 → `notDrawn` 중립 배너 |
| 당첨·낙첨·미참여·비로그인 네 화면이 다르다 | ✅ 코드 분기 + 픽스처. **육안 미확인** |
| `AuthRouteGuard` 를 씌우지 않았다 | ✅ |
| 명단에 `userId`·지갑 주소를 기대하지 않는다 | ✅ |
| 린트·타입체크·빌드 | ✅ |

---

## 6. 남은 위험 · 범위 밖

### 6-1. 남은 위험

**`formatDate` 가 이 feature 에 네 벌이 됐다** — `RaffleCard`(`-375`) ·
`RaffleDetailPage`(`-376`) · `RaffleEntryPage`(`-379`) · `RaffleResultPage`(이번).
`-379` 결과 문서에도 적었다. **`lib/` 로 모으는 정리가 필요하다** — 다른 티켓의 파일을
건드리게 되어 각 티켓에서 미뤘다.

**`myResult.isWinner` 는 `boolean` 이다.** 결과는 `DRAWN` 에서만 조회되므로 *"아직 모른다"*
상태가 없다. **`GET /users/:userId/entries`(내 응모 이력)의 `isWinner` 는 추첨 전에 `null`
인 3값이라 다르다** — 그 화면을 만들 때 같은 타입으로 뭉개면 안 된다(티켓이 명시한 주의).

### 6-2. 범위 밖으로 둔 것

- **내 응모 이력 화면** — `GET /users/:userId/entries` 는 BE 에 있지만(`-205`) 별도 티켓이다
- **상품 이미지** — `RafflePrize.imageUrl` 이 있지만 결과 화면은 명단이 중심이라 넣지
  않았다. 티켓도 요구하지 않았다

---

## 7. 바뀐 파일

```
fe/src/features/raffle-events/components/RaffleResultPage.tsx   | 신규
fe/src/features/raffle-events/adapters/mockRaffleEventsAdapter.ts | DRAWN 픽스처 2개
fe/src/features/raffle-events/index.ts                          | + RaffleResultPage
fe/src/app/routes.tsx                                           | 자리표시 → 화면 (가드 없음)
```

**`.env`·생성물·임시 파일·새 의존성 없음.**
