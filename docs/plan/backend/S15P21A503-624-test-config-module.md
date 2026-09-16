# S15P21A503-624 · `be/.env` 를 읽는 통합 스펙 둘을 `testConfigModule` 로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-624](https://ssafy.atlassian.net/browse/S15P21A503-624) |
| **브랜치** | `chore/S15P21A503-624-test-config-module` (base `develop`) |
| **담당** | 이예준 · SP 1 · Medium · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 두 스펙이 `testConfigModule` 을 쓰고, `be/.env` 에 어떤 값이 있어도 결과가 달라지지 않는다. 같은 모양이 더 있는지 `ConfigModule.forRoot` 전수 검색으로 확인한다 |

---

## 1. 왜 먼저 하는가

이 티켓은 **다른 작업의 안전장치**다. 누출이 살아 있는 동안은 뒤따르는 모든 통합 테스트가
**개발자 로컬 `be/.env` 에 따라 결과가 갈린다.**

실제로 터졌다 — S15P21A503-586 회귀에서 **23건이 실패**했고, 원인은 371 Amoy 인수 실행 뒤
`be/.env` 에 남은 `RELAYER_EXPIRY_MARGIN_SECONDS=20` 이었다. `.env.test` 의
`CLOSE_MARGIN_SECONDS=15` 와 만나 refine(`CLOSE > EXPIRY`)이 깨졌다.

🔴 **증상이 *"테스트가 깨졌다"* 로만 보여 코드 회귀로 오진하기 쉽다.** CI 는 `.env` 가
없어 멀쩡하므로 **로컬에서만 재현되는 함정**이라 더 오래 숨는다.

그리고 **640 이 손댈 `test/reorg.integration-spec.ts` 를 이 티켓이 먼저 정리**하므로 두
브랜치의 충돌도 사라진다.

---

## 2. 현재 상태 — 전수 검색은 이미 끝냈다

완료 기준이 요구한 전수 검색을 착수 전에 돌려 [Jira 코멘트](https://ssafy.atlassian.net/browse/S15P21A503-624)
로 남겼다. `be/` 전체에 `ConfigModule.forRoot` 는 **9곳**이고 고칠 것은 **둘뿐**이다.

| 위치 | 상태 |
|---|---|
| `test/charge-recovery.integration-spec.ts:143` | 🔴 `ignoreEnvFile` 없음 |
| `test/reorg.integration-spec.ts:102` | 🔴 `ignoreEnvFile` 없음 |
| `src/clients/**/*.module.spec.ts` 4곳 | ✅ `ignoreEnvFile: true` |
| `src/app.module.ts` · `replay.module.ts` · `reconcile.module.ts` | ✅ 프로덕션 — `.env` 를 읽는 것이 의도 |

---

## 3. 무엇을 할 것인가

두 스펙에서 같은 치환을 한다.

```diff
- import { ConfigModule } from '@nestjs/config';
- import { envSchema } from '../src/common/config/env.schema';
+ import { testConfigModule } from './fixtures/config';

-       ConfigModule.forRoot({
-         isGlobal: true,
-         validate: (c) => envSchema.parse(c),
-       }),
+       testConfigModule(),
```

### import 정리 (보강 — 실제 쓰임 확인함)

| 파일 | `envSchema` | `Env` 타입 | 조치 |
|---|---|---|---|
| `charge-recovery.integration-spec.ts:16` | `validate` 에서만 (`:145`) | `ConfigService<Env, true>` 로 계속 쓴다 | **`envSchema` 만 지우고 `type Env` 는 남긴다** |
| `reorg.integration-spec.ts:10` | `validate` 에서만 (`:104`) | 안 쓴다 | **줄 전체를 지운다** |

`charge-recovery` 는 한 줄에 둘을 함께 import 한다 (`import { envSchema, type Env } from …`)
— 통째로 지우면 `Env` 가 없어져 타입체크가 깨진다. **내 변경 때문에 쓰이지 않게 된 것만**
지운다(CLAUDE.md §2-3).

---

## 4. 🔴 이 변경이 드러낼 수 있는 것

`ignoreEnvFile: true` 는 **`be/.env` 가 조용히 채워 주던 값을 끊는다.** 그 값에 기대고
있던 것이 있으면 **이 작업 때문에 깨지는 것이 아니라, 원래 깨져 있던 것이 드러난다.**

`.env.test` 에 있는 키는 14개다 — `DATABASE_URL` · `CHAIN_ADAPTER` · `AI_ADAPTER` ·
`CLOSE_MARGIN_SECONDS` · `CHAIN_CONFIRMATIONS` · `CHAIN_ID` ·
`CHARGE_REMINT_AFTER_MINUTES` · `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` ·
`WALLET_CHALLENGE_SECRET` · `JWT_SECRET` · `THROTTLE_*` 3개.

나머지는 `envSchema` 의 기본값으로 간다. 두 스펙이 기본값으로 못 도는 값을 요구하면
`testConfigModule({ KEY: '값' })` 오버라이드로 **그 스펙 안에서 명시**한다 — `.env.test`
에 넣지 않는다. 한 스펙의 사정을 전역 파일에 적으면 다음 사람이 그 값이 왜 있는지 모른다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 통과 | 두 스펙이 통과한다 |
| ② 🔴 **누출 차단 실측** | `be/.env` 에 `RELAYER_EXPIRY_MARGIN_SECONDS=20` 을 **일부러 넣고** 두 스펙을 돌린다 — 586 을 깨뜨렸던 바로 그 값이다. 통과해야 한다 |
| ③ 원복 | ②의 값을 `be/.env` 에서 지우고 원래 상태 확인 |
| ④ 회귀 | `pnpm --filter be test` · `test:e2e` — 건수 불변 |
| ⑤ 린트·타입체크 | MR 직전 1회 |

**②가 이 티켓의 유일한 실질 검증이다.** ①만 보면 *"원래도 통과하던 것"* 과 구분되지 않는다.

⚠️ ②는 `be/.env` 를 건드리므로 **끝나면 반드시 되돌린다.** 그 파일은 추적 대상이 아니지만
사용자의 로컬 설정이다.

---

## 6. 하지 않을 것

- **`.env.test` 에 키 추가** — §4 의 이유. 필요하면 스펙별 오버라이드
- **단위 스펙 4곳을 `testConfigModule` 로 통일** — 누출이 없어 고칠 이유가 없고, 그쪽은
  `envSchema.parse(env)` 로 값을 **직접 주입**하는 형태라 헬퍼로 바꾸면 모양이 달라진다.
  Jira 코멘트에 이 판단을 적어 두었다
- **`testConfigModule` 자체 수정** — 지금 모양으로 충분하다
