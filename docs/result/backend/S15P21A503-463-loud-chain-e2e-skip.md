# S15P21A503-463 결과 · CI 의 실체인 스펙 스킵을 소리나게 만들기

| | |
|---|---|
| **티켓** | [S15P21A503-463](https://ssafy.atlassian.net/browse/S15P21A503-463) |
| **브랜치** | `chore/S15P21A503-463-loud-chain-e2e-skip` |
| **계획서** | [`docs/plan/backend/S15P21A503-463-loud-chain-e2e-skip.md`](../../plan/backend/S15P21A503-463-loud-chain-e2e-skip.md) |
| **한 줄 결과** | 실행 끝에 **조건 없이** 배너를 찍고, 인프라가 나중에 켤 수 있는 **승격 스위치**를 남겼다. `infra/` 는 건드리지 않았다 |

---

## §0 무엇이 문제였나

실어댑터를 검증하는 **유일한** 3개 스펙 29건이 CI 에서 한 줄도 실행되지 않는데, 그 사실이
**초록불과 구분되지 않는다.** 이 셋이 `mapEthersError` 실분류 · `isNonceUsed` · 실제 revert
동작을 보는 자리다(감사 TST-06).

Jest 는 `Tests: 44 skipped, 856 passed` 를 찍는다. **스킵됐다는 것은 보이지만 무엇이
스킵됐는지는 안 보인다** — 다른 의도된 스킵과 섞이고, 초록불 옆 회색 숫자는 읽히지 않는다.

---

## §1 조사에서 드러난 것 둘

### 1-1. ✅ CI 는 e2e 를 돈다 — 없는 것은 체인뿐이다

`Jenkinsfile.be.ci:130` 이 `pnpm --filter be test:e2e` 를 돌리고, 그 앞에서
`postgres:16-alpine` 을 띄워 `migrate deploy` 까지 한다. **DB 는 있다.**

### 1-2. 🔴 감사가 제안한 `process.env.CI` 가드는 이 파이프라인에서 절대 켜지지 않는다

감사의 (b) 안이다.

> CI에서만 실패하도록 `if (process.env.CI && !READY) throw new Error(...)` 를 파일 상단에 둔다.

**Jenkins 는 `CI` 환경변수를 자동으로 설정하지 않는다.** 그건 GitHub Actions·GitLab CI 의
관례다. `Jenkinsfile.be.ci` 의 `environment` 블록에도 없다.

그대로 넣었다면 **조건이 영원히 거짓**이라 아무 일도 일어나지 않고, **고쳤다고 믿는 것이
지금보다 나쁘다** — 감사가 잡은 결함(*"스킵이 성공과 구분되지 않는다"*)이 그대로인데
티켓만 닫힌다.

---

## §2 구조

```
be/test/
├── fixtures/chain-e2e-ready.ts   신규 — READY 판정 · 승격 스위치 (공용)
├── jest-e2e.teardown.ts          신규 — 실행 끝 배너
├── jest-e2e.json                 globalTeardown 추가
├── rpc-chain.integration-spec.ts        ┐
├── rpc-claim.integration-spec.ts        ├ 공용 판정으로 교체
└── rpc-withdrawal.integration-spec.ts   ┘
```

**`infra/jenkins/**` 는 한 글자도 건드리지 않았다** (§3).

---

## §3 (a) 를 고르지 않은 이유 — 인프라 파트 영역이다

| | (a) CI 에 Hardhat 노드를 띄운다 | (b) 스킵을 소리나게 만든다 |
|---|---|---|
| 건드리는 곳 | 🔴 `infra/jenkins/Jenkinsfile.be.ci` | `be/` 안에서만 |
| 얻는 것 | 29건이 **실제로 돈다** | 스킵이 보인다 |

CLAUDE.md 절대 규칙 — *"다른 파트의 영역을 요청 없이 건드리지 않는다."* Jenkinsfile 은
인프라 담당의 파일이고, 체인 컨테이너 추가는 파이프라인 시간·리소스·키 주입까지 걸린다.
완료 기준이 **(b) 를 명시적으로 허용**한다(*"그것이 어려우면"*).

**대신 (a) 로 가는 길을 열어 뒀다** — §4-2 의 스위치가 그 준비다.

---

## §4 코드

### 4-1. 배너는 **조건 없이** 찍는다

```ts
export default function teardown(): void {
  if (chainE2eReady()) return;
  console.warn(/* 배너 */);
  if (chainE2eRequired()) throw new Error(/* 승격 */);
}
```

CI 감지에 걸지 않은 이유가 둘이다.

1. §1-2 — 이 파이프라인에서 `CI` 는 켜지지 않는다
2. **로컬에서도 같은 착각이 일어난다** — *"내 컴퓨터에서 다 초록인데"* 가 정확히 이 스킵
   위에서 나온다

### 4-2. 승격 스위치 `CHAIN_E2E_REQUIRED=1`

🔴 **기본값은 꺼짐이다.** 지금 CI 를 빨갛게 만들면 **BE 혼자 고칠 수 없는 이유로 모두의
파이프라인이 막힌다** — 체인 컨테이너는 인프라 작업이다. 완료 기준이 요구한 것은
*"보인다"* 이지 *"막는다"* 가 아니다.

인프라가 나중에 Hardhat 노드를 붙일 때 **BE 코드를 고치지 않고** 이 변수 하나로 승격할 수
있다.

### 4-3. `READY` 판정을 한 곳으로 모았다

세 스펙이 각자 `CHAIN_E2E_*` 를 읽어 조립하고 있었다. **배너가 같은 판정을 네 번째로 다시
쓰면 갈라진다** — 스펙은 건너뛰는데 배너는 안 뜨거나, 그 반대면 배너가 거짓말을 한다.

⚠️ `rpc-chain` 의 `READY_BATCH` 는 원래 `READY && RELAYER_KEY !== ''` 였는데, **공용 판정이
릴레이어 키를 이미 요구**하므로 이제 `READY` 와 같은 값이다. 이름은 남겼다 — 그 스펙 안에서
*"이 묶음은 배치 전송이라 릴레이어 키가 필요하다"* 를 말하는 표지이고, 공용 판정에서 키가
빠지면 다시 갈라져야 한다.

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 배너가 뜬다 | ✅ `CHAIN_E2E_*` 없이 실행 → 요약 뒤에 배너 출력 |
| ② | 🔴 **배너가 사라진다** | ✅ 변수를 채우면 **출현 0회** |
| ③ | 승격 스위치 | ✅ `CHAIN_E2E_REQUIRED=1` + 미설정 → **`Test Suites: 1 failed`** |
| ④ | 회귀 (단위) | ✅ **1,314 tests passed** — 기준선과 동일 |
| ⑤ | 회귀 (e2e) | ✅ 통과, 종료 코드 0 |
| ⑥ | 린트·타입체크·경계 | ✅ `pnpm lint` · `pnpm typecheck` · `depcruise` **no violations** |

### ②가 핵심이다

**배너가 조건과 무관하게 항상 뜨면 정보가 아니라 소음이다.** 늑대가 계속 울면 아무도 안
본다. 변수를 채웠을 때 사라지는 것을 확인해야 이 배너가 신호라고 말할 수 있다.

### 출력 위치

배너는 Jest 요약 **뒤에** 찍힌다(`globalTeardown` 이므로). 초록불 바로 다음 줄에 붙어
**초록을 본 사람이 반드시 보게 된다.**

---

## §6 남은 위험

- 🔴 **29건은 여전히 돌지 않는다.** 이 티켓이 한 일은 *"안 돌았다는 사실을 보이게"* 한
  것뿐이다. 실제로 돌리려면 CI 에 체인이 필요하고 그건 인프라 작업이다 — §4-2 의 스위치를
  켜는 것이 그 작업의 마지막 단계다.
- ⚠️ **배너가 가리키는 스펙 목록이 손으로 적혀 있다.** `jest-e2e.teardown.ts` 의
  `GUARDED_SPECS` 다. 네 번째 실어댑터 스펙이 생기면 여기에 더해야 하고, 안 더하면 배너가
  그 파일을 말하지 않는다. 파일 시스템을 훑어 자동으로 세는 방법도 있지만 **이름 규칙에
  의존하게 되어** 지금 규모에서는 손 목록이 더 정직하다고 판단했다.
- **`console.warn` 을 쓴다.** Nest 로거를 쓰면 접두사가 붙고 테스트 요약과 섞여 오히려 안
  보인다. 리포터 출력이 목적인 파일이라 이 선택을 했고 주석에 적었다.
- **CI 에서 실제로 배너가 보이는지는 이 브랜치의 파이프라인으로 확인해야 한다.** 로컬
  통과만으로는 부족하다 — CI 를 건드리는 티켓이므로 **머지 전에 그 출력을 직접 봐야 한다.**

---

## §7 인프라 파트에 전달할 것

`infra/jenkins/Jenkinsfile.be.ci` 에 체인 컨테이너를 붙일 때:

1. `Start Test Database` 옆에 Hardhat 노드 컨테이너를 띄우고 `pnpm chain:deploy:local` 실행
2. `CHAIN_E2E_RPC_URL` · `CHAIN_E2E_MARKET_ADDRESS` · `CHAIN_E2E_TOKEN_ADDRESS` ·
   `CHAIN_E2E_ADMIN_PRIVATE_KEY` · `CHAIN_E2E_RELAYER_PRIVATE_KEY` 주입
3. 마지막에 **`CHAIN_E2E_REQUIRED=1`** 을 켜면 그 뒤로는 스킵이 곧 실패가 된다

**BE 코드는 고칠 필요가 없다.**
