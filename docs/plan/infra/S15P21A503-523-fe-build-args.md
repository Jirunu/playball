# [S15P21A503-523] FE 배포 이미지에 체인 빌드 인자 주입 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-523](https://ssafy.atlassian.net/browse/S15P21A503-523) |
| **브랜치** | `fix/S15P21A503-523-fe-build-args` (`develop` `5ab82d1` 기준) |
| **담당** | 이현우 · 보고자 임지영 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위 · SP** | High · 3 |
| **레이블** | `INFRA` |

**완료 기준** (티켓 원문)

1. 배포 이미지 번들에서 `"80002"` 가 확인된다
2. `--build-arg` 없이 빌드하면 빌드가 실패한다
3. 체인이 등록되지 않은 지갑으로도 지갑 연결이 진행된다

---

## 1. 왜 이 작업이 필요한가

`run-local-cd.sh` 가 `docker build` 에 `--build-arg` 를 **하나도** 넘기지 않는다.

```bash
# infra/jenkins/run-local-cd.sh:13
docker build -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"
```

그래서 배포 이미지는 `fe/Dockerfile` 의 ARG **기본값**으로 빌드된다.

| ARG | 기본값 | 뜻 |
|---|---|---|
| `VITE_CHAIN_ID` | `31337` | **로컬 hardhat 체인 ID** |
| `VITE_CHAIN_RPC_URL` | (빈 값) | 네트워크 등록 불가 |

### 1-1. 런타임으로는 고칠 수 없다

`VITE_` 값은 **Vite 가 빌드 시점에 번들 문자열로 인라인**한다. 컨테이너 환경변수를 아무리
바꿔도 이미 구워진 번들은 변하지 않는다. 고치려면 **다시 빌드하는 수밖에 없다.**

### 1-2. 두 값이 각각 무엇을 망가뜨리나

**`VITE_CHAIN_ID=31337`** — 배포된 화면이 사용자 지갑에게 *"체인 31337 로 전환하라"* 고
요구한다. 31337 은 각자 노트북에서 도는 hardhat 이라 **공개망에 존재하지 않는다.**

**`VITE_CHAIN_RPC_URL=`(빈 값)** — 지갑에 대상 체인이 없으면 전환 요청이 `4902` 로 떨어지고
등록 경로를 타는데, RPC 주소가 없으면 등록조차 못 한다.

```ts
// fe/src/features/wallet/lib/networkGuard.ts:55
async function addTargetChain(provider: Eip1193Provider): Promise<void> {
  // RPC 주소가 없으면 등록할 방법이 없다.
  if (targetChain.rpcUrl === null) {
    throw new WalletError(WALLET_ERROR_CODES.NETWORK_NOT_ADDED)
  }
```

`fe/.env.example:33` 이 이것을 이미 경고해 두었다 — *"**내 지갑에서 되는 것으로는 확인이
안 된다** — 팀원·심사위원 지갑에는 없을 수 있다."*

**결과: 배포 화면에서 서명이 필요한 모든 구간(베팅·수령·인출)이 동작하지 않는다.**

### 1-3. 지금 이것이 걸림돌이 된 경위

`-531` 이 로컬 hardhat 으로 온체인 전 구간(등록 → 충전 → 베팅 → 정산 → 수령 → 마일리지 →
응모 → 인출)을 한 번 관통했다. *"그럼 서버에서도 확인할 수 있나"* 를 따져 보니 **이 티켓이
첫 번째 관문**이었다. 로컬 체인은 EC2 에서 닿을 수도 없다.

---

## 2. 현재 상태

### 2-1. 값이 흐르는 경로 — FE 만 끊겨 있다

```text
BE   /etc/pred-block/<env>.env ──env_file──▶ 컨테이너 환경변수 ──▶ 런타임에 읽음     ✅
FE   /etc/pred-block/<env>.env ──────?──────▶ (통로 없음)          빌드 시점 필요    ❌
```

FE 는 정적 번들을 nginx 가 서빙할 뿐이라 **컨테이너 환경변수를 읽지 않는다.** 값이 들어갈
수 있는 유일한 시점이 `docker build` 다.

### 2-2. 규약은 이미 있다

`infra/CI-CD.md:61` 이 배포 env 파일 원칙에 이렇게 적어 두었다.

> 브라우저에 공개할 수 있는 FE 값만 `VITE_` 접두사를 사용한다.

**규약은 있는데 그 값을 빌드로 옮기는 코드가 없다.** 이 티켓이 그 한 칸을 잇는다.

