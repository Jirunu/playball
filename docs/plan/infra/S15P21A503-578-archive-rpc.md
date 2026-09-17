# [S15P21A503-578] prod 체인 RPC 를 아카이브 노드로 교체 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-578](https://ssafy.atlassian.net/browse/S15P21A503-578) |
| **제목 · 상위 에픽 · 완료 기준** | ⚠️ **확인하지 못했다.** 이 세션에 Jira 연동(`jira-local` MCP)이 붙지 않아 티켓을 읽지 못했다. 아래 내용은 담당자가 구두로 전달한 실환경 확인 결과를 근거로 한다 |
| **브랜치** | `docs/S15P21A503-578-archive-rpc` (`origin/develop` 기준, 이미 생성되어 있다) |
| **담당** | 인프라 |
| **성격** | **문서 전용.** 코드·컨테이너·EC2 를 건드리지 않는다 |

---

## 1. 왜 이 작업이 필요한가

prod 를 Amoy 로 올린 뒤 **인덱서가 한 건도 처리하지 못하는 상태**가 있었고, 그 원인이
저장소 문서 어디에도 적혀 있지 않았다. 문서(특히 [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md)
§1-3 과 [`be/.env.example`](../../../be/.env.example) Amoy 절)는
`CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com` 을 **검증된 값으로 제시하고
있었다.** 그 값 그대로 prod 를 세우면 같은 사고가 재현된다.

오늘 EC2 에서 실제로 확인된 것은 셋이다.

### ① 비아카이브 노드로는 인덱서가 동작하지 않는다

`polygon-amoy-bor-rpc.publicnode.com` 은 과거 로그를 pruning 한다.

- 증상: `/health` 의 `indexer.consecutiveFailures` **482**, `safeHead` **null**,
  `lastProcessedBlock` **null**
- 로그: `-32701 History has been pruned` · `403 Forbidden`

이 사고가 위험한 이유는 **겉보기에 정상으로 보인다**는 데 있다.

- 🔴 **관리자 트랜잭션은 성공한다.** 전송은 *현재 블록* 작업이라 pruning 과 무관하게 통과한다.
  막히는 것은 *과거*를 요구하는 인덱서뿐이다. 그래서 "이벤트 생성이 되니까 체인은 정상"
  이라는 오판이 나온다.
- 🔴 **검증을 `eth_getBlockByNumber` 로 하면 안 된다.** 그 메서드로는 통과하는 노드가 있다 —
  publicnode · drpc · zan 이 그랬다. **인덱서가 쓰는 메서드는 `eth_getLogs` 다.**
  기존 문서의 검증 절차는 `eth_chainId` 확인뿐이라 이 구분을 잡아내지 못한다.

### ② 공개 게이트웨이는 처리량이 부족하다

Tenderly 로 옮겨 아카이브 문제는 해결됐으나 `-32005 rate limit exceeded` 로 전송이 밀렸다.

- 충전 2건 · 이벤트 생성 1건이 `CHAIN_UNREACHABLE` 로 실패했다
  (ethers 가 HTTP 429 를 `SERVER_ERROR` 로 감싸므로 어댑터가 `CHAIN_UNREACHABLE` 로 분류한다)
- 구조적 원인: **인덱서와 트랜잭션 전송이 같은 RPC 할당량을 두고 경쟁한다.**
  인덱서는 폴링이라 초당 요청이 꾸준하고, 전송은 그 사이를 비집고 들어가야 한다

### ③ 최종 구성은 Alchemy Amoy 다 — 그리고 그 선택이 다른 값을 강제한다

Alchemy 무료 티어의 `eth_getLogs` 상한이 **10 블록**이라 `INDEXER_BATCH_BLOCKS=10` 이
따라온다. 이 연결이 문서에 없으면 다음 사람이 배치를 기본값(500)으로 두고 다시 막힌다.

**그래서 이 티켓은 "값을 바꾸는" 것이 아니라 "왜 그 값인지와 어떻게 진단하는지를 남기는"
작업이다.** 실제 EC2 의 `/etc/pred-block/prod.env` 는 이미 사람이 바꿨다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

