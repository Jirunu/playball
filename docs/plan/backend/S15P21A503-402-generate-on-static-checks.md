# [S15P21A503-402] 로컬 정적 검사 명령에 Prisma 클라이언트 생성 연결 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-402](https://ssafy.atlassian.net/browse/S15P21A503-402) — `[BE] 로컬 정적 검사 명령에 Prisma 클라이언트 생성 연결` |
| **브랜치** | `chore/S15P21A503-402-generate-on-static-checks` |
| **담당** | 이예준 (BE) · SP 1 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — `[DEV] 개발 관련 기본 세팅 준비` |
| **관련** | [S15P21A503-272](https://ssafy.atlassian.net/browse/S15P21A503-272) `relates to` — 이 티켓이 그 자동화의 빈 구멍을 메운다 |

### 완료 기준

1. 루트 `pnpm lint` · `pnpm typecheck` · `pnpm test` 가 실행 전에 Prisma 클라이언트를 생성한다
2. CI(`infra/jenkins/run-ci.sh`)는 영향을 받지 않는다

---

## 1. 왜 이 작업이 필요한가

### 자동화는 이미 있다 — 걸린 지점이 둘뿐이다

[`be/prisma/db-sync.mts`](../../../be/prisma/db-sync.mts)(272)가 `migrate deploy` + `generate` 를 돌린다. 그 파일의 목적이 *"스키마가 바뀐 브랜치를 받은 사람이 아무것도 치지 않아도 되게 하는 것"* 이다. 그런데 붙어 있는 곳이 **`pnpm dev` 와 `test:e2e` 둘뿐**이다.

| 명령 | db-sync 걸림? | 생성 클라이언트가 필요한가 |
|---|---|---|
| `pnpm dev` | ✅ | ✅ |
| `pnpm --filter be test:e2e` | ✅ | ✅ |
| `pnpm lint` | ❌ | ✅ (타입 인식 ESLint) |
| `pnpm typecheck` | ❌ | ✅ |
| `pnpm --filter be test` (단위) | ❌ | ✅ |
| `pnpm test` (루트) | 마지막 e2e 단계에서만 | ✅ — **그 앞 단위 테스트는 낡은 클라이언트로 돈다** |

### 실제로 두 번 물렸다

- [355 결과 문서](../../result/backend/S15P21A503-355-soft-hard-balance-ledger.md): *"루트 lint 는 생성 클라이언트가 낡아 develop 에서 추가된 모델을 인식하지 못해 실패했다"*
- 358 2단계 착수 시 로컬 dev DB 가 마이그레이션 **5개** 뒤처져 있었다 — `pnpm dev` 를 띄운 적이 없어서다

둘 다 원인이 같다. **검사만 돌리는 흐름에는 동기화 지점이 없다.**

---

## 2. 무엇을 할 것인가

루트 `package.json` 의 세 스크립트 앞에 기존 `generate` 를 붙인다.

```jsonc
"lint":      "pnpm generate && pnpm --filter be --filter @app/shared lint",
"typecheck": "pnpm generate && pnpm -r typecheck",
"test":      "pnpm generate && pnpm --filter @app/shared test && …",
```

**새 스크립트도 새 의존성도 만들지 않는다.** `generate` 는 이미 있다.

### 2-1. 🔴 `migrate deploy` 는 붙이지 않는다

두 명령의 성질이 다르다.

| | DB 접속 | 실패 조건 |
|---|---|---|
| `prisma generate` | **안 한다.** 스키마 파일만 읽는다 | 없다 (실측 144ms) |
| `prisma migrate deploy` | 한다 | **DB 가 꺼져 있으면 `db-sync` 가 `exit 1`** |

`db-sync` 를 통째로 붙이면 **도커를 안 띄운 사람이 린트조차 못 한다.** 지금 실패하지 않던 흐름을 실패하게 만드는 변경은 하지 않는다.

DB 동기화는 그것이 실제로 필요한 자리(`pnpm dev` · `test:e2e`)에 그대로 남는다. 마이그레이션이 밀려 있으면 **다음에 서버를 띄우거나 e2e 를 돌릴 때** 맞춰진다.

### 2-2. CI 는 왜 영향이 없나

[`infra/jenkins/run-ci.sh`](../../../infra/jenkins/run-ci.sh) 의 `be` 잡은 **루트 스크립트를 부르지 않는다.**

```bash
pnpm generate                      # ← 이미 맨 앞에서 한 번 돈다
pnpm --filter be lint              # ← 패키지 스크립트를 직접 부른다
pnpm --filter be typecheck
pnpm --filter be test
```

즉 사람은 루트 스크립트를, CI 는 필터 스크립트를 쓴다. **루트에만 붙이면 경계가 정확히 갈린다** — CI 는 한 줄도 바뀌지 않고 중복 실행도 없다.

### 2-3. 파일

| 파일 | 변경 |
|---|---|
| `package.json` (루트) | 세 스크립트에 `pnpm generate &&` 접두 |
| `docs/SETUP.md` 또는 `README.md` | 해당 안내가 있으면 갱신 (없으면 건드리지 않는다) |

---

## 3. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 낡은 클라이언트에서 자동 복구되는가 | 생성물을 지우고 `pnpm lint` → 통과한다 |
| 2 | **DB 가 꺼져 있어도 되는가** | `pnpm infra:down` 후 `pnpm typecheck` → 통과한다 (이것이 `migrate deploy` 를 안 붙인 이유다) |
| 3 | CI 경로 무영향 | `pnpm --filter be lint` 가 generate 를 부르지 않는다 |
| 4 | 추가 비용 | `pnpm lint` 소요 시간 증가가 체감되지 않는 수준인지 |
| 5 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각 1회 · `pnpm test` |

---

## 4. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| git 훅(post-merge · post-checkout) | 커밋해도 자동 활성화되지 않는다 — `core.hooksPath` 설정이나 husky(새 의존성)가 필요하고 6명이 각자 한 번 세팅해야 한다. **이번 선택지에서 제외됐다** |
| `postinstall` 에서 `git config` 자동 설정 | 남의 git 설정을 조용히 바꾼다 |
| `lint` · `typecheck` 에 `migrate deploy` | §2-1 |
| CI 스크립트 변경 | 이미 `pnpm generate` 를 부른다 |
| `db-sync.mts` 수정 | 그 파일은 지금 하는 일을 정확히 하고 있다 |

---

## 5. 열린 질문

없다. 자동화 범위는 이미 합의됐다(`generate` 만 추가).
