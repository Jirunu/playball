# [S15P21A503-840] 코드가 반증하는 문서 서술 정정 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-840](https://ssafy.atlassian.net/browse/S15P21A503-840) `[BE] 코드가 반증하는 문서 서술 정정 묶음` |
| 브랜치 | `docs/S15P21A503-840-code-contradicted-docs` (base `develop` = `43e1fabf`) |
| 계획서 | [`docs/plan/backend/S15P21A503-840-code-contradicted-docs.md`](../../plan/backend/S15P21A503-840-code-contradicted-docs.md) |
| 결과 | **문서 9건 정정 + ADR 1건 신규.** 코드는 한 줄도 바뀌지 않았다 |

**한 줄 요약** — *"문서를 그대로 따라 하면 실패하거나 반대로 이해하게 되는"* 서술 9건을 코드·배포 산출물·체인 실측에 맞췄다. 그 과정에서 ADR-0003 이 이 저장소의 **첫 `대체됨` ADR** 이 됐다.

---

## 0. 먼저 알아야 할 것 세 가지

이 문서에 계속 나오는 개념이다. 처음 보는 사람은 여기부터 읽는다.

### 0-1. dev 와 prod 는 **같은 체인 위의 다른 컨트랙트**다

2026-09-18([-704](https://ssafy.atlassian.net/browse/S15P21A503-704))부터 그렇다. 둘 다 Polygon Amoy(체인 ID `80002`)에 있지만 **배포가 갈라져 있다.**

```
Polygon Amoy (80002)  ← 체인은 하나
├── dev  배포   contracts/deployments/80002.dev.json
│   └── PredictionMarket 0x320a…65f4
└── prod 배포   contracts/deployments/80002.prod.json
    └── PredictionMarket 0x5738…bE24     ← 주소가 다르다
```

*"같은 체인이니 같은 배포"* 로 읽으면 이번 §9 같은 사고가 난다.

### 0-2. `admin` 과 `relayer` 는 **생성자에서 고정**되고 바꿀 수 없다

`PredictionMarket` 은 배포할 때 관리자·릴레이어 주소를 박아 넣고, **그걸 바꾸는 함수가 없다.** 그래서 배포마다 그 두 주소가 다르고, **그 주소에 대응하는 개인키도 배포마다 다르다.**

틀린 키로 호출하면 컨트랙트가 `NotAdmin` · `NotRelayer` 로 되돌린다 — 이벤트 생성도 정산도 안 된다.

### 0-3. `CONFIRMED` 는 **두 축에 쓰이는 다른 단어**다

| 축 | 상수 | 값 |
|---|---|---|
| **베팅 한 건** | `BET_STATUSES` | `QUEUED` `CONFIRMED` `REJECTED` |
| **배치 운송** | `TX_BATCH_STATUSES` | `BUILDING` `SUBMITTED` `FAILED` — **`CONFIRMED` 가 없다** |

베팅은 `CONFIRMED` 로 간다. **배치는 안 간다.** 배치가 채굴에 성공해도 상태는 `SUBMITTED` 그대로고, 성공 사실은 `blockNumber` 가 채워지는 것으로 표현된다. 이 혼동이 §6·§7 의 뿌리다.

---

## 1. 구조 — 무엇이 어디에 바뀌었나

**신규 1 · 수정 13.** 전부 `.md` 다.

```
docs/
├── adr/
│   ├── 0019-public-testnet-amoy.md   🆕 신규 — 퍼블릭 테스트넷은 Polygon Amoy
│   ├── 0003-public-testnet.md         헤더만 → 상태 `대체됨`, 본문은 보존
│   ├── 0011-replay-scope-excludes…    대사 도구가 생겼다
│   ├── 0018-redeploy-full-reset.md    PlayerCard env 자리가 생겼다
│   └── README.md                      0003 상태 · 0019 행 추가
├── SETUP.md                           env 블록에 PLAYER_CARD 추가
├── ARCHITECTURE.md                    ADR 링크 0003 → 0019
├── api_convention.md                  배치 상태 5종 → 3종
└── pinata_integration.md              "구현 전" → "구현 완료"

contracts/README.md                    ADR 링크 · PLAYER_CARD · PlayerCard 배포 범위
infra/PROD-SETUP.md                    🔴 prod 개인키 — 결론이 뒤집힌 곳
be/src/relayer/README.md               상태 3종 · tx_batches · 폴링 3000ms
be/src/indexer/replay/README.md        대사 도구가 생겼다
```

### 티켓 항목과 파일의 대응

| § | 무엇이 틀렸었나 | 어디 |
|---|---|---|
| 1 | 테스트넷이 Sepolia 라고 | `adr/0003` → **`adr/0019` 신규** · `adr/README` · `ARCHITECTURE` · `contracts/README` |
| 2 | 잔액 대사 도구가 없다고 | `adr/0011` · `replay/README` |
| 3 | NFT 코드가 아직 없다고 | `pinata_integration.md` |
| 4 | BE 가 PlayerCard env 를 안 읽는다고 | `contracts/README` · `adr/0018` |
| 5 | PlayerCard env 가 목록에 아예 없어서 | `SETUP.md` · `PROD-SETUP.md` |
| 6 | 배치 상태가 5종이라고 | `api_convention.md` |
| 7 | `CONFIRMED`·`relayer_batches`·`MATCHED`·폴링 1초 | `relayer/README` |
| 8 | PlayerCard 가 Amoy 에 없다고 | `contracts/README` |
| 9 | **prod 개인키를 dev 에서 복사하라고** | `PROD-SETUP.md` |

---

## 2. 파일별로 — 무엇을 왜 그렇게 썼나

### 2-1. §1 — ADR-0003 을 갱신하지 않고 **ADR-0019 를 새로 썼다**

`adr/README.md:41` 이 *"결정이 뒤집히면 새 번호로 쓰고, 옛 문서의 상태를 `대체됨` 으로 바꾼다"* 고 정해 두었다. 이 저장소에서 그 규칙이 **처음 적용된 사례**다 (0000~0018 은 전부 `승인` 이었다).

0003 본문을 덮어쓰는 쪽이 더 쌌지만 택하지 않았다 — 0003 은 **제목부터 Sepolia 고 본문 14곳이 Sepolia** 라, 덮어쓰면 *"Sepolia 를 검토해서 골랐다가 버렸다"* 는 경위가 통째로 사라진다. 그 경위가 0019 의 근거를 떠받친다.

**0019 의 근거를 어떻게 확보했나.** 전환 사유는 **저장소에도 Jira 에도 없었다** — [-366](https://ssafy.atlassian.net/browse/S15P21A503-366) 본문은 *"Amoy 를 타겟으로 배포하라"* 뿐이다. 그래서 세 가지로 받쳤다.

1. **블록체인 담당자 확인** — Sepolia 보다 블록 생성이 빠르다
2. **체인 실측** — Amoy 최근 1000블록 평균 **약 1초**. Sepolia 는 약 12초(0003 `:169`).
   `CHAIN_CONFIRMATIONS` 기본값이 5(`env.schema.ts:187`)라 확정 대기가 **최소 1분 → 약 5초**로 갈린다.
   0003 `:116` 이 그 1분을 *"시연 리허설 때 감안하라"* 고 남겨 둔 것이 그대로 근거가 됐다
3. **0003 자신의 분석** — `:83` 이 Base Sepolia 를 *"블록 2초로 빠르고"* 라며 속도를 장점으로 인정했고,
   뺀 이유는 속도가 아니라 **L1 은퇴 리스크 상속**이었다. Amoy 는 그 리스크 없이 같은 장점을 준다

> 🔴 **0019 에 *"이 근거는 2026-09-21 에 사후 확인한 것이고 -366 시점의 기록이 아니다"* 를 명시했다.**
> 전환 당시 ADR 이 갱신되지 않은 것이 이 티켓이 생긴 이유라서, 그 사실을 지우면 안 된다.

### 2-2. §2 — 대사 도구는 생겼지만 **고치지는 않는다**

티켓 표는 *"`pnpm reconcile` 이 있다"* 로만 적혀 있었다. 그대로 옮겨 쓰면 **새 오해를 만든다.**

```
be/src/reconcile/reconcile.service.ts:3
  "사용자 잔액을 네 기준(I3·I4·I5·I7)과 대조해 차이를 보고하는 서비스. 고치지 않는다"
```

즉 옛 서술 중 **절반만 틀렸다.**

| 옛 서술 | 판정 |
|---|---|
| *"그 도구는 존재하지 않는다"* | ❌ 틀렸다 — `pnpm reconcile` 이 있다 |
| *"잔액이 어긋나면 손으로 고쳐야 한다"* | ✅ **여전히 맞다** — 대사는 보고만 한다 |

그래서 두 문서 모두 **"찾는 것"과 "고치는 것"을 갈라서** 썼다. *"대사 도구가 있으니 알아서 맞춰진다"* 로 읽히지 않게 하는 것이 이 정정의 핵심이다.

### 2-3. §4·§5 — 같은 값이 **반대 방향으로 두 번** 틀려 있었다

`CHAIN_PLAYER_CARD_ADDRESS` 이야기다.

| | 문서가 말한 것 | 실제 |
|---|---|---|
| §4 | *"BE 는 안 읽는다. 넣어도 무시된다"* | `env.schema.ts:145` 에 있다 |
| §5 | (env 목록에 **아예 없다**) | `:728-729` 의 `refine` 이 **`rpc` 면 필수**로 강제한다 |

§5 쪽이 실질적으로 더 위험하다 — `docs/SETUP.md` §9-2 는 `CHAIN_ADAPTER="rpc"` 를 쓰라고 해 놓고 이 키를 목록에서 빠뜨렸다. **문서를 그대로 따라 하면 서버가 뜨지 않는다.** 그래서 env 블록에 줄을 추가하고, *"빠뜨리면 부팅이 거부된다"* 를 🔴 로 붙였다.

### 2-4. §6·§7 — 도달하지 않는 상태를 기다리게 만들던 서술

`TX_BATCH_STATUSES` 의 정본은 이렇다.

```ts
// packages/shared/src/statuses.ts:130
export const TX_BATCH_STATUSES = ['BUILDING', 'SUBMITTED', 'FAILED'] as const;
// packages/shared/src/statuses.spec.ts:122 가 이 3종임을 단언한다
```

문서는 `MINED` · `CONFIRMED` 를 포함한 5종으로 적고 있었다. 이건 단순한 오타가 아니라 **실제 장애의 원인이었던 모양**이다 — [-368](https://ssafy.atlassian.net/browse/S15P21A503-368) 이 도달 불가 상태를 기다리다 났고, [-423](https://ssafy.atlassian.net/browse/S15P21A503-423) 이 상태를 지웠다. 그 경위를 두 문서에 남겼다.

`relayer/README.md` 는 상태 전이도를 고치면서 **성공 경로가 어떻게 끝나는지**를 코드대로 다시 썼다.

```
relayer.service.ts:346-350
  "성공 영수증을 받으면 blockNumber 를 기록하고 …
   ⚠️ 그래도 status 는 SUBMITTED 그대로다. 배치 상태로 전송 성공을 판정하지 마라"
```

그래서 다이어그램에서 `CONFIRMED` 박스를 빼고 *"성공해도 여기서 끝난다"* 를 `SUBMITTED` 옆에 적었다. 같은 파일의 나머지 셋(`relayer_batches` → `tx_batches`, `MATCHED` 제거, 폴링 `1초` → `3000ms`)도 함께 고쳤다.

### 2-5. §9 — **전제 한 문장이 결론을 통째로 뒤집고 있었다**

이 티켓에서 제일 중요한 부분이다. `infra/PROD-SETUP.md` 는 이렇게 안내하고 있었다.

> *"prod 는 dev 와 **같은 Amoy 배포를 공유한다.** … 다른 키를 넣으면 `NotAdmin`·`NotRelayer` 로 되돌려 이벤트 생성도 정산도 되지 않는다."*
> → 그래서 `CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` 를 **dev.env 에서 복사하라**고 **스크립트까지** 줬다.

**추론은 옳은데 전제가 틀렸다.** `admin`·`relayer` 가 생성자 고정이고 setter 가 없다는 것은 맞다(0-2). 틀린 것은 *"같은 배포를 공유한다"* 하나뿐이고, 거기서 나온 결론이 **정확히 반대**가 됐다.

**체인에서 직접 읽어 확인했다.**

| | `PredictionMarket` | `admin()` | `relayer()` |
|---|---|---|---|
| dev | `0x320a…65f4` | `0xca27…1606` | `0x3f75…d915` |
| prod | `0x5738…bE24` | `0x4e39…47f5` | `0xf9f6…9c75` |

네 주소가 전부 다르다. 배포 스크립트도 갈라져 있다 — `contracts/scripts/lib/deploy-env.ts:38-39` 가 dev 는 `AMOY_DEV_*`, prod 는 `AMOY_PROD_*` 를 쓴다.

**고친 것**

| 위치 | 전 | 후 |
|---|---|---|
| §1-0 선행 조건 | *"dev.env 에서 키 두 개를 복사한다"* | `AMOY_PROD_*` 확보. dev.env 는 **대조용으로만** |
| §1-4 제목 | *"반드시 같아야 하는 예외 둘"* | **"예외는 없다"** |
| §1-4 표 | 두 키 🔴 **같다** | 🔴 **다르다** |
| §1-4 본문 | *"같은 배포를 공유한다"* | 위 주소 표로 **다른 배포**임을 보임 |
| §1-4 스크립트 | dev → prod **복사** 스크립트 | **`DIFF` 판정** 스크립트로 교체 |
| env 표 2행 | *"`dev.env` 에서 복사"* | `AMOY_PROD_*`, 근거를 `NotAdmin`/`NotRelayer` 로 |
| 드리프트 검사 기대표 | 두 키 `SAME` | **`DIFF`** |
| 미검증 항목 | *"dev.env 를 못 봤다"* | **"prod.env 를 못 봤다 — 옛 안내대로 세팅됐다면 지금도 고장난 상태다"** |

> 🔴 **복사 스크립트는 남겨 두지 않고 지웠다.** 주석으로 *"틀렸다"* 를 붙여도 다음 사람이 블록째 복사해 실행한다.

### 2-6. 계획에서 벗어난 것 — `CHAIN_ADAPTER` 를 범위 안으로 옮겼다

계획서에서는 *"dev 의 `CHAIN_ADAPTER` 는 발표 준비 중 계속 바뀌는 값이라 문서화 대상이 아니다"* 로 **범위 밖**에 뒀다. 구현 중에 판단을 바꿨고, 계획서 §8 에 이유를 적어 두었다.

`PROD-SETUP.md` 의 두 서술이 **§9 와 똑같은 전제에 매달려 있었기 때문**이다.

- §1-4 표 — `CHAIN_ADAPTER` 는 dev 와 **다르다** (prod `rpc` · dev `mock`)
- *"🔴 그래서 dev 백엔드를 `mock` 으로 내려야 한다"* — 같은 키를 두 프로세스가 쓰면 논스가 충돌하니까

**그런데 [`infra/CI-CD.md`](../../../infra/CI-CD.md) §11 은 이미 갱신돼 있었다.**

```
CI-CD.md §11-1  "✅ 2026-09-18 해소. 분리 배포로 전제가 사라졌다.
                 지금은 둘 다 rpc 인 것이 정상 구성이다"
CI-CD.md §11-2  표가 dev·prod 둘 다 rpc
                "관리자·릴레이어 계정도 갈라져 있어 논스를 다투지 않는다"
```

즉 **`PROD-SETUP.md` 혼자 낡아 있었다.** §9 의 전제만 고치고 이 둘을 남기면 **같은 문서 안에 모순이 그대로 남는다** — 이 티켓이 없애려는 바로 그 상태다.

**운영 규칙을 새로 정하지 않았고 `CI-CD.md` 도 건드리지 않았다.** `PROD-SETUP.md` 가 이미 정본인 `CI-CD.md` §11 을 가리키도록 맞췄을 뿐이다.

> 이 판단은 *"dev 의 `CHAIN_ADAPTER` 가 지금 유동적"* 이라는 사실과 충돌하지 않는다. 문서가 적어야 하는 것은 **정상 구성**이고, 오늘 누가 잠시 `mock` 으로 내려 둔 것은 문서가 따라갈 값이 아니다.

---

## 3. 검증 결과

계획서 §4 의 5단계를 그대로 돌렸다.

### ① 고친 서술이 코드와 맞는가

| 확인 대상 | 명령이 돌려준 값 | 판정 |
|---|---|---|
| `TX_BATCH_STATUSES` 정본 | `['BUILDING', 'SUBMITTED', 'FAILED']` | ✅ 3종 |
| `RELAYER_POLL_MS` 기본값 | `.default(3000)` | ✅ 3000ms |
| PlayerCard `refine` | `CHAIN_ADAPTER !== 'rpc' \|\| !!e.CHAIN_PLAY…` | ✅ rpc 면 필수 |
| 대사가 고치는가 | `고치지 않는다` (`reconcile.service.ts:3`) | ✅ 보고만 |
| 테이블명 | `tx_batches` **5건** (`schema.prisma`) | ✅ |
| NFT 라우트 수 | **5개** | ✅ 티켓 표와 일치 |

**옛 서술이 남아 있지 않은지**도 확인했다 — `relayer_batches` · `그 도구는 아직 없다` · `31337 에만` 전부 **0건**. `MINED` 는 `api_convention.md:432` 의 *"없는 상태다"* 설명 한 곳에만 남았다(의도한 것).

### ② 동작 변경이 없는가

```
 be/src/indexer/replay/README.md                |   4 +-
 be/src/relayer/README.md                       |  33 ++++--
 contracts/README.md                            |  25 ++---
 docs/ARCHITECTURE.md                           |   2 +-
 docs/SETUP.md                                  |  13 ++-
 docs/adr/0003-public-testnet.md                |  10 +-
 docs/adr/0011-replay-scope-excludes-balance.md |  11 +-
 docs/adr/0018-redeploy-full-reset.md           |   9 +-
 docs/adr/README.md                             |   3 +-
 docs/api_convention.md                         |  10 +-
 docs/pinata_integration.md                     |  10 +-
 infra/PROD-SETUP.md                            |  95 +++++++++++-------
```

✅ **전부 `.md` 다.** (`docs/adr/0019-public-testnet-amoy.md` 는 신규라 위 목록에 없다.)

### ③ §9 의 주소가 배포 산출물과 맞는가

```
dev   0x320a9be1EDCe06db54c62655FF7d73a8C40265f4   문서표기: 0x320a…65f4  ✅
prod  0x5738B08408DE16eA491A5810F470b7bDfA87bE24   문서표기: 0x5738…bE24  ✅
```

`admin()` · `relayer()` 는 Amoy 공개 RPC 로 `eth_call` 해서 읽은 값이다. `CI-CD.md:610-611` 의 전체 주소와도 일치한다.

### ④ 링크가 살아 있는가

새로 쓰거나 바꾼 상대경로 링크 **10개 전부 해석된다.**

### ⑤ lint · typecheck

🔵 **실행하지 않았다.** `.md` 만 바뀌어 실행 대상이 아니다 (계획서 §4-5 에 미리 적어 둔 사유). `pnpm lint` · `pnpm typecheck` 는 TS 소스를 보므로 이번 변경으로 결과가 달라질 수 없다.

---

## 4. 남은 위험 · 아직 안 끝난 것

### 🔴 prod.env 의 실제 값은 여전히 확인되지 않았다 — **이 티켓 밖의 일**

이번에 고친 것은 **문서뿐이다.** 문서를 고쳤다고 운영 설정이 따라 고쳐지지는 않는다.

- 작성자에게 서버 SSH 가 없어 `/etc/pred-block/prod.env` 를 볼 수 없다
- 이 문서는 2026-09-21 까지 *"dev 키를 복사하라"* 고 **잘못 안내했다.**
  누군가 그 안내대로 세팅한 적이 있다면 **prod 는 지금도 체인에 아무것도 쓰지 못하는 상태**다
- 담당자 판단으로 **"문서만 낡았고 prod 는 그대로 세팅되지 않았다"** 는 전제 위에서 작업했다

**판정 방법은 `PROD-SETUP.md` §1-4 에 넣어 뒀다** — 값을 출력하지 않고 dev·prod 해시 앞 8자만 비교한다.

```bash
for k in CHAIN_ADMIN_PRIVATE_KEY CHAIN_RELAYER_PRIVATE_KEY; do
  d="$(sudo sed -n "s/^$k=//p" /etc/pred-block/dev.env  | sha256sum | cut -c1-8)"
  p="$(sudo sed -n "s/^$k=//p" /etc/pred-block/prod.env | sha256sum | cut -c1-8)"
  if [ "$d" = "$p" ]; then echo "$k SAME  🔴 고쳐야 한다"; else echo "$k DIFF  ok"; fi
done
```

`SAME` 이 나오면 **문서 문제가 아니라 운영 설정 문제**이고, 별도 티켓이 따라붙는다.

### 🔴 GPU · Pinata 어댑터 키 4개가 `PROD-SETUP.md` 에 없다 — **의도적으로 남겨 둔 것**

이 티켓 작업 중(2026-09-21) 발견했다. **§5 와 같은 종류인데 실패 방식이 더 나쁘다.**
인프라 담당이 같은 시점에 이 문제를 인지했고 **본인이 문서를 고칠 수 있어, 충돌을 피하려고
이 티켓에서는 건드리지 않았다.** 아래는 넘겨 주기 위한 기록이다.

| 키 | `be/.env.example` | `infra/PROD-SETUP.md` | `infra/CI-CD.md` |
|---|---|---|---|
| `GPU_ADAPTER` · `GPU_BASE_URL` | 있다 | **0건** | **0건** |
| `PINATA_ADAPTER` · `PINATA_JWT` | 있다 | **0건** | **0건** |

`§1-6 넣으면 안 되는 것` 목록에도 없다 — **일부러 뺀 것이 아니라 누락이다.**

**왜 §5 보다 나쁜가 — 조용히 실패한다.**

```ts
// env.schema.ts:585, 600
PINATA_ADAPTER: z.enum(['http','mock']).default('mock'),
GPU_ADAPTER:    z.enum(['http','mock']).default('mock'),
```

| | 안 넣으면 | 흔적 |
|---|---|---|
| §5 `CHAIN_PLAYER_CARD_ADDRESS` | **부팅 거부** | 시끄럽다. 바로 안다 |
| **이 4개** | 기본값 `mock` 으로 **그냥 뜬다** | **없다** |

코드 주석이 결과를 직접 적어 두었다.

> `env.schema.ts:584` — ⚠️ **운영에 `mock` 이 올라가면 발행이 "성공" 하고 열리지 않는 CID 가 체인에 박힌다.**
> `env.schema.ts:599` — ⚠️ **운영에 `mock` 이 올라가면 1×1 투명 PNG 가 카드로 IPFS 에 박힌다.**

`app.module.ts:45` 가 `NftModule` → `PinataModule` 을 실제로 조립하므로 **기능은 살아 있다.**
refine(`:820` · `:827`)은 `http` 를 **명시한 사람만** 보호한다 — 아무것도 안 적은 prod.env 는 막지 못한다.

**세 가지가 서로 다른 일이다.**

| | 성격 | 누가 |
|---|---|---|
| `PROD-SETUP.md` 키 목록에 4개 추가 (22 → 24개) | 문서 | 인프라 담당 |
| 지금 prod.env 에 실제로 없는지 | **운영 설정** | SSH 필요 |
| 이미 발행된 카드에 1×1 PNG · 죽은 CID 가 박혔는지 | **데이터 피해** | 🔴 **온체인이라 되돌릴 수 없다** |

> 🔴 **세 번째가 가장 무겁고 시간에 민감하다.** 문서를 고쳐도 이미 박힌 것은 사라지지 않는다.

### 🟡 그 밖에 범위 밖으로 남긴 관찰

| | |
|---|---|
| `docs/ai_api_contract.md:3` · `:623` | *"상태: 구현 전. 세 엔드포인트는 아직 서버에 없다"* — §3(Pinata)과 같은 종류로 보이지만 **AI 파트 문서**라 건드리지 않았다. [-498](https://ssafy.atlassian.net/browse/S15P21A503-498) · [-499](https://ssafy.atlassian.net/browse/S15P21A503-499) 진행 상황과 대조가 필요하다 |
| `PROD-SETUP.md` 의 prod.env 키 개수 목록 | 이번에 `CHAIN_PLAYER_CARD_ADDRESS` 를 넣어 21 → **22개**로 맞췄다. 그런데 같은 문서 §1-3 의 dotenv 블록에 있는 `INDEXER_BATCH_BLOCKS` · `INDEXER_POLL_MS` 는 **원래부터 이 목록에 없다.** 목록이 낡았거나 두 키가 선택값이거나 둘 중 하나다. 위 GPU·Pinata 4개까지 반영되면 이 개수는 다시 맞춰야 한다 |

### 검증하지 못한 것

- **`PROD-SETUP.md` 의 명령을 실제 서버에서 돌려보지 못했다.** `DIFF` 판정 스크립트는 기존 드리프트 검사(같은 문서)의 해시 비교 방식을 그대로 따랐고, 문법은 확인했지만 **EC2 에서 실행한 결과는 없다.**
- **ADR-0019 의 "블록 생성 속도" 근거는 사후 확인이다.** 블록체인 담당자 구두 확인 + 체인 실측이고, **-366 시점에 그 이유로 결정했다는 기록은 없다.** 0019 본문에도 그대로 적어 두었다.
