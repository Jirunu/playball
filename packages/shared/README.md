# @app/shared

FE·BE·컨트랙트가 **같은 값을 써야 하는 것**만 모아 둔다.

세 파트가 각자 상수를 적어두면 어긋난다. 어긋나도 컴파일은 통과하고 런타임에 조용히 틀어진다.
그 여지를 없애는 것이 이 패키지의 전부다.

![공용 패키지 단일 진실 공급원(SSOT) 허브](../../docs/assets/architecture/shared_ssot_hub.png)

## 들어 있는 것

| 파일 | 무엇 | 왜 공유해야 하나 |
|---|---|---|
| `statuses.ts` | 상태값 8종 + 사용자 역할 + 포인트 방향 | ERD 가 `VarChar` 로 저장하고 CHECK 제약이 없다. 오타를 막을 곳이 타입뿐이다 |
| `metadata-hash.ts` | `computeMetadataHash()` | **이벤트 생성(오프체인)과 인덱서 재계산(체인 로그 대조)이 같은 값을 내야 한다.** 구현이 둘이면 대조가 성립하지 않는다 |
| `eip712.ts` | 도메인 `name`·`version` | 컨트랙트의 `EIP712Domain` 과 글자 하나까지 같아야 서명 검증이 통과한다 |
| `nonce.ts` | `issueNonce()` | 논스 폭·형식이 DB 컬럼과 컨트랙트 양쪽에 걸려 있다 |
| `reject-reasons.ts` | 사유 번호(1~9) + 코드 + 화면 문구 | **FE·BE·컨트랙트 셋이 같은 사유 코드 매핑을 공유한다** |
| `payout-quote.ts` | `quotePayout()` · `overpromisesAgainstChain()` | **컨트랙트 `_rake`·`claimFor` 와 정수 연산이 글자 그대로 같아야 한다.** 내림 위치가 하나만 달라져도 화면에 뜬 금액과 지갑에 들어온 금액이 어긋나는데, 컴파일은 통과한다 |
| `settlement.ts` | `NO_WINNER_OPTION_INDEX`(255) | 무승부를 뜻하는 **온체인 예약 번호**다. 관리자 요청 · 로그 · DB · 응답이 끝에서 끝까지 같은 값이어야 어디서 갈라졌는지 추적된다 |
| `teams.ts` | `KBO_TEAMS` | **`code` 가 축약명이다**(ADR-0013). 기능은 축약명, 표시에만 정식명 — 한쪽만 정식명을 쓰면 화면 구단색이 조용히 빠진다 |
| `nft-mint.ts` | `NFT_MINT_STATUSES` · `NFT_MINT_COST` | 발행 비용은 화면이 미리 보여주고 서버가 차감한다. 두 벌이면 *"1000 이라더니 1500 이 빠졌다"* 가 된다 |
| `charge-amount.ts` | `CHARGE_AMOUNT_MIN` · `MAX` | 화면 검증과 서버 검증이 같은 경계를 봐야 한다 |
| `chatbot-links.ts` | `CHATBOT_LINK_KINDS` | 답변에 붙는 버튼의 종류. 서버가 만들고 화면이 분기한다 |
| `consents.ts` | `CONSENT_TYPES` · `CONSENT_VERSIONS` | 가입 동의 항목과 **버전**. 버전이 어긋나면 어떤 문서에 동의했는지가 흐려진다 |
| `mock-payment.ts` | `MOCK_PAYMENT_RESULTS` | 모킹 PG 의 결과값 |

## 들어 있지 않은 것 (의도)

- **EIP-712 타입 구조체** (`PlaceBet`·`Claim`·`Withdraw`) — 구조는 각 컨트랙트 구현이 정한다.
  비즈니스 로직과 함께 정의되는 영역이며 여기서 임의로 만들면 추측이 된다.
