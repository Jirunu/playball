# [S15P21A503-402] 로컬 정적 검사 명령에 Prisma 클라이언트 생성 연결 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-402](https://ssafy.atlassian.net/browse/S15P21A503-402) — `[BE] 로컬 정적 검사 명령에 Prisma 클라이언트 생성 연결` |
| **계획서** | [`docs/plan/backend/S15P21A503-402-generate-on-static-checks.md`](../../plan/backend/S15P21A503-402-generate-on-static-checks.md) |
| **브랜치** | `chore/S15P21A503-402-generate-on-static-checks` |
| **담당** | 이예준 (BE) · SP 1 |
| **결과** | 루트 `pnpm lint` · `typecheck` · `test` 가 실행 전에 Prisma 클라이언트를 생성한다. **바뀐 것은 `package.json` 세 줄뿐**이고 CI 는 한 줄도 바뀌지 않았다. |

---

## §0 개념 정리

두 가지를 섞지 않는 것이 이 티켓의 전부다.

| | `prisma generate` | `prisma migrate deploy` |
|---|---|---|
| 무엇을 맞추나 | **생성 클라이언트** (`be/src/generated/prisma/`) | **DB 스키마** |
| DB 접속 | **안 한다.** 스키마 파일만 읽는다 | 한다 |
| 없으면 나는 증상 | 타입을 못 찾아 lint·typecheck 가 무너진다 | 런타임에 없는 컬럼을 찾는다 |
| 안전하게 붙일 수 있는 곳 | **어디든** | DB 가 필요한 자리에만 |

**이 티켓은 왼쪽 칸만 다룬다.** 오른쪽은 기존 `db-sync`(272)가 계속 맡는다.

---

## §1 구조 — 무엇이 어디에 붙어 있나

```text
                          generate   migrate deploy
pnpm dev                     ✅            ✅        ← db-sync (272)
pnpm --filter be test:e2e    ✅            ✅        ← db-sync (272)

pnpm lint                    ✅ 신규        ❌        ← 이 티켓
pnpm typecheck               ✅ 신규        ❌        ← 이 티켓
pnpm test                    ✅ 신규        (e2e 단계에서)  ← 이 티켓

pnpm --filter be lint        ❌            ❌        ← CI 경로. 바꾸지 않았다
```

🔴 **사람은 루트 스크립트를, CI 는 필터 스크립트를 쓴다.** [`infra/jenkins/run-ci.sh`](../../../infra/jenkins/run-ci.sh) 의 `be` 잡이 맨 앞에서 `pnpm generate` 를 한 번 부른 뒤 `pnpm --filter be lint` 식으로 패키지 스크립트를 직접 호출한다. 그래서 **루트에만 붙이면 경계가 정확히 갈린다** — CI 무영향, 중복 실행 없음.

---

## §2 코드

`package.json`(루트) 세 줄. 기존 `generate` 스크립트를 앞에 붙였다.

```diff
-"lint":      "pnpm --filter be --filter @app/shared lint",
+"lint":      "pnpm generate && pnpm --filter be --filter @app/shared lint",
-"typecheck": "pnpm -r typecheck",
+"typecheck": "pnpm generate && pnpm -r typecheck",
-"test":      "pnpm --filter @app/shared test && …",
+"test":      "pnpm generate && pnpm --filter @app/shared test && …",
```

**새 스크립트도 새 의존성도 만들지 않았다.**

### 2-1. 🔴 `migrate deploy` 를 붙이지 않은 이유

`db-sync` 를 통째로 붙이는 쪽이 더 완전해 보인다. 그러나 그 스크립트는 **DB 포트를 먼저 찔러 보고 닫혀 있으면 `exit 1`** 한다.

```ts
if (!(await probe(host, port))) {
  fail(`✖ DB 에 연결할 수 없다 — ${host}:${port} …  pnpm infra:up`);
}
```

붙이면 **도커를 띄우지 않은 사람이 린트조차 못 한다.** 지금 실패하지 않던 흐름을 실패하게 만드는 변경은 하지 않는다. 마이그레이션이 밀려 있으면 그것이 실제로 필요한 순간 — 서버를 띄우거나 e2e 를 돌릴 때 — `db-sync` 가 맞춘다.

### 2-2. 문서

[`docs/SETUP.md`](../../SETUP.md) 가 *"`pnpm generate` 를 빼먹으면 `pnpm typecheck` 가 실패합니다"* 라고 안내하고 있었다. **이제 사실이 아니므로** 고쳤다 — 초기 세팅에서 한 번 돌려 두면 IDE 가 곧바로 타입을 인식한다는 안내는 남기고, 빼먹어도 검사 명령이 스스로 생성한다는 것과 **DB 쪽은 다르다**는 것을 함께 적었다.

