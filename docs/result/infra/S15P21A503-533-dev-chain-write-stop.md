# [S15P21A503-533] dev 백엔드의 Amoy 체인 쓰기 중지 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-533](https://ssafy.atlassian.net/browse/S15P21A503-533) |
| **브랜치** | `docs/S15P21A503-533-dev-chain-write-stop` (`develop` `fdbb481` 기준) |
| **계획서** | [`S15P21A503-533-dev-chain-write-stop.md`](../../plan/infra/S15P21A503-533-dev-chain-write-stop.md) |
| **담당** | 이현우 · 보고자 임지영 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과**: dev 와 prod 가 같은 Amoy 키를 쓴다는 제약과 그래서 dev 를 `mock` 으로
내려야 하는 이유를 `infra/CI-CD.md` §11 에 적고, EC2 에서 그대로 따라 할 수 있는 적용·확인·
되돌리기 런북을 같은 절에 붙였다. **완료 기준 3 개 중 1 개(문서)를 채웠고, 나머지 2 개는
EC2 에서 사람이 실행해야 채워진다 — 이 세션에는 접속 수단이 없다.**

---

## §0. 개념 정리 — 이 문서에 계속 나오는 것 셋

### 논스(nonce)

**계정마다 하나씩 있는 트랜잭션 순번**이다. 체인은 한 계정의 트랜잭션을 0, 1, 2… 순서대로만
받아들이고, 이미 지나간 번호를 다시 내면 `nonce too low` 로 거절한다. 번호를 건너뛰면 그
빈칸이 채워질 때까지 뒤의 것들이 대기열에 갇힌다.

### `CHAIN_ADAPTER`

백엔드가 체인을 **실제로 쓸지 흉내만 낼지** 고르는 환경변수다. 값은 둘뿐이다.

| 값 | 뜻 |
|---|---|
| `rpc` | 진짜 노드에 붙는다. 트랜잭션이 Amoy 로 나간다 |
| `mock` | 메모리 안의 가짜 체인을 쓴다. 밖으로 아무것도 나가지 않는다 |

`be/src/common/config/env.schema.ts:26` 에서 `z.enum(['mock', 'rpc'])` 로 선언돼 있다.
**기본값이 없다** — 값이 없으면 서버가 부팅에 실패한다. 이 사실이 런북에서 중요해진다.

### 어댑터(adapter)

체인을 부르는 코드는 포트(인터페이스)만 알고, 그 자리에 무엇을 꽂을지는 모듈이 `CHAIN_ADAPTER`
를 보고 정한다. 그래서 **코드를 하나도 고치지 않고 환경변수 한 줄로 체인 연결을 끊을 수
있다.** 이 티켓이 성립하는 이유다.

---

## §1. 구조 — 무엇이 어디에 생겼나

```text
docs/plan/infra/S15P21A503-533-dev-chain-write-stop.md     (신규)
docs/result/infra/S15P21A503-533-dev-chain-write-stop.md   (신규 · 이 문서)
infra/CI-CD.md                                             (+222줄, 삭제 0줄)
  └─ ## 11. dev/prod 체인 키 공유 제약과 dev 쓰기 중지      ← 새 절 하나만 추가
       ├─ 11-1. 제약 — CHAIN_ADAPTER=rpc 는 한 환경만
       ├─ 11-2. 현재 운영 규칙 (prod=rpc / dev=mock, 잃는 것)
       ├─ 11-3. 적용 ① /etc/pred-block/dev.env 수정
       ├─ 11-4. 적용 ② dev 백엔드만 재생성
       ├─ 11-5. 적용 ③ 적용됐는지 확인 (로그 · 컨테이너 env · 헬스)
       └─ 11-6. 되돌리기
```

**`be/` 아래는 한 줄도 바뀌지 않았다.** 조사만 했다.
`infra/CI-CD.md` 도 기존 §1~§10 과 문서 끝의 `# AI CI 테스트 데이터` 절은 그대로 두고,
§10 과 그 H1 사이에 §11 을 끼워 넣기만 했다 (`git diff --stat`: `222 insertions(+)`, 삭제 0).

---

## §2. 왜 이 절이 필요한가 — 코드에서 확인한 사실 사슬

여기 있는 것은 전부 저장소 코드에서 직접 읽은 것이다. 줄 번호는 `develop` `fdbb481` 기준이다.

### 2-1. 두 환경이 같은 키를 쓸 수밖에 없다