- **여유 상수** — 백엔드가 환경변수(`BET_EVENT_BUFFER_SEC`)로 관리하고 API 응답에서 화면 마감 시간을 계산해 내려준다.
  FE 가 내부 상수를 직접 알 필요가 없다.
- **API DTO 전체** — 이 패키지는 "값이 어긋나면 조용히 깨지는 것" 만 담는다. 응답 형태는
  `docs/ARCHITECTURE.md` 의 API 규약을 따른다.

기준은 하나다 — **한쪽만 바꿨을 때 조용히 틀어지는 값인가.** 아니면 넣지 않는다.

## 쓰는 법

```jsonc
// 소비자의 package.json
"dependencies": { "@app/shared": "workspace:*" }
```

```ts
import { computeMetadataHash, BET_STATUSES } from '@app/shared';
```

`ethers` 는 `peerDependencies` 다. 세 소비자 모두 이미 갖고 있으므로 새로 깔리지 않는다.

## 빌드가 필요하다

```powershell
pnpm --filter @app/shared build   # dist/index.js + dist/index.d.ts
pnpm --filter @app/shared test
```

원본 `.ts` 를 그대로 import 하게 두지 않은 이유:

- `be` 는 `composite: true` 라 `include` 밖의 `.ts` 를 끌어오면 "not listed within file list" 로
  실패한다.
- `fe` 는 `tsc -b`(빌드 모드)라 참조 프로젝트나 `.d.ts` 를 요구한다.

산출물은 **CJS + `.d.ts`** 다. `be`·`contracts` 가 `moduleResolution: node` 이므로 ESM 만 내면
`require` 하지 못하고, `fe`(Vite)는 번들러가 CJS 를 interop 해 준다. 셋을 다 만족하는 조합이
이것뿐이다.

## 거절 사유는 번호가 온체인 값이다

컨트랙트가 `uint8` 로 방출하는 번호(1~9)가 기준이고, 코드·문구는 거기 붙는다.

```ts
rejectReasonFromNumber(7)  // → 'INSUFFICIENT_BALANCE'
REJECT_REASON_MESSAGES.INSUFFICIENT_BALANCE  // → '포인트가 부족합니다'
```

- **`bets.failReason` 에는 코드 문자열을 저장한다** — 번호가 아니다. 번호는 컨트랙트 구현이
  바뀌면 재배치될 수 있지만 코드는 뜻을 담고 있어 그대로다.
- 베팅 전용이 아니다 — **1~3 은 서명 공통, 4~7 은 베팅, 8~9 는 수령**이다.
  배치 베팅은 `BetRejected` 로그로, 개별 전송(`claimFor`·`withdrawFor`)은 revert 로 온다.
- `rejectReasonFromNumber` 는 모르는 번호에 **던지지 않는다.** 컨트랙트가 먼저 사유를 늘리는
  것이 정상 순서이고, 그때 인덱서가 멈추면 원장 적재가 통째로 막힌다.

## metadataHash 의 바이트열 규칙

**정본 합의 가이드가 정한 형태다.** 바꾸면 이벤트 생성 시의 해시와 인덱서 검증 시의 대조 해시가 어긋난다.

```
keccak256(utf8(JSON.stringify({ t, d, l, s })))
```

| 키 | 값 |
|---|---|
| `t` | title |
| `d` | description — `null` 은 `''` 로 정규화 |
| `l` | labels 배열 (optionIndex 순서) |
| `s` | startsAt — 유닉스 **초** 정수 |

**키 이름이 한 글자인 것도, 이 순서인 것도 규칙의 일부다.** JSON 은 키 순서·공백·이스케이프에
따라 바이트가 달라지는데, 키 이름과 순서를 고정하고 이 함수 하나를 양쪽이 import 하는 것으로
그 여지를 닫았다.

버전 필드는 없다. 포맷을 바꿔야 할 일이 생기면 그때 넣고, 기존 이벤트는 상태머신 규칙대로
**cancel 후 재생성**한다 — 온체인 커밋 후 메타데이터 수정은 어차피 금지다.
