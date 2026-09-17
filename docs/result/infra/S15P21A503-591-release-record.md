# [S15P21A503-591] 0.1.0 릴리즈 준비 기록 (2026-09-14) — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-591](https://ssafy.atlassian.net/browse/S15P21A503-591) |
| **브랜치** | `docs/S15P21A503-591-release-record` (`origin/develop` `a398cde` 기준) |
| **계획서** | [`docs/plan/infra/S15P21A503-591-release-record.md`](../../plan/infra/S15P21A503-591-release-record.md) |
| **한 줄 결과** | 0.1.0 을 내보내기 전 하루 동안 **배포를 막을 결함 다섯**을 잡았고, 그중 셋은 오류를 내지 않거나 엉뚱한 오류를 내서 조용했다. 충전 전송 실패를 **두 번** 진단·복구했고, 자동 복구는 그 두 번 모두 동작하지 않았다 |

> ⚠️ **이 문서는 사건 기록이지 런북이 아니다.** 각 항목의 절차와 근거는 티켓별 결과 문서에
> 있고 여기서는 링크한다. **여기에만 있는 것은 §1-1 · §2-③④ · §3 · §4 · §6 이다** —
> 티켓 문서가 없거나, 두 티켓을 동시에 봐야만 보이는 것들이다.
>
> ⚠️ **Jira 원문을 읽지 않았다** (작업 지시의 "Jira 를 건드리지 마라"). 릴리스·에픽 칸을 비웠다.
> 인용한 줄 번호는 **`a398cde` 기준**이라 파일이 바뀌면 어긋난다.

---

## §0. 개념 정리 — 이 문서에 계속 나오는 것 넷

이 넷을 모르면 아래 사건들이 왜 "조용히" 일어났는지 설명되지 않는다.

### 0-1. 빌드 시점 인라인 (`VITE_`)

FE 는 정적 번들을 nginx 가 서빙할 뿐이라 **컨테이너 환경변수를 읽지 않는다.** `VITE_` 로
시작하는 값은 Vite 가 `docker build` 하는 순간 번들 안에 **문자열로 박는다.**

> 값이 들어갈 수 있는 시점이 `docker build` 하나뿐이다. 런타임에는 고칠 방법이 없다.
> — [`infra/compose/fe.build.args:4-6`](../../../infra/compose/fe.build.args)

따라온 결과가 둘이다. ① 빌드 때 빠뜨린 값은 **재기동으로 못 고친다** (§2-①).
② 여기 적은 값은 **브라우저에서 누구나 볼 수 있다** (§5-3).

### 0-2. 보안 컨텍스트 (secure context)

브라우저는 `https` 와 `localhost` 만 *"보안 컨텍스트"* 로 친다. 일부 Web API 는 그 밖에서
**동작하지 않는 게 아니라 아예 존재하지 않는다.** 부르면 `TypeError` 다.

0.1.0 공개 주소는 `http://j15a503.p.ssafy.io:8000` — 평문이고 `localhost` 도 아니다
([`infra/PROD-SETUP.md:16-17`](../../../infra/PROD-SETUP.md)). 로컬 개발은
`http://localhost:5173` 이고 localhost 는 예외다. **개발에서는 절대 재현되지 않고 배포
화면에서만 터진다** (§2-②).

### 0-3. 논스(nonce)

계정마다 0 부터 1 씩 오르는 트랜잭션 순번이다. 체인은 **순서대로만** 받는다. 3 번이 비어
있으면 4·5 번은 서명이 멀쩡해도 영원히 대기한다. 그래서 논스는 **공석(空席)이 위험**하고,
같은 계정을 두 곳에서 쓰면 **경합**한다 (§3 · §5-1).

### 0-4. `safeHead` 와 아카이브

인덱서는 체인 머리가 아니라 **확정된 블록(`finalized`)까지만** 읽는다. 그 지점이 `safeHead`
다 ([`be/src/indexer/indexer.service.ts:96-100`](../../../be/src/indexer/indexer.service.ts)).
커서(`lastProcessedBlock`)가 거기까지 못 따라간 만큼이 `lag` 다.

공개 RPC 는 오래된 블록의 로그를 **지운다(pruning).** 커서가 지워진 구간에 있으면 인덱서는
영원히 전진하지 못한다 (§2-③).

---

## §1. 구조 — 하루를 한 장으로

시간순이 아니라 **무엇이 무엇을 막았나**로 본다. 다섯 결함은 서로 다른 층에서 같은 성질을
공유한다 — **오류를 내지 않거나, 엉뚱한 곳에서 오류를 낸다.**

