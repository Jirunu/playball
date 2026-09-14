# [S15P21A503-261] CI 에 컨트랙트 테스트 추가 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-261](https://ssafy.atlassian.net/browse/S15P21A503-261) — `[INFRA] CI 에 컨트랙트 테스트 추가` |
| **브랜치** | `chore/S15P21A503-261-ci-contract-tests` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이정태 · Medium · `INFRA` |
| **관련** | `S15P21A503-176` (relates to — 검증되지 않고 머지된 `createEvent`) |

**완료 기준**

1. 루트 `package.json` 의 `test` 스크립트에 컨트랙트를 더한다
2. CI 에서 실제로 실행된다
3. 일부러 깨뜨린 커밋에서 파이프라인이 실패하는 것을 확인한다

---

## 1. 왜 이 작업이 필요한가

CI 가 컨트랙트에 대해 하는 일은 **컴파일까지다.** 테스트는 한 건도 돌지 않는다.

`.gitlab-ci.yml` 의 `backend-verify` 잡은 `script:` 에서 `pnpm test` 를 부르는데,
루트 `package.json` 의 그 스크립트는 이렇다.

```json
"test": "pnpm --filter @app/shared test && pnpm --filter be test && pnpm --filter be test:e2e"
```

`contracts` 가 없다. 컨트랙트에 닿는 것은 `pnpm typecheck`(`pnpm -r typecheck`) 안의
`hardhat compile && tsc --noEmit` 뿐이다. **컴파일이 되면 통과다.**

`rules:changes` 에는 `contracts/**` 가 이미 들어 있다. 그래서 컨트랙트만 바꾼 MR 에서도
파이프라인은 뜬다 — 뜨기만 하고 검증은 하지 않는다. **초록불이 실제보다 많은 것을
보증하는 것처럼 보인다.** 이게 이 티켓의 핵심 문제다.

> ⚠️ **위 문단은 틀렸다 (2026-09-02 구현 중 정정).** `contracts/**` 는 `contracts/` 직속
> 자식만 매칭한다. 컨트랙트만 바꾼 push 에는 **파이프라인이 뜨지도 않았다.** §5 의 철회
> 항목과 결과 문서 §2-3 을 보라. 이 문단은 계획 시점의 판단을 남겨 두기 위해 지우지 않는다.

### 실제로 무엇이 안 잡히나

로컬에서 컨트랙트 테스트를 돌려 확인한 규모다.

```
pnpm --filter contracts test
  → 101 passing (2s)          전체 소요 5.3s (컴파일 캐시 warm)
```

| 파일 | `it()` |
|---|---|
| `contracts/test/PointToken.ts` | 27 |
| `contracts/test/PredictionMarket.ts` | 22 |
| `contracts/test/DemoEmitter.ts` | 6 |
| `contracts/test/Ping.ts` | 3 |

> `it()` 선언은 58개인데 101건이 도는 것은 일부 테스트가 ABI 함수·이벤트 목록을 돌며
> 테스트를 생성하기 때문이다(셀렉터·topic0·`stateMutability` 검사). 티켓의 "101건" 과 일치한다.

이 101건에는 **백엔드가 실제로 의존하는 계약**이 들어 있다.

- `EventCreated` 등 도메인 이벤트 8종의 `topic0` 고정값 — 인덱서가 이 값으로 로그를 찾는다
- `NotAdmin`·`NotRelayer` 등 커스텀 에러 셀렉터 고정값
- 커밋된 ABI 만으로 인코딩·디코딩이 성립하는지
- `createEvent` 의 권한·유효성 검사 (`S15P21A503-176`)

티켓이 든 예시가 그대로 성립한다. `contracts/contracts/PredictionMarket.sol:361` 의

```solidity
if (msg.sender != _admin) revert NotAdmin();
```

를 지우면 `PredictionMarket.ts` 의 `관리자가 아니면 NotAdmin 으로 되돌린다` 가 깨진다.
그런데 **지금 CI 는 초록불이다.** 컴파일은 되기 때문이다.

## 2. 현재 상태

**루트 `package.json`**

```json
"test": "pnpm --filter @app/shared test && pnpm --filter be test && pnpm --filter be test:e2e"
```

