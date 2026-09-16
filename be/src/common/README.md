# common

응답 봉투(`interceptors/`), 예외 필터(`filters/`), 에러 코드(`errors/`), `PrismaService`(`prisma/`),
env 스키마(`config/`), 인증 가드와 `@Public()`(`guards/` · `auth/`), 헬스 체크(`health/`),
인덱서 상태 저장소(`observability/`), Swagger 봉투 헬퍼(`swagger/`), BigInt 범위 상수(`bigint-range.ts`),
KST 달력 좌표와 하루 경계 헬퍼(`time/`).

**도메인 로직이 들어오면 안 되는 자리다.** 판정·계산·상태 전이가 여기 있으면 잘못된 것이다.

## ⚠️ 다만 "기능 이름이 보이면 무조건 잘못" 은 아니다

`ai-content-types.ts` 가 그 예외다. `PRE_INFO` · `RESULT_SUMMARY` 라는 기능 이름이 보이지만
**`modules/betting-events` 와 `modules/kbo-games` 가 함께 쓰는 계약**이라 여기 말고는 둘 곳이 없다 —
`.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 모듈 간 직접 import 를 막기 때문이다.

기준은 **이름이 아니라 내용**이다.

| 여기 둬도 되는 것 | 두면 안 되는 것 |
|---|---|
| 두 모듈 이상이 공유하는 **타입·상수·스키마** | 한 모듈만 쓰는 것 — 그 모듈로 |
| 판정 없이 모양만 정하는 것 | **판정·계산·상태 전이** — 도메인 서비스로 |

⚠️ 공유 대상이 **프론트엔드와도 겹치면** `packages/shared` 가 맞다. `common/` 은 백엔드 안에서만
공유되는 것을 둔다.
