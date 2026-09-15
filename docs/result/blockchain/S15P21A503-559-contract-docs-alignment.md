# [S15P21A503-559] 컨트랙트 문서·주석을 실제 구현과 맞추기 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-559](https://ssafy.atlassian.net/browse/S15P21A503-559) |
| 상위 에픽 | [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) |
| 브랜치 | `docs/S15P21A503-559-contract-docs-alignment` |
| 계획서 | [`S15P21A503-559-contract-docs-alignment.md`](../../plan/blockchain/S15P21A503-559-contract-docs-alignment.md) |
| 근거 감사 | [`S15P21A503-543-contracts-full-audit-plan.md`](../../plan/blockchain/S15P21A503-543-contracts-full-audit-plan.md) §5 · 1단계 1-6 |

**한 줄 결과** — 감사가 지목한 낡은 서술 7건(`DOC-01`~`04` · `TST-01` · `CFG-05` · `CFG-08`)을
실제 구현에 맞췄다. **컨트랙트의 실행 코드는 한 바이트도 바뀌지 않았다** — 측정으로 확인했다(§4-3).

---

## §0. 이 문서를 읽기 위한 용어 셋

이 프로젝트를 처음 보는 사람을 위해 세 가지만 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **스텁(stub)** | 함수 이름과 서명만 만들어 두고 본문은 `revert` 로 비워 둔 상태. 백엔드가 컨트랙트 완성을 기다리지 않고 ABI 부터 붙일 수 있게 하려고 썼다. `S15P21A503-198` 이 **마지막 스텁을 없앴다** — 이 티켓이 정리하는 낡은 서술은 전부 그 이전 시대의 말이다 |
| **ABI** | 컨트랙트의 함수·이벤트·에러 목록을 적은 JSON. **"표면"** 이라고 부른다. 백엔드는 이 표면만 알면 컨트랙트와 대화할 수 있다 |
| **메타데이터 해시** | solc 가 컴파일할 때 **소스 텍스트(주석 포함)의 해시**를 계산해 바이트코드 끝에 43바이트로 붙인다. 실행되지 않는 꼬리표다. §4-3 의 주인공 |

그리고 이 저장소의 전제 하나: **배포된 컨트랙트는 수정할 수 없다.** 프록시를 두지 않았으므로
`.sol` 을 고치는 것은 곧 재배포를 뜻한다. 그래서 "주석 한 줄"도 그냥 고치지 않고 §4-3 처럼
측정한다.

---

## §1. 구조 — 무엇이 어디에 바뀌었나

```text
contracts/
├── README.md                       ← DOC-02 · DOC-03 · DOC-04   (+95 / -7)
├── package.json                    ← CFG-05                      (-1)
├── Dockerfile                      ← CFG-08                      (+9 / -3)
├── contracts/
│   └── PredictionMarket.sol        ← DOC-01                      (-3)   ※ 주석만
└── test/
    └── PredictionMarket.ts         ← TST-01                      (+5 / -6)

docs/
├── plan/blockchain/S15P21A503-559-contract-docs-alignment.md     ← 신규
└── result/blockchain/S15P21A503-559-contract-docs-alignment.md   ← 이 문서
```

```text
 5 files changed, 106 insertions(+), 21 deletions(-)
```

**감사 ID 와 파일의 대응**

| ID | 무엇이 틀렸나 | 어디를 고쳤나 |
|---|---|---|
| `DOC-01` | `settle` 의 ⚠️ 가 *"DB 쪽은 아직 전액 환불"* 이라고 경고 — 인덱서는 이미 반영했다 | `PredictionMarket.sol:613-614` 삭제 |
| `DOC-02` | README 가 *"쓰기 함수가 아직 스텁"* 이라고 두 곳에 적고, 34줄 앞의 자기 서술과 모순 | `README.md` 테스트 두 층 절 |
| `DOC-03` | README 가 제외된 Sepolia(`11155111`)를 예로 듦 | `README.md` 배포 산출물 절 |
| `DOC-04` | README 에 Amoy 배포 절차가 없음 | `README.md` 명령 표 + **새 절** |
| `TST-01` | 테스트 헤더가 *"나머지 쓰기 함수는 아직 `NotImplemented`"* | `test/PredictionMarket.ts` 헤더 · §3 주석 |
| `CFG-05` | `packageManager` 가 루트와 중복 선언 | `package.json:11` 삭제 |
| `CFG-08` | Dockerfile 주석이 **틀린 단정**을 함 | `Dockerfile:20-23` |

