# [S15P21A503-578] prod 체인 RPC 를 아카이브 노드로 교체 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-578](https://ssafy.atlassian.net/browse/S15P21A503-578) |
| **제목 · 상위 에픽 · 완료 기준** | ⚠️ **확인하지 못했다** — 이 세션에 Jira 연동(`jira-local` MCP)이 붙지 않았다. 담당자가 채워야 한다. 티켓 상태 변경도 사람이 해야 한다 |
| **브랜치** | `docs/S15P21A503-578-archive-rpc` (`origin/develop` 기준) |
| **계획서** | [`docs/plan/infra/S15P21A503-578-archive-rpc.md`](../../plan/infra/S15P21A503-578-archive-rpc.md) |
| **결과** | prod 의 `CHAIN_RPC_URL` 을 **아카이브 RPC(Alchemy Amoy)** 로 바꾸고 인덱서 값 세 개를 맞췄다. **환경 파일 변경은 사람이 EC2 에서 이미 수행했고, 이 티켓의 산출물은 그 근거와 진단 절차를 저장소에 남긴 문서다** |

> 🔴 **이 문서의 사실은 전부 prod EC2 에서 실제로 관측된 것이다.** 작성자(Claude)는 EC2 에
> 접속하지 않았다 — 담당자가 전달한 관측 결과를 정리했다. 추론으로 채운 부분은 없고,
> 확인하지 못한 것은 §6 에 적었다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **인덱서** | 체인의 과거 블록에서 컨트랙트 **이벤트 로그를 읽어 DB 에 반영**하는 백엔드 폴링 루프 (`be/src/indexer/`). 베팅 확정 표시 · 상금 수령 반영 · 정산이 전부 이 경로를 탄다 |
| **아카이브 노드** | 오래된 블록의 상태와 **로그를 계속 보관하는** 노드. 반대는 최근 것만 남기고 나머지를 버리는(**pruning**) 노드다 |
| **`eth_getLogs`** | 블록 범위를 주고 이벤트 로그를 받아오는 JSON-RPC 메서드. **인덱서가 쓰는 메서드가 이것이다** |
| **`safeHead`** | 인덱서가 "여기까지는 읽어도 안전하다" 고 판단한 블록 번호. `finalized` 태그를 주는 노드에서는 그 값을 쓴다 (S15P21A503-509) |
| **`CHAIN_UNREACHABLE`** | 체인 어댑터의 실패 분류 중 **"갔는지 안 갔는지 모른다"** 에 해당하는 것. 전송이 성공했을 수도 있으므로 원장 줄을 실패로 접지 않고 유지한다 |
| **`mintRawTx`** | 충전 민팅의 **서명된 raw 트랜잭션**을 담아 두는 컬럼. 재전송은 신규 논스로 새로 만드는 것이 아니라 **이 서명본을 그대로 다시 브로드캐스트**한다 (S15P21A503-357) |
| **관리자 트랜잭션** | 이벤트 생성 · 민팅 · 정산. 전부 *현재 블록* 에 쓰는 작업이라 **과거 로그와 무관하다** |

---

## 1. 구조 — 무엇이 어디에 바뀌었나

이 티켓은 **코드를 바꾸지 않았다.** 바뀐 것은 EC2 의 환경 파일 값과 저장소의 문서 넷이다.

```text
저장소 (이 브랜치)
├── docs/plan/infra/S15P21A503-578-archive-rpc.md      🆕 계획서
├── docs/result/infra/
│   ├── S15P21A503-578-archive-rpc.md                  🆕 이 문서 (진단 런북)
│   └── S15P21A503-534-prod-env-runbook.md             ✏️ RPC 서술 정정 (최소 변경)
├── infra/PROD-SETUP.md                                ✏️ §1-3 만
└── be/.env.example                                    ✏️ Amoy 절 보강

EC2 (사람이 이미 수행 — 저장소 밖)
└── /etc/pred-block/prod.env                           CHAIN_RPC_URL · INDEXER_* 교체
```

| 값 | 전 | 후 |
|---|---|---|
| `CHAIN_RPC_URL` | `https://polygon-amoy-bor-rpc.publicnode.com` | **Alchemy Amoy 엔드포인트** (키 포함 — 저장소에 없다) |
| `INDEXER_BATCH_BLOCKS` | (없음 → 기본 500) | `10` |
| `INDEXER_POLL_MS` | (없음 → 기본 3000) | `3000` (명시) |
| `INDEXER_START_BLOCK` | `47108374` (배포 블록) | **배포 직전 블록** |
| `CHAIN_CONFIRMATIONS` | `5` | `5` (변경 없음) |
| FE `VITE_CHAIN_RPC_URL` | — | **변경 없음** |

