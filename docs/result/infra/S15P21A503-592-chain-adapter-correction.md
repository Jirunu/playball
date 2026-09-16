# [S15P21A503-592] `CHAIN_ADAPTER` 운영 규칙 확인과 문서 보강 — 결과 (후속)

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-592](https://ssafy.atlassian.net/browse/S15P21A503-592) |
| **브랜치** | `docs/S15P21A503-592-chain-adapter-correction` (`develop` `4faa6daa` 기준) |
| **선행 결과** | [`S15P21A503-592-infra-doc-corrections.md`](./S15P21A503-592-infra-doc-corrections.md) |
| **담당** | 이현우 |
| **레이블** | `INFRA` |

**한 줄 결과**: 완료 기준 1 을 채우려고 확인했더니 **문서가 옳고 설정이 어긋나 있었다.**
문서를 고치는 대신 **설정을 되돌리고**, 같은 일이 조용히 반복되지 않도록 **확인 방법을
문서에 넣었다.**

---

## §0. 이 문서는 후속이다

`-592` 는 한 번 머지됐으나 **완료 기준 1 을 못 채운 채** 닫혔다.

> `CI-CD.md` §11 이 실제 운영(둘 다 `rpc`)과 일치하고 논스 경합 위험과 운영 규칙이 남아 있다

당시 보류한 이유는 **저장소에 근거가 없어서**였다 — `/etc/pred-block/*.env` 는 EC2 에만 있다.
담당자가 확인해 주면서 다시 열었다.

---

## §1. 🔴 확인해 보니 문서가 옳았다

### 1-1. 담당자 확인 — 둘 다 `rpc` 였다

완료 기준 1 은 *"둘 다 `rpc` 라는 현실에 문서를 맞춘다"* 는 전제로 쓰여 있었다. 그런데
`CI-CD.md` §11-1 을 읽어 보니 **그 상태가 정상이 아니라 금지된 상태**였다.

> 🔴 **그래서 두 환경의 백엔드를 동시에 `CHAIN_ADAPTER=rpc`로 두지 않는다.**

### 1-2. 근거를 컨트랙트에서 확인했다

```solidity
// contracts/contracts/PredictionMarket.sol:480,483,491
address private immutable _admin;
address private immutable _relayer;
constructor(address token_, address admin_, address relayer_) { … }
```

`immutable` 이고 **바꾸는 setter 가 없다**(`admin()`·`relayer()` 는 `view` 뿐). dev·prod 가
같은 배포(`0x86B2…`)를 쓰는 한 **같은 개인키를 담을 수밖에 없다.**

### 1-3. 실제로 양쪽이 살아 있었다

헬스 엔드포인트로 확인했다.

```
prod  lastProcessedBlock 47708416  safeHead 47708416  lag 0
dev   lastProcessedBlock 47708417  safeHead 47708417  lag 0
```

**2초 간격으로 같은 체인을 읽고 있었다.**

### 1-4. 위험이 아직 안 터졌던 이유

**인덱서는 읽기라 논스를 쓰지 않는다.** 위험은 쓰기 경로(관리자 민팅·이벤트 생성·정산·취소,
릴레이어 배치)다.

그러나 **쓰기는 사람이 없어도 일어난다.**

```
charge-mint.scheduler.ts:64         setInterval
charge-recovery.scheduler.ts:65     setInterval
withdrawal-recovery.scheduler.ts:61 setInterval
```

셋 다 **부팅 즉시 + 주기마다** 돈다. 다만 `PAID` 상태의 행을 찾아 처리하므로
(`charge-mint.worker.ts:199,265`), **미처리 행이 없으면 트랜잭션이 나가지 않는다.**

🔴 **그래서 *"사람이 동시에 작업하지 않는다"* 는 충분조건이 아니다.** 한쪽에서 테스트한 뒤
미처리 행이 남으면, 사람이 떠난 뒤에도 스케줄러가 계속 재브로드캐스트한다.

---

## §2. 무엇을 했나

### 2-1. 문서를 고치지 않고 설정을 되돌렸다

완료 기준 1 이 요구한 *"문서를 현실에 맞춘다"* 를 **하지 않았다.** 현실 쪽이 틀렸기 때문이다.

담당자가 dev 를 `mock` 으로 되돌렸고, 되돌린 뒤 확인했다.

```
dev    safeHead null · lag null · lastTickAt null   ← 틱을 완주하지 않는다 = mock
       lastProcessedBlock 은 남아 있다 (커서 행은 그대로 — §11-2 가 적은 대로)
prod   safeHead 숫자 · lag 0 · lastTickAt 있음        ← rpc, 정상
```

**이로써 `§11-2` 의 표가 다시 사실이 됐다.** 고칠 것이 없어졌다.

### 2-2. `§11-2` 에 두 가지를 더했다

**① 표가 스냅샷이라는 경고**

어긋난 적이 실제로 있었다는 사실과 날짜를 적었다. *"믿지 말고 §11-7 로 확인한다."*

**② 유저 테스트를 prod 에서 한다는 결정**

dev 를 `rpc` 로 올릴 **유인을 없애는 것**이 목적이다.

| 선택지 | 문제 |
|---|---|
| dev(`mock`)에서 테스트 | 충전이 민팅되지 않아 *"화면만 도는"* 검증이 된다 |
| dev(`rpc`)에서 테스트 | 🔴 그 기간 내내 prod 관리자 작업을 멈춰야 한다 |
| **prod 에서 테스트** | ✅ 채택. 대가는 실데이터에 테스트 흔적이 남는 것 |

### 2-3. 🔴 `§11-7` 을 새로 썼다 — SSH 없이 드리프트를 잡는다

이번 사건의 교훈은 *"문서가 상태를 단언하면 조용히 낡는다"* 였다. 그래서 **확인 방법**을
넣었다.

```bash
curl -sS https://j15a503.p.ssafy.io/api/v1/health        # prod
curl -sS http://j15a503.p.ssafy.io:8001/api/v1/health    # dev
```

| `indexer.safeHead` | `CHAIN_ADAPTER` |
|---|---|
| **숫자** (+ `lastTickAt` 있음) | `rpc` |
| **`null`** (+ `lag`·`lastTickAt` 도 `null`) | `mock` |

**둘 다 숫자이면 `§11-1` 의 금지 상태다.**

⚠️ `lastProcessedBlock` 은 `mock` 에서도 남는다. **그 값만 보고 "돌고 있다" 고 판단하면
안 된다** — 이번에 헷갈릴 뻔한 자리라 문서에 명시했다.

> 이 확인이 가능해진 것은 `-552` 로 prod 에 TLS 가 서면서 **공개 주소로 헬스를 읽을 수 있게
> 된** 덕분이다. SSH 도 `docker exec` 도 필요 없다.

---

## §3. 검증 결과

| # | 확인 | 결과 |
|---|---|---|
| 1 | dev 가 `mock` 으로 내려갔다 | ✅ `safeHead: null` (헬스) |
| 2 | prod 는 `rpc` 로 정상 | ✅ `safeHead` 숫자 · `consecutiveFailures` 0 |
| 3 | `§11-2` 표가 사실과 일치 | ✅ 1·2 로 확정 |
| 4 | `§11-7` 의 판정표가 실제 값과 맞다 | ✅ 위 두 응답으로 확인 |
| 5 | 설정 파일(`.conf`·`.sh`) 무변경 | ✅ `check-drift.sh` 영향 없음 |

**린트·타입체크는 대상이 아니다** — `infra/CI-CD.md` 한 파일, 문서만 바뀐다.

🔴 **EC2 에서 직접 확인하지 않았다.** `printenv CHAIN_ADAPTER` 로 값을 본 것이 아니라
**헬스 응답으로 역추론**했다. `§11-7` 이 그 역추론을 정당화하는 근거를 담고 있지만,
`mock`/`rpc` 를 직접 읽은 것은 아니다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 dev 에 미처리 행이 남아 있는지 확인하지 않았다

`§1-4` 의 위험이 **이미 실현됐는지** 모른다. 둘 다 `rpc` 였던 기간에 dev 에서 충전·베팅이
있었다면 논스 충돌이 **조용히** 일어났을 수 있다.

```bash
# dev DB 에서
select status, count(*) from point_transactions group by status;
select count(*) from point_transactions where fail_reason like 'MINT_DELAY_MANUAL_REVIEW%';
```

**두 번째가 0 이 아니면 이미 충돌한 것**이고, 그건 문서가 아니라 **사고 처리**다.

### 4-2. `mock` 전환이 dev 의 미처리 행을 가짜로 처리했을 수 있다

`mock` 어댑터는 메모리에서 "성공" 을 돌려준다. 전환 시점에 `PAID` 로 남아 있던 행이 있었다면
**체인에 없는 트랜잭션을 확정된 것으로** 들고 있게 된다. dev 데이터라 실피해는 없지만,
나중에 `rpc` 로 되돌릴 때 혼란의 원인이 된다.

### 4-3. 규칙을 강제하는 장치는 여전히 없다

`§11-1` 이 적은 그대로다 — *"이 키를 다른 인스턴스가 이미 쓰고 있는가" 는 프로세스 밖의
사실이라 `env.schema.ts` 가 검사할 수 없다.*

`§11-7` 은 **확인을 쉽게 만들 뿐 자동으로 막지 못한다.** 근본 해결은 **dev 전용 컨트랙트를
따로 배포**해 키를 분리하는 것이고(제약 자체가 사라진다), 그건 별도 티켓거리다.

### 4-4. `-610` 과의 관계

dev 가 `mock` 이 되면서 **Alchemy 사용량이 절반으로 줄었다.** 그렇다고
[`-610`](https://ssafy.atlassian.net/browse/S15P21A503-610)(prod 전용 계정 분리)이 불필요해진
것은 아니다 — dev 를 다시 `rpc` 로 올릴 수 있고, 그때 같은 문제가 돌아온다.