**`contracts/package.json`** — 스크립트는 이미 있다. 새로 만들 것이 없다.

```json
"test": "hardhat test"
```

**`.gitlab-ci.yml` `backend-verify`** — 잡은 하나뿐이다.

```yaml
  variables:
    ...
    # 러너에 hardhat 노드가 없다. 조용히 건너뛰지 않고 명시적으로 끈다.
    CHAIN_TESTS: "off"
  rules:
  - changes:
      - "be/**/*"
      ...
      - "contracts/**"
  script:
    - pnpm lint
    - pnpm typecheck
    - pnpm depcruise
    - pnpm --filter be exec prisma migrate diff ...
    - pnpm test
```

### 왜 `.gitlab-ci.yml` 은 (거의) 안 건드려도 되는가

세 가지가 이미 맞춰져 있다.

| 필요한 것 | 현재 |
|---|---|
| 컨트랙트 변경 시 파이프라인이 뜬다 | ~~`rules:changes` 에 `contracts/**` **있음**~~ ⚠️ **틀렸다 — 아래 참고** |
| 잡을 새로 만들지 않는다 (러너 1개 경합) | 잡이 `backend-verify` **하나뿐** |
| `pnpm test` 가 script 에서 호출된다 | **호출됨** |

> ⚠️ 첫 행이 이 계획서의 오판이었다. 패턴이 적혀 있는 것을 보고 동작한다고 가정했다.
> 실제로는 중첩 경로를 못 잡아 `contracts/**/*` 로 고쳐야 했다 (§5 철회 항목).

즉 **루트 `test` 스크립트 한 줄만 고치면 CI 가 자동으로 따라온다.** 이것이 티켓이
"별도 job 으로 분리하지 않는다" 고 못 박은 방식과 정확히 같다.

### 추가 비용 실측 근거

- **solc 다운로드 없음** — 같은 잡에서 `pnpm typecheck` 가 이미 `hardhat compile` 을 돌린다.
  `contracts/cache`·`contracts/artifacts` 가 warm 이라 `hardhat test` 는 재컴파일하지 않는다.
- **postgres·체인 노드 불필요** — `hardhat.config.ts` 의 `hardhat` 네트워크는 인메모리다.
  `pnpm chain:node`(`localhost` 네트워크)를 요구하는 테스트는 없다.
- **소요** — 로컬 warm 캐시에서 5.3초. CI 컨테이너를 감안해도 티켓이 말한 20~30초 안이다.
  현재 파이프라인이 1분 미만이고 `timeout: 10m` 이라 여유가 크다.

### CHAIN_TESTS 는 실제로 죽어 있다

티켓이 "함께 확인할 것" 이라 한 항목이다. 저장소 전체를 검색했다.

```
grep -rn "CHAIN_TESTS" be/ packages/ contracts/ fe/ ai/ infra/
  → 결과 없음
```

읽는 코드가 없다. 남은 참조는 **설정과 문서 3곳뿐**이다.

| 위치 | 내용 |
|---|---|
| `.gitlab-ci.yml` | `CHAIN_TESTS: "off"` 변수 + 그 위 주석 2줄 |
| `docs/ARCHITECTURE.md:302` | 환경변수 표의 `CHAIN_TESTS` 행 |
| `docs/ARCHITECTURE.md:375` | "노드를 띄울 수 없는 환경(CI)은 `CHAIN_TESTS=off` 로 명시적으로 끕니다" |
| `docs/SETUP.md:187` | `$env:CHAIN_TESTS="off"` 예시 |

`S15P21A503-151` 결과 문서 §3-4 가 원인을 적어 뒀다 — 로컬 체인을 요구하던
`be/test/rpc-chain.integration-spec.ts` 가 `S15P21A503-226`(인덱서 통합 테스트 복구) 에서
사라졌다. 플래그를 읽던 코드가 그 파일과 함께 없어졌다.