### 2-3. Amoy 쪽 재료는 이미 갖춰져 있다

| 재료 | 상태 |
|---|---|
| 컨트랙트 배포 | ✅ `contracts/deployments/80002.json` (`-366`) |
| FE 의 체인 인식 | ✅ `networks.ts:31` 이 `80002: Polygon Amoy` 를 알고 있다 |
| 공개 RPC 주소 | ✅ `fe/.env.example:45` 에 적혀 있다 |

🔴 **공식 공개 RPC(`rpc-amoy.polygon.technology`)를 쓰지 않는다.** `.env.example:46` 이
*"이 개발망에서 DNS 해석이 안 된다. 브라우저도 같은 OS 리졸버를 쓰므로 함께 실패한다"* 고
못박았다. `https://polygon-amoy-bor-rpc.publicnode.com` 을 쓴다.

### 2-4. `-508` 이 남긴 지뢰가 같은 자리에 있다

어댑터 선택자 8 개와 `resolveTargetChain()` 은 **모르는 값이면 예외를 던진다.**

```ts
// fe/src/features/wallet/model/networks.ts:52
if (meta === undefined) {
  throw new Error(`VITE_CHAIN_ID 가 올바르지 않습니다: ${String(raw)} ...`)
}
```

빌드 인자가 없으면 Vite 가 `undefined` 를 인라인하고, 미니파이어가 *"이 throw 는 무조건
실행된다"* 고 증명해 **앱 트리 전체를 지워 버린다.** 번들은 만들어지고 배포도 성공하는데
화면만 백지다 — `-508` 이 정확히 이 사고였다.

**그래서 완료 기준 2 번(`--build-arg` 없이 빌드하면 실패)이 중요하다.** 조용히 백지를
만드는 대신 **빌드에서 죽어야** 한다.

---

## 3. 무엇을 할 것인가

### 3-1. `infra/compose/fe.build.args` — 새 파일 (커밋 대상)

배포가 쓸 `VITE_*` 값을 한곳에 모은다. **비밀값이 아니다** — 어차피 브라우저 번들에
그대로 들어가는 값이라 커밋해서 리뷰 대상으로 만드는 편이 낫다.

```dotenv
# FE 배포 이미지 빌드 인자. run-local-cd.sh 가 --build-arg 로 넘긴다.
#
# 🔴 비밀값을 넣지 않는다. VITE_ 값은 브라우저 번들에 그대로 인라인되어 누구나 볼 수 있다.
#    API 키가 들어간 RPC URL(Alchemy·Infura)을 넣지 않는다.
#
# 키 목록은 fe/Dockerfile 의 ARG 선언과 fe/.env.example 에 맞춘다.

# 호스트 nginx 가 /api/v1/ 을 백엔드로 넘긴다. 상대 경로를 쓰므로 비워 둔다.
VITE_API_BASE_URL=

VITE_BETTING_EVENTS_ADAPTER=http
VITE_AUTH_ADAPTER=http
VITE_POINT_CHARGE_ADAPTER=http
VITE_BETS_ADAPTER=http
VITE_POINT_WITHDRAWAL_ADAPTER=http
VITE_CLAIMS_ADAPTER=http
VITE_MILEAGE_ADAPTER=http
VITE_RAFFLE_EVENTS_ADAPTER=http
VITE_GAME_INFO_ADAPTER=mock

# Polygon Amoy (ADR-0003). 컨트랙트는 contracts/deployments/80002.json 에 있다.
VITE_CHAIN_ID=80002
# 🔴 지갑에 Amoy 가 없는 사용자는 이 값이 없으면 연결 자체가 막힌다.
#    공식 rpc-amoy.polygon.technology 는 이 개발망에서 DNS 가 해석되지 않는다.
VITE_CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
```

**왜 `infra/compose/` 인가**: `has-changes.sh:22` 의 FE 변경 감지 패턴에 `infra/compose/` 가
들어 있다. 이 파일을 고치면 **FE CI 와 dev CD 가 자동으로 돈다** — 빌드 인자를 바꾸면
다시 빌드되어야 하므로 정확히 원하는 동작이다.

> ⚠️ 반대로 `run-local-cd.sh` 는 **어느 파트의 감지 패턴에도 없다.** 그 파일만 고치면 CD 가
> 자동으로 돌지 않는다. 이번 MR 은 두 파일을 함께 바꾸므로 트리거된다.

### 3-2. `infra/jenkins/run-local-cd.sh` — 빌드 인자 전달