| 파일 | 지금 무엇이라고 적혀 있나 | 문제 |
|---|---|---|
| [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md) §1-3 | `CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com` 을 dotenv 예시에 박아 두었다. `INDEXER_START_BLOCK=47108374`. `INDEXER_BATCH_BLOCKS` 는 없다 | 그대로 따라 하면 ①이 재현된다. 배치 상한을 모르면 ③에서 다시 막힌다 |
| [`docs/result/infra/S15P21A503-534-prod-env-runbook.md`](../../result/infra/S15P21A503-534-prod-env-runbook.md) 2-3 · 2-7 | 같은 publicnode 주소를 "출처"로 기록. 2-7 ①은 RPC 주의사항을 "공식 RPC 는 DNS 가 안 된다 · `eth_chainId` 로 확인" 으로만 요약 | 런북의 근거 기록이 실제와 어긋난다. `eth_chainId` 확인은 아카이브 여부를 못 잡는다 |
| [`be/.env.example`](../../../be/.env.example) Amoy 절 | publicnode 를 "366 배포와 368 온체인 왕복이 실제로 통과한 호스트" 로 권장. 검증 절차는 `eth_chainId` | 왕복이 통과한 것은 사실이지만 **인덱서는 통과하지 못한다.** 그 구분이 빠져 있다 |
| `docs/result/infra/S15P21A503-578-archive-rpc.md` | 없다 | 오늘 사고의 진단 순서가 어디에도 남아 있지 않다 |

`INDEXER_BATCH_BLOCKS` 자체는 이미 존재하는 환경변수다 —
[`be/.env.example`](../../../be/.env.example) 에 `# INDEXER_BATCH_BLOCKS=500` 으로 주석
처리되어 있고, `be/src/indexer/indexer.service.ts` 가 `from = cursor + 1`,
`to = min(cursor + BATCH, safeHead)` 로 쓴다. **코드 변경이 필요 없다.**

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `docs/plan/infra/S15P21A503-578-archive-rpc.md` (이 문서)

### 3-2. `infra/PROD-SETUP.md` — **§1-3 만** 고친다

1. dotenv 예시 블록
   - `CHAIN_RPC_URL` 을 **자리 표시자**로 바꾼다. Alchemy 엔드포인트에는 키가 들어가므로
     저장소에 실제 URL 을 적지 않는다
   - `INDEXER_BATCH_BLOCKS=10` 을 추가한다
   - `INDEXER_START_BLOCK` 을 고정값 `47108374` 에서 **"배포 직전 블록"** 자리 표시자로 바꾼다
2. "각 값이 어디서 왔나" 표에서 `CHAIN_RPC_URL` · `CHAIN_CONFIRMATIONS` ·
   `INDEXER_START_BLOCK` 행을 갱신하고 `INDEXER_BATCH_BLOCKS` 행을 추가한다
3. 표 아래에 **"RPC 는 아카이브 노드여야 한다"** 소절을 §1-3 안에 새로 넣는다 —
   증상 · `eth_getLogs` 검증 · 배치 10 의 근거 · `INDEXER_START_BLOCK` 을 배포 블록으로
   두면 안 되는 이유 · FE 의 `VITE_CHAIN_RPC_URL` 은 건드리지 않는다는 것

> **§1-3 이외의 절은 건드리지 않는다.** §1-7(체인 값 주의사항)이 RPC 를 다루지만 이 티켓의
> 범위 밖이다. §1-3 이 §1-7 을 가리키는 기존 링크는 그대로 둔다.

### 3-3. `docs/result/infra/S15P21A503-534-prod-env-runbook.md` — 최소 정정

RPC 관련 서술만 고친다. 2-3 표의 `CHAIN_RPC_URL` · `INDEXER_START_BLOCK` 행,
2-7 표의 ①·④ 항목. **문서 구조와 나머지 서술은 그대로 둔다** — 534 는 그 시점의 결과
기록이므로 통째로 다시 쓰지 않고 "578 이 바꿨다" 는 사실만 얹는다.

### 3-4. `be/.env.example` — Amoy 절 보강

`CHAIN_RPC_URL` 주변에 위 ①②③ 의 핵심을 넣는다. 특히

- 비아카이브 노드의 **증상**(`consecutiveFailures` 누적 · `safeHead` null ·
  `-32701 History has been pruned`)