---

## §3 검증 결과

### 3-1. 실제로 돌린 것

| # | 확인 | 결과 |
|---|---|---|
| 1 | 생성물을 지우고 `pnpm lint` | **통과.** 클라이언트가 다시 만들어졌다(7개 파일) |
| 2 | **DB 를 내리고** 생성물도 없는 상태에서 `pnpm typecheck` | **통과** — 2-1 의 근거를 실측했다 |
| 3 | CI 경로가 generate 를 부르지 않는지 | 아래 음성 시험이 증명한다 |
| 4 | 비용 | `pnpm lint` **25초** vs 필터 경로 17초 → **+8초** |
| 5 | 회귀 | `pnpm test` — shared 50 · contracts 196 · be 단위 **739** · 통합·e2e **577 통과 / 29 skipped** |
| 6 | 모듈 경계 | `pnpm depcruise` 통과 (260 모듈) |

### 3-2. 음성 시험 — 고치기 전 경로는 실제로 무너진다

생성 클라이언트를 지우고 **필터 스크립트**(= CI 가 쓰는 경로, generate 없음)를 돌렸다.

```text
✖ 3484 problems (3356 errors, 128 warnings)
  Unsafe call of a type that could not be resolved
  Unsafe member access .id on a type that cannot be resolved
```

**355 가 겪은 그 실패다.** 같은 상태에서 `pnpm lint`(루트)는 통과한다 — 차이는 앞에 붙은 `pnpm generate` 하나뿐이다.

이 시험이 두 가지를 동시에 보여 준다.

1. 구멍이 실재했다 — 낡은 클라이언트로 검사하면 3천 건이 쏟아진다
2. **CI 경로는 그대로다** — 필터 스크립트는 여전히 generate 를 부르지 않으므로, CI 가 맨 앞에서 한 번 부르는 구조에 변화가 없다

### 3-3. 비용을 어떻게 볼 것인가

`pnpm lint` 가 17초 → 25초가 됐다. **+8초**다.

컨벤션이 lint·typecheck 를 **MR 직전 1회**만 돌리게 하므로([`git_convention.md`](../../git_convention.md)), 이 비용은 MR 당 한 번 든다. 반대로 잃던 것은 *"3천 건 오류를 보고 원인을 찾는 시간"* 이었다. 355 담당자는 그 자리에서 원인을 못 찾아 **루트 lint 실패를 결과 문서에 미해결로 기록**했다.

⚠️ 검사를 자주 돌리는 흐름(IDE 저장 시 lint 등)에는 이 비용이 반복된다. 다만 그런 흐름은 보통 **필터 스크립트나 에디터 통합**을 쓰므로 이 변경에 걸리지 않는다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 이 티켓이 덮지 못하는 구멍

| 상황 | 지금 | 왜 안 덮었나 |
|---|---|---|
| `git pull` 직후 아무 명령도 안 침 | 그대로 낡아 있다 | git 훅이 필요한데, 커밋해도 자동 활성화되지 않는다 — `core.hooksPath` 설정이나 husky(새 의존성)를 6명이 각자 한 번 해야 한다. **이번 범위에서 제외하기로 했다** |
| 마이그레이션이 밀린 채 단위 테스트만 돌림 | 통과한다 (단위는 DB 를 안 쓴다) | 문제가 아니다 |
| 마이그레이션이 밀린 채 서버 기동·e2e | `db-sync` 가 맞춘다 | 272 가 이미 처리 |

### 4-2. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | 루트 검사 명령이 8초 느려졌다 | MR 직전 1회 규칙 | 자주 돌리는 사람에게는 체감될 수 있다. 필터 스크립트를 쓰면 된다 |
| 2 | `pnpm test` 는 e2e 단계에서 `db-sync` 가 generate 를 **한 번 더** 부른다 | 멱등이고 비용이 작다 | 중복 자체는 남는다 |
| 3 | **DB 스키마가 밀린 것은 여전히 조용하다** | 서버·e2e 를 돌리면 드러난다 | 검사만 돌리는 사람은 모른다. 이 티켓이 의도적으로 남긴 경계다([§2-1](#2-1--migrate-deploy-를-붙이지-않은-이유)) |

### 4-3. 실행하지 못한 검증

없다. 위 여섯 항목을 모두 로컬에서 돌렸다. DB 정지 시험은 `infra-db-1` · `infra-db-test-1` 만 멈추고(체인 컨테이너는 건드리지 않았다) 확인 후 되살렸다.

**CI 에서의 실측은 하지 못했다.** CI 경로가 바뀌지 않았음을 스크립트 구조와 음성 시험으로 확인했을 뿐이므로, 첫 파이프라인 결과를 한 번 보는 것이 좋다.