**이것이 이번 티켓과 얽히는 지점이 있다.** `ARCHITECTURE.md:375` 는 "실제 체인이 필요한
테스트는 노드가 없으면 실패합니다 … CI 는 `CHAIN_TESTS=off` 로 끕니다" 라고 적혀 있는데,
이번 변경으로 **CI 가 컨트랙트 테스트를 실제로 돌리기 시작한다.** 문서를 그대로 두면
"CI 는 체인 테스트를 끈다" 와 "CI 가 컨트랙트 테스트 101건을 돈다" 가 나란히 서서
다음 사람이 헷갈린다. → **열린 질문 7-2.**

## 3. 무엇을 할 것인가

### 3-1. `package.json` (루트) — 필수

`test` 스크립트에 컨트랙트를 넣는다.

```diff
- "test": "pnpm --filter @app/shared test && pnpm --filter be test && pnpm --filter be test:e2e"
+ "test": "pnpm --filter @app/shared test && pnpm --filter contracts test && pnpm --filter be test && pnpm --filter be test:e2e"
```

**순서를 `contracts` → `be` 로 잡은 이유.** `&&` 체인이라 앞이 깨지면 뒤가 안 돈다.
컨트랙트 테스트는 5초에 DB 도 필요 없고, ABI 가 깨졌다면 그 뒤 백엔드 테스트 실패는
파생 증상이다. **원인이 먼저 보이는 순서**로 둔다.
(`pnpm -r test` 로 바꾸는 방법은 쓰지 않는다 — 실행 순서가 스크립트에서 안 보이고
`fe` 처럼 `test` 가 없는 패키지의 동작이 암묵적이 된다.)

### 3-2. `.gitlab-ci.yml` — CHAIN_TESTS 정리 (7-2 답에 따름)

기본 제안은 죽은 변수와 그 주석을 지우는 것이다.

```diff
      SHADOW_DATABASE_URL: "postgresql://test:test@db-test:5432/prisma_shadow"
-     # 러너에 hardhat 노드가 없다. 조용히 건너뛰지 않고 명시적으로 끈다.
-     CHAIN_TESTS: "off"
-
```

`rules:` · `before_script:` · `script:` · 잡 구조는 **건드리지 않는다.**

### 3-3. `docs/ARCHITECTURE.md` · `docs/SETUP.md` — 7-2 답에 따름

3-2 를 하면 함께 고쳐야 사실과 맞는다. 3곳 (`ARCHITECTURE.md:302`, `:375`, `SETUP.md:187`).

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 스크립트가 컨트랙트를 부른다 | `pnpm test` 를 로컬에서 실행 → `contracts` 구간에 `101 passing` 이 찍힌다 |
| 2. **깨뜨리면 실패한다** | `PredictionMarket.sol:361` 의 `revert NotAdmin()` 을 임시로 주석 → `pnpm test` 가 비영 코드로 종료. 확인 후 **되돌린다** |
| 3. 되돌린 뒤 다시 통과 | `pnpm test` 재실행 → 전부 통과 |
| 4. lint · typecheck | MR 직전 `pnpm lint`, `pnpm typecheck` 각각 한 번 |
| 5. **CI 파이프라인 실패 실물 확인** | 완료 기준 3번. push 가 필요하다 → **열린 질문 7-1** |

2번은 `pnpm test`(=CI 의 `script`) 가 실패하는 것을 보이는 것이고, 5번은 그것이 GitLab
파이프라인의 빨간불로 실제로 나타나는 것을 보이는 것이다. **둘은 다른 검증이다.**

## 5. 하지 않을 것

- **잡을 새로 만들지 않는다.** 러너가 `local-docker` 하나뿐이라 병렬 잡이 경합해 뒤엣것이
  timeout 으로 죽는다 (`S15P21A503-248`, 잡 475322·475323). 티켓의 명시 지시다.
- ~~**`rules:changes` 를 손대지 않는다.** `contracts/**` 가 이미 있다.~~
  → **철회 (2026-09-02, 구현 중 실측으로 뒤집혔다.)** `contracts/**` 는 `contracts/` 직속
  자식만 매칭해서 **컨트랙트만 바꾼 push 에는 파이프라인이 아예 생기지 않았다.**
  이 상태로는 완료 기준 2번을 채울 수 없어 `contracts/**/*` 로 고쳤다.
  근거와 경위는 결과 문서 §2-3 · §3-6 에 있다.