`contracts/deployments/80002.json` 의 `PredictionMarket` ABI 에 `admin` 과 `relayer` 는
`stateMutability: "view"` 인 조회 함수로만 있고, **생성자 인자로 받은 뒤 이를 바꾸는 setter
가 없다.** 그래서 이 배포(`0x86B21106779D0A24317bb338A0e8fbfd0e3c8438`)를 공유하는 한 두
환경은 같은 `CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` 를 쓰게 된다.

### 2-2. 같은 계정 → 같은 논스

| 파일·줄 | 내용 |
|---|---|
| `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:264` | `const noncePromise = this.signer.getNonce('pending');` |
| 같은 파일 `265` | `this.signer.increment();` — 순번을 예약한 뒤 기다린다 |
| 같은 파일 `179-191` | 두 컨트랙트에 **같은 signer** 를 넘긴다. 관리자 지갑 하나가 민팅과 `createEvent`·`settle`·`cancel` 을 모두 보낸다 |

`NonceManager` 는 **프로세스 안의 로컬 카운터**다 —
`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts:213` 이 그렇게 적고 있다
(*"`NonceManager.sendTransaction` 은 로컬 카운터를 먼저 올린 뒤 가스를 추정한다"*).
로컬이라는 것은 **다른 프로세스가 무엇을 썼는지 모른다**는 뜻이다.

### 2-3. 밀린 쪽이 조용히 사라진다

| 파일·줄 | 내용 |
|---|---|
| `rpc-admin-tx.adapter.ts:122-134` | `isAlreadyBroadcast` — `NONCE_EXPIRED` 코드와 `already known` · `already exists` · `nonce too low` 문자열을 모두 `true` 로 본다 |
| `rpc-admin-tx.adapter.ts:309-316` | `broadcast` — `isAlreadyBroadcast(error)` 면 그냥 `return`. 예외를 던지지 않는다 |
| `rpc-admin-tx.adapter.ts:118-120` | 주석이 이 위험을 이미 적어 두었다: *"`nonce too low` 는 다른 트랜잭션이 그 논스를 차지한 경우에도 나온다. 그때 이 민팅은 채굴되지 않지만…"* |

**이 흡수는 버그가 아니다.** 같은 서명 바이트를 다시 보내는 것이 결과 불명 전송의 정해진
처방이고, 재브로드캐스트가 오류를 내면 성사된 민팅을 실패로 뒤집는다
(`be/src/clients/chain/admin-tx.port.ts:159-173`). **"같은 계정을 한 프로세스만 쓴다"를
전제로 안전한 설계**이고, 이 티켓은 그 전제를 지키는 일이다.

### 2-4. 결말은 사람 호출이다

| 파일·줄 | 내용 |
|---|---|
| `be/src/modules/point-transactions/charge-mint.worker.ts:190-213` | `PAID` + `mintRawTx` 가 있고 오래된 줄을 골라 같은 바이트를 재브로드캐스트한다 |
| `be/src/modules/point-transactions/charge-recovery.service.ts:232-247` | 영수증이 없는 채로 상한(`mintAttempts >= maxAttempts`)에 닿으면 `MINT_DELAY_MANUAL_REVIEW:` 를 붙이고 `logger.error` 를 남긴다 |
| `be/src/modules/point-transactions/charge-fail-reason.ts:77-85` | 그 접두사의 뜻: *"자동 재시도를 멈추고 사람을 부르는 지점이지 잔액 판단이 아니다."* **Soft 를 회수하지 않는다** |

### 2-5. 민팅만 막히는 게 아니다

`be/src/clients/chain/admin-tx.port.ts:147-151`:

> ⚠️ **논스를 소비한다.** 서명한 트랜잭션을 브로드캐스트하지 않으면 그 논스가 비어 후속
> 관리자 트랜잭션(`createEvent`·`settle`·`cancel` 포함)이 체인에서 막힌다.

### 2-6. 릴레이어는 시끄럽게 깨진다 — 배경 설명에 없던 차이

관리자 쪽과 달리 릴레이어 어댑터는 `nonce too low` 를 흡수하지 않는다.

```text
NONCE_EXPIRED → classifyEthersError (ethers-error.ts:132-134) → 'NONCE_CONFLICT'
              → rpc-relayer-tx.adapter.ts:230-239 의 send() 가 throw + signer.reset()
```