```bash
build_args=()
if [[ "$PART" == fe ]]; then
  args_file="infra/compose/fe.build.args"
  test -f "$args_file"
  while IFS= read -r line; do
    build_args+=(--build-arg "$line")
  done < <(grep -E '^VITE_[A-Za-z0-9_]+=' "$args_file")
  [[ ${#build_args[@]} -gt 0 ]]
fi

docker build "${build_args[@]}" -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"
```

**파일을 `source` 하지 않는다.** `source` 는 파일 안의 임의 셸 코드를 실행한다. `KEY=value`
줄을 정규식으로 골라 그대로 넘기면 그럴 일이 없다.

빈 값(`VITE_API_BASE_URL=`)도 그대로 `--build-arg VITE_API_BASE_URL=` 로 전달된다 —
**"명시적으로 빈 값"** 과 "안 넘김" 은 다르다. 후자는 §3-3 의 검사에 걸린다.

### 3-3. `fe/Dockerfile` — 체인 두 값의 기본값 제거 + 빌드 시점 검사

```dockerfile
# 🔴 이 둘은 기본값을 두지 않는다. 환경마다 달라야 하는 값이라 기본값이 있으면
#    빌드 인자를 빠뜨렸을 때 조용히 로컬 hardhat 설정으로 배포된다 (S15P21A503-523).
ARG VITE_CHAIN_ID
ARG VITE_CHAIN_RPC_URL
```

기본값만 지우면 `undefined` 가 인라인되어 §2-4 의 백지 사고가 난다. **빌드에서 죽게** 한다.

```dockerfile
RUN : "${VITE_CHAIN_ID:?--build-arg VITE_CHAIN_ID is required (31337 local / 80002 Amoy)}" \
 && : "${VITE_CHAIN_RPC_URL:?--build-arg VITE_CHAIN_RPC_URL is required}"
```

> `VITE_CHAIN_RPC_URL` 도 **빈 값을 거절**한다. 빈 값이 허용되면 Amoy 가 등록 안 된 지갑이
> 막히는데(완료 기준 3), 그것이 바로 지금 상태다. 로컬 빌드는 `http://127.0.0.1:8545` 를
> 넘기면 된다.

어댑터 8 개의 `http` 기본값은 **그대로 둔다.** 배포에 맞는 값이고 지우면 이 티켓의 범위가
FE 전체로 번진다.

### 3-4. `fe/Dockerfile` 주석 갱신

`:26` 의 *"Keep this list in sync with fe/.env.example"* 에 새 파일을 더한다. 동기화 대상이
셋(`Dockerfile` · `fe/.env.example` · `fe.build.args`)이 되었으므로 명시하지 않으면 다음
사람이 빠뜨린다.

### 3-5. `infra/CI-CD.md` 갱신

배포 env 파일 원칙(`:61`)에 *"단, `VITE_` 값은 이 파일이 아니라 `infra/compose/fe.build.args`
에 둔다"* 를 더한다. 지금 규약대로 `/etc/pred-block/dev.env` 에 `VITE_*` 를 넣어 두면
**아무 효과가 없다** — 읽는 코드가 없기 때문이다. 그대로 두면 다음 사람이 거기 넣고 왜
안 되는지 찾게 된다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 인자 없이 빌드 | `docker build -f fe/Dockerfile --target build .` → **실패**하고 `VITE_CHAIN_ID is required` 가 보인다 (**완료 기준 2**) |
| 2 | 인자 주고 빌드 | `run-local-cd.sh` 와 같은 인자로 빌드 → 성공 |
| 3 | 번들 확인 | 빌드 산출물에서 `80002` 문자열이 잡힌다 (**완료 기준 1**) |
| 4 | ~~31337 이 안 남았는지~~ | 🔴 **이 검사는 틀렸다.** `networks.ts` 의 `KNOWN_CHAINS` 가 31337·11155111·80002 을 **맵 리터럴로** 들고 있어 대상 체인과 무관하게 번들에 남는다. 대신 `resolveTargetChain()` 이 인라인한 값과 `rpcUrl` 을 직접 본다 (결과 문서 §4-3) |
| 5 | 셸 문법 | `bash -n infra/jenkins/run-local-cd.sh` |
| 6 | 인프라 CI | `bash infra/jenkins/verify-compose.sh` — compose 파일은 안 바꾸지만 회귀 확인 |
| 7 | 지갑 연결 (**완료 기준 3**) | **사용자 확인 필요.** Amoy 가 등록되지 않은 지갑에서 연결 → 네트워크 추가 창이 뜨고 연결이 이어진다 |