- **`hardhat coverage`·gas report 를 CI 에 넣지 않는다.** 요청받지 않았고 시간이 크게 늘어난다.
- **컨트랙트 코드·테스트를 고치지 않는다.** 4단계 2번의 임시 변경은 확인 후 되돌리며
  커밋하지 않는다. (블록체인 파트 영역이다)
- **`be` 테스트 구성을 손대지 않는다.**
- `CHAIN_TESTS` 를 다시 **쓰이게** 만들지 않는다. 지금 없는 기능을 만드는 일이다.

## 6. 알려야 할 것 (팀 공지)

티켓이 짚은 부작용이다. **같은 잡이므로 컨트랙트 테스트 실패가 백엔드 MR 도 막는다.**

ABI 나 이벤트 `topic0` 이 깨지면 인덱서가 실제로 고장 나므로 **의도한 동작**이지만,
백엔드만 고친 사람이 "내가 안 건드린 것 때문에 CI 가 빨갛다" 를 겪게 된다.
MR 설명에 넣고 팀에 공유한다.

## 7. 열린 질문 — 결정됨

> **결정 (2026-09-02)** · 7-1 → **(A)** 깨뜨린 커밋을 push 해 파이프라인 실패를 실물 확인한다
> · 7-2 → **(A)** `.gitlab-ci.yml` 변수 제거 + 문서 3곳 갱신 · 7-3 → 이견 없음, `contracts` 를 `be` 앞에 둔다

**7-1. 완료 기준 3번("일부러 깨뜨린 커밋에서 파이프라인이 실패")을 어떻게 채울까?**

로컬 `pnpm test` 실패 확인(4단계 2번)까지는 push 없이 된다. 파이프라인 빨간불 실물
확인은 원격 push 가 필요하다.

- **(A) 깨뜨린 커밋을 이 브랜치에 push → 파이프라인 실패 확인 → 되돌리는 커밋 push.**
  완료 기준을 문자 그대로 채운다. 브랜치 이력에 "깨뜨림 → 되돌림" 커밋 2개가 남는다
  (MR 전 정리 가능). 러너를 한 번 더 점유한다.
- **(B) 로컬 실패 확인만 하고, 정상 커밋 push 시 파이프라인이 초록인 것으로 갈음.**
  CI 의 `script` 가 `pnpm test` 를 그대로 부르므로 논리적으로는 따라오지만,
  **완료 기준이 요구한 실물 확인은 아니다.** 결과 문서에 미충족으로 적어야 한다.

→ 티켓이 명시적으로 요구하므로 **(A) 를 권한다.** 어느 쪽이든 push 는 별도로 허락을 받는다.

**7-2. `CHAIN_TESTS` 를 이 티켓에서 지울까?**

- **(A) `.gitlab-ci.yml` 변수 제거 + 문서 3곳 갱신.** 죽은 설정이 사라지고 문서가 사실과
  맞는다. `docs/ARCHITECTURE.md`·`docs/SETUP.md` 는 공통 문서라 diff 가 파트 밖으로 나간다.
- **(B) `.gitlab-ci.yml` 변수만 제거, 문서는 별도 티켓.** diff 가 인프라 안에 머문다.
  대신 문서가 없는 변수를 계속 설명하는 상태가 남는다.
- **(C) 그대로 두고 결과 문서에 "미사용 확인" 만 기록.** 이번 변경 범위가 가장 작다.
  단 `ARCHITECTURE.md:375` 와 새 동작이 서로 어긋난 채로 남는다.

→ **(A) 를 권한다.** 티켓이 "함께 확인할 것" 이라 했고, 이번 변경이 바로
`ARCHITECTURE.md:375` 의 서술을 낡게 만드는 변경이다. 지금 안 고치면 이 어긋남을
아는 사람이 없어진다.

**7-3. 순서 (3-1) 에 이견 있는가?** `contracts` 를 `be` 앞에 뒀다. 뒤(맨 끝)를 선호하면 바꾼다.

---

> ⛔ 여기서 멈춘다. **7-1 · 7-2 답을 받고 나서** 코드를 건드린다.