그래서 **릴레이어 충돌(`placeBetBatch`·`claimFor`·`withdrawFor`)은 오류로 드러나고, 관리자
민팅 충돌은 드러나지 않는다.** 조용한 쪽이 더 위험하다는 점을 §11-1 에 적었다.

### 2-7. 코드에 막는 장치가 없다

`env.schema.ts` 의 `refine` 들은 `rpc` 일 때 필수값 존재와 `admin ≠ relayer` 까지는
검사하지만(`345-377`), **"이 키를 다른 인스턴스가 이미 쓰고 있는가"는 프로세스 밖의
사실이라 검사할 수 없다.** 배경 설명의 *"문서가 유일한 안전장치"* 는 코드와 일치한다.

---

## §3. 런북이 그렇게 쓰인 이유

### 3-1. 왜 줄을 지우지 않고 값만 바꾸나

`CHAIN_ADAPTER` 에 기본값이 없다(`env.schema.ts:26`). 주석 처리하거나 지우면 **부팅이
실패한다.** 런북이 `sed` 로 값만 치환하고, 줄이 아예 없을 때만 `tee -a` 로 추가하는 이유다.

### 3-2. 왜 rpc 전용 값들을 남겨 두나

필수 검증이 전부 `CHAIN_ADAPTER !== 'rpc' || …` 형태다(`env.schema.ts:345-377`). `mock`
에서는 `CHAIN_RPC_URL` · 주소 · 개인키가 남아 있어도 아무 검사에 걸리지 않는다. 남겨 두면
되돌리기가 `sed` 한 줄로 끝난다.

### 3-3. 왜 권한을 다시 못박나

`sed -i` 는 임시 파일을 만들어 바꿔치기한다. 소유·권한을 보존하는지에 **의존하지 않기로**
했다. 편집 뒤 `infra/CI-CD.md` §2 와 **같은 명령**(`stat -c '%G' /var/run/docker.sock` →
`chown root:<그룹>` → `chmod 0640`)을 다시 실행하고 `stat` 으로 확인하게 했다.

### 3-4. 왜 `deploy-compose.sh config dev` 를 쓰지 않나

| 이유 | 근거 |
|---|---|
| project 전체를 재생성한다 | `infra/deploy/deploy-compose.sh:83` — `"${compose[@]}" up -d` (서비스 지정 없음) |
| 백엔드 하나만 바꾸면 되는 일에 frontend·PostgreSQL 까지 내린다 | 같은 파일 `103` — `apply_config postgres backend frontend` |
| `--force-recreate` 를 쓰지 않는다 | env 파일 **내용**만 바뀌었을 때 컨테이너가 반드시 재생성되는지 확인하지 못했다 |

그래서 런북은 직접 compose 명령을 쓰고 `--no-deps --force-recreate backend` 를 붙인다.

### 3-5. 왜 `BE_IMAGE` 뿐 아니라 `FE_IMAGE` · 포트 둘까지 export 하나

`infra/compose/compose.yml` 이 넷 다 `:?required` 로 선언한다.

| 줄 | 변수 |
|---|---|
| `18` | `${BE_IMAGE:?required}` |
| `24` | `${BE_HOST_PORT:?required}` |
| `36` | `${FE_IMAGE:?required}` |
| `38` | `${FE_HOST_PORT:?required}` |

Compose 는 **파일 전체를 보간한 뒤** 서비스를 고르므로, `backend` 하나만 올려도 frontend
쪽 변수가 없으면 명령 자체가 실패한다. 포트 값 `13001`/`14001` 은
`deploy-compose.sh:46-49` 와 `infra/compose/compose.dev.yml:3-6` 에서 가져왔다.

또 이미지는 **실행 중 컨테이너에서 읽어 그대로 다시 쓴다.** 이 작업은 이미지를 바꾸는
작업이 아니기 때문이고, `deploy-compose.sh:67-79` 의 `require_running_image` 가 같은 이유로
같은 일을 한다.

### 3-6. 확인 명령을 셋으로 나눈 이유

| # | 확인 | 근거 | 왜 이것인가 |
|---|---|---|---|
| ① | 기동 로그에 `관리자 전송 계정` · `릴레이어 전송 계정` 이 **없다** | `admin-tx.module.ts:62-64`, `relayer-tx.module.ts:53-55` | 두 로그가 **rpc 분기 안에만** 있다. mock 분기는 그 전에 `return` 한다. 어댑터 종류를 밖에서 보는 가장 직접적인 신호다 |
| ② | 컨테이너 env 의 `CHAIN_ADAPTER=mock` | `compose.yml:21` 의 `env_file` | 파일을 고쳤는데 컨테이너가 옛 값을 들고 있는 경우(재생성 누락)를 잡는다 |
| ③ | `/api/v1/health` 의 `indexer.safeHead`·`lastTickAt` 이 `null` | `mock-chain.adapter.ts:21,83` → `indexer.service.ts:144` → `health.controller.ts:60-77` | 설정이 아니라 **동작**으로 확인한다 |