---

## §2. 코드 — 파일별로 무엇을 왜

### 2-1. `PredictionMarket.sol` — 낡은 경고를 지웠다 (`DOC-01`)

```diff
         // 두 곳에 적으면 갈라지는 순간 **로그에 실린 배당 총액과 실제 지급 총액이
         // 달라집니다.**
-        //
-        // ⚠️ **DB 쪽은 아직 전액 환불입니다** — 그 전환은 `-290`(정산)·`-291`(마일리지)입니다.
-        //    두 티켓이 머지되기 전까지 적중자 0명 정산에서 체인과 DB 가 다른 값을 말합니다.
         uint256 rake = _rake(totalPool, winnerPool);
```

**왜 틀렸는가.** 주석은 *"적중자 0명 정산에서 체인과 DB 가 다른 값을 말한다"* 고 **현재형으로**
경고한다. 그런데 [`be/src/indexer/handlers/settle.ts:104-107`](../../../be/src/indexer/handlers/settle.ts)
은 이미 이렇게 처리한다.

```ts
if (winnerPool === 0n) {
  // 적중자 0명: 모든 CONFIRMED 베팅 전원 미지급
  await tx.bet.updateMany({ ..., data: { payoutAmount: 0n } });
```

체인과 같은 판단이다. **경고의 대상이 사라졌다.**

**왜 대체 문장을 넣지 않았는가.** 낡은 경고는 두 번 해를 끼친다 — 없는 문제를 찾게 만들고,
그 파일의 **진짜 경고까지 같이 무시하게 만든다.** "예전에 어긋났었다" 는 기록은 `-290`·`-291`
의 결과 문서가 이미 갖고 있으므로 여기에 흔적을 남길 이유가 없다.

### 2-2. `README.md` — 근거를 갈아 끼웠다, 문장을 지운 게 아니다 (`DOC-02`)

문제의 두 문장은 **지금도 유효한 질문**에 대한 답이었다. 근거만 낡았다.

| | 낡은 근거 | 바꾼 근거 |
|---|---|---|
| 왜 계약(ABI) 층 테스트가 있나 | "쓰기 함수가 아직 스텁이라 **확인할 기능이 없어서**" | 백엔드가 전체 ABI 를 런타임에 들고 오지 않고 **필요한 조각만 손으로 선언**하기 때문 |
| 왜 `stateMutability` 를 `pure` 로 안 좁히나 | "`PredictionMarket` 은 **스텁 본문이 전부 `revert`** 라서" | `PointToken` 의 `name`·`symbol` 이 **실제로 저장된 문자열을 읽기** 때문 |

**통째로 지우지 않은 이유.** 지웠으면 다음 사람이 *"이 테스트 왜 있지"* 를 다시 묻는다.
다행히 대체할 근거가 이미 저장소 안에 있었다 — `be/.../rpc-admin-tx.adapter.ts` 의
`ADMIN_FUNCTIONS` 와 `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS` 가 백엔드 이미지에
`contracts/` 가 없어서 ABI 조각을 손으로 선언한다는 사실이다. 그 대가로
**"컨트랙트가 바뀌었는데 백엔드는 모르는" 상태**가 가능해지고, 계약 층이 그 틈을 막는다.
동작 테스트는 이 틈을 못 잡는다 — 컨트랙트 안에서는 전부 앞뒤가 맞기 때문이다.

### 2-3. `README.md` — Amoy 절을 새로 썼다 (`DOC-03` · `DOC-04`)

**왜 필요했나.** [ADR-0003](../../adr/0003-public-testnet.md) 이 공개 테스트넷을 Amoy 하나로
확정했고 `deployments/80002.json` 이 2026-09-09 에 커밋됐다. **커밋된 배포물은 둘인데 README
는 로컬 하나만 설명**했고, 산출물 예시로는 **제외된 Sepolia**(`11155111.json`)를 들었다.

새 절에 넣은 것과 그 근거는 전부 실제 파일에서 확인했다.

| 넣은 것 | 어디서 확인 |
|---|---|
| `pnpm chain:deploy:amoy` | 루트 `package.json:25` |
| 필요한 `.env` 값 셋과 주의사항 | `contracts/.env.example` |
| **관리자·릴레이어는 서로 다른 계정** (논스 경합) | `deploy-amoy.ts:203` 이 실제로 거부 · `be/.../env.schema.ts` |
| `--network amoy` 가 아니면 거부 | `deploy-amoy.ts:151` |
| 다섯 값을 읽어 대조 후 실패시킴 | `deploy-amoy.ts` 헤더 주석 · 본문 |
| **`INDEXER_START_BLOCK` 경고** | `deploy-amoy.ts:340` 주석 (`-368`) |