---

## 2. 오늘 일어난 일 — 사고 순서

### 2-1. 1차: 인덱서가 죽어 있는데 아무도 몰랐다

`CHAIN_RPC_URL` 이 `polygon-amoy-bor-rpc.publicnode.com` 인 상태였다. 그 노드는 **과거
로그를 pruning 한다.**

```
GET /api/v1/health  →  indexer.consecutiveFailures : 482
                       indexer.safeHead            : null
                       indexer.lastProcessedBlock  : null
로그                →  -32701 History has been pruned
                       403 Forbidden
```

`safeHead` 와 `lastProcessedBlock` 이 **둘 다 `null`** 이라는 것은 인덱서가 *한 틱도
성공하지 못했다*는 뜻이다. `lag` 도 따라서 `null` 이다 — 헬스 컨트롤러는 둘 중 하나라도
없으면 격차를 `0` 이 아니라 `null` 로 낸다(S15P21A503-457). **`0` 으로 냈다면 "따라잡았다"
로 읽혔을 자리다.**

#### 🔴 이 고장이 위험한 이유 — 겉보기에 정상이다

**관리자 트랜잭션은 전부 성공한다.** 이벤트 생성도, 민팅도, 정산 전송도 통과한다. 전송은
*현재 블록* 에 쓰는 작업이라 과거 로그가 없어도 상관이 없기 때문이다. 막히는 것은 *과거*를
요구하는 인덱서뿐이다.

그래서 화면과 관리자 조작만 보면 체인이 정상으로 보인다. 실제로는 **온체인에서 일어난 일이
DB 로 넘어오지 않는다** — 베팅 확정 표시, 상금 수령 반영, 정산 결과가 영영 올라오지 않는다.

#### 🔴 검증을 `eth_getBlockByNumber` 로 하면 못 잡는다

노드가 살아 있는지 볼 때 흔히 쓰는 `eth_chainId` · `eth_getBlockByNumber` 로는
**pruning 노드도 통과한다.** publicnode · drpc · zan 세 곳이 실제로 그랬다.

**인덱서가 쓰는 메서드는 `eth_getLogs` 다. 검증도 그 메서드로 해야 한다.**

### 2-2. 2차: 아카이브는 됐는데 처리량이 모자랐다

Tenderly 게이트웨이로 옮겼다. 아카이브 문제는 사라졌지만 이번엔 전송이 밀렸다.

```
-32005 rate limit exceeded
```

- 충전 **2건**과 이벤트 생성 **1건**이 `CHAIN_UNREACHABLE` 로 실패했다
- 왜 그 분류인가: ethers 가 HTTP **429** 를 `SERVER_ERROR` 로 감싸므로 어댑터가
  `CHAIN_UNREACHABLE`(= "갔는지 모른다") 로 읽는다

원인은 일시적 과부하가 아니라 **구조**다. **인덱서 폴링과 트랜잭션 전송이 같은 RPC 할당량을
두고 경쟁한다.** 인덱서는 폴링이라 요청이 꾸준히 깔리고, 전송은 그 사이를 비집고 들어가야
한다. 공용 무료 게이트웨이에서는 이 경쟁이 항상 전송 쪽을 친다.

### 2-3. 최종: Alchemy Amoy — 그리고 그 선택이 강제하는 값들

전용 키가 있는 엔드포인트로 옮겨 두 문제를 함께 해결했다. 다만 **무료 티어의 제약이 인덱서
설정을 강제한다.**