3·4 는 `--target build` 스테이지에서 `/repo/fe/dist` 를 꺼내 `grep -r` 한다. 최종 이미지를
띄우지 않고 확인할 수 있다.

**7 번은 제가 할 수 없다.** 제 환경의 지갑 상태를 모르고, "등록되지 않은 지갑" 을 만들려면
MetaMask 에서 네트워크를 지워야 한다. 검증 방법을 결과 문서에 적어 두고 사용자께 넘긴다.

린트·타입체크는 **FE 소스를 바꾸지 않으므로** 대상이 아니다. Dockerfile·셸·문서만 바뀐다.

---

## 5. 하지 않을 것

- **`VITE_GAME_INFO_ADAPTER` 를 `http` 로 바꾸지 않는다** — §6-1 의 열린 질문이다. 값을
  정해야 하므로 일단 현재 기본값 `mock` 을 그대로 옮겨 적었다
- **서버의 `/etc/pred-block/*.env` 를 손대지 않는다** — 저장소 밖이고 BE 쪽 체인 설정은
  §6-2 의 열린 질문이다
- **`.env.example` ↔ `Dockerfile` 동기 CI 체크를 만들지 않는다** — B-3 의 별도 항목이고,
  §3-3 의 빌드 시점 검사가 이 티켓의 사고는 이미 막는다
- **어댑터 8 개의 기본값을 건드리지 않는다** (§3-3)
- **prod 용 별도 파일을 만들지 않는다** — 지금 dev·prod 가 같은 값이다. 갈라질 때 만든다
  (요청받지 않은 유연성을 만들지 않는다, `CLAUDE.md` §2-2)
- **Amoy 에 다시 배포하지 않는다** — `-366` 산출물을 그대로 쓴다

---

## 6. 열린 질문 — 진행 전에 결정이 필요합니다

### 6-1. `VITE_GAME_INFO_ADAPTER` 를 `http` 로 올릴까요?

`fe/Dockerfile:39` 의 주석이 *"`-182` 가 들어오면 `http` 로 바꾼다 (`-323`)"* 라고 적어
두었고, **`-182` 는 이미 머지되었습니다**(`ca8531b`). 지금이 그 시점입니다.

다만 **별개의 일**이라 이 티켓에 섞으면 제목이 두 가지를 담게 됩니다(`jira-convention`
§2 의 분할 규칙). 세 갈래로 봅니다.

- **(a)** 이 티켓에서는 `mock` 유지 → 별도 FE 티켓으로 올린다 **(제안)**
- **(b)** 같은 파일을 만드는 김에 `http` 로 넣는다 — 한 줄이고 즉시 효과가 있다
- **(c)** `-323` 티켓을 다시 열어 거기서 처리한다

### 6-2. 서버 BE 는 지금 어느 체인을 보고 있습니까?

**저는 알 수 없습니다** — `/etc/pred-block/dev.env` 는 서버에 있고 저장소에 없습니다.

FE 를 Amoy(80002)로 올려도 **BE 가 mock 이거나 다른 체인이면 여전히 이어지지 않습니다.**
확인이 필요한 값입니다.

```
CHAIN_ADAPTER          rpc 여야 한다 (mock 이면 온체인 확정이 일어나지 않는다)
CHAIN_RPC_URL          Amoy
CHAIN_MARKET_ADDRESS   0x86B21106779D0A24317bb338A0e8fbfd0e3c8438   ← 80002.json
CHAIN_POINT_TOKEN_ADDRESS  0x06413d17171006eE42cA2948a62983c111f4bc5B
CHAIN_CONFIRMATIONS    퍼블릭 체인이므로 0 이 아니어야 한다
INDEXER_START_BLOCK    47,108,374 부근 (-372 §3-3). 1 이면 인덱서가 영원히 따라잡지 못한다
```

**이 티켓의 범위 밖**입니다(서버 파일). 다만 *"서버에서 확인"* 이 목표라면 **이 티켓만으로는
끝나지 않는다**는 것을 먼저 말씀드립니다. 필요하면 후속 티켓으로 잡겠습니다.

### 6-3. dev 만 할까요, prod 도 같이 갈까요?

지금 설계는 **한 파일이라 dev·prod 가 같은 값**을 씁니다. prod 도 Amoy 로 같이 가는 것이
맞다고 보지만(테스트넷이라 분리할 이유가 약합니다), 확인받고 싶습니다.

---

> ⛔ 여기서 멈춥니다. §6 을 확인해 주시면 코드 작업을 시작하겠습니다.