특히 강조한 것 둘이다.

> 🔴 **Amoy 는 되돌릴 수 없다.** `PointToken.setMarket` 이 1회성이라 마켓만 따로 다시 올릴 수
> 없고, 토큰까지 새로 깔면 모든 사용자 잔액이 0 이 된다 (감사 `PT-04`).
> 로컬에서 *"다시 배포하면 됩니다"* 로 넘어가던 실수가 여기서는 넘어가지 않는다.

> 🔴 **`INDEXER_START_BLOCK` 을 빠뜨리면** 인덱서가 블록 1부터 훑어 약 78시간을 헛돌다
> 공개 RPC 에 차단당하는데 **에러도 로그도 나지 않는다.** 로컬(31337)은 블록이 몇 개 없어서
> 이 실수가 드러나지 않는다 — 그래서 Amoy 절에 따로 적었다.

verify 가 아직 안 된다는 사실(`CFG-04`)도 **"아직 안 되어 있는 것"** 으로 명시하고 티켓 565 로 넘겼다.

### 2-4. `test/PredictionMarket.ts` — 헤더가 실제 목차와 달랐다 (`TST-01`)

헤더는 *"동작 — §10. `createEvent` 본문. 나머지 쓰기 함수는 아직 `NotImplemented` 로
되돌린다(§8)"* 라고 적고 있었다. 실제 목차를 세어 보면 동작 층은 **§10~16 일곱 절**이고
쓰기 함수 여섯 개가 전부 들어 있다.

```diff
- *   2. **동작** — §10. S15P21A503-176 이 채운 `createEvent` 본문.
- *      나머지 쓰기 함수는 아직 `NotImplemented` 로 되돌린다(§8).
+ *   2. **동작** — §10~16. 쓰기 함수 6개와 조회 하나가 전부 여기 있다 —
+ *      `createEvent`(§10, `-176`) · `placeBetBatch`(§11, `-184`) · 비트맵 논스(§12, `-183`) ·
+ *      `settle`/`cancel`(§13, `-190`) · `claimFor`(§14, `-195`) · `withdrawFor`(§15, `-198`) ·
+ *      `previewOdds`(§16, `-316`).
```

§3 의 주석도 *"스텁의 본문이 전부 revert 라서 컴파일러가 pure 로 좁히라고 권한다"* 고 했는데,
지금 `pure` 권유가 뜨는 자리는 그 이유가 아니다. 문장을 현재 사실로 줄였다.

> §8 **"스텁은 더 이상 없다"** 는 **그대로 뒀다.** 그것은 맞는 기록이다 — §3 참조.

### 2-5. `package.json` — 진실의 출처를 하나로 (`CFG-05`)

```diff
-  "packageManager": "pnpm@10.34.5",
```

워크스페이스에서 pnpm 버전을 정하는 것은 루트(`package.json:33`)다. 하위가 같은 값을 또
선언하면 **두 값이 갈라지는 날 어느 쪽이 참인지 파일만 보고 알 수 없다.** 지금은 둘 다
`pnpm@10.34.5` 라 증상이 없고, **증상이 없을 때가 치우기 싼 시점이다.**

지우기 전에 확인한 것은 §4-2 에 있다 — Dockerfile 이 `/repo/contracts` 에서 `pnpm` 을
부르기 때문에 "corepack 이 상위로 올라가 찾는가" 를 실제로 재 봐야 했다.

### 2-6. `Dockerfile` — 틀린 단정을 걷어냈다 (`CFG-08`)

원래 주석은 이렇게 **단정**했다.

> *"매니페스트가 하나라도 없으면 `--frozen-lockfile` 이 불일치로 실패한다."*

감사(§7-2)가 이를 재현해 **기각했다.** `packages/shared/package.json` 은 이 Dockerfile 이
복사하지 않는데도 설치가 통과한다. 그래서 주석을 **보증이 아니라 안전 여유**로 고쳐 적고,
기각 근거를 함께 남겼다.