| 값 | 왜 그 값인가 |
|---|---|
| `CHAIN_RPC_URL` = Alchemy Amoy | 아카이브 + 전용 할당량. 🔴 **URL 에 API 키가 들어 있어 서버 전용 값이다.** 저장소에 실제 URL 을 적지 않는다 |
| `INDEXER_BATCH_BLOCKS=10` | **필수.** Alchemy 무료 티어의 `eth_getLogs` 범위 상한이 10 블록이다. 인덱서 범위는 `be/src/indexer/indexer.service.ts` 에서 `from = cursor + 1` · `to = min(cursor + BATCH, safeHead)` 라 **정확히 10 블록**이 된다. 생략하면 기본 500 으로 매 틱 거절당한다 |
| `INDEXER_POLL_MS=3000` | Amoy 는 1초에 1블록이다. **3초마다 10블록 = 생산 속도의 3배**라 머리를 따라잡고 유지한다 |
| `CHAIN_CONFIRMATIONS=5` (유지) | Alchemy 는 `finalized` 태그를 지원한다. 지원 노드에서 이 값은 확정 판정에 쓰이지 않는다(S15P21A503-430 · 509) |
| `INDEXER_START_BLOCK` = **배포 직전 블록** | 🔴 배포 블록(`47108374`)으로 두면 배치 10 에서 **45,000 틱 · 약 37시간**이라 사실상 동작하지 않는다. prod DB 는 비어 있고 과거 `EventCreated` 는 대응하는 대기 줄이 없어 어차피 건너뛰므로 **잃는 것이 없다** |
| FE `VITE_CHAIN_RPC_URL` = **변경 없음** | 지갑 네트워크 등록에만 쓰이고 `eth_getLogs` 를 하지 않는다. `VITE_` 값은 **브라우저 번들에 그대로 박히므로** 키가 든 URL 을 넣으면 그 키가 공개된다 |

---

## 3. 런북 — 인덱서가 멈춘 것 같을 때

같은 사고를 다시 만났을 때의 순서다. **①부터 순서대로 한다.**

### ① `/health` 의 `consecutiveFailures` 를 먼저 본다

```bash
curl -s http://j15a503.p.ssafy.io:8000/api/v1/health
```

`indexer` 블록의 네 값을 이렇게 읽는다.

| 관측 | 읽는 법 |
|---|---|
| `consecutiveFailures` 가 **0 이 아니고 계속 오른다** | 인덱서가 매 틱 실패하고 있다. ②로 간다 |
| `safeHead` · `lastProcessedBlock` 이 **둘 다 `null`** | **한 틱도 성공한 적이 없다.** 노드를 바꾼 직후라면 그 노드가 원인일 가능성이 가장 크다 |
| `lag` 이 `null` | 위 둘 중 하나가 없어서 격차를 계산할 수 없다는 뜻이다. **"0 = 따라잡았다" 가 아니다** |
| `lastTickAt` 이 한참 전 | 루프 자체가 안 돌고 있다. 컨테이너 상태부터 본다 |

> 🔴 **관리자 트랜잭션이 되는지로 판단하지 않는다.** 2-1 이 그 함정이다. 전송은 현재 블록
> 작업이라 pruning 과 무관하게 성공한다.

### ② 백엔드 로그에서 스택을 본다

```bash
# 컨테이너 이름은 compose 가 <project>-backend-<n> 으로 만든다 (compose.yml 에 container_name 이 없다)
BE="$(docker ps --filter name=pred-block-prod-backend --format '{{.Names}}' | head -1)"
docker logs --tail 200 "$BE" 2>&1 | grep -iE "indexer|-32701|-32005|403|pruned|rate limit"
```

에러 코드로 원인이 갈린다.

| 로그 | 원인 | 처방 |
|---|---|---|
| `-32701 History has been pruned` · `403 Forbidden` | **비아카이브 노드** | ③ → ④ |
| `-32005 rate limit exceeded` (또는 HTTP 429) | **할당량 부족** — 인덱서와 전송이 경쟁 중 | ④ (전용 키 엔드포인트로) |
| `eth_getLogs` 범위 초과 취지의 거절 | `INDEXER_BATCH_BLOCKS` 가 제공자 상한보다 크다 | 상한에 맞춰 내린다 (Alchemy 무료 티어 = 10) |
| `getaddrinfo ENOTFOUND` | DNS. 이 개발망에서 `rpc-amoy.polygon.technology` 가 그렇다 | 다른 호스트 |

### ③ 후보 노드를 `eth_getLogs` 로 검증한다

**`eth_chainId` · `eth_getBlockByNumber` 로 판단하지 않는다.** 충분히 과거인 10 블록
범위를 물어본다 (`0x2CED116` = 배포 블록 47108374).

```bash
curl -s -X POST <후보 RPC 주소> -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x2CED116","toBlock":"0x2CED11F","address":"<CHAIN_POINT_TOKEN_ADDRESS>"}]}'
```

