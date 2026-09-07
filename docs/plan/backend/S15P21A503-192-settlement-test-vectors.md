# S15P21A503-192 — 정산 테스트 벡터 작성

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-192](https://ssafy.atlassian.net/browse/S15P21A503-192) |
| 제목 | [BE] 정산 테스트 벡터 작성 |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) — [DEV] 1.6 정산액이 결정된다 |
| 브랜치 | `feature/S15P21A503-192-settlement-test-vectors` |
| 라벨 · 우선순위 | BE · High |
| 티켓 담당자 | 이정태 (⚠️ 아래 §7 열린 질문 3) |

**완료 기준 (티켓 본문 그대로)**

> Slice 1.6.1. 컨트랙트와 백엔드가 **같은 파일을 읽어** 계산 일치를 증명하는 픽스처를 만든다.
> 필수 케이스: 정상 양방, 승자 풀 0, 독식, 먼지 발생 조합, 참가 0건, 마감 경계 앞뒤, 금액 범위 경계, 취소, 한쪽 쏠림.

---

## 1. 왜 이 작업이 필요한가

정산 산식이 **두 곳에 각각 구현되어 있다.**

| 어디 | 무엇을 계산하나 | 코드 |
|---|---|---|
| 컨트랙트 | 실제 지급액 (`transfer` 로 나가는 돈) | [PredictionMarket.sol:888](../../../contracts/contracts/PredictionMarket.sol#L888) · [`_rake`:1298](../../../contracts/contracts/PredictionMarket.sol#L1298) |
| 백엔드 인덱서 | 화면에 뜨는 금액 (`bets.payoutAmount`) | [settle.ts:107-123](../../../be/src/indexer/handlers/settle.ts#L107-L123) |

둘은 **서로를 부르지 않는다.** 인덱서는 조회를 하지 않고 로그만 본다(ADR-0002). 그래서 두 식이 갈라지면
**컴파일도 통과하고 각자의 테스트도 통과한 채**, 화면에 뜬 금액과 지갑에 들어온 금액만 달라진다.
그 사고를 잡을 수 있는 유일한 장치가 **양쪽이 같은 숫자를 읽고 각자 계산해 대조하는 것**이다.

`packages/test-vectors/README.md` 가 그 목적으로 만들어졌고, 컨트랙트 코드 주석
([PredictionMarket.sol:876](../../../contracts/contracts/PredictionMarket.sol#L876))도 이 파일을 산식의 정본으로 가리킨다.

## 2. 현재 상태

### 2-1. 파일은 있는데 "같은 파일을 읽는" 쪽이 하나뿐이다

```
packages/test-vectors/
├── README.md                    "양쪽이 같은 파일을 읽는다" 고 선언
└── payout/settlement.json       시나리오 4개
```

| 쪽 | 어떻게 쓰나 |
|---|---|
| 백엔드 | **실제로 읽는다.** `readFileSync` + 상대경로 — [settle.spec.ts:38-44](../../../be/src/indexer/handlers/settle.spec.ts#L38-L44) |
| 컨트랙트 | **읽지 않는다.** 값을 리터럴로 적고 주석으로만 가리킨다 — [PredictionMarket.ts:1883-1884](../../../contracts/test/PredictionMarket.ts#L1883-L1884) 가 *"contracts 워크스페이스는 `@app/test-vectors` 에 의존하지 않는다"* 고 명시 |

즉 **완료 기준의 핵심인 "같은 파일을 읽어"가 절반만 성립한다.** 컨트랙트 쪽 기대값은 사람이 손으로 옮겨
적은 사본이라, 벡터가 바뀌어도 컨트랙트 테스트는 조용히 옛날 값으로 계속 통과한다.

### 2-2. `packages/test-vectors` 는 pnpm 패키지가 아니다

`package.json` 이 없다. `pnpm-workspace.yaml` 의 `packages/*` 는 매칭하지만 pnpm 은 `package.json`
없는 디렉터리를 워크스페이스 구성원으로 잡지 않는다. README 가 말하는 `@app/test-vectors` 는 **아직
존재하지 않는 이름**이고, `be` 도 `contracts` 도 의존성에 그것을 갖고 있지 않다.

### 2-3. 9개 필수 케이스 중 4개만 있다

| # | 필수 케이스 | 현재 | 비고 |
|---|---|---|---|
| 1 | 정상 양방 | ✅ 시나리오 1 | totalPool 10000 / winnerPool 4000 / dust 0 |
| 2 | 승자 풀 0 | ✅ 시나리오 3 | `_rake` 가 풀 전체를 수수료로 |
| 3 | **독식** | ❌ | |
| 4 | 먼지 발생 조합 | ✅ 시나리오 2 | 9500 중 9499 지급, dust 1 |
| 5 | **참가 0건** | ❌ | |
| 6 | **마감 경계 앞뒤** | ❌ | 정산이 아니라 **베팅 수락** 경계 → §3-2 |
| 7 | **금액 범위 경계** | ❌ | 위와 같음 |
| 8 | 취소 | ✅ 시나리오 4 | 전액 환불 |
| 9 | **한쪽 쏠림** | ❌ | |

### 2-4. 기존 4개 시나리오는 현재 코드와 일치한다 (확인함)

컨트랙트 `_rake(total, winner) = winner == 0 ? total : total - (total*95/100)`,
`payout = floor(staked * (total - rake) / winner)` 로 손계산했을 때 네 시나리오의 기댓값이 전부 맞는다.
**기존 값은 건드리지 않는다.**

## 3. 무엇을 할 것인가

### 3-1. `payout/settlement.json` 에 시나리오 4개 추가 (정산 산식 케이스)

기존 4개 뒤에 이어 붙인다. **인덱스 0~3 은 그대로 둔다** — 양쪽 테스트가 `scenarios[0]`~`[3]` 을
인덱스로 참조하고 있다.

| # | 이름 | totalPool | winnerPool | rake | netPool | 기대 |
|---|---|---|---|---|---|---|
| 5 | 독식 — 적중자 1명이 netPool 전부 | 10000 | 1000 | 500 | 9500 | `1000 → 9500`, 나머지 0. dust 0 |
| 6 | 한쪽 쏠림 — 전원이 적중 선택지 | 10000 | 10000 | 500 | 9500 | `2000→1900` `3000→2850` `5000→4750`. dust 0 |
| 7 | 참가 0건 — 빈 풀 정산 | 0 | 0 | 0 | 0 | `bets: []`. dust 0 |
| 8 | 먼지 누적 — 승자 3명 각각 절사 | 10000 | 3000 | 500 | 9500 | `1000→3166` ×3. 합 9498, **dust 2** |

`#6` 이 증명하는 것: **전원이 맞혀도 수수료 5% 는 빠진다.** 이 케이스가 없으면 "아무도 안 틀렸으니
원금 그대로" 로 구현해도 아무 테스트가 깨지지 않는다.
`#7` 이 증명하는 것: `_rake(0, 0) = 0` 이라 특수 분기 없이 0 이 나온다 — 0 나눗셈이 발생하지 않는다.

> `#8` 을 넣는 이유: `#4`(기존 시나리오 2)는 승자가 2명이라 dust 가 1 이다. 승자 수가 늘면 절사가
> 여러 번 쌓인다는 것을 **한 케이스로는 말할 수 없다.** 필수 케이스 목록의 "먼지 발생 **조합**"이
> 복수형인 이유로 읽었다.

### 3-2. `betting/acceptance.json` 신규 — 베팅 수락 경계 케이스

`#6 마감 경계 앞뒤` · `#7 금액 범위 경계` 는 **정산 산식이 아니다.** `totalPool`·`expectedPayout` 이
없고, 답이 금액이 아니라 "수락/거절"이다. `settlement.json` 스키마에 억지로 끼우면 두 시나리오만
모든 금액 필드가 비는 기형이 된다. **파일을 나눈다.**

```
packages/test-vectors/
├── payout/settlement.json      정산 산식 (8개)
└── betting/acceptance.json     수락 경계 (신규)
```

**금액 범위 경계** — 양쪽 판정식이 글자 그대로 같다.

| 검사 | 컨트랙트 | 백엔드 |
|---|---|---|
| | `amount < minBet \|\| amount > maxBet` ([sol:1263](../../../contracts/contracts/PredictionMarket.sol#L1263)) | `amount < event.minBet \|\| amount > event.maxBet` ([bets.service.ts:408](../../../be/src/modules/bets/bets.service.ts#L408)) |

벡터: `minBet 1000` · `maxBet 10000` 에 대해 `999 거절` / `1000 수락` / `10000 수락` / `10001 거절`.
경계 4점을 못 박는다. 지금 컨트랙트 테스트는 `MAX` 수락만 확인하고 **`MIN` 정확히는 확인하지 않는다.**

**마감 경계 앞뒤** — ⚠️ **양쪽 경계가 다르다. 그것이 이 벡터의 핵심 산출물이다.**

| 쪽 | 기준 | 식 |
|---|---|---|
| 컨트랙트 | 온체인 마감 `closesAt` | `block.timestamp >= closesAt` → 닫힘 ([sol:1250](../../../contracts/contracts/PredictionMarket.sol#L1250)) |
| 백엔드 | 화면 마감 `closesAt − CLOSE_MARGIN_SECONDS` | `now >= displayClosesAt` → 닫힘 ([bets.service.ts:444](../../../be/src/modules/bets/bets.service.ts#L444)) |

**의도된 차이다.** 화면에서 먼저 닫아야 릴레이어가 묶음을 제출할 시간이 남는다. 벡터는 이 둘을
같은 값으로 강요하지 않고 **두 열로 나란히 적어**, 어느 시각에 어느 쪽이 열려 있는지를 못 박는다.
`closesAt = T`, `CLOSE_MARGIN_SECONDS = 15` 기준 5개 시점: `T-16` / `T-15` / `T-1` / `T` / `T+1`.

### 3-3. 양쪽 테스트가 새 케이스를 **읽게** 한다

| 파일 | 하는 일 |
|---|---|
| `be/src/indexer/handlers/settle.spec.ts` | 시나리오 5~8 을 **인덱스가 아니라 순회**로 도는 케이스 추가. 기존 4개 테스트는 손대지 않는다 |
| `contracts/test/PredictionMarket.ts` | 하드코딩 기대값을 **벡터에서 읽은 값으로 교체**(§2-1 의 구멍을 닫는다) + 시나리오 5~8 추가 |
| `be/test/bet-placement.e2e-spec.ts` | 금액 경계 4점 · 마감 경계 5시점을 `acceptance.json` 에서 읽어 검증 |
| `contracts/test/PredictionMarket.ts` | 같은 파일의 같은 값으로 `_checkBet` 경계 검증 |

읽는 방법은 §7 열린 질문 1 의 결정에 따른다.

### 3-4. `packages/test-vectors/README.md` 갱신

"정산 산식이 확정되면 `payout/*.json` 부터 채운다. 아직 확정 전이라 픽스처는 비어 있다" — **사실과
다르다.** 산식은 확정됐고 파일도 차 있다. 두 디렉터리의 역할과 실제 읽는 방법으로 고친다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 새 시나리오의 기댓값이 산식과 맞는가 | 컨트랙트 테스트가 실제 `claimFor` 를 돌려 벡터의 `expectedPayout` 과 대조 — 손계산이 아니라 체인이 답한다 |
| 2. 백엔드 인덱서가 같은 값을 내는가 | `pnpm --filter be test -- settle.spec` 통과 |
| 3. **컨트랙트가 실제로 파일을 읽는가** | 벡터의 `expectedPayout` 을 일부러 1 틀리게 고치면 컨트랙트 테스트가 **깨져야 한다.** 안 깨지면 여전히 하드코딩이다 |
| 4. 수락 경계 4점·5시점 | 컨트랙트 `_checkBet` 테스트 + BE e2e 통과 |
| 5. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 + `pnpm test` |

3번이 이 티켓의 진짜 완료 판정이다.

## 5. 하지 않을 것

- **기존 시나리오 1~4 의 값을 바꾸지 않는다.** 현재 코드와 일치함을 확인했고, 인덱스로 참조되고 있다.
- **`settle.ts`·`PredictionMarket.sol` 의 산식을 고치지 않는다.** 이 티켓은 벡터를 만드는 일이지
  산식을 바꾸는 일이 아니다. 벡터와 코드가 어긋나면 **보고하고 멈춘다.**
- **`_rake` 의 5% 를 상수로 빼거나 설정화하지 않는다.** 요청받지 않았다.
- **마일리지(10% 적립) 벡터를 만들지 않는다.** `-291` 의 영역이다.
- **추첨·인출 벡터를 만들지 않는다.** 에픽 1.6 밖이다.
- `settle.spec.ts` 의 기존 4개 테스트 본문을 리팩터링하지 않는다 (중복이 있지만 이 티켓 범위 밖).

## 6. 위험

| 위험 | 대응 |
|---|---|
| `contracts/test/PredictionMarket.ts` 는 **블록체인 파트 영역**이다 | §7 열린 질문 3 |
| 벡터를 읽게 바꾸다 기존 컨트랙트 테스트를 깨뜨릴 수 있다 | 기대값은 같은 숫자다. 리터럴 → 파일 읽기로 **출처만** 바꾼다 |
| BE e2e 는 DB·컨테이너가 필요해 로컬에서 못 돌 수 있다 | 못 돌리면 결과 문서에 "실행하지 못한 검증"으로 명시한다 |

## 7. 결정된 사항 (사용자 확인 완료)

### ① 컨트랙트가 벡터를 읽는 방법 → **A. 상대경로 `readFileSync`**

| | A. 상대경로 `readFileSync` ✅ | B. `@app/test-vectors` 워크스페이스 패키지 |
|---|---|---|
| 방법 | `resolve(__dirname, '../../packages/test-vectors/...')` | `package.json` 신규 + `be`·`contracts` 양쪽 의존성 추가 |
| 컨트랙트 코드 | `readFileSync` + `JSON.parse` + 손으로 쓴 interface | `import` 한 줄 |
| 타입 | `as` 캐스팅 — JSON 필드명이 바뀌어도 컴파일은 통과 | JSON 리터럴에서 추론 — `tsc` 가 잡음 |
| 설정·lockfile | 무변경 | `pnpm-lock.yaml` 변경 + `contracts` 최초의 워크스페이스 의존성 |

**B 를 실제로 검증했다.** `contracts/tsconfig.json` 은 `resolveJsonModule: true` 가 이미 켜져 있고
`moduleResolution: "node"` 라 `exports` 맵 없이도 subpath 가 해석된다 — 추가 설정 없이 동작한다.
타입도 JSON 에서 추론되며, 원소 모양이 다른 필드(`winningOptionIndex`·`isCancelled`)는
`T | undefined` 로 잡혀 지금 `settle.spec.ts` 가 손으로 하는 좁히기와 같은 형태가 된다.

그럼에도 **A 를 택한 이유**: `be/tsconfig.json` 에는 `resolveJsonModule` 이 없어 B 로 가도 백엔드는
`readFileSync` 로 남는다(그 옵션을 켜는 것은 BE 전역 설정 변경이라 이 티켓 범위 밖). 그러면 양쪽이
서로 다른 방식이 되어 B 가 노린 이점이 절반만 온다. 티켓 범위(벡터를 채운다) 대비 lockfile 변경과
최초 의존성 도입이 크다는 판단이다.

> **후속 제안**: B-전체(양쪽 `import` + `be/tsconfig.json` 에 `resolveJsonModule`)가 최종적으로 옳은
> 모습이다. README 선언과도 맞고 타입 이득도 실재한다. **별도 chore 티켓으로 분리한다.**

### ② 수락 경계 벡터의 위치 → **`betting/acceptance.json` 신규**

`settlement.json` 에 넣지 않는다. §3-2 참조.

### ③ `contracts/test/` 수정 → **진행한다 (블록체인 파트 합의됨)**

§3-3 의 컨트랙트 쪽 작업을 포함한다. 따라서 완료 기준의 "컨트랙트와 백엔드가 같은 파일을 읽어"를
이 티켓에서 충족시킨다.