```diff
-#     매니페스트가 하나라도 없으면 --frozen-lockfile 이 불일치로 실패한다.
+#     빠진 매니페스트가 많을수록 --frozen-lockfile 이 불일치로 떨어질 여지가 커진다.
+#
+#     ⚠️ "하나라도 없으면 실패한다" 는 아니다 — packages/shared/package.json 은
+#     여기서 복사하지 않는데도 설치가 통과한다 (S15P21A503-543 감사 §7-2 재현 확인).
+#     그러니 이 목록은 보증이 아니라 안전 여유다. 설치가 깨지면 여기부터 의심한다.
```

`COPY` 줄 **자체는 건드리지 않았다.** 이 티켓은 문서 정합이지 빌드 변경이 아니다.

corepack 주석에도 §4-2 에서 확인한 사실을 적어 `CFG-05` 와 짝을 맞췄다.

---

## §3. 완료 기준 3번은 원문 그대로 충족할 수 없다 — 기준을 좁혔다

티켓 원문은 `grep -rn "스텁\|NotImplemented\|11155111" contracts/` 가 **비는 것**을 요구했다.
실제로 돌려 보니 **10곳**이 걸렸고, 그중 이 티켓이 고쳐야 할 낡은 서술은 **4곳뿐**이었다.

| 성격 | 곳 | 처리 |
|---|---|---|
| 🔴 **낡음** | `README.md:121,131` · `README.md:281` · `test:20` | ✅ **이 티켓에서 고쳤다** |
| ✅ **맞는 기록** | `README.md:90-91` · `sol:54-55` · `test:547-551` · `deploy-local.ts:330` · `export-abi.ts:20` | **그대로 뒀다** |
| 🟡 **범위 밖** | `deployments/31337.json:434` | 티켓 **564** (`ART-01`) |

**"맞는 기록" 5곳은 *"스텁은 이제 없다"* 고 정확하게 말하는 문장들이다.** grep 을 비우려면
이것들을 지워야 하는데, 그러면 다음 사람이 `_stub()`·`NotImplemented` 가 **왜** 없는지 알
길이 사라진다. 즉 **완료 기준 3번은 1번(실제 구현에 맞추기)과 글자 그대로는 양립하지 않는다.**

`deployments/31337.json` 은 감사가 `ART-01` 로 **티켓 564** 에 뺀 항목이다. 고치려면 로컬
노드를 띄워 `deploy:local` 을 다시 돌려야 한다 — 문서 수정이 아니라 재배포 작업이다.

**사용자 결정(2026-09-14): 기준을 좁히고 티켓 본문을 정정한다.**
완료 기준이 재려던 것은 *"낡은 서술이 남아 있지 않다"* 이고, 좁힌 기준이 그 의도를 지킨다.

```bash
grep -rnE "아직 (스텁|.NotImplemented.)|11155111" contracts/
# → 0건 (§4-1)
```

> 티켓 본문의 완료 기준 3번도 이 명령으로 정정하고, 정정 사유를 함께 적어 두었다.

---

## §4. 검증 — 실제로 돌린 것과 결과

### 4-1. 낡은 서술이 사라지고 맞는 기록은 남았는가

| 명령 | 결과 |
|---|---|
| `grep -rnE "아직 (스텁\|.NotImplemented.)\|11155111" contracts/` | ✅ **0건** (exit 1) |
| `grep -rn "스텁\|NotImplemented\|11155111" contracts/` | 10곳 → **6곳** (맞는 기록 5 + `31337.json` 1) |

남은 6곳이 §3 표의 "맞는 기록" · "범위 밖"과 **정확히 일치**하는 것을 확인했다.

### 4-2. `packageManager` 를 지워도 Docker 빌드가 안 깨지는가 — 실측

corepack 이 상위 디렉터리의 `packageManager` 를 찾아 올라가지 **않는다면**, 필드를 지우는
순간 `Dockerfile` 의 `WORKDIR /repo/contracts` → `pnpm exec hardhat compile` 이 깨진다.
추측하지 않고 임시 폴더로 재현했다.

```text
tmp/package.json      {"name":"outer","packageManager":"pnpm@10.34.5"}
tmp/sub/package.json  {"name":"inner"}          ← packageManager 없음

tmp/sub> corepack pnpm --version
10.34.5                                          ← 상위 값을 찾아 올라갔다
```

**음성 대조도 했다.** 상위를 `pnpm@10.18.0` 으로 바꾸고 같은 자리에서 다시 부르니 `10.18.0`
이 나왔다 — 전역 pnpm 으로 조용히 넘어간 것이 아니라 **실제로 상위 필드를 읽고 있다.**
음성 대조가 없었으면 이 실험은 아무것도 증명하지 못했다.

