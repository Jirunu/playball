# [S15P21A503-523] FE 배포 이미지에 체인 빌드 인자 주입 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-523](https://ssafy.atlassian.net/browse/S15P21A503-523) |
| **브랜치** | `fix/S15P21A503-523-fe-build-args` (`develop` `5ab82d1` 기준) |
| **계획서** | [`S15P21A503-523-fe-build-args.md`](../../plan/infra/S15P21A503-523-fe-build-args.md) |
| **담당** | 이현우 · 보고자 임지영 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과**: 배포 빌드에 `VITE_*` 를 넘기는 통로를 만들고, 체인 두 값은 **기본값을 없애
빠뜨리면 빌드가 죽게** 했다. 배포 번들이 이제 Amoy(80002)로 구워진다 — 확인까지 마쳤다.
완료 기준 3 개 중 **2 개는 실측했고 1 개는 지갑이 필요해 사용자께 넘긴다.**

---

## §0. 이 문제를 이해하는 데 필요한 것 하나

**`VITE_` 값은 런타임 환경변수가 아니다.**

Vite 는 빌드할 때 `import.meta.env.VITE_X` 를 **문자열 리터럴로 치환**한다. 번들에 남는 것은
변수 참조가 아니라 값 그 자체다.

```js
// 소스
const raw = import.meta.env.VITE_CHAIN_ID

// 번들 (실제로 이렇게 구워진다)
throw Error(`VITE_CHAIN_ID 가 올바르지 않습니다: 80002. ...`)
//                                          ↑ 값이 박혀 있다
```

그래서 **컨테이너 환경변수를 아무리 고쳐도 소용없다.** 다시 빌드하는 수밖에 없고, 값이
들어갈 수 있는 시점은 `docker build` 하나뿐이다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 끊겨 있던 연결

```text
        [ 서버 /etc/pred-block/<env>.env ]
                     │
        ┌────────────┴────────────┐
        ▼                         ▼
   BE 컨테이너                 FE 컨테이너
   env_file 로 주입             ✗ 읽지 않는다 (nginx 가 정적 파일만 서빙)
   런타임에 읽음 ✅
```

FE 값은 애초에 이 경로로 갈 수 없었는데, 대신 갈 경로도 없었다.

### 1-2. 새로 만든 연결

```text
   infra/compose/fe.build.args   ← 커밋된 파일 (신규)
              │
              │  run-local-cd.sh 가 VITE_ 줄을 골라 읽는다
              ▼
   docker build --build-arg VITE_CHAIN_ID=80002 ... (12 개)
              │
              ▼
   fe/Dockerfile  ARG → ENV → Vite 가 번들에 인라인
              │
              ├─ 값이 있으면 → 정상 빌드
              └─ 없으면     → 🔴 RUN 검사에서 빌드 실패
```

### 1-3. 바뀐 파일

| 파일 | 변경 |
|---|---|
| `infra/compose/fe.build.args` | **신규.** 배포용 `VITE_*` 12 개 |
| `infra/jenkins/run-local-cd.sh` | `PART=fe` 일 때 위 파일을 읽어 `--build-arg` 로 전달 |
| `fe/Dockerfile` | 체인 두 값의 기본값 제거 + 빌드 시점 검사 + 주석 갱신 |
| `infra/CI-CD.md` | `VITE_` 는 서버 env 파일에 넣지 말라고 명시 |

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. `infra/compose/fe.build.args` — 왜 커밋하는가

`VITE_` 값은 **어차피 브라우저 번들에 그대로 박혀 누구나 볼 수 있다.** 비밀이 될 수 없는
값이므로 서버에 숨겨 두는 것보다 커밋해서 **리뷰 대상으로 만드는 편이 낫다.** 배포 번들이
어떤 체인을 보는지 저장소만 보고 알 수 있게 된다.

**왜 `infra/compose/` 인가** — 변경 감지 패턴 때문이다.

```bash
# infra/jenkins/has-changes.sh:22
fe) pattern='^(fe/|packages/shared/|...|infra/compose/|...)' ;;
```

이 디렉터리가 FE 패턴에 들어 있어서 **파일을 고치면 FE CI 와 dev CD 가 자동으로 돈다.**
빌드 인자가 바뀌면 다시 빌드되어야 하므로 정확히 원하는 동작이다.