| 응답 | 판정 |
|---|---|
| `result` 배열 (비어 있어도 됨) | **아카이브 통과.** 다음은 처리량을 본다 |
| `-32701 History has been pruned` | **탈락.** 인덱서를 못 돌린다 |
| 범위 초과 거절 | 그 제공자의 상한을 확인하고 `INDEXER_BATCH_BLOCKS` 를 맞춘다 |

통과했으면 `eth_chainId` 가 `0x13882`(=80002) 인지도 확인한다.

### ④ `prod.env` 를 고치고 백엔드만 다시 올린다

절차는 [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md) §1-3 에 있다. 값 네 개가
**함께** 움직인다 — `CHAIN_RPC_URL` · `INDEXER_BATCH_BLOCKS` · `INDEXER_POLL_MS` ·
`INDEXER_START_BLOCK`.

> 🔴 `CHAIN_RPC_URL` 에 키가 들어 있다. 셸 히스토리에 남기거나 `echo`·`cat` 으로 꺼내지
> 않는다. `sudoedit` 안에서만 다룬다.

`INDEXER_START_BLOCK` 은 **지금 시점의 Amoy 현재 블록**을 넣는다.
단 **커서 행이 이미 있으면 이 값은 무시된다** — 재시작마다 되돌아가지 않도록 설계된
동작이다. 커서가 이미 잘못된 지점에 박혀 있다면 값만 바꿔서는 움직이지 않는다.

### ⑤ 되살아났는지 확인한다

```bash
curl -s http://j15a503.p.ssafy.io:8000/api/v1/health
```

- `consecutiveFailures` 가 **0 으로 떨어진다**
- `safeHead` 와 `lastProcessedBlock` 에 **숫자가 들어온다**
- 몇 번 더 호출해 `lastProcessedBlock` 이 **오르는지** 본다. 3초마다 10블록이면 Amoy 의
  1초/블록보다 3배 빠르므로 `lag` 이 줄어야 한다

### ⑥ 밀렸던 전송을 회수한다 — `mintRawTx` 재전송

2-2 에서 `CHAIN_UNREACHABLE` 로 실패한 충전 줄이 남아 있다.

> 🔴 **기다리지 않는다. 오늘 두 건 다 사람이 수동으로 재브로드캐스트해서 채굴시켰다.**
> 자동 회수 경로는 **실환경에서 한 번도 발화한 적이 없다** — 두 번 다
> `CHARGE_REMINT_AFTER_MINUTES`(30) 창이 지나기 전에 사람이 먼저 손을 댔다.
> 첫 건은 **07:24 실패 → 07:42:46 수동 재전송으로 채굴**됐다.

**왜 기다리면 안 되는가 — 그 30분 창에 비용이 있다.**

전송이 밀린 동안 그 트랜잭션의 **논스가 공석으로 남는다.** 그 사이에 다음 관리자 작업이
같은 번호를 가져가면 **먼저 서명해 둔 민팅은 영구히 죽는다** — `mintRawTx` 는 그 논스로
서명된 고정된 바이트열이라 나중에 아무리 다시 브로드캐스트해도 채굴될 수 없다.
오늘 실제로 **이벤트 생성이 같은 논스를 집어 경합이 났다.**

즉 "30분 뒤에 알아서 복구된다" 가 아니라 **"30분 동안 그 민팅이 죽을 수 있다"** 가 맞다.
RPC 를 고쳤으면 **바로** 밀린 줄을 확인하고 재브로드캐스트한다.

재전송 자체는 안전하다 — 근거는 셋이다.

- `CHAIN_UNREACHABLE` 은 *"갔는지 모른다"* 분류라 원장 줄을 **실패로 접지 않고 유지**한다
  (`charge-mint.worker.ts`)
- 재전송은 **신규 논스로 새 트랜잭션을 만드는 것이 아니라 저장된 `mintRawTx` 서명본을
  그대로 다시 브로드캐스트**하는 것이다 (S15P21A503-357). **같은 트랜잭션이므로 이미
  채굴됐다면 그대로 무시되고, 이중 민팅이 되지 않는다**
- 그래서 사람이 먼저 보내도 워커와 충돌하지 않는다

확인할 것:

1. 실패했던 충전 건의 상태가 진행하는가 (Soft → Hard 반영)
2. **논스가 이미 다른 트랜잭션에 넘어가지 않았는가.** 넘어갔다면 그 `mintRawTx` 는 죽은
   서명본이라 재전송으로는 살아나지 않는다 — 그 줄은 사람이 따로 처리해야 한다