```text
사용자 브라우저                    ② crypto.randomUUID 부재 → 렌더 중 TypeError → ErrorBoundary
   │                               §4 지갑에 남은 잘못된 Amoy 항목 → 연결 거부   (코드 밖)
   │  http (TLS 없음 — §5-2)
   ▼
호스트 Nginx :8000  ────────────── ⑤ X-Forwarded-For 없음 + trust proxy → 전원 429
   │
   ├─ FE  127.0.0.1:14000           ① 빌드 인자 누락 → 번들에 31337 · RPC 빈 값 (빌드는 성공)
   └─ BE  127.0.0.1:13000
          │
          ├─ 인덱서 (과거 블록)  ─┐  ③ pruning → -32701 / 403 → 커서 정지
          │                      ├── 같은 RPC 할당량
          └─ 관리자·릴레이어 전송 ┘  ④ rate limit → -32005 → CHAIN_UNREACHABLE
                 │
                 ▼
          Polygon Amoy (dev·prod 공용 컨트랙트 — §5-1)
```

**관통하는 사실 셋**

1. **다섯 중 셋(①③④)은 "성공했다고 말하면서" 실패했다.** ① 은 빌드가 통과했고, ③ 은
   관리자 트랜잭션이 성공했으며, ④ 는 429 가 `CHAIN_UNREACHABLE`(노드 장애)로 둔갑했다.
2. **③④는 같은 원인의 두 얼굴이다** — 인덱서(과거 대량 조회)와 전송(현재·소량)이 **같은
   RPC 할당량**을 놓고 경쟁한다. 과거를 못 읽으면 ③, 현재가 밀리면 ④.
3. **①②와 §4 는 배포 환경에만 존재한다.** 로컬에는 `--build-arg` 도, 평문 http 도, 남의
   지갑도 없다.

### 1-1. 저장소에 흔적이 없는 것