> ⚠️ 반대로 `infra/jenkins/run-local-cd.sh` 는 **어느 파트의 감지 패턴에도 없다.** 그 파일만
> 고치는 MR 은 CD 를 트리거하지 않는다. 이번 MR 은 두 파일을 함께 바꿔 트리거된다.

### 2-2. `run-local-cd.sh` — `source` 하지 않는 이유

```bash
build_args=()
if [[ "$PART" == fe ]]; then
  args_file=infra/compose/fe.build.args
  test -f "$args_file"
  while IFS= read -r arg; do
    build_args+=(--build-arg "$arg")
  done < <(grep -E '^VITE_[A-Za-z0-9_]+=' "$args_file")
  [[ ${#build_args[@]} -gt 0 ]]
fi

docker build "${build_args[@]}" -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"
```

- **`source` 는 파일 안의 임의 셸 코드를 실행한다.** `KEY=value` 줄만 정규식으로 골라
  그대로 넘기면 그럴 일이 없다
- **빈 값도 명시적으로 전달된다.** `VITE_API_BASE_URL=` 은 `--build-arg VITE_API_BASE_URL=`
  로 나간다 — *"명시적으로 빈 값"* 과 *"안 넘김"* 은 다르고, 후자만 §2-3 의 검사에 걸려야 한다
- **마지막 `[[ ... -gt 0 ]]`** — 파일은 있는데 한 줄도 못 읽었으면 형식이 깨진 것이다.
  조용히 기본값으로 빌드하지 않고 여기서 죽는다
- 빈 배열 전개(`"${build_args[@]}"`)는 `be`·`ai` 에서 아무 인자도 만들지 않는다. Jenkins
  에이전트가 bookworm(bash 5.2)이라 `set -u` 아래에서도 안전하다

### 2-3. `fe/Dockerfile` — 기본값 제거만으로는 부족하다

```dockerfile
ARG VITE_CHAIN_ID
ARG VITE_CHAIN_RPC_URL
```

기본값만 지우면 **더 나빠진다.** 빌드 인자를 빠뜨렸을 때 Vite 가 `undefined` 를 인라인하고,
미니파이어가 `networks.ts:52` 의 `throw` 를 *"무조건 실행된다"* 고 증명해 **앱 트리 전체를
지운다.** 빌드도 배포도 성공하는데 화면만 백지다 — `-508` 이 정확히 이 사고였다.

그래서 **빌드에서 죽인다.**

```dockerfile
RUN : "${VITE_CHAIN_ID:?missing --build-arg VITE_CHAIN_ID: 31337 for local hardhat, 80002 for Polygon Amoy}" \
    && : "${VITE_CHAIN_RPC_URL:?missing --build-arg VITE_CHAIN_RPC_URL: required so wallets without the target chain can add it}" \
    && pnpm --filter @app/shared build \
    && pnpm --filter fe build
```

- `:` 는 아무것도 하지 않는 내장 명령이고, `${VAR:?msg}` 는 **비었거나 없으면** 메시지를
  내고 셸을 종료시킨다. 검사 전용 레이어를 따로 만들지 않으려고 빌드 명령 앞에 붙였다
- **`VITE_CHAIN_RPC_URL` 은 빈 값도 거절한다.** 비면 지갑에 대상 체인이 없는 사용자가
  네트워크를 등록하지 못해 연결 자체가 막힌다 — 완료 기준 3 이 가리키는 상태가 바로 그것이다
- 어댑터 8 개의 `http` 기본값은 **그대로 뒀다.** 배포에 맞는 값이고, 지우면 이 티켓 범위가
  FE 전체로 번진다

### 2-4. `infra/CI-CD.md` — 규약이 오해를 부르고 있었다

기존 문장은 이랬다.

> 브라우저에 공개할 수 있는 FE 값만 `VITE_` 접두사를 사용한다.

**배포 env 파일에 `VITE_` 를 넣어도 되는 것처럼 읽힌다.** 넣으면 아무 효과가 없다 — 읽는
코드가 없기 때문이다. 다음 사람이 거기 넣고 왜 안 되는지 찾게 되므로, 값이 실제로 가는 곳을
가리키도록 고쳤다.

---

## §3. 결정한 것