3. `CHARGE_REMINT_AFTER_MINUTES`(30) 를 넘겨도 남아 있는 줄이 있는가 →
   그런 줄은 `ChargeRecoveryService` 가 *장기 지연* 으로 표시한다. **그때부터는 사람이 본다**
4. 이벤트 생성 1건은 자동 재시도 대상이 아니다 — **관리자가 다시 만든다**

> ⚠️ **자동 회수는 코드로만 확인된 미검증 경로다.** `charge-mint.worker.ts` ·
> `charge-recovery.service.ts` 를 읽으면 그렇게 동작해야 하지만, **prod 에서 그 경로가
> 실제로 발화한 기록은 아직 없다.** §6 2번에 남겼다.

---

## 4. 파일별로 무엇을 왜 그렇게 썼나

### 4-1. `infra/PROD-SETUP.md` §1-3

**여기가 정본이다.** prod 를 처음 세우는 사람이 그대로 따라 하는 문서이고, 이전 값이 여기에
박혀 있어서 사고가 재현될 수 있는 자리였다.

- dotenv 예시에서 `CHAIN_RPC_URL` 을 **자리 표시자**로 바꿨다. 키가 들어간 값이라 저장소에
  실제 URL 이 있으면 안 된다
- `INDEXER_BATCH_BLOCKS=10` · `INDEXER_POLL_MS=3000` 을 추가하고 `INDEXER_START_BLOCK` 을
  **"배포 직전 블록"** 자리 표시자로 바꿨다
- "각 값이 어디서 왔나" 표에 그 네 행의 근거를 넣고, 표 아래에 **"RPC 는 아카이브 노드여야
  한다"** 소절을 새로 뒀다 — 증상 · `eth_getLogs` 검증 · 배치 10 의 근거 · 시작 블록 ·
  FE 를 건드리지 않는 이유
- 1-3 도입부에 **"`CHAIN_RPC_URL` 에는 키가 들어 있다"** 예외 경고를 달았다. 그 절의 제목이
  "비밀이 아닌 값을 먼저 채운다" 라서 그냥 두면 키를 아무렇게나 다루게 된다

**§1-3 외에는 손대지 않았다.** §1-7(체인 값 주의사항)도 RPC 를 다루지만 이 티켓의 범위
밖이라 그대로 뒀다 — §6 에 남긴다.

### 4-2. `be/.env.example` Amoy 절

이 파일이 **다른 문서들이 근거로 인용하는 원본**이라 여기를 고치지 않으면 정정이 퍼지지
않는다. 넣은 것:

- publicnode 를 권장값에서 내리고 **왜 통과했다고 착각했는지**를 남겼다 — "366 배포와 368
  온체인 왕복이 통과했다" 는 사실이지만 **왕복은 통과해도 인덱서는 통과하지 못한다**
- 증상(`consecutiveFailures` 누적 · `safeHead` null · `-32701` · `403`)
- **관리자 트랜잭션이 성공해서 겉보기 정상**이라는 함정
- **`eth_getLogs` 로 검증**하라는 것과 실제 요청 본문
- 공개 게이트웨이 rate limit → `CHAIN_UNREACHABLE` 로 오는 경로
- `INDEXER_BATCH_BLOCKS=10` 이 Alchemy 무료 티어에 묶인 값이라는 것과 `INDEXER_POLL_MS`
  와의 짝
- `INDEXER_START_BLOCK` 을 배포 블록으로 두면 안 되는 이유

위쪽 로컬 설정 절의 두 줄(`INDEXER_BATCH_BLOCKS` · `INDEXER_START_BLOCK` 주석)도
"테스트넷에서는 배포 블록으로 올린다" 를 **"배포 직전 블록"** 으로 고쳤다. 그 한 줄만 읽고
내려가는 사람이 있다.

### 4-3. `docs/result/infra/S15P21A503-534-prod-env-runbook.md`

**534 는 그 시점의 결과 기록이라 통째로 다시 쓰지 않았다.** 틀린 것으로 밝혀진 자리만
취소선과 "578 정정" 으로 표시하고 이 문서로 링크를 걸었다. 고친 곳은 넷이다 —
2-3 표의 `CHAIN_RPC_URL` · `INDEXER_START_BLOCK` 행(+`INDEXER_BATCH_BLOCKS` 행 추가),
2-7 표의 ①·④, 그리고 2-7 끝의 정정 블록.