### 4-3. 🔴 주석 삭제가 바이트코드를 얼마나 바꾸는가 — 실측

`.sol` 을 건드렸으므로 §0 의 전제가 걸린다. `hardhat.config.ts` 에 `metadata.bytecodeHash:
'none'` 이 없어 **주석이 메타데이터 해시에 들어간다.** 얼마나 바뀌는지 직접 쟀다 —
같은 파일을 주석 있는 상태와 없는 상태로 각각 컴파일해 `deployedBytecode` 를 비교했다.

| 측정 | 값 |
|---|---|
| 두 바이트코드 길이 | **16,480 자로 동일** |
| 앞에서부터 일치하는 길이 | **16,394 / 16,480** |
| 달라지는 꼬리 | **86자 = 43바이트** |

달라진 꼬리를 펼치면 이렇다.

```text
(구) 7f051c1e…3ae91a  64736f6c634300081c0033
(신) 328f8725…910a86  64736f6c634300081c0033
     └─ 메타데이터 해시 ─┘  └─ solc 0.8.28 표식 (동일) ─┘
```

**결론: 실행되는 코드는 한 바이트도 다르지 않다.** 달라진 43바이트는 EVM 이 실행하지 않는
메타데이터 꼬리표이고, 그 안의 컴파일러 버전 표식(`64736f6c634300081c0033` = solc 0.8.28)
까지 같다. 따라서 **배포된 컨트랙트의 동작·주소·ABI 에 영향이 없고, 백엔드·인덱서도 무관하다.**

남는 영향은 §5-1 에 적었다.

