# S15P21A503-463 · CI 의 실체인 스펙 스킵을 소리나게 만들기

| | |
|---|---|
| **티켓** | [S15P21A503-463](https://ssafy.atlassian.net/browse/S15P21A503-463) |
| **브랜치** | `chore/S15P21A503-463-loud-chain-e2e-skip` (base `develop` = `9421b5d`) |
| **담당** | 이예준 · SP 3 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | CI 에서 Hardhat 노드를 띄워 `CHAIN_E2E` 스펙을 실제로 돌리거나, 그것이 어려우면 **스킵 건수를 파이프라인 출력에 드러내** 초록과 구분되게 한다. 어느 쪽이든 *"스킵됐다"* 는 사실이 보인다 |
| **출처** | 감사 TST-06 (🔴) |

> ⚠️ **다섯 묶음의 마지막에 한다.** 이 티켓만 **CI 자체의 동작**을 건드린다. 먼저 머지됐다가
> 틀리면 나머지 네 MR 의 파이프라인이 전부 빨개지고 **누구 탓인지 구분이 안 된다.**

---

## 1. 무엇이 문제인가

실어댑터를 검증하는 **유일한** 3개 스펙 29건이 CI 에서 한 줄도 실행되지 않는데, 그 사실이
**초록불과 구분되지 않는다.**

```ts
const READY = RPC_URL !== '' && MARKET_ADDRESS !== '' && … ;
const maybe = READY ? describe : describe.skip;
```

값은 전부 `process.env.CHAIN_E2E_*` 에서 오는데 `.env.test` 에 하나도 없고
(`CHAIN_ADAPTER=mock`), Jenkins 가 주입하는 것은 `POSTGRES_*` 계열뿐이다.

**이 3파일이 `mapEthersError` 실분류·`isNonceUsed`·실제 revert 동작을 보는 유일한 자리다.**
감사 TST-06 이 *"TST-04 의 오분류가 영영 드러나지 않는 이유"* 로 이것을 지목했다.

---

## 2. 조사 — 감사의 두 전제를 확인했다

### 2-1. ✅ CI 는 e2e 를 돈다

`Jenkinsfile.be.ci:130` 이 `pnpm --filter be test:e2e` 를 돌리고, 그 앞에서
`postgres:16-alpine` 컨테이너를 띄워 `migrate deploy` 까지 한다. **DB 는 있다. 체인이 없다.**

### 2-2. 🔴 감사가 제안한 `process.env.CI` 가드는 **이 파이프라인에서 절대 켜지지 않는다**

감사의 (b) 안이다.

> CI에서만 실패하도록 `if (process.env.CI && !READY) throw new Error(...)` 를 파일 상단에 둔다.

**Jenkins 는 `CI` 환경변수를 자동으로 설정하지 않는다.** 그건 GitHub Actions·GitLab CI 의
관례다. `Jenkinsfile.be.ci` 의 `environment` 블록에도 없다. 그대로 넣으면 **조건이 영원히
거짓**이라 아무 일도 일어나지 않고, **고쳤다고 믿는 것이 지금보다 나쁘다.**

---

## 3. 선택지 — (b) 를 고른다

| | (a) CI 에 Hardhat 노드를 띄운다 | (b) 스킵을 소리나게 만든다 |
|---|---|---|
| 건드리는 곳 | 🔴 `infra/jenkins/Jenkinsfile.be.ci` | `be/` 안에서만 |
| 얻는 것 | 29건이 **실제로 돈다** | 스킵이 보인다 |

### 🔴 (a) 는 **인프라 파트 영역**이다

CLAUDE.md 절대 규칙 — *"다른 파트의 영역을 요청 없이 건드리지 않는다."* Jenkinsfile 은
인프라 담당(이현우)의 파일이고, 체인 컨테이너 추가는 파이프라인 시간·리소스·키 주입까지
걸린다. 완료 기준이 **(b) 를 명시적으로 허용**한다(*"그것이 어려우면"*).

**대신 (a) 로 가는 길을 열어 둔다** — §4-2 의 스위치가 그 준비다.

---

## 4. 무엇을 할 것인가

### 4-1. 실행 끝에 배너를 찍는다 — 조건 없이, 항상

Jest 요약(`Tests: 44 skipped, 856 passed`)은 **스킵을 보여 주지만 어떤 스킵인지 말하지
않는다.** 다른 의도된 스킵과 섞인다.

`be/test` 의 `globalTeardown`(없으면 신설)에서 `CHAIN_E2E_*` 설정 여부를 보고 찍는다.

```
🔴 CHAIN_E2E 미설정 — 실어댑터 검증 3파일을 건너뛰었습니다.
   rpc-chain · rpc-claim · rpc-withdrawal
   이 초록불은 체인 경계(mapEthersError · isNonceUsed · 실제 revert)를 검증하지 않았습니다.
```

**조건을 CI 감지에 걸지 않는다.** §2-2 의 이유이고, 로컬에서도 같은 착각이 일어나기
때문이다 — *"내 컴퓨터에서 다 초록인데"* 가 정확히 이 스킵 위에서 나온다.

### 4-2. 옵트인 스위치 — `CHAIN_E2E_REQUIRED`

```ts
if (process.env.CHAIN_E2E_REQUIRED === '1' && !READY) → 실패
```

**기본값은 꺼짐**이라 아무것도 빨개지지 않는다. 인프라가 나중에 체인 컨테이너를 붙일 때
**BE 코드를 고치지 않고** 이 변수 하나로 *"이제 스킵은 실패다"* 로 승격할 수 있다.

🔴 **왜 지금 바로 빨갛게 만들지 않나**: 지금 CI 를 실패시키면 **BE 혼자 고칠 수 없는
이유로 모두의 파이프라인이 막힌다.** 체인 컨테이너는 인프라 작업이다. 완료 기준이 요구하는
것은 *"보인다"* 이지 *"막는다"* 가 아니다.

### 4-3. 세 스펙 파일의 `READY` 판정을 한 곳으로

지금 세 파일이 각자 `READY` 를 조립한다. 배너가 같은 판정을 네 번째로 다시 쓰면 **갈라진다.**
`be/test/fixtures/` 에 하나 두고 넷이 쓴다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 배너가 뜬다 | `CHAIN_E2E_*` 없이 `test:e2e` → 출력에 배너 확인 |
| ② 🔴 배너가 사라진다 | `CHAIN_E2E_*` 를 채우면 배너가 **안 떠야** 한다. 안 그러면 항상 우는 늑대라 곧 무시된다 |
| ③ 스위치 | `CHAIN_E2E_REQUIRED=1` + 미설정 → **실패**. 미설정 + 스위치 없음 → 통과 |
| ④ 판정 일원화 | 세 스펙과 배너가 같은 `READY` 를 쓰는지 확인 |
| ⑤ 회귀 | `pnpm --filter be test` · `test:e2e` — **건수가 그대로여야 한다** |
| ⑥ 린트·타입체크 | MR 직전 1회 |

**②가 핵심이다.** 배너가 조건과 무관하게 항상 뜨면 정보가 아니라 소음이다.

⚠️ **이 브랜치의 CI 결과를 머지 전에 직접 확인한다.** CI 를 건드리는 티켓이라 로컬 통과만
보고 올리면 안 된다.

---

## 6. 하지 않을 것

- **`infra/jenkins/**` 수정** — §3 의 이유. 인프라 파트에 전달할 내용은 결과 문서에 적는다
- **`.env.test` 에 `CHAIN_E2E_*` 채우기** — 키가 필요하고, 그 키는 내가 가져서는 안 된다
- **스킵을 지우고 스펙을 항상 돌리기** — 체인 없이 돌면 그냥 실패한다
- **TST-07**(성공 영수증 재조회) — 인접 항목이지만 다른 결함이다

---

## 7. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-463-loud-chain-e2e-skip.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/test/fixtures/chain-e2e-ready.ts` | `NEW` | `CHAIN_E2E_*` 환경변수 검증 및 READY 상태 판정 공용 모듈 |
| `be/test/jest-e2e.teardown.ts` | `NEW` | Jest e2e 완료 시 스킵 배너 경고 출력 전역 teardown |
| `be/test/jest-e2e.json` | `MODIFY` | `globalTeardown` 설정 추가 |
| `be/test/rpc-chain.adapter.e2e-spec.ts` | `MODIFY` | 공용 READY 판정 적용 및 `CHAIN_E2E_REQUIRED` 스위치 대응 |
| `be/test/rpc-claim.adapter.e2e-spec.ts` | `MODIFY` | 공용 READY 판정 적용 및 `CHAIN_E2E_REQUIRED` 스위치 대응 |
| `be/test/rpc-withdrawal.adapter.e2e-spec.ts` | `MODIFY` | 공용 READY 판정 적용 및 `CHAIN_E2E_REQUIRED` 스위치 대응 |
| `docs/result/backend/S15P21A503-463-loud-chain-e2e-skip.md` | `NEW` | 작업 결과 문서 |

---

## 8. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 명시적 커밋을 진행한다.

- **브랜치**: `chore/S15P21A503-463-loud-chain-e2e-skip`
- **커밋 메시지**:
  ```text
  test: [S15P21A503-463] 체인 E2E 스펙 스킵 시 가시적인 경고 배너 및 필수화 스위치 추가
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-463-loud-chain-e2e-skip.md
  git add be/test/fixtures/chain-e2e-ready.ts
  git add be/test/jest-e2e.teardown.ts
  git add be/test/jest-e2e.json
  git add be/test/rpc-chain.adapter.e2e-spec.ts
  git add be/test/rpc-claim.adapter.e2e-spec.ts
  git add be/test/rpc-withdrawal.adapter.e2e-spec.ts
  git add docs/result/backend/S15P21A503-463-loud-chain-e2e-skip.md
  ```