| 질문 | 결정 | 근거 |
|---|---|---|
| `VITE_GAME_INFO_ADAPTER` | **`mock` 유지**, http 전환은 별도 FE 티켓 | 이 티켓은 체인 빌드 인자를 다룬다. 제목이 두 일을 담으면 안 된다 (`jira-convention` §2) |
| dev / prod | **한 파일 공통** | 지금 두 환경이 같은 체인을 본다. 갈라질 때 나눈다 (`CLAUDE.md` §2-2) |

`fe/Dockerfile:39` 의 주석이 *"`-182` 진행 중"* 이라고 적혀 있었는데 **이미 머지되어 사실과
달랐고**, 새 파일과도 어긋나게 되어 한 줄 맞췄다. 내 변경이 만든 불일치라 고쳤다.

---

## §4. 검증 결과

### 4-1. ✅ 완료 기준 2 — 인자 없이 빌드하면 실패한다

```bash
docker build -f fe/Dockerfile --target build .
```

```
#18 0.345 /bin/sh: VITE_CHAIN_ID: missing --build-arg VITE_CHAIN_ID:
          31337 for local hardhat, 80002 for Polygon Amoy
ERROR: failed to build: ... did not complete successfully: exit code: 2
```

exit code **1**. 메시지가 무엇을 넣어야 하는지까지 말한다.

### 4-2. ✅ 완료 기준 1 — 번들에서 `80002` 가 확인된다

`fe.build.args` 를 읽어 12 개 인자를 넘겨 빌드했다 (exit 0).

```
$ grep -ro "80002" /repo/fe/dist/assets
/repo/fe/dist/assets/index-B83ZiKE6.js:80002   (외 2건)
```

### 4-3. 🔴 계획서의 검증 항목 하나가 틀렸다

계획서 §4 의 4 번에 *"번들에서 `31337` 이 잡히지 않는다"* 를 적었는데 **틀린 검사다.**
`networks.ts` 의 `KNOWN_CHAINS` 가 세 체인을 **맵 리터럴**로 들고 있어 대상 체인과 무관하게
번들에 남는다.

```js
var zs={31337:{name:`Hardhat Local`,nativeCurrency:{name:`Ether`,symbol:`ETH`...
```

두 번째 `31337` 은 목업 데이터 시드였다(`VITE_GAME_INFO_ADAPTER=mock` 이라 목업 모듈이
번들에 들어온다). **둘 다 정상이다.**

대신 **`resolveTargetChain()` 이 실제로 무엇을 인라인했는지**를 봐야 한다.