### 4-4. 표면과 동작이 그대로인가

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts compile` | ✅ 성공 (`Compiled 1 Solidity file successfully`) |
| `git status contracts/abi/ contracts/deployments/` | ✅ **변경 없음** — ABI 가 안 바뀌었다 |
| `pnpm --filter contracts test` | ✅ **196 passing** (실패 0) |
| `pnpm --filter contracts typecheck` | ✅ 통과 (exit 0) |

테스트 §1 이 커밋된 `abi/*.json` 을 컴파일 산출물과 대조하므로, 196건 통과는 **표면이
그대로라는 것을 기계가 확인해 준 것**이다.

### 4-5. 루트 `pnpm lint` · `pnpm typecheck` — ❌ 실패했으나 이 티켓 원인이 아니다

컨벤션대로 MR 직전에 **각각 한 번** 돌렸고, **둘 다 실패했다.** 숨기지 않고 적는다.

```text
pnpm lint      → be: 19 problems (19 errors)   @typescript-eslint/no-unsafe-*
pnpm typecheck → be: TS2305 '@app/shared' has no exported member 'quotePayout'
                 be: TS2307 Cannot find module '@nestjs/throttler'
```

**이 티켓의 변경이 원인인지 두 가지로 확인했다.**

1. `git status -- be/ packages/` → **비어 있다.** 이 티켓은 `be/` 와 `packages/` 를 한 파일도
   건드리지 않았다
2. `git stash` 로 변경을 전부 치우고 **깨끗한 `develop` 상태에서 다시 실행** → **같은 실패가
   같은 줄에서 재현됐다**

즉 **develop 에 이미 있던 실패다.** 증상(`@app/shared` 의 export 를 못 찾음)은 shared 패키지가
빌드되지 않은 상태로 보이며, 그 문제를 다루는 브랜치가 이미 따로 있다
(`chore/S15P21A503-519-build-shared-before-test`). `@nestjs/throttler` 미설치는 로컬 환경 쪽이다.

> **이 티켓의 변경 범위(`contracts/`)는 애초에 루트 `pnpm lint` 대상이 아니다.**
> 루트 lint 는 `--filter be --filter @app/shared` 뿐이라 컨트랙트 TS 약 4,900줄이 한 번도
> 린트되지 않는다 — 그것이 감사 `CFG-02` 이고 **티켓 566** 이 맡는다.
> 그래서 이 변경에 대한 실질적 검사는 §4-4 의 `contracts typecheck` · `test` 다.

---

## §5. 남은 위험 · 아직 안 끝난 것

### 5-1. ⚠️ 티켓 565(Amoy verify)가 이 변경을 알아야 한다

`PredictionMarket.sol` 의 직전 변경은 **2026-09-07**(`f0157620`, `-316`)이고 Amoy 배포물은
**2026-09-09**(`655f1b5e`, `-366`)다. **즉 이 커밋 전까지는 저장소 소스가 Amoy 에 올라간
바이트코드를 만든 바로 그 소스였다.** 이 커밋으로 그 관계가 끊긴다 — 정확히는 §4-3 이
잰 대로 **43바이트 메타데이터 꼬리만** 끊긴다.

| 무엇 | 영향 |
|---|---|
| 실행 코드 · ABI · 주소 | **영향 없음** (§4-3 · §4-4 로 측정 확인) |
| 백엔드 · 인덱서 | **영향 없음** |
| 티켓 565 의 `verify` | ⚠️ **제출 소스와 배포 바이트코드가 메타데이터에서 갈린다** |

**탐색기가 메타데이터만 다른 소스를 받아 줄지 나는 확인하지 않았다.** 실행 코드가 같으므로
받아 줄 가능성이 높지만, 실제로 `verify` 를 돌려 보기 전에는 단정하지 않는다.
→ **조치: 티켓 565 에 이 사실을 코멘트로 남겼다.**

> 참고로 티켓 **557**(수수료 회수 · 재배포 판단)이 재배포로 결론 나면 지금의 Amoy 주소는
> 버려지고 이 차이는 의미가 없어진다.

### 5-2. 실행하지 못한 검증

| 검증하지 못한 것 | 왜 |
|---|---|
| **Docker 이미지 실제 빌드** (`CFG-05`·`CFG-08` 의 최종 확인) | `--profile chain` 빌드를 돌리지 않았다. §4-2 의 corepack 실측으로 근거는 확보했으나 **이미지를 실제로 빌드해 본 것은 아니다** |
| **Amoy 배포 절차를 실제로 실행** | README 에 새로 쓴 절차는 `deploy-amoy.ts` · `.env.example` · 루트 `package.json` 을 **읽어서** 구성했다. 실제 테스트넷 배포로 밟아 보지는 않았다 |
| **`verify` 통과 여부** | §5-1. 티켓 565 의 몫 |
| 루트 `pnpm lint` · `typecheck` 의 be 실패 해소 | 이 티켓 범위 밖이다 (§4-5) |

### 5-3. 이 티켓이 손대지 않은 것 — 어디로 갔는가

| 대상 | 감사 ID | 티켓 |
|---|---|---|
| `deployments/31337.json` 의 스텁 시대 ABI | `ART-01` | **564** |
| `deploy-amoy.ts:303` 주소 충돌 주석이 로컬 서술 그대로 | `SCR-02` | **563** |
| `deploy-local.ts` 의 `INDEXER_START_BLOCK` 안내 누락 | `SCR-03` | **563** |
| `hardhat.config.ts` 의 `etherscan` 블록 부재 · `.env.example` 의 관련 주석 | `CFG-04` | **565** |
| `contracts/` 가 루트 lint 대상이 아님 | `CFG-02` | **566** |

`be/` · `fe/` · `ai/` 는 **한 파일도 건드리지 않았다** (§4-5 에서 확인).

### 5-4. 환경 메모

로컬 Node 가 **v24.18.0** 이라 pnpm 이 `Unsupported engine: wanted {"node":">=22 <23"}` 경고를
매 실행마다 낸다. 저장소는 `.nvmrc` + `engines` 로 **22.x 고정**이다. 이 티켓과 무관한
로컬 환경 불일치지만, 위 검증이 22.x 가 아닌 곳에서 돌았다는 뜻이므로 적어 둔다.

---

## §6. 완료 기준 대조

| # | 완료 기준 | 상태 |
|---|---|---|
| 1 | README·소스 주석·테스트 헤더의 스텁 시대 서술과 낡은 경고를 실제 구현에 맞춘다 | ✅ **충족** — `DOC-01`·`DOC-02`·`TST-01` (§2-1·2-2·2-4) |
| 2 | README 에 Amoy 배포 절차를 추가하고 Sepolia 예시를 걷어낸다 | ✅ **충족** — `DOC-03`·`DOC-04` (§2-3) |
| 3 | `grep -rn "스텁\|NotImplemented\|11155111" contracts/` 가 빈다 | ⚠️ **기준을 좁혀 충족** — 원문 그대로는 불가능. 좁힌 기준(`grep -rnE "아직 (스텁\|.NotImplemented.)\|11155111"`)은 0건. 근거·결정·티켓 정정은 §3 |

감사 §5 가 이 티켓에 배정한 7건(`DOC-01`~`04` · `TST-01` · `CFG-05` · `CFG-08`)은 **전부 처리했다.**
