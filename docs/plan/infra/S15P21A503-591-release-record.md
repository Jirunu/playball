# [S15P21A503-591] 0.1.0 릴리즈 준비 기록 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-591](https://ssafy.atlassian.net/browse/S15P21A503-591) |
| **브랜치** | `docs/S15P21A503-591-release-record` (`origin/develop` `a398cde` 기준) |
| **담당** | 이현우 |
| **파트** | INFRA (`docs/plan/infra/` · `docs/result/infra/`) |
| **산출물** | 계획서 이 파일 · 결과 문서 [`docs/result/infra/S15P21A503-591-release-record.md`](../../result/infra/S15P21A503-591-release-record.md) |

> ⚠️ **이 티켓의 Jira 원문(제목·완료 기준·에픽·담당·포인트)을 읽지 않았다.** 작업 지시에
> "Jira 를 건드리지 마라" 가 있어 조회도 하지 않았다. 위 표의 담당은 같은 계보의 인프라
> 문서([`-534`](./S15P21A503-534-prod-env-runbook.md) · [`-535`](./S15P21A503-535-prod-nginx-runbook.md) ·
> [`-569`](./S15P21A503-569-host-nginx-to-repo.md))를 따른 것이고, 티켓 완료 기준과 대조하는
> 일은 사람이 한다. [`-535`](./S15P21A503-535-prod-nginx-runbook.md) 와 같은 구분이다.

**이 티켓이 만들려는 것** (작업 지시가 정한 것)

1. 2026-09-14 하루치 0.1.0 릴리즈 준비 기록이 결과 문서 한 장에 남는다
2. 배포 전에 걸러낸 결함 다섯, 충전 전송 실패의 진단·복구, 지갑 연결 실패, 결정과 대가,
   운영 규칙, 배포 직전 체크리스트가 그 안에 있다
3. 티켓별 결과 문서와 **중복 서술하지 않는다** — 링크로 잇고 관통하는 사실만 남긴다
4. 새 문서 두 개 외에 **어떤 파일도 바뀌지 않는다**

---

## 1. 왜 이 작업이 필요한가

0.1.0 배포 준비는 **한 티켓이 아니라 하루치 사건의 사슬**이었다. 저장소에는 그 조각들이
티켓 단위로 흩어져 있다.

| 조각 | 저장소에 있는 것 |
|---|---|
| FE 빌드 인자 누락 | [`docs/result/infra/S15P21A503-523-fe-build-args.md`](../../result/infra/S15P21A503-523-fe-build-args.md) |
| `crypto.randomUUID` 부재 | [`docs/result/frontend/S15P21A503-551-uuid-fallback.md`](../../result/frontend/S15P21A503-551-uuid-fallback.md) |
| 프록시 헤더 | [`docs/result/infra/S15P21A503-569-host-nginx-to-repo.md`](../../result/infra/S15P21A503-569-host-nginx-to-repo.md) |
| 레이트리밋 | [`docs/result/backend/S15P21A503-483-public-endpoint-rate-limit.md`](../../result/backend/S15P21A503-483-public-endpoint-rate-limit.md) |
| dev·prod 체인 키 공유 | [`docs/result/infra/S15P21A503-533-dev-chain-write-stop.md`](../../result/infra/S15P21A503-533-dev-chain-write-stop.md) |
| prod 최초 관리자 | [`docs/result/backend/S15P21A503-536-prod-admin-bootstrap.md`](../../result/backend/S15P21A503-536-prod-admin-bootstrap.md) |

**흩어진 조각이 답하지 못하는 것이 셋 있다.**

### 1-1. 저장소에 아예 없는 것이 있다