---

## 5. 검증 결과

문서 전용 티켓이라 `pnpm lint` · `pnpm typecheck` 는 **실행 대상이 아니다.**
(이 세션에서 `pnpm` 실행이 명시적으로 금지되어 있기도 하다.)

| # | 확인한 것 | 방법 | 결과 |
|---|---|---|---|
| 1 | 저장소에 Alchemy 키·실제 URL 이 없다 | 변경분 전체에 `alchemy` · `g.alchemy.com` · `/v2/` · `apiKey` 를 대소문자 무시 grep | §6 참고 |
| 2 | 금지 경로를 건드리지 않았다 | `git status --short` 에 `infra/nginx/` · `infra/CI-CD.md` · `be/src/` · `fe/` 가 없다 | 통과 |
| 3 | `PROD-SETUP.md` 는 §1-3 만 바뀌었다 | `git diff` hunk 위치 확인 | 통과 |
| 4 | 534 정정이 최소 변경이다 | `git diff --stat` | 통과 |

**EC2 쪽 검증은 사람이 했다.** 이 문서 작성자는 EC2 에 접속하지 않았으므로
§2 의 관측값(482 · null · 에러 코드)을 직접 재현하지 않았다.

---

## 6. 아직 안 끝난 것 · 남은 위험

| # | 내용 |
|---|---|
| 1 | **Jira 티켓의 제목·완료 기준·상위 에픽을 모른다.** `jira-local` MCP 가 `CONNECTION_CLOSED` 로 붙지 않았다. 머리말이 비어 있고, **티켓 상태 변경도 되지 않았다** — 사람이 해야 한다 |
| 2 | 🔴 **자동 회수는 미검증 경로다.** 충전 2건은 **둘 다 자동 재전송이 발화하기 전에 사람이 `mintRawTx` 를 수동 재브로드캐스트해서** 채굴시켰다(첫 건 07:24 실패 → 07:42:46 수동 재전송). 즉 **prod 에서 자동 경로가 동작한 기록이 한 번도 없다** — 코드로만 확인된 상태다. 이벤트 생성 1건은 애초에 자동 대상이 아니고 관리자가 다시 만들었다. **"30분 기다리면 알아서 복구된다" 고 읽으면 안 된다** — 3번 참고 |
| 3 | 🔴 **밀린 민팅을 방치하면 논스가 죽는다.** 전송이 밀린 동안 그 트랜잭션의 논스가 공석으로 남고, 다음 관리자 작업이 같은 번호를 가져가면 먼저 서명해 둔 `mintRawTx` 는 **영구히 채굴될 수 없다.** 오늘 실제로 이벤트 생성이 같은 논스를 집어 경합이 났다. 즉 **기다리는 것 자체에 비용이 있다.** 이 경합을 막는 장치는 아직 없다 — 지금은 "사람이 빨리 재전송한다" 가 유일한 대응이다. **별도 티켓이 필요하다** |
| 4 | **`INDEXER_BATCH_BLOCKS=10` 은 Alchemy 무료 티어에 묶인 값이다.** 유료 티어로 올리거나 제공자를 바꾸면 다시 판단해야 한다. 이 문서는 조건만 적었고 언제 올릴지는 정하지 않았다 |
| 5 | **`infra/PROD-SETUP.md` §1-5(비밀값 주입)는 `CHAIN_RPC_URL` 을 비밀로 다루지 않는다.** 이제 그 값에 키가 들어가므로 §1-5 를 손보는 것이 맞지만, 이 티켓의 범위가 §1-3 이라 §1-3 에 경고만 뒀다. **별도 티켓이 필요하다** |
| 6 | **§1-7(체인 값 주의사항)도 손대지 않았다.** ①의 "공식 RPC 는 DNS 가 안 된다" 는 그대로 유효하지만, 아카이브 요구사항이 §1-7 에는 없다. 5번과 함께 처리하는 것이 자연스럽다 |
| 7 | **다른 제공자의 무료 티어 `eth_getLogs` 한도는 조사하지 않았다.** drpc · zan · Tenderly 는 오늘 확인된 범위(아카이브 여부 · rate limit 체감)까지만 적었고, 정확한 한도 수치는 적지 않았다 |
| 8 | 이 브랜치는 **커밋되지 않았다.** push · MR 도 하지 않았다 |