③의 사슬은 이렇다. mock 체인의 높이는 `0n` 이고(`mock-chain.adapter.ts:21`),
`MockFinalityAdapter` 는 `finalized` 태그를 `UNSUPPORTED` 로 답한다
(`mock-finality.adapter.ts:50`). 그러면 인덱서가 폴백식
`safeHead = latest − CHAIN_CONFIRMATIONS` 를 쓰는데 `0 − 5` 는 음수라
`indexer.service.ts:144` 의 `if (safeHead <= 0n) return;` 에서 틱이 끝난다.
`recordSuccess` 는 그 아래(`154`, `189`)에 있으므로 한 번도 불리지 않고,
헬스 응답의 `safeHead`·`lastTickAt`·`lag` 이 `null` 로 남는다.

같은 사슬 덕분에 **`indexer_cursors` 도 건드려지지 않는다** — 커서 upsert 는
`indexer.service.ts:178` 로 더 아래에 있다. 그래서 rpc 로 되돌리면 멈춘 지점부터 이어서
읽는다. §11-2 와 §11-6 에 그렇게 적었다.

### 3-7. 비밀값을 출력하지 않게 만든 곳

`/etc/pred-block/dev.env` 와 컨테이너 env 목록에는 개인키 두 개와 JWT·챌린지 시크릿이 있다.
런북의 모든 조회 명령이 `grep '^CHAIN_ADAPTER='` 로 **한 줄만** 남긴다. `cat` 이나
`docker inspect` 원본 출력은 런북에 넣지 않았다. 백업 파일도 같은 비밀값을 담으므로
`cp -a` 로 권한을 보존하고, 되돌리기가 끝나면 지우라고 적었다.

---

## §4. 검증 결과

### 실행한 것

| 검증 | 결과 |
|---|---|
| 배경 설명 4 개 항목을 코드에서 대조 | **전부 일치.** 줄 번호를 §2 에 남겼다 |
| `infra/CI-CD.md` 변경이 순수 추가인지 | `git diff --stat` → `222 insertions(+)`, **삭제 0줄** |
| 새 절이 문서 구조를 깨지 않는지 | §10 뒤 · 문서 끝 `# AI CI 테스트 데이터`(H1) 앞에 `## 11.` 삽입. 번호 연속, 기존 H1 그대로 |
| 런북 Compose 명령의 변수·project 이름 | `compose.yml:18,24,36,38` · `compose.dev.yml:1-6` · `deploy-compose.sh:46-49,67-79,83,103` 에서 대조 |
| 런북 확인 명령의 근거 | 로그 문구 2 개와 헬스 필드 3 개를 코드에서 찾아 §3-6 에 적었다 |
| 계획서·결과 문서 상대 링크 | 대상 파일이 실제로 존재하는지 확인 |

### 실행하지 않은 것 — 그리고 그 이유

| 검증 | 왜 안 했나 |
|---|---|
| `pnpm lint` · `pnpm typecheck` | 변경 파일이 전부 `.md` 라 대상이 아니고, 사용자가 실행하지 말라고 지시했다 |
| EC2 에서 런북 실행 | **접속 수단이 없다.** 사용자가 접속을 금지했다 |
| 헬스 응답이 실제로 `null` 셋을 내는지 | 위와 같다. **코드를 읽어 낸 예상값이다** |
| `docker compose ... --force-recreate` 실제 동작 | 위와 같다 |
| `ethers` `NonceManager` 내부 구현 | 이 워크트리에 `node_modules` 가 없고 설치가 금지돼 있다. **로컬 카운터라는 사실은 저장소 자체 주석**(`rpc-relayer-tx.adapter.ts:213`)**에서만 확인했다** |

---

## §5. 배경 설명과 코드의 대조

사용자가 준 배경 다섯 항목을 코드에서 확인했다. **어긋난 것은 없었다.** 다만 셋을 덧붙인다.