RPC 제공자 교체(공개 RPC → Tenderly → Alchemy Amoy)는 **티켓 번호가 [`-578`](https://ssafy.atlassian.net/browse/S15P21A503-578)
인데 저장소에 계획서도 결과 문서도 커밋도 없다.** 확인:

```
$ git log --oneline --all | grep -iE "S15P21A503-578"
(출력 없음)
$ ls docs/plan/*/ docs/result/*/ | grep S15P21A503-578
(출력 없음)
```

그 값이 사는 곳이 호스트의 `/etc/pred-block/prod.env` 라서 그렇다. 저장소가 볼 수 없는
설정이 배포 순간까지 틀린 줄 모르게 하는 것은
[`-569` 계획서 §1-1](./S15P21A503-569-host-nginx-to-repo.md) 이 이미 이름 붙인 계보다.
**여기 적지 않으면 어디에도 남지 않는다.**

### 1-2. 두 티켓을 **동시에** 봐야 보이는 것이 있다

[`-483`](https://ssafy.atlassian.net/browse/S15P21A503-483) 의 `trust proxy` 와
[`-569`](https://ssafy.atlassian.net/browse/S15P21A503-569) 의 프록시 헤더는 각각의 문서만
읽으면 각각 정상이다. **둘이 어긋난 순간에만 전원 429** 가 된다. 그 사실은 두 문서
어느 쪽의 주제도 아니다.

### 1-3. "겪었지만 고치지 않은 것"이 티켓을 갖지 못한다

자동 복구가 실환경에서 한 번도 동작하지 않았다는 사실, 지갑에 남은 잘못된 Amoy 항목,
dev·prod 논스 경합에 코드 가드가 없다는 것 — 전부 **코드 변경이 아니라 운영 규칙**이라
티켓 단위 결과 문서에 들어갈 자리가 없다.

---

## 2. 현재 상태

### 2-1. 있는 것

- `docs/plan/infra/` · `docs/result/infra/` 폴더와 29 개의 선행 문서 (형식 기준이 있다)
- 위 표의 티켓별 결과 문서 여섯
- 근거가 될 코드·설정. 아래 §4 에서 인용할 지점을 미리 확인했다

### 2-2. 없는 것

- `S15P21A503-591-*` 문서 (계획서·결과 문서 둘 다)
- [`-578`](https://ssafy.atlassian.net/browse/S15P21A503-578) 의 어떤 흔적도 (§1-1)
- 하루치를 관통해서 보는 문서

---

## 3. 무엇을 할 것인가 — 파일 단위

**새 파일 둘. 그 외 어떤 파일도 건드리지 않는다.**

| 파일 | 내용 |
|---|---|
| `docs/plan/infra/S15P21A503-591-release-record.md` | 이 파일 |
| `docs/result/infra/S15P21A503-591-release-record.md` | 본문 |

결과 문서의 절 구성 (`claude-work-rule` 의 **구조 → 코드** 순서를 따른다):

```
§0  개념 정리 — 이 문서에 계속 나오는 것 넷
      보안 컨텍스트 · 논스 · safeHead / 아카이브 · 빌드 시점 인라인
§1  구조 — 하루를 한 장으로
      시간순이 아니라 "무엇이 무엇을 막았나" 의 사슬로 그린다
§2  배포 전에 걸러낸 결함 다섯
      ①~⑤. 각 항목은 [증상 → 원인 → 근거(파일:줄) → 조치] 네 줄
      ③ 에는 조치가 둘이다 — 제공자 교체와 INDEXER_START_BLOCK 시작점 결정
§3  충전 전송 실패의 진단과 복구
      증상 · 진단 절차 · 🔴 논스 공석의 위험 · 복구 절차 · 자동 복구가 안 도는 사실
§4  지갑 연결 실패 — 코드로 막을 수 없는 것
§5  결정과 그 대가 (셋)
§6  운영 규칙 — 근거와 함께
§7  배포 직전 체크리스트
§8  남은 위험 / 확인하지 못한 것
```

**중복 회피 규칙** — ②·⑤ 처럼 전용 결과 문서가 있는 항목은 **그 문서가 답하지 않는
부분만** 쓰고 나머지는 링크한다. 예: ⑤ 는 `-483` 도 `-569` 도 아닌 "둘의 타이밍" 만 쓴다.

---

## 4. 근거 — 인용할 지점 (착수 전 확인 완료)

| 서술 | 근거 |
|---|---|
| ① `--build-arg` 로 넘긴다 | `infra/jenkins/run-local-cd.sh:13-28` |
| ① 체인 값 기본값 제거 · 누락 시 빌드 실패 | `fe/Dockerfile:45-50` · `:70-73` |
| ① 신설된 인자 파일 | `infra/compose/fe.build.args:46` · `:55` |
| ② 평문 http 에서 메서드가 없다 | `fe/src/app/uuid.ts:1-13` |
| ② 폴백 구현 | `fe/src/app/uuid.ts:24-45` |
| ② `useState` 초기화 함수 | `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:83` |
| ② 응모 투입도 같은 경로 | `fe/src/features/raffle-events/lib/entryRequestId.ts:37-39` · `:55` |
| ③ `consecutiveFailures` · `safeHead` · `lag` | `be/src/common/health/health.controller.ts:61-84` |
| ③ 모르면 `null` | `be/src/common/health/health.controller.ts:63-73` |
| ④ `-32005` 는 한도 초과 | `be/src/clients/chain/adapters/getlogs-range.ts:47-50` |
| ④ 429 를 `CHAIN_UNREACHABLE` 로 감싼다 | `be/src/clients/chain/adapters/ethers-error.ts:122-131` |
| ④ 쓰기는 재시도하지 않는다 | `be/src/clients/chain/adapters/rpc-connection.ts:60-76` |
| ④ `INDEXER_BATCH_BLOCKS` 기본 500 | `be/src/common/config/env.schema.ts:165` |
| ③ 대기 줄 없는 `EventCreated` 는 원래 건너뛴다 | `be/src/indexer/handlers/event-created.ts:58-68` |
| ③ `PROD-SETUP.md` 의 옛 값 (`-578` 이 정정, 머지 전) | `infra/PROD-SETUP.md:152` |
| ⑤ `trust proxy` 와 전원 429 | `be/src/bootstrap.ts:26-39` |
| ⑤ 프록시 헤더 넷 | `infra/nginx/pred-block-prod.conf:15-21` · `:42-45` |
| ⑤ 헤더 없이 세우면 | `infra/nginx/README.md:103-107` |
| 복구 · 같은 바이트 재전송 | `be/src/modules/point-transactions/charge-mint.worker.ts:190-236` |
| `already known` · `nonce too low` 성공 처리 | `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:111-132` |
| `CHARGE_REMINT_AFTER_MINUTES` 임계 | `be/src/modules/point-transactions/charge-mint.worker.ts:180-198` |
| `MINT_SEND_UNKNOWN` · `MINT_DELAY_MANUAL_REVIEW` | `be/src/modules/point-transactions/charge-fail-reason.ts:16-17` · `:64` · `:85` |
| 지갑 등록에 RPC 주소가 필요 | `fe/src/features/wallet/lib/networkGuard.ts:56-59` |
| dev·prod 가 같은 키 — setter 없음 | `contracts/contracts/PredictionMarket.sol:480-498` |
| 민팅 FIFO 폴백 | `be/src/indexer/handlers/transfer.ts:197-209` |
| `VITE_` 는 번들에 박힌다 | `infra/compose/fe.build.args:8-9` |
| `check-drift.sh` 의 세 상태 | `infra/nginx/check-drift.sh:12-17` |
| 배포 후 관리자 생성이 먼저 | `docs/result/backend/S15P21A503-536-prod-admin-bootstrap.md` |

> 인용은 **이 브랜치의 `a398cde` 기준**이다. 줄 번호는 파일이 바뀌면 어긋난다.

---

## 5. 검증

문서만 바뀌는 티켓이라 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다
(작업 지시에도 `pnpm` 실행 금지가 있다). 대신 아래를 확인한다.

| 단계 | 확인 방법 |
|---|---|
| 1. 새 파일 둘만 생겼다 | `git status --short` 가 `?? docs/plan/infra/...` · `?? docs/result/infra/...` 두 줄뿐 |
| 2. 다른 파일이 안 바뀌었다 | `git diff --stat` 이 빈 출력 |
| 3. 인용한 줄 번호가 맞다 | 표의 각 항목을 `sed -n '<n>p' <파일>` 로 대조 |
| 4. 링크가 깨지지 않았다 | 상대 경로 대상 파일이 실제로 있는지 `ls` 로 확인 |
| 5. 비밀값이 없다 | `grep -nE "alchemy|tenderly|https://[a-z-]+\.(g\.alchemy|gateway)" <새 파일 둘>` 가 API 키·실주소를 잡지 않는다 |
| 6. 서술이 코드와 어긋나지 않는다 | §4 의 각 근거를 실제로 열어 읽는다. **다른 티켓이 이미 정정한 것이면 그 결론과 근거를 본문에 쓰고**, 아직 아무도 정하지 않은 어긋남만 결과 문서 §8 로 넘긴다 |

---

## 6. 하지 않을 것

- **`infra/` 아래를 건드리지 않는다.** 읽기만 한다
- **기존 문서를 정정하지 않는다.** 그건 [S15P21A503-592](https://ssafy.atlassian.net/browse/S15P21A503-592) 의 몫이다.
  아직 아무도 정하지 않은 어긋남을 찾으면 **결과 문서 §8 에 적어서 넘긴다**.
  **다른 티켓이 이미 정정한 것은 §8 로 넘기지 않는다** — 그건 남은 위험이 아니라 확정된
  결론이므로, 해당 결함 본문에 결론과 근거로 적는다 (`INDEXER_START_BLOCK` 이 그 경우다)
- 코드·설정을 고치지 않는다. 이 티켓은 발견을 기록만 한다
- 실제 API 키·RPC URL·토큰을 쓰지 않는다. 제공자 이름까지만 쓴다
- 커밋·push·MR·Jira 상태 변경을 하지 않는다. EC2 에 접속하지 않는다. `pnpm` 을 돌리지 않는다
- 작업 지시에 없는 시각·수치를 만들지 않는다

---

## 7. 열린 질문

1. **[`-578`](https://ssafy.atlassian.net/browse/S15P21A503-578) 의 결과 문서를 따로 만들지
   않아도 되는가?** 이 문서 §2 의 ③·④ 가 그 내용을 담게 되는데, 티켓 하나가 결과 문서 없이
   닫히는 셈이다. 지금은 **여기에만 적는 것**으로 진행한다 — 작업 지시가 새 문서를 둘로
   한정했기 때문이다.
2. **`-591` 을 어느 릴리스·에픽에 붙일지**는 Jira 를 건드리지 않아 확인하지 못했다.
   문서 머리표에서 그 두 칸을 비워 둔다.