③④ 를 다룬 [`-578`](https://ssafy.atlassian.net/browse/S15P21A503-578) 은 **계획서도 결과
문서도 커밋도 없다.**

```text
$ git log --oneline --all | grep -iE "S15P21A503-578"    → 출력 없음
$ ls docs/plan/*/ docs/result/*/ | grep S15P21A503-578   → 출력 없음
```

RPC 주소가 사는 곳이 호스트의 `/etc/pred-block/prod.env` 라서 그렇다.
[`-569` 계획서 §1-1](../../plan/infra/S15P21A503-569-host-nginx-to-repo.md) 이 이름 붙인
*"저장소가 볼 수 없는 설정은 배포 순간까지 틀린 줄 모른다"* 와 같은 계보다.
**③④ 의 서술은 이 문서에만 있다.**

---

## §2. 배포 전에 걸러낸 결함 다섯

### ① FE 배포 이미지에 체인 설정이 안 들어갔다 — [S15P21A503-523](https://ssafy.atlassian.net/browse/S15P21A503-523)

| | |
|---|---|
| **증상** | 없다. 빌드도 배포도 **성공**으로 끝났다 |
| **실제 상태** | 배포 번들에 `VITE_CHAIN_ID=31337`(로컬 hardhat), `VITE_CHAIN_RPC_URL` 은 빈 값 |
| **원인** | `run-local-cd.sh` 가 `docker build` 에 `--build-arg` 를 하나도 넘기지 않아 `fe/Dockerfile` 의 **ARG 기본값**이 그대로 구워졌다 |
| **왜 조용했나** | §0-1. `VITE_` 는 빌드 시점에 박히고, 기본값이 있으면 누락이 **정상 빌드와 구분되지 않는다** |

**조치 둘.** 값을 넘기는 경로를 만들고, 그 경로가 끊기면 **빌드가 죽게** 했다.

```bash
# infra/jenkins/run-local-cd.sh:19-28
build_args=()
if [[ "$PART" == fe ]]; then
  args_file=infra/compose/fe.build.args
  test -f "$args_file"
  while IFS= read -r arg; do
    build_args+=(--build-arg "$arg")
  done < <(grep -E '^VITE_[A-Za-z0-9_]+=' "$args_file")
  # 파일은 있는데 읽힌 것이 없으면 형식이 깨진 것이다. 조용히 기본값으로 빌드하지 않는다.
  [[ ${#build_args[@]} -gt 0 ]]
fi
```

```dockerfile
# fe/Dockerfile:49-50 — 이 둘만 기본값을 두지 않는다
ARG VITE_CHAIN_ID
ARG VITE_CHAIN_RPC_URL

# fe/Dockerfile:70-71 — 빠뜨리면 빌드가 여기서 죽는다
RUN : "${VITE_CHAIN_ID:?missing --build-arg VITE_CHAIN_ID: ...}" \
    && : "${VITE_CHAIN_RPC_URL:?missing --build-arg VITE_CHAIN_RPC_URL: ...}" \
```

기본값 제거가 **필수**인 이유는 [`-523` 결과 §2-3](S15P21A503-523-fe-build-args.md) 에 있다 —
값이 `undefined` 로 인라인되면 미니파이어가 `networks.ts` 의 `throw` 를 무조건 실행으로
증명해 **앱 트리 전체를 지우고 화면이 백지가 된다.** 그래서 "누락 시 빌드 실패"가 대안이
아니라 유일한 방어다.

배포 값은 [`infra/compose/fe.build.args:46`](../../../infra/compose/fe.build.args)
(`VITE_CHAIN_ID=80002`) 과 같은 파일 `:55` 에 있다.

> 상세: [`docs/result/infra/S15P21A503-523-fe-build-args.md`](S15P21A503-523-fe-build-args.md)

---

### ② 평문 http 에서 `crypto.randomUUID` 가 없다 — [S15P21A503-551](https://ssafy.atlassian.net/browse/S15P21A503-551)

| | |
|---|---|
| **증상** | 충전 확인 화면이 **렌더 중** `TypeError` 로 죽어 `ErrorBoundary` 까지 떨어졌다. 응모 투입도 같은 예외 |
| **원인** | §0-2. `crypto.randomUUID` 는 보안 컨텍스트 전용이라 평문 `http` 에서는 `crypto` 에 **존재하지 않는다** |
| **왜 화면 전체가 죽었나** | 호출 지점이 `useState` 초기화 함수 안이었다 — 이벤트 핸들러가 아니라 **렌더 경로**다 |

```tsx
// fe/src/features/point-charge/components/ChargeConfirmPage.tsx:83
const [paymentId] = useState(() => randomUuid())
```

이벤트 핸들러였다면 버튼 하나가 안 먹었을 것이다. 렌더 중이라 **화면이 통째로** 나갔다.
응모 투입도 같은 이유로 렌더 경로에서 키를 만든다
([`entryRequestId.ts:16-18`](../../../fe/src/features/raffle-events/lib/entryRequestId.ts)).

**조치.** `crypto.getRandomValues` 로 v4 를 직접 조립하는 폴백을 한 자리에 둔다.
**보안 컨텍스트 제한이 없는 API** 이고, `uuid` 의존성을 새로 넣지 않는다.

```ts
// fe/src/app/uuid.ts:24-27
export function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
```

> 🔴 **이것이 §5-2(평문 http 로 나간다)의 전제다.** 폴백이 없으면 http 결정이 기능을 깬다.
>
> 상세: [`docs/result/frontend/S15P21A503-551-uuid-fallback.md`](../frontend/S15P21A503-551-uuid-fallback.md)

---

### ③ 공개 RPC 가 과거 로그를 지웠다 (pruning) — [S15P21A503-578](https://ssafy.atlassian.net/browse/S15P21A503-578)

> 이 항목과 ④ 는 **저장소에 티켓 문서가 없다** (§1-1). 여기가 유일한 기록이다.

| | |
|---|---|
| **증상** | publicnode 가 `-32701 History has been pruned` 와 `403` 을 반복 |
| **관측값** | health 의 `consecutiveFailures` **482**, `safeHead` **null** |
| **원인** | 컨트랙트 배포 블록이 체인 머리보다 **약 45 만 블록** 뒤였고, 공개 RPC 가 그 구간의 로그를 이미 지웠다 |

`safeHead` 가 `null` 이라는 것은 *"성공한 틱이 한 번도 없다"* 는 뜻이다. 그러면 `lag` 도
같이 `null` 이 된다 — **이건 의도된 설계다.**

```ts
// be/src/common/health/health.controller.ts:63-73
// 🔴 **모르면 null 이다.** 둘 중 하나라도 없으면 격차를 계산할 수 없고, 그때 0 을 쓰면
// *"모른다"* 와 *"따라잡았다"* 가 같은 값이 되어 정지를 건강으로 읽는다.
```

#### 🔴 함정 둘 — 여기서 판단을 두 번 틀릴 수 있다

**(가) 관리자 트랜잭션은 성공한다.** 전송은 **현재 블록** 작업이라 pruning 과 무관하게
통과한다. 막히는 것은 **과거를 요구하는 인덱서뿐**이다.
→ *"관리자 기능이 되니까 체인은 괜찮다"* 는 결론이 틀린다.

**(나) 후보 노드 검증은 반드시 `eth_getLogs` 로 한다.** `eth_getBlockByNumber` 로 확인하면
**publicnode · drpc · zan 이 전부 통과**한다. 블록 헤더는 남아 있고 **로그만 지워졌기**
때문이다. 그 방법으로 고르면 아카이브가 아닌 노드를 아카이브로 잘못 판정한다.

**조치 1.** 과거 로그를 주는 제공자로 교체했다 — 그리고 ④ 로 이어진다.

#### 조치 2 — `INDEXER_START_BLOCK` 을 **배포 직전 블록**으로 정했다

제공자를 바꿔도 시작점이 배포 블록(`47108374`)이면 따라잡지 못한다. ④ 가 배치를 `10` 으로
내렸기 때문이다.

```text
45 만 블록 ÷ 배치 10 = 45,000 틱  ≈ 37 시간
```

**사실상 안 돈다.** 그래서 `-578` 이 시작점을 **배포 직전 블록**으로 정했다.

**잃는 것이 없다는 근거가 핵심이다.** 건너뛴 구간의 `EventCreated` 로그는 원장에 반영되지
않는데, **prod DB 가 비어 있어 그 로그에 대응하는 대기 줄이 애초에 없다.** 인덱서는 대기 줄이
없는 `EventCreated` 를 **원래부터 건너뛴다.**

```ts
// be/src/indexer/handlers/event-created.ts:58-68
const pending = await tx.pendingEventMetadata.findUnique({
  where: { metadataHash: args.metadataHash },
});
if (pending === null) {
  // 관리자 API 가 메타를 넣기 전에 로그가 먼저 도착한 경우도 여기로 온다.
  logger.warn(`대기 줄이 없어 건너뜀 — ...`);
  return;
}
```

→ 배포 블록부터 읽든 직전 블록부터 읽든 **원장에 남는 결과가 같다.** 앞의 37 시간만 사라진다.

> 🔴 **`infra/PROD-SETUP.md` 의 값은 `-578` 이 이미 정정했다** (이 브랜치에는 아직 머지 전).
> 표의 `INDEXER_START_BLOCK` 행이 *"🔴 **배포 직전 블록.** 47108374(배포 블록)로 두지
> 않는다"* 로 바뀌었고, dotenv 예시도 자리 표시자가 됐다. **이 티켓이 정정할 것은 없다** —
> 이 문서는 그 결론과 근거를 기록만 한다.

---

### ④ 공개 게이트웨이의 처리량이 모자랐다 — [S15P21A503-578](https://ssafy.atlassian.net/browse/S15P21A503-578)

| | |
|---|---|
| **증상** | Tenderly 로 옮겨 아카이브는 풀렸으나 `-32005 rate limit exceeded` 로 **전송이 밀렸다** |
| **피해** | 충전 **2 건** · 이벤트 생성 **1 건** 이 `CHAIN_UNREACHABLE` 로 실패 |
| **원인** | 인덱서(과거 대량 조회)와 전송(소량·즉시)이 **같은 할당량**을 두고 경쟁하는 구조 |

**왜 429 가 `CHAIN_UNREACHABLE` 로 보이나** — ethers 가 HTTP 429 를 `SERVER_ERROR` 로 감싸고,
이 저장소의 분류기가 그것을 네트워크 장애로 옮긴다.

```ts
// be/src/clients/chain/adapters/ethers-error.ts:121-130
case 'NETWORK_ERROR':
case 'SERVER_ERROR':
case 'TIMEOUT':
...
  return { failure: 'CHAIN_UNREACHABLE', detail };
```

→ **로그의 `CHAIN_UNREACHABLE` 은 "노드가 죽었다"가 아니라 "한도에 걸렸다"일 수 있다.**
`-32005` 가 한도 초과 계열이라는 것은
[`getlogs-range.ts:47-50`](../../../be/src/clients/chain/adapters/getlogs-range.ts) 에도 적혀 있다.

그리고 **쓰기는 재시도하지 않는다.** 이것도 의도다.

```ts
// be/src/clients/chain/adapters/rpc-connection.ts:67-70
// 🔴 `maxAttempts: 1` 인 이유는 더 분명하다. ethers 의 재시도는 스로틀(429) 응답에 걸리는데,
// 노드가 `eth_sendRawTransaction` 을 **받고 나서** 429 를 주면 같은 서명본을 다시 보낸다.
// ... **재전송은 원장을 보고 판단하는 복구 루틴의 일**이지 HTTP 계층이 몰래 할 일이 아니다.
```

**최종 구성** — Alchemy Amoy + `INDEXER_BATCH_BLOCKS=10`.
`10` 은 무료 티어의 `getLogs` 10 블록 제한에 맞춘 값이다. 코드 기본값은 `500` 이므로
([`env.schema.ts:165`](../../../be/src/common/config/env.schema.ts)) **환경 파일에서 반드시
내려야 한다** — 두지 않으면 기본값으로 돈다.

---

### ⑤ `trust proxy` 와 헤더 없는 nginx — [-483](https://ssafy.atlassian.net/browse/S15P21A503-483) × [-569](https://ssafy.atlassian.net/browse/S15P21A503-569)

**이 항목은 두 티켓 어느 쪽의 주제도 아니다.** 각각만 보면 둘 다 정상이고, **어긋난
순간에만** 장애가 된다.

[`-483`](https://ssafy.atlassian.net/browse/S15P21A503-483) 이 IP 기준 로그인 상한과 함께
`trust proxy` 를 넣었다.

```ts
// be/src/bootstrap.ts:26-39
// 🔴 **레이트리밋이 전 사용자를 한 바구니에 넣지 않게 하는 한 줄이다** (S15P21A503-483).
// ... 이 설정이 없으면 Express 는 `req.ip` 를 **연결 상대**로 보므로 모든 요청의 IP 가
// 프록시 주소 하나로 같아진다 — 한 사람이 상한을 채우면 **전원이 429** 다.
// ⚠️ Nginx 쪽에 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` 가
// 있어야 짝이 맞는다.
app.set('trust proxy', 1);
```

**한쪽만 있으면 막으려던 것보다 나쁜 장애가 된다.** 모든 요청의 IP 가 프록시 주소
(`127.0.0.1`) 하나로 수렴해 **전원이 429** 를 맞는다
([`infra/nginx/README.md:103-107`](../../../infra/nginx/README.md)).

**타이밍이 구했다.** [`-569`](https://ssafy.atlassian.net/browse/S15P21A503-569) 가 프록시
헤더 넷을 **저장소 정본에 넣고 호스트에 반영**해 둔 덕분에, `-483` 이 머지되는 시점에 이미
막혀 있었다.

```nginx
# infra/nginx/pred-block-prod.conf:42-45
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

헤더 넷이 [`-535`](https://ssafy.atlassian.net/browse/S15P21A503-535) 런북에 **없던 것을
더한 것**이라는 사실과 그 근거는
[`pred-block-prod.conf:15-21`](../../../infra/nginx/pred-block-prod.conf) 주석에 있다.
그 결함을 잡아낸 것은 `-569` 가 만든 `check-drift.sh` 였다
([`-569` 결과 §3-2](S15P21A503-569-host-nginx-to-repo.md)).

> 🔴 **이 짝은 자동으로 지켜지지 않는다.** nginx 설정의 호스트 적용은 사람이 한다 (§7).

---

## §3. 충전 전송 실패의 진단과 복구 — 실제로 두 번 했다

> ④ 가 만든 실패를 사람이 치운 절차다. 이 순서는 **여기에만 있다.**

### 3-1. 증상

원장 줄이 이렇게 남는다.

| 칸 | 값 |
|---|---|
| `status` | `PAID` |
| `txHash` | **있다** |
| `blockNumber` | **비어 있다** |
| `failReason` | `MINT_SEND_UNKNOWN: CHAIN_UNREACHABLE` |

`MINT_SEND_UNKNOWN` 은 *"갔는지 모른다"* 지 *"실패했다"* 가 아니다. 그래서 사람이 아니라
자동 재시도의 대상으로 분류돼 있다
([`charge-fail-reason.ts:16`](../../../be/src/modules/point-transactions/charge-fail-reason.ts)).
§3-5 가 그 분류의 문제를 말한다.

### 3-2. 진단 — 논스 셋을 비교한다

원장의 `mintNonce` 와 관리자 계정의 실제 논스 둘을 나란히 본다.

```text
mintNonce                                원장이 서명할 때 쓴 번호
getTransactionCount(admin, 'latest')     채굴까지 끝난 개수
getTransactionCount(admin, 'pending')    멤풀에 떠 있는 것까지 포함한 개수
```

**셋이 같으면 서명만 되고 전파되지 않은 것이다.**
(`pending` 이 `mintNonce` 보다 크면 그 트랜잭션은 멤풀에 있으니 기다리면 된다.)

### 3-3. 🔴 위험 — 공석이 된 논스를 다른 작업이 가져간다

셋이 같다는 것은 그 논스가 **비어 있다**는 뜻이다. 그대로 두면 **다음 관리자 작업이 그 번호를
가져가고, 그 순간 이 민팅은 영구히 죽는다.** 서명본은 남아 있지만 논스가 이미 소비돼 체인이
영원히 거절한다.

**실제로 일어났다** — 이벤트 생성이 같은 논스를 집어 경쟁 상태가 됐다.

> 저장소도 이 성질을 안다. `nonce too low` 가 *"다른 트랜잭션이 그 논스를 차지한"* 경우에도
> 나온다는 경고가
> [`rpc-admin-tx.adapter.ts:118`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts)
> 에 있다. **그래서 진단 즉시 밀어야 한다.**

### 3-4. 복구 — 저장된 `mintRawTx` 를 그대로 다시 보낸다

🔴 **새로 서명하지 않는다.** 같은 바이트는 **같은 트랜잭션 해시**라 체인이 두 번 채굴할 수
없다 — **이중 지급이 구조적으로 불가능하다.** 새로 서명하면 다른 해시가 되고, 앞의 것이
뒤늦게 채굴되면 **두 번 지급된다.**

이것은 임시방편이 아니라 워커가 하는 것과 **같은 동작**이다.

```ts
// be/src/modules/point-transactions/charge-mint.worker.ts:224
await this.adminTx.broadcast(row.mintRawTx);
```

**`already known` · `nonce too low` 는 성공으로 본다.**

| 응답 | 뜻 |
|---|---|
| `already known` · `already exists` | 같은 트랜잭션이 이미 멤풀에 있다 |
| `nonce too low` (`NONCE_EXPIRED`) | 그 논스는 이미 채굴됐다 |

둘 다 *"목표 상태에 이미 도달했다"* 이므로 오류가 아니다
([`rpc-admin-tx.adapter.ts:111-132`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts)).

### 3-5. 🔴 자동 복구는 실환경에서 한 번도 동작한 적이 없다

코드에는 자동 재전송이 있다. `CHARGE_REMINT_AFTER_MINUTES`(=30) 만큼 지나도 `PAID` 면
같은 바이트를 다시 보낸다
([`charge-mint.worker.ts:190-198`](../../../be/src/modules/point-transactions/charge-mint.worker.ts)).

**두 번 다 30 분 창이 열리기 전에 사람이 먼저 밀었다.** 그래서 이 경로는 **실환경에서 한 번도
검증되지 않았다.**

> 30 분 임계가 §3-3 의 위험과 정면으로 부딪힌다. 그 사이에 다른 관리자 작업이 논스를 집으면
> 자동 복구가 도착하기 전에 이미 늦는다. **시연 중에 같은 일이 나면 30 분을 기다리는
> 선택지는 없다** — 사람이 §3-2 → §3-4 를 한다.

---

## §4. 지갑 연결 실패 — 코드로 막을 수 없는 것

| | |
|---|---|
| **증상** | MetaMask 가 거부: `Provided chainId 80002 must match the active chainId 31337` |
| **확인한 것** | 사이트 번들은 **정상**이었다. 번들에서 `8545` · `127.0.0.1` 이 **0 건** |
| **원인** | **지갑에 남아 있던 잘못된 Amoy 항목.** 그 항목의 RPC 가 로컬 hardhat 을 가리키고 있었다 |

지갑은 등록된 항목의 RPC 에 실제로 물어본 체인 ID 와 선언된 `chainId` 를 대조한다. 로컬
hardhat 을 가리키는 항목은 `31337` 을 답하므로 `80002` 선언과 어긋나 거부된다.

**앱이 등록 경로를 갖고 있는 것은 맞다.**

```ts
// fe/src/features/wallet/lib/networkGuard.ts:55-59
async function addTargetChain(provider: Eip1193Provider): Promise<void> {
  // RPC 주소가 없으면 등록할 방법이 없다.
  if (targetChain.rpcUrl === null) {
    throw new WalletError(WALLET_ERROR_CODES.NETWORK_NOT_ADDED)
  }
```

그러나 **이미 등록된 항목을 앱이 고칠 수는 없다.** `wallet_addEthereumChain` 은 없는 것을
더할 뿐이고, 잘못된 항목의 RPC 를 바꾸는 것은 사용자만 할 수 있다.

> 🔴 **결론: 코드로 막을 수 없다. 시연 전 지갑 점검이 유일한 방법이다** (§7).
>
> ① 을 겪은 직후라 *"또 번들이 잘못 구워졌나"* 를 먼저 의심하게 된다. 순서는 그대로 두되 —
> **번들을 먼저 확인하고, 깨끗하면 지갑을 본다.**

---

## §5. 결정과 그 대가

세 결정 모두 **대가를 알고** 내린 것이다. 대가를 적어 두지 않으면 나중에 결정이 실수처럼 보인다.

### 5-1. dev·prod 가 같은 Amoy 컨트랙트를 공유한다

**왜** — `PredictionMarket` 이 생성자에서 `admin` · `relayer` 를 고정하고 **setter 가 없다.**

```solidity
// contracts/contracts/PredictionMarket.sol:480-498
address private immutable _admin;
address private immutable _relayer;
constructor(address token_, address admin_, address relayer_) { ... }
```

`immutable` 이고 바꾸는 함수가 없다 (`admin()` · `relayer()` 는 조회 전용).
두 환경이 같은 컨트랙트를 보려면 **같은 키를 쓸 수밖에 없다.**

**대가** — 논스 경합(§0-3). 두 백엔드가 같은 계정으로 서명하면 한쪽이 조용히 밀린다.
그리고 **코드에 가드가 없다.**

> 상세: [`docs/result/infra/S15P21A503-533-dev-chain-write-stop.md`](S15P21A503-533-dev-chain-write-stop.md)
> (§2-7 *"코드에 막는 장치가 없다"*)

### 5-2. 0.1.0 은 평문 http 로 나간다

**왜** — 80 · 443 이 외부에서 차단돼 Let's Encrypt 의 **HTTP-01 검증이 불가능**하다.
공개 주소가 `http://j15a503.p.ssafy.io:8000` 인 이유다.

**대가** — 보안 컨텍스트 전용 API 가 전부 없다 (§0-2). **§2-② 의 폴백이 그 대가를 갚아
기능을 보장한다.** 폴백이 없었다면 이 결정은 성립하지 않는다.

### 5-3. FE 의 `VITE_CHAIN_RPC_URL` 은 키 없는 공개 RPC 를 유지한다

**④ 에서 백엔드를 Alchemy 로 옮겼는데 FE 는 옮기지 않았다. 빠뜨린 것이 아니다.**

| | |
|---|---|
| **쓰임** | 지갑에 Amoy 를 **등록할 때만** 쓴다 (§4 의 `rpcUrls`). 앱의 체인 읽기·쓰기는 백엔드가 한다 |
| **대가가 뒤집힌다** | `VITE_` 값은 브라우저 번들에 박혀 **누구나 본다** (§0-1). 키가 든 URL 을 넣으면 **키가 공개된다** |

```text
# infra/compose/fe.build.args:8-9
# 🔴 비밀값을 넣지 않는다. 여기 적은 값은 브라우저 번들에 그대로 박혀 누구나 볼 수 있다.
#    API 키가 들어간 RPC URL(Alchemy·Infura)을 넣지 않는다.
```

**대가** — 이 값이 가리키는 공개 RPC 는 ③ 에서 pruning 이 확인된 계열의 노드다. 지갑 등록에만
쓰이므로 아카이브가 필요 없지만, **그 노드가 죽으면 등록 경로가 막힌다.**

---

## §6. 운영 규칙

> 셋 다 **코드가 막아 주지 않는다.** 그래서 규칙이다.

### 6-1. 시연용 지갑을 dev 에 등록하지 않는다

**근거** — 민팅 연결에 **금액 FIFO 폴백**이 있다. dev 에서 만든 민팅이 **prod 원장의 같은
금액 충전 줄**에 붙을 수 있다.

```text
// be/src/indexer/handlers/transfer.ts:197-198
⚠️ **FIFO 폴백을 지우지 않는다.** 해시 기록이 실패한 줄과 이 경로가 생기기 전에 만들어진
줄에는 `txHash` 가 없다.
```

폴백은 **의도적으로** `txHash`·`chainId` 로 좁히지 않는다. 좁히면 해시가 어긋난 민팅이
영원히 연결되지 않아 `hardBalance` 불변식이 깨지기 때문이다
([`transfer.ts:200-209`](../../../be/src/indexer/handlers/transfer.ts)).
**지우면 안 되는 폴백이 시연에서는 위험으로 작동한다.**

### 6-2. 시연 중 dev 에서 충전·경기등록·베팅을 하지 않는다

**근거** — §5-1 의 논스 경합. 세 동작 모두 관리자·릴레이어 키로 서명한다.
dev 백엔드의 체인 쓰기를 내리는 절차는
[`-533` 결과](S15P21A503-533-dev-chain-write-stop.md) 에 있다.

### 6-3. 감시 지점 셋

| 보는 곳 | 무엇 | 뜻 |
|---|---|---|
| `GET /api/v1/health` | `indexer.consecutiveFailures` · `indexer.lag` | ③ 이 재발했다. **`lag` 가 `null` 이면 "따라잡았다"가 아니라 "모른다"** (§0-4) |
| 백엔드 로그 | `MINT_DELAY_MANUAL_REVIEW` | 자동 재시도 상한을 넘겼다 — **사람이 봐야 한다** ([`charge-fail-reason.ts:17`](../../../be/src/modules/point-transactions/charge-fail-reason.ts)) |
| 원장 | `PAID` 로 오래 남은 충전 줄 | §3-1 의 증상. `blockNumber` 가 비었는지 본다 |

---

## §7. 배포 직전 체크리스트

| | 항목 | 왜 |
|---|---|---|
| ☐ | **`INDEXER_START_BLOCK` 을 배포 직전 블록으로 갱신** | ③. 배포 블록(`47108374`)으로 두면 pruning 구간에 걸리고, 배치 10 으로는 37 시간이 걸려 사실상 안 돈다. **잃는 것이 없는 이유는 §2-③ 조치 2** |
| ☐ | **[`-551`](https://ssafy.atlassian.net/browse/S15P21A503-551) 이 `master` 에 포함됐는지** | ②. 빠지면 배포 화면의 충전·응모가 통째로 죽는다. §5-2 의 전제다 |
| ☐ | **`bash infra/nginx/check-drift.sh` 가 `OK`** | ⑤. `DRIFT`(다름)와 `NOT APPLIED`(아직 적용 안 됨)는 다른 뜻이다 ([`check-drift.sh:12-17`](../../../infra/nginx/check-drift.sh)). 호스트 파일 권한 때문에 못 읽으면 `sudo` 로 다시 돈다 |
| ☐ | **관리자·릴레이어 지갑의 POL 잔액** | 가스가 없으면 `INSUFFICIENT_GAS_FUNDS` 로 전송이 전부 멈춘다 ([`ethers-error.ts:115-116`](../../../be/src/clients/chain/adapters/ethers-error.ts)) |
| ☐ | **시연 지갑의 Amoy 항목 점검** | §4. 코드로 막을 수 없는 유일한 항목. RPC 가 로컬을 가리키면 지운 뒤 다시 등록한다 |
| ☐ | **배포 후 관리자 계정 생성이 먼저** ([-536](https://ssafy.atlassian.net/browse/S15P21A503-536)) | 관리자가 없으면 자동 이벤트 생성 워커가 **회차를 통째로 버린다** ([`-536` 결과 §2-3](../backend/S15P21A503-536-prod-admin-bootstrap.md)) |

---

## §8. 남은 위험 / 확인하지 못한 것

### 8-1. 실환경에서 한 번도 돌지 않은 경로

- **자동 재민팅** (`CHARGE_REMINT_AFTER_MINUTES=30`) — §3-5. 두 번 다 사람이 먼저 밀었다
- **`MINT_DELAY_MANUAL_REVIEW` 상한 도달** — 감시 지점으로만 적어 두었고 실제로 본 적이 없다
- **prod 최초 배포 그 자체** — [-538](https://ssafy.atlassian.net/browse/S15P21A503-538) 이 아직 남아 있다

### 8-2. 이 문서가 확인하지 못한 것

| | |
|---|---|
| **[-578](https://ssafy.atlassian.net/browse/S15P21A503-578) 의 Jira 원문** | Jira 를 건드리지 않아 제목·완료 기준을 모른다. ③④ 의 티켓 귀속은 작업 지시의 표현을 옮긴 것이다 |
| **호스트의 실제 `/etc/pred-block/prod.env`** | EC2 에 접속하지 않았다. `INDEXER_BATCH_BLOCKS=10` 이 실제로 들어갔는지는 사람이 확인한다 |
| **린트·타입체크** | 문서만 바뀌는 티켓이라 실행 대상이 아니고, 작업 지시에도 `pnpm` 실행 금지가 있었다 |
| **`-578` 의 결과 문서 부재** | 티켓 하나가 결과 문서 없이 닫히게 된다. 이 문서 §2-③④ 로 갈음해도 되는지는 사람이 판단한다 |

### 8-3. 구조적으로 남는 것

| 위험 | 왜 남았나 |
|---|---|
| dev·prod 논스 경합 | §5-1. 컨트랙트에 setter 가 없어 **코드로는 못 고친다.** 운영 규칙(§6-2)이 유일한 방어 |
| 민팅 FIFO 오연결 | §6-1. 폴백을 지우면 다른 불변식이 깨진다. **지울 수 없는 위험** |
| 평문 http | §5-2. 포트 차단이 풀리기 전까지 해소 불가 |
| 지갑의 잘못된 체인 항목 | §4. 앱이 손댈 수 없는 영역 |
| 인덱서와 전송의 할당량 공유 | §1 의 사실 2. 제공자를 나누지 않는 한 남는다 |