- **관리자 트랜잭션은 성공하므로 겉보기 정상**이라는 것
- 검증은 **`eth_getLogs`** 로 한다는 것 (`eth_getBlockByNumber` · `eth_chainId` 로는 못 잡는다)
- 공개 게이트웨이 rate limit 과 `INDEXER_BATCH_BLOCKS=10`

`INDEXER_START_BLOCK` 주석의 "배포 블록으로 올린다" 도 함께 정정한다.

### 3-5. `docs/result/infra/S15P21A503-578-archive-rpc.md` — 결과 문서 겸 런북

오늘 겪은 **사고 순서와 진단 방법**을 그대로 남긴다.
`/health` 의 `consecutiveFailures` → 로그 스택 → RPC 교체 → `mintRawTx` 재전송.

---

## 4. 검증

문서 전용 티켓이라 `pnpm lint` · `pnpm typecheck` 는 **실행 대상이 아니다.**
(사용자가 이 세션에서 `pnpm` 실행을 명시적으로 금지했다.)

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 저장소에 Alchemy 키·실제 URL 이 들어가지 않았다 | `git diff` 전체에 `alchemy` · `g.alchemy.com` · `/v2/` 를 대소문자 무시로 grep 해 0건 |
| 2 | 손대면 안 되는 파일을 건드리지 않았다 | `git status --short` 에 `infra/nginx/` · `infra/CI-CD.md` · `be/src/` · `fe/` 가 없다 |
| 3 | PROD-SETUP 은 §1-3 만 바뀌었다 | `git diff infra/PROD-SETUP.md` 의 hunk 헤더가 전부 §1-3 범위 |
| 4 | 534 정정이 최소 변경이다 | `git diff --stat` 에서 해당 파일 변경 줄 수가 한 자릿수~십수 줄 |
| 5 | 링크가 깨지지 않았다 | 새 문서의 상대 경로 대상 파일이 실제로 존재하는지 확인 |

---

## 5. 하지 않을 것

- **코드 변경 없음.** `be/src/**` 를 열지 않는다. `be/.env.example` 은 예시 파일이라 대상이다
- `infra/nginx/**` · `infra/CI-CD.md` 를 건드리지 않는다
- `infra/PROD-SETUP.md` 의 §1-3 이외 절, §2 · §4 를 건드리지 않는다
- FE 의 `VITE_CHAIN_RPC_URL` 을 바꾸지 않는다 — 지갑 네트워크 등록에만 쓰이고 `getLogs` 를
  하지 않는다. `VITE_` 값은 브라우저 번들에 박히므로 키가 든 URL 을 넣으면 **키가 공개된다**
- 커밋 · push · MR 생성을 하지 않는다
- Jira 를 건드리지 않는다 (연동도 없다)
- EC2 에 접속하지 않는다. `pnpm` 을 실행하지 않는다
- 오늘 확인되지 않은 것을 확인된 것처럼 쓰지 않는다 — 특히 다른 RPC 제공자의 무료 티어
  한도는 조사하지 않았으므로 적지 않는다

---

## 6. 열린 질문

1. **Jira 티켓의 제목·완료 기준·상위 에픽을 모른다.** `jira-local` MCP 가
   `CONNECTION_CLOSED` 로 붙지 않았다. 결과 문서 머리말에 그대로 비워 두고 "미확인" 으로
   표기했다 — 담당자가 채워 주거나 연동이 복구되면 갱신한다. 티켓 상태 변경도 사람이 해야 한다.
2. **`INDEXER_BATCH_BLOCKS=10` 은 Alchemy 무료 티어에 묶인 값이다.** 유료 티어로 올리거나
   제공자를 바꾸면 다시 올려야 한다. 그 조건을 문서에 적되, **언제 올릴지는 결정하지 않는다.**
3. **`CHAIN_RPC_URL` 을 `prod.env` 에 넣는 절차 자체**는 §1-5(비밀값 주입)에 있는데,
   지금 그 절은 이 값을 비밀로 다루지 않는다. 범위 제약상 §1-5 를 고치지 않고 §1-3 에
   "키가 든 값이다" 경고만 둔다. §1-5 정정이 필요하면 **별도 티켓**이 맞다고 본다.