```js
throw Error(`VITE_CHAIN_ID 가 올바르지 않습니다: 80002. ${e} 여야 합니다.`)
//                                            ↑ String(raw) 가 80002 로 치환됐다
rpcUrl:`https://polygon-amoy-bor-rpc.publicnode.com`
//     ↑ null 이 아니다 — 네트워크 등록 경로가 살아 있다
```

### 4-4. ✅ 트리셰이킹 사고가 나지 않았다

```
/repo/fe/dist/assets/index-B83ZiKE6.js   576 kB
```

`-508` 때의 백지 번들은 222 kB 였고 정상은 577 kB 였다. **576 kB 는 정상 쪽**이다. 위
`throw` 가 조건문 안에 살아 있는 것도 앱 트리가 지워지지 않았다는 증거다.

### 4-5. ✅ 회귀 확인

```
$ bash -n infra/jenkins/run-local-cd.sh          → OK
$ bash infra/jenkins/verify-compose.sh
config OK: compose.yml compose.dev.yml
config OK: compose.yml compose.prod.yml
config OK: compose.ai.yml · compose.ai-data.yml · compose.infra.yml · compose.scraper.yml
invariant OK: compose.scraper.yml에 host ports 매핑 없음
```

파싱 결과도 눈으로 확인했다 — **12 개**, `fe/Dockerfile` 의 ARG 선언 수와 같다.

### 4-6. 린트·타입체크

**실행 대상이 아니다.** FE 소스를 한 줄도 바꾸지 않았다 — Dockerfile · 셸 스크립트 · 문서만
바뀌었다.

---

## §5. 아직 안 끝난 것 · 남은 위험

### 5-1. ⚠️ 완료 기준 3 은 실측하지 못했다

> 체인이 등록되지 않은 지갑으로도 지갑 연결이 진행된다

**전제 조건은 확인했다** — 번들의 `rpcUrl` 이 `null` 이 아니라 Amoy 공개 RPC 다(§4-3). 이
값이 있으면 `addTargetChain` 이 `wallet_addEthereumChain` 을 호출한다.

**하지만 실제 지갑으로 확인하지 못했다.** "Amoy 가 등록되지 않은 지갑" 을 만들려면 MetaMask
에서 네트워크를 지워야 하는데 제가 할 수 없다.

확인 방법:

1. MetaMask 설정 → 네트워크에서 **Polygon Amoy 를 삭제**한다 (있다면)
2. 배포된 화면에서 지갑 연결을 누른다
3. **네트워크 추가 창**이 떠야 한다. *"네트워크가 등록되어 있지 않습니다"* 같은 안내로
   막히면 실패다

`fe/.env.example:39` 가 경고한 그대로다 — *"내 지갑에서 되는 것으로는 확인이 안 된다."*

### 5-2. 🔴 이것만으로는 "서버에서 온체인 확인" 이 되지 않는다

FE 가 Amoy 를 보게 되었지만 **BE 가 같은 곳을 보는지는 이 저장소에서 알 수 없다.**
`/etc/pred-block/dev.env` 는 서버에 있다.

| 값 | 필요한 것 | 확인 방법 |
|---|---|---|
| `CHAIN_ADAPTER` | `rpc` | `mock` 이면 온체인 확정이 아예 일어나지 않는다 |
| `CHAIN_MARKET_ADDRESS` | `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438` | `contracts/deployments/80002.json` |
| `CHAIN_POINT_TOKEN_ADDRESS` | `0x06413d17171006eE42cA2948a62983c111f4bc5B` | 〃 |
| `INDEXER_START_BLOCK` | 47,108,374 부근 | `1` 이면 인덱서가 영원히 따라잡지 못한다 (`-372` §3-3) |
| `CHAIN_CONFIRMATIONS` | 0 이 아닌 값 | 퍼블릭 체인이다 |

**이 티켓의 범위 밖**(서버 파일)이라 손대지 않았다. 후속으로 다룰 일이다.

### 5-3. ℹ️ 동기화해야 할 파일이 셋이 되었다

`fe/Dockerfile` 의 ARG 선언 · `fe/.env.example` · `infra/compose/fe.build.args`. 주석으로
서로를 가리키게 해 뒀지만 **기계적 검사는 없다.** B-3 의 *"`.env.example` ↔ `Dockerfile`
동기 CI 체크"* 항목이 이것을 덮는다 — 이 티켓에서는 하지 않았다.

다만 **이번 사고 유형(체인 값 누락)은 §2-3 의 빌드 검사가 이미 막는다.** 남은 위험은 어댑터
쪽인데, 그쪽은 기본값이 있어 조용히 잘못된 값으로 빌드될 수 있다.

### 5-4. ℹ️ 빌드 경고 — 이 변경과 무관하다

```
SecretsUsedInArgOrEnv: Do not use ARG or ENV instructions for sensitive data (ARG "VITE_AUTH_ADAPTER")
```

BuildKit 이 이름에 `AUTH` 가 들어간 것만 보고 내는 휴리스틱 경고다. 값은 `http` 라는
문자열이고 비밀이 아니다. **이 티켓 이전부터 나오던 경고**이며 억제하지 않았다.

### 5-5. ℹ️ prod 도 같은 값으로 배포된다

한 파일을 dev·prod 가 공유한다. 지금 둘 다 Amoy 를 보는 것이 의도한 상태이지만, **prod 를
다른 체인으로 가져가려면 파일을 나눠야 한다.** 지금 나누지 않은 이유는 값이 같아서다.

### 5-6. 후속으로 남긴 것

| 대상 | 내용 |
|---|---|
| FE 티켓 | `VITE_GAME_INFO_ADAPTER` 를 `http` 로 (Dockerfile · `.env.example` · `fe.build.args` 세 곳) |
| INFRA | 서버 `/etc/pred-block/dev.env` 의 체인 설정 확인·정렬 (§5-2) |
| INFRA | `.env.example` ↔ `Dockerfile` ↔ `fe.build.args` 동기 CI 체크 (§5-3) |
