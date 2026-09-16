# S15P21A503-624 결과 · `be/.env` 를 읽는 통합 스펙 둘을 `testConfigModule` 로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-624](https://ssafy.atlassian.net/browse/S15P21A503-624) |
| **브랜치** | `chore/S15P21A503-624-test-config-module` |
| **계획서** | [`docs/plan/backend/S15P21A503-624-test-config-module.md`](../../plan/backend/S15P21A503-624-test-config-module.md) |
| **한 줄 결과** | 두 스펙이 `be/.env` 를 더 이상 읽지 않는다. **586 을 깨뜨렸던 값을 일부러 심어 증명했다** |

---

## §1 구조

```
be/test/
├── charge-recovery.integration-spec.ts   ConfigModule.forRoot → testConfigModule
└── reorg.integration-spec.ts             〃
```

```diff
-        ConfigModule.forRoot({
-          isGlobal: true,
-          validate: (c) => envSchema.parse(c),
-        }),
+      imports: [testConfigModule()],
```

**동작 코드는 한 줄도 바꾸지 않았다.** 스펙 둘의 설정 조립만 바뀐다.

### import 정리

| 파일 | 지운 것 | 남긴 것 |
|---|---|---|
| `charge-recovery` | `ConfigModule` · `envSchema` | `ConfigService` · `type Env` — `ConfigService<Env, true>` 로 `thresholdMinutes` 를 읽는다 |
| `reorg` | `ConfigModule` · `envSchema` 줄 전체 | — |

`charge-recovery` 는 `import { envSchema, type Env }` 로 둘을 함께 들여왔다. **통째로
지우면 `Env` 가 사라져 타입체크가 깨진다** — `envSchema` 만 떼어 냈다.

---

## §2 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 두 스펙 통과 | ✅ **23 tests passed** |
| ② | 🔴 **누출 차단 실측** | ✅ `be/.env` 에 `RELAYER_EXPIRY_MARGIN_SECONDS=20` 을 넣고도 **23건 통과** |
| ③ | 🔴 **변이** | ✅ 코드를 되돌리자 **586 의 실패가 그대로 재현** |
| ④ | `be/.env` 원복 | ✅ 1,169 바이트 → 1,169 바이트, 키 줄 수 2 → 2 |
| ⑤ | 회귀 (단위) | ✅ **1,316 tests passed** |
| ⑥ | 회귀 (e2e) | ✅ **45 suites / 857 passed** |
| ⑦ | 린트·타입체크 | ✅ 통과 |
| ⑧ | 남은 원시 `ConfigModule` | ✅ `test/` 에 **헬퍼 본체 하나뿐** |

### 🔴 ③이 이 티켓의 전부다

②만 보면 *"원래도 통과하던 것"* 과 구분되지 않는다. 그래서 **코드를 되돌리고 같은 값으로
다시 돌렸다.**

```
"message": "CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다 — …"
```

**586 에서 23건을 깨뜨린 그 메시지다.** 즉 ②의 통과는 우연이 아니라 `ignoreEnvFile` 이
실제로 막은 결과다.

⚠️ `be/.env` 에는 이미 `RELAYER_EXPIRY_MARGIN_SECONDS=10`(5번 줄)이 **정상 값으로** 있었고,
실험은 파일 끝에 `=20` 을 덧붙여 dotenv 의 나중 값 우선을 이용했다. 실험 뒤 백업본으로
바이트 단위 복구했다.

---

## §3 착수 전에 끝낸 전수 검색

완료 기준이 요구한 `ConfigModule.forRoot` 전수 검색을 **착수 전에** 돌려 Jira 코멘트로
남겼다. `be/` 전체 9곳 중 고칠 것은 둘뿐이었다 — 나머지 넷(단위 스펙)은 이미
`ignoreEnvFile: true` 이고, 셋(프로덕션 모듈)은 `.env` 를 읽는 것이 의도다.

---

## §4 작업 중 만난 것 — 내 변경과 무관한 환경 문제

첫 실행에서 **23건이 전부 실패**했다. 숫자가 586 과 같아 잠깐 같은 문제로 보였지만
**원인이 달랐다.**

```
PrismaClientKnownRequestError: Invalid `prisma.bet.deleteMany()` invocation
```

`docker ps -a` 로 보니 **테스트 DB 컨테이너(`infra-db-test-1`)가 아예 없었다.** 세션 중
어느 시점에 제거됐다. `pnpm infra:up` 으로 되살리고 `prisma/db-sync.mts .env.test` 로
마이그레이션 23개를 적용하니 통과했다.

**같은 실패 건수에 속지 않은 것이 요점이다.** 오류 본문을 열어 보지 않았으면 *"내 변경이
586 을 재현했다"* 로 오진할 수 있었다.

---

## §5 남은 위험

- **`.env.test` 에 없는 키는 스키마 기본값으로 간다.** 지금 두 스펙은 그것으로 충분하지만,
  앞으로 기본값이 없는 필수 키를 쓰는 코드가 이 스펙에 들어오면 **그 순간 실패한다.**
  그때는 `.env.test` 가 아니라 `testConfigModule({ KEY: '값' })` 으로 **그 스펙 안에서**
  명시해야 한다 — 한 스펙의 사정을 전역 파일에 적으면 다음 사람이 이유를 모른다.
- ⚠️ **단위 스펙 넷은 `ignoreEnvFile: true` 를 직접 쓴다.** 누출이 없어 이 티켓에서
  건드리지 않았지만, `testConfigModule` 과 **두 갈래**라 훗날 헬퍼에 무언가를 더하면
  넷은 못 받는다. Jira 코멘트에 적어 두었다.
- **이 티켓은 규칙을 강제하지 않는다.** 새 통합 스펙이 원시 `ConfigModule.forRoot` 를 쓰면
  아무도 막지 않는다. 린트 규칙으로 잠그는 방법이 있지만 이 티켓 범위를 넘고, 지금
  `be/test` 의 유일한 예외가 헬퍼 본체라 규칙을 쓰려면 그 파일을 면제해야 한다.