| # | 배경 설명 | 확인 결과 |
|---|---|---|
| 1 | `getNonce('pending')` 로 논스를 집는다 | ✅ `rpc-admin-tx.adapter.ts:264` |
| 2 | `nonce too low` 를 성공으로 흡수한다 | ✅ 같은 파일 `122-134`, `309-316` |
| 3 | 밀린 민팅이 채굴되지 않는데 오류도 안 난다 | ✅ 같은 파일 `118-120` 주석이 그 상황을 이미 적고 있다 |
| 4 | `PAID` 로 남아 재브로드캐스트를 반복하다 `MINT_DELAY_MANUAL_REVIEW` | ✅ `charge-mint.worker.ts:190-213`, `charge-recovery.service.ts:232-247` |
| 5 | `signMint` 가 브로드캐스트 전에 논스를 소비해 `createEvent`·`settle`·`cancel` 까지 막는다 | ✅ `admin-tx.port.ts:147-151` |

**덧붙인 것 셋** (배경과 충돌하지 않는 보강이다)

1. **릴레이어는 조용히 실패하지 않는다.** `NONCE_EXPIRED` 가 `NONCE_CONFLICT` 로 올라와
   예외가 된다(`ethers-error.ts:132-134` → `rpc-relayer-tx.adapter.ts:230-239`). 조용한
   실패는 관리자 민팅 경로에 국한된다.
2. **`CHAIN_ADAPTER` 에는 기본값이 없다**(`env.schema.ts:26`). 줄을 지우면 부팅이 실패하므로
   런북이 값을 치환하는 방식으로 쓰였다.
3. **`mock` 은 쓰기만 끄는 것이 아니라 읽기도 끈다.** 인덱서가 한 틱도 완주하지 못한다
   (§3-6). dev 는 온체인 연동 화면을 잃는다 — 이 대가를 §11-2 에 명시했다.

---

## §6. 아직 안 끝난 것 · 남은 위험

### 완료 기준 대비

| # | 완료 기준 | 상태 |
|---|---|---|
| 1 | `/etc/pred-block/dev.env` 의 `CHAIN_ADAPTER` 가 `mock` 이고 dev 백엔드가 그 설정으로 떠 있다 | ⛔ **미완.** EC2 접속 수단이 없다. §11-3·11-4 를 사람이 실행해야 한다 |
| 2 | dev 의 릴레이어·관리자 트랜잭션이 Amoy 로 나가지 않는다 | ⛔ **미완.** 1 의 결과다. 확인 방법은 §11-5 에 있다 |
| 3 | 두 환경이 같은 키를 동시에 쓰면 안 되는 이유가 `infra/CI-CD.md` 에 적혀 있다 | ✅ **완료.** §11-1 |

### 남은 위험

1. 🔴 **문서가 유일한 안전장치다.** 누군가 dev.env 를 `rpc` 로 되돌려도 코드는 막지 않고,
   경보도 울리지 않는다. 코드 가드(기동 시 키 선점 검사 등)는 이 티켓의 범위 밖이고
   별도 설계 판단이 필요하다.
2. **적용 시점에 dev 백엔드가 잠깐 내려간다.** `--force-recreate` 재생성 동안이다.
   prod 에는 영향이 없다.
3. **런북을 EC2 에서 한 번도 돌려 보지 않았다.** 명령은 저장소의 Compose 파일·배포
   스크립트와 대조해 맞췄지만, 실제 환경의 Docker/Compose 버전 차이는 확인하지 못했다.
   특히 `docker compose ... up -d --no-deps --force-recreate backend` 와
   `grep -c` 의 출력 형태를 첫 실행에서 눈으로 확인해야 한다.
4. **되돌릴 때 prod 를 먼저 확인해야 한다.** 둘 다 `rpc` 가 되는 순간이 §11-1 이 막는
   상태다. §11-6 에 전제 조건으로 적었지만, 이것도 사람이 지키는 규칙이다.
5. **되돌린 뒤 인덱서가 따라잡는 시간이 필요하다.** 멈춰 있던 동안 Amoy 에 쌓인 블록만큼
   `indexer.lag` 이 벌어진다. `INDEXER_BATCH_BLOCKS`(기본 500)와 폴링 주기에 비례한다.
6. **커밋하지 않았다.** 사용자 지시에 따라 커밋·push·MR 을 만들지 않았다.
   Jira 상태는 `진행 중` 이다 — 완료 기준 1·2 가 남아 있어 `완료` 로 옮기지 않았다.
