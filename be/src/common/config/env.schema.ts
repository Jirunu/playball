import { z } from 'zod';

/**
 * 개발용 로컬 체인의 체인 ID.
 *
 * 이 목록 **밖**이면 퍼블릭 체인으로 본다. 퍼블릭 체인은 블록이 이미 수천만 개라
 * 인덱서 시작 블록을 반드시 지정해야 한다(아래 refine, S15P21A503-454).
 */
export const LOCAL_CHAIN_IDS: ReadonlySet<number> = new Set([
  31337, // hardhat
  1337, // ganache
]);

/**
 * 레이트리밋 설정 (S15P21A503-483, 감사 §10-3).
 *
 * 482 가 해싱을 비동기로 바꿔 *"서버가 죽은 것처럼 보이는 것"* 을 막았고, 이 상한이
 * *"CPU·외부 API 비용을 태우는 것"* 을 막는다. 둘이 한 쌍이다.
 *
 * 🔴 **값을 환경변수로 뺀 이유가 시연이다.** 같은 와이파이를 쓰면 여러 명이 한 공인 IP 로
 * 묶인다 — 발표·심사 당일에 상한이 걸리는 것이 가장 나쁜 결과라, 그 자리에서 넉넉히 올릴
 * 수 있어야 한다.
 *
 * ⚠️ **아래 `envSchema` 와 {@link readThrottleEnv} 가 이 한 정의를 공유한다.** 상한을
 * 라우트별로 다르게 주려면 `@Throttle` 데코레이터가 값을 알아야 하는데, 데코레이터는
 * **모듈 로드 시점**에 평가되어 `ConfigService` 보다 이르다. 그래서 같은 스키마로
 * `process.env` 를 한 번 더 읽는다 — 값을 두 벌 적지 않기 위해 상수를 여기 하나로 둔다.
 */
const THROTTLE_ENV = {
  /** 일반 경로 허용 횟수 (조회 등). 화면 하나가 여러 번 부른다 */
  THROTTLE_DEFAULT_LIMIT: z.coerce.number().int().min(1).default(120),
  /** 일반 경로 측정 구간 (ms) */
  THROTTLE_DEFAULT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
  /**
   * 인증 경로(로그인·가입) 허용 횟수.
   *
   * scrypt 1회가 33ms 다(S15P21A503-482 실측). 10회면 0.33초어치이고, 사람이 오타를
   * 내도 분당 10번을 넘기지는 않는다.
   */
  THROTTLE_AUTH_LIMIT: z.coerce.number().int().min(1).default(10),
  /** 인증 경로 측정 구간 (ms) */
  THROTTLE_AUTH_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
  /**
   * AI 질의 허용 횟수.
   *
   * 🔴 **다른 것과 비용 축이 다르다** — CPU 가 아니라 **외부 API 요금**이다. 느려지는
   * 것이 아니라 청구서가 커지므로 더 좁게 잡는다.
   */
  THROTTLE_AI_LIMIT: z.coerce.number().int().min(1).default(10),
  /** AI 질의 측정 구간 (ms) */
  THROTTLE_AI_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
  /**
   * 댓글 **작성** 허용 횟수 (S15P21A503-723).
   *
   * 사람이 손으로 누르는 경로다. 3초에 한 번씩 써도 안 걸리는 값으로 둔다.
   */
  THROTTLE_COMMENT_LIMIT: z.coerce.number().int().min(1).default(20),
  /** 댓글 작성 측정 구간 (ms) */
  THROTTLE_COMMENT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
  /**
   * 댓글 **조회(폴링)** 허용 횟수 (S15P21A503-723).
   *
   * 🔴 **읽기 경로인데 상한을 따로 두는 이유가 있다.** 화면이 **1초마다** 부르므로 뷰어
   * 한 명이 분당 60회이고, 같은 페이지의 중계 폴링(3초)까지 더하면 **80회**다. 기본 묶음
   * 120회로는 **같은 공인 IP 를 쓰는 두 명이면 넘긴다** — 추적 단위가 사용자가 아니라
   * **IP** 이기 때문이다(`ThrottlerGuard` 기본값).
   *
   * 400 은 **시연장 6명 × 60회 = 360** 에 여유를 더한 값이다. 더 많은 인원이 한 회선을
   * 쓰면 이 값을 올려야 한다 — 이 파일 맨 위 주석의 시연 시나리오가 그것이다.
   *
   * ⚠️ **기본 묶음(`THROTTLE_DEFAULT_LIMIT`)을 올려서 해결하지 않는다.** 그러면 로그인·
   * 충전·베팅의 상한까지 함께 풀린다.
   */
  THROTTLE_COMMENT_POLL_LIMIT: z.coerce.number().int().min(1).default(400),
  /** 댓글 조회 측정 구간 (ms) */
  THROTTLE_COMMENT_POLL_TTL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(60_000),
} as const;

/**
 * `@Throttle` 데코레이터가 쓰는 레이트리밋 값을 읽는다.
 *
 * 🔴 **`ConfigService` 를 쓸 수 없어서 있는 함수다.** 데코레이터는 클래스 정의 시점(=모듈
 * import)에 평가되는데 그때는 Nest 의 DI 가 아직 없다. 대신 {@link THROTTLE_ENV} 를
 * 그대로 써서 **기본값과 검증 규칙이 `envSchema` 와 갈라지지 않게** 한다.
 *
 * ## ⚠️ 여기서 읽는 값은 `be/.env` **파일로는 바꿀 수 없다**
 *
 * 이 함수는 `process.env` 를 직접 본다. 그런데 그 파일을 `process.env` 에 넣어 주는 것은
 * `ConfigModule.forRoot()` 이고, **그것이 이 함수보다 나중에 돈다.** `app.module.ts` 가
 * 맨 위에서 도메인 모듈을 import 하므로 컨트롤러의 `@Throttle` 이 먼저 평가되기 때문이다.
 * 실측 순서는 `readThrottleEnv` ×2 (auth · AI) → `ConfigModule.forRoot` 였다.
 *
 * | 값 | 읽는 경로 | `be/.env` 파일 |
 * |---|---|---|
 * | `THROTTLE_DEFAULT_*` | `ThrottlerModule.forRootAsync` → `ConfigService` | ✅ 먹는다 |
 * | `THROTTLE_AUTH_*` · `THROTTLE_AI_*` | 이 함수 (`@Throttle` 데코레이터) | ❌ **무시된다** |
 *
 * **운영·개발 배포에는 영향이 없다.** dev·prod 는 Compose 가 `/etc/pred-block/*.env` 를
 * 컨테이너 환경변수로 넣으므로 진짜 `process.env` 다. 테스트도 jest `setupFiles` 의
 * `test/setup-env.ts` 가 모듈 import 보다 먼저 돌아 정상이다. **어긋나는 것은 로컬
 * `pnpm dev` 하나뿐이고**, 거기서 인증·AI 상한을 바꾸려면 파일이 아니라 셸 환경변수로 준다.
 *
 * @returns 검증·형변환이 끝난 레이트리밋 값
 */
export function readThrottleEnv() {
  return z.object(THROTTLE_ENV).parse(process.env);
}

/**
 * @file 환경변수 스키마 및 런타임 검증 (Environment Variables Schema)
 * @description Zod 기반으로 서버 기동 시 필요한 환경변수 유효성을 검증하고 타입 안전한 Env 타입을 제공한다.
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
    DATABASE_URL: z.string().url(),
    CHAIN_ADAPTER: z.enum(['mock', 'rpc']),
    CHAIN_ID: z.coerce.number().int().default(31337),
    CHAIN_RPC_URL: z.string().url().optional(),
    /** PredictionMarket 스마트 컨트랙트 주소 */
    CHAIN_MARKET_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    /** PointToken 스마트 컨트랙트 주소 */
    CHAIN_POINT_TOKEN_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    /**
     * PlayerCard(카드 NFT) 스마트 컨트랙트 주소.
     *
     * 🔴 **마켓 주소와 다른 컨트랙트다.** 릴레이어는 이 주소로 `mintFor` 를 보내고,
     * 사용자 서명의 EIP-712 도메인 `verifyingContract` 도 이 값이다 — 잘못 넣으면 서명이
     * 전부 `InvalidSignature` 로 거부된다.
     */
    CHAIN_PLAYER_CARD_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    /** 관리자 전송용 계정 개인키 (이벤트 생성, 정산, 취소 및 포인트 충전 민팅 트랜잭션 서명) */
    CHAIN_ADMIN_PRIVATE_KEY: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/, '개인키는 0x + 64자 hex 여야 합니다')
      .optional(),
    /** 베팅 릴레이어용 계정 개인키 (사용자 서명 배치 트랜잭션 대납 전송) */
    CHAIN_RELAYER_PRIVATE_KEY: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/, '개인키는 0x + 64자 hex 여야 합니다')
      .optional(),
    /**
     * 수수료 회수 지갑 **주소** (S15P21A503-557, `docs/adr/0012-rake-sweep.md`).
     * `PredictionMarket.sweepRake(to)` 에 넣을 값이다.
     *
     * 🔴 **개인키가 아니라 주소다.** 위 둘과 달리 이 지갑은 받기만 하고 아무것도 보내지
     * 않으므로 서버가 서명할 일이 없다 — 키를 여기 두면 서버 침해 시 회수한 포인트까지
     * 함께 털린다. 관리자·릴레이어와 다른 계정으로 둔다.
     */
    CHAIN_TREASURY_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    /**
     * 블록 최종성 확인 블록수. **두 곳이 쓰지만 이제 둘 다 폴백 전용이다**
     * (S15P21A503-430 · S15P21A503-509).
     *
     * | 쓰는 곳 | 역할 | 태그를 주는 노드에서는 |
     * |---|---|---|
     * | `RpcFinalityAdapter` (충전 확정) | 확정 경계 = `최신 − 이 값` | 쓰이지 않는다 — `finalized` 가 경계다 (430) |
     * | `indexer.service.ts` 의 `safeHead` | 체인 머리보다 몇 블록 뒤에서 따라갈지 | 쓰이지 않는다 — `finalized` 까지만 읽는다 (509) |
     *
     * 🔴 **그래서 이 값은 `finalized` 태그를 못 주는 노드에서만 의미가 있다.** 그 노드에서는
     * 두 역할이 여전히 살아 있고 둘 다 이 값을 쓴다 — 낮추면 확정 판정과 인덱싱이 **함께**
     * 얕아진다. 반대로 태그를 주는 노드에서는 이 값을 어떻게 두어도 동작이 바뀌지 않는다.
     *
     * 두 역할이 갈라지면 변수를 나누어야 했는데, **갈라지는 대신 둘 다 태그로 넘어갔다.**
     * 그래서 분리가 필요 없다.
     */
    CHAIN_CONFIRMATIONS: z.coerce.number().int().min(0).default(5),

    // ── RPC 인내심 (S15P21A503-455, 감사 CHN-08) ────────────────────────
    //
    // 🔴 **읽기와 쓰기를 나눈 것이 핵심이다.** 짧은 타임아웃은 읽기에서 순수한 이득이지만
    // (실패해도 다음 틱이 다시 읽는다), 전송 중 타임아웃은 *"실패"* 가 아니라 **"갔는지
    // 모른다"** 라서 원장 줄이 미결로 남는다. 자세한 근거는 `adapters/rpc-connection.ts`.
    //
    // 설정하지 않으면 ethers 기본값(300초 · 12회)이 정책이 된다.

    /** RPC **읽기** 한 호출의 최대 대기 (ms). 재시도 시간까지 포함한 마감이다 */
    CHAIN_RPC_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
    /** RPC **읽기** 최대 시도 횟수 */
    CHAIN_RPC_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    /** RPC **쓰기** 한 호출의 최대 대기 (ms). 읽기보다 관대하다 */
    CHAIN_RPC_SEND_TIMEOUT_MS: z.coerce.number().int().min(100).default(30_000),
    /**
     * RPC **쓰기** 최대 시도 횟수.
     *
     * 🔴 **기본값 1 은 "재시도하지 않는다" 는 뜻이고, 그게 의도다.** 같은 서명본을 다시
     * 보내는 판단은 원장을 보는 복구 루틴의 몫이지 HTTP 계층이 몰래 할 일이 아니다.
     * 올리기 전에 `rpc-connection.ts` 의 `DEFAULT_WRITE_RPC_OPTIONS` 주석을 읽어라.
     */
    CHAIN_RPC_SEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(1),

    ...THROTTLE_ENV,

    /** 인덱서 블록 폴링 주기 (ms) */
    INDEXER_POLL_MS: z.coerce.number().int().min(500).default(3000),
    /** 인덱서 1회 조회 최대 블록 범위 */
    INDEXER_BATCH_BLOCKS: z.coerce.number().int().min(1).default(500),
    /**
     * 커서가 아직 없을 때 **처음 조회할 블록**(이 블록을 포함해서 읽는다).
     *
     * 커서 행이 한 번 생기면 이 값은 무시된다 — 재시작마다 되돌아가지 않는다.
     *
     * 기본값 1 은 이 값이 없던 시절의 동작과 정확히 같다(커서 0 → 1번 블록부터).
     * 로컬 hardhat 은 블록이 몇 개뿐이라 1 이 맞다.
     *
     * 🔴 퍼블릭 체인에서는 **반드시 배포 블록으로 올린다.** Amoy 배포 블록이
     * 47,108,374 인데 1 부터 훑으면 500 블록씩 94,217 틱(약 78시간)을 돌고,
     * 그 전에 공개 RPC 가 차단한다. 그러면 인덱서가 아무것도 잡지 못하는데
     * **에러도 로그도 나지 않는다.** 값은 contracts/deployments/<chainId>.json 의
     * deploymentBlock 에서 가져온다.
     *
     * 🔴 반대로 이 값을 큰 채로 로컬로 되돌리면 커서 시작점이 체인 머리보다 앞서서
     * 역시 아무것도 인덱싱하지 않는다. 그 상태는 planAddresses 가 경고 로그로 알린다.
     */
    INDEXER_START_BLOCK: z.coerce.number().int().min(1).default(1),
    /**
     * 민팅 최종 확정 판정 폴링 주기 (ms).
     *
     * 충전 완료가 이 주기만큼 더 걸리므로 복구 루틴(분 단위)보다 짧게 둔다.
     * 충전 API 응답 시간은 이 값과 무관하다 — 선반영은 체인을 기다리지 않는다.
     */
    MINT_FINALITY_POLL_MS: z.coerce.number().int().min(500).default(3000),
    /** 릴레이어 배치 폴링 주기 (ms) */
    RELAYER_POLL_MS: z.coerce.number().int().min(500).default(3000),
    /** 릴레이어 단일 배치 최대 베팅 건수 */
    RELAYER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    /** 릴레이어 배치 제출 최대 대기 시간 (ms) */
    RELAYER_MAX_WAIT_MS: z.coerce.number().int().min(500).default(5000),
    /**
     * 베팅 서명 만료 임박 제외 마진 (초).
     *
     * **이름과 달리 릴레이어 전용이 아니다.** 두 곳에서 같은 뜻으로 쓰인다.
     *   - `relayer.service.ts` `expireStaleBets` — `deadline ≤ now + 이 값` 인 대기 건을
     *     REJECTED 로 바꾸고 예약을 해제한다
     *   - `bets.service.ts` `assertDeadline` — 접수 요청의 `deadline` 이 그만큼도 안 남았으면
     *     **400 으로 거절**한다. 접수되자마자 만료될 건에 잔액을 묶지 않기 위한 것이다
     *
     * 그래서 이 값을 올리면 워커의 만료 판정만이 아니라 **접수가 받아 주는 서명의 하한**도
     * 함께 올라간다. `CLOSE_MARGIN_SECONDS` 와의 대소관계가 뒤집히면 안 되는 이유가 이것이다
     * (파일 아래 refine 참고).
     *
     * 로컬 10 / Amoy 20 — Amoy 실측 전송 소요는 약 2초다 (S15P21A503-370).
     *
     * ## 이 값이 자금 누수 창이었다 — 지금은 아니다 (S15P21A503-451)
     *
     * 감사(RLY-06·RLY-17)는 이 마진을 *"예약 모델에 남은 유일한 자금 누수 창"* 으로
     * 지목했다. 만료가 예약을 놓은 직후 그 서명의 트랜잭션이 `deadline` 안에 채굴되면
     * 토큰은 나가는데 `hardBalance` 는 그대로였기 때문이다.
     *
     * **이제 `expireStaleBets` 가 놓기 전에 `isNonceUsed(..., 'pending')` 로 체인에
     * 묻는다.** 이미 논스가 소비됐으면 만료시키지 않고 인덱서에 넘긴다. 그래서 이 값을
     * 키워도 누수가 커지지 않는다 — 이 값이 정하는 것은 이제 *"얼마나 일찍 포기하는가"*
     * 뿐이다.
     */
    RELAYER_EXPIRY_MARGIN_SECONDS: z.coerce.number().int().min(0).default(10),
    /**
     * 서명된 민팅 트랜잭션 **재브로드캐스트** 판단 임계 시간 (분).
     *
     * 민팅 전송이 `CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 로 실패하면 원장 줄이
     * `PAID` + `mintRawTx` 있음으로 남는데, **실제로 나갔는지 알 수 없다.**
     * 이 시간만큼 지나도 확정되지 않으면 **같은 서명본을 다시 브로드캐스트한다.**
     *
     * ## S15P21A503-357 이 이 값의 위험을 크게 줄였다
     *
     * 이전에는 재전송이 *신규 논스로 새 트랜잭션을 만드는 것*이라 **짧게 잡으면 채굴 중인
     * 트랜잭션을 두 번 민팅**했다. 지금은 재전송이 같은 서명본의 재브로드캐스트라 두 번
     * 채굴될 수 없다 — 짧게 잡아도 이중 민팅이 아니고 노드가 `already known` 으로 답한다.
     *
     * 그래도 **기본값은 두지 않는다.** 짧으면 정상 채굴 대기 중인 트랜잭션을 매번 다시
     * 보내 노드를 무의미하게 두드리고, 길면 사용자가 그만큼 포인트를 확정받지 못한다.
     * 환경마다 맞는 값이 다르고 틀려도 아무 에러 없이 조용히 오작동한다.
     *
     *   로컬(즉시 채굴) / Amoy(블록 1초 × 확정 5) 모두 30 을 쓴다.
     */
    CHARGE_REMINT_AFTER_MINUTES: z.coerce
      .number({
        error:
          'CHARGE_REMINT_AFTER_MINUTES 는 필수입니다 (기본값 없음). 예: 30',
      })
      .int()
      .min(1),
    /**
     * 충전 민팅 전송 처리기 폴링 주기 (ms) (S15P21A503-357).
     *
     * **이 주기가 곧 선지급과 민팅 전송 사이의 지연이다.** 전송이 요청 경로에서 워커로
     * 옮겨졌으므로(`charge-mint.worker.ts`) 첫 전송도 이 폴링을 기다린다.
     *
     * 기본값이 `MINT_FINALITY_POLL_MS` 와 같은 3초다. 사용자는 이미 Soft 를 받아 응답을
     * 받았고 Hard 는 어차피 `CHAIN_CONFIRMATIONS` 만큼 뒤이므로, 여기서 초 단위를 아끼는
     * 것은 의미가 없다 — 대신 후보 조회가 인덱스를 타는 가벼운 질의라 3초도 부담이 아니다.
     */
    CHARGE_MINT_POLL_MS: z.coerce.number().int().min(1000).default(3000),
    /**
     * 한 민팅을 브로드캐스트할 최대 횟수 (S15P21A503-359, 정책 §5-3).
     *
     * 넘으면 워커가 재브로드캐스트를 멈추고 복구 서비스가
     * `MINT_DELAY_MANUAL_REVIEW:` 를 붙인다. 상한이 없으면 체인이 오래 죽었을 때
     * 같은 서명본을 영원히 다시 보낸다.
     *
     * ⚠️ **상한을 넘겨도 원장 줄은 `PAID` 이고 Soft 도 유지된다.** 지연은 실패의 증거가
     * 아니다 — 여기서 회수하면 늦게 채굴된 민팅이 잔액 없이 확정된다. 이 값은
     * *"자동 재시도를 멈추고 사람을 부르는 지점"* 이지 잔액 판단이 아니다.
     *
     * **기본값을 둔다.** `CHARGE_REMINT_AFTER_MINUTES` 가 기본값을 두지 않은 이유는
     * 그쪽이 이중 지급으로 이어졌기 때문인데(S15P21A503-357 이 그것도 없앴다), 이 값은
     * 틀려도 조용한 오작동이 아니다 — 짧으면 수동 확인 표시가 일찍 붙고(유실 없음),
     * 길면 노드를 좀 더 두드린다.
     */
    CHARGE_REMINT_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    /**
     * 충전 장애 복구 루틴 폴링 주기 (ms) (S15P21A503-359).
     *
     * 🔴 **`CHARGE_MINT_POLL_MS`(전송, 3초)와 다른 루프다.** 전송은 사용자가 기다리는
     * 지연이라 초 단위지만, 복구는 분 단위 임계(`CHARGE_REMINT_AFTER_MINUTES`)를 넘긴
     * 줄만 집으므로 자주 돌 이유가 없다. 인출 복구와 같은 값이다.
     *
     * ⚠️ S15P21A503-357 이 같은 이름의 옛 변수를 `CHARGE_MINT_POLL_MS` 로 바꿔 없앴다.
     * 이 변수는 **그것과 다른 것이다** — 그때는 전송과 복구가 한 루프였고 지금은 둘이다.
     */
    CHARGE_RECOVERY_POLL_MS: z.coerce.number().int().min(1000).default(60000),
    /**
     * 재조직 감지 루틴 폴링 주기 (ms) (S15P21A503-431).
     *
     * 🔴 **`CHARGE_RECOVERY_POLL_MS` 와 나눠 둔다.** 359 는 재조직 감지를 충전 복구 틱
     * 안에서 돌렸지만, 431 이 그 감지를 도메인 공용(`src/reorg/`)으로 올리면서 두 루프가
     * 됐다. 충전 복구 루프는 그대로 살아 있으므로(낙오 줄 판별 · 원장·체인 대사) 한
     * 변수를 공유하면 **한쪽 주기를 조정할 때 다른 쪽이 함께 움직인다.**
     *
     * 기본값이 충전·인출 복구와 같은 60초다 — 재조직은 분 단위로 봐도 늦지 않고,
     * 정상 운영에서는 감시 창이 비어 있어 대부분의 틱이 RPC 를 한 번도 쓰지 않는다.
     */
    REORG_RECOVERY_POLL_MS: z.coerce.number().int().min(1000).default(60000),
    /**
     * 재조직 감시 대상으로 볼 블록 깊이 (S15P21A503-359).
     *
     * 최신 블록에서 이만큼 아래까지의 `chain_events` 블록만 재조직 여부를 다시 확인한다.
     * 확정된 줄 전부를 매 틱 다시 판정하면 확정이 쌓일수록 RPC 가 선형으로 는다.
     *
     * 🔴 **폴백 전용이다** ([S15P21A503-430](https://ssafy.atlassian.net/browse/S15P21A503-430)).
     * `finalized` 태그를 주는 노드에서는 감시 하한이 **그 태그가 가리키는 번호**다 —
     * 결정적 최종성이라 그 아래는 뒤집힐 수 없고, 우리가 고른 숫자가 아니라 체인이 준
     * 값이다. 이 변수는 태그를 못 주는 노드에서만 쓰인다.
     *
     * **왜 폴백에서 `CHAIN_CONFIRMATIONS` 를 그대로 쓰지 않나.** 그쪽은 확정 경계이고
     * 이쪽은 감시 하한인데, **확인 수 규칙이 확률적이라 둘이 같으면 안 된다** — 한 번
     * `FINAL` 로 찍은 블록도 뒤집힐 수 있으므로 하한이 경계보다 깊어야 재검사 대상에
     * 남는다. 기본 500 은 Amoy 권장값 `CHAIN_CONFIRMATIONS=5`(S15P21A503-431 에서 64 →
     * 5) 의 100배이고, 옛 64 기준으로도 약 7.8배였다 — 어느 쪽이든 충분히 깊다.
     * (`finalized` 지원 노드에서는 뒤집히지 않으므로 둘이 같아도 된다.)
     *
     * **시간이 아니라 블록 수인 이유**: 체인 속도가 달라도 뜻이 흔들리지 않는다.
     * 500 은 Amoy 1초 블록 기준 약 8분이다
     * ([S15P21A503-370](https://ssafy.atlassian.net/browse/S15P21A503-370) 실측).
     *
     * ⚠️ 폴백 경로에서는 **여전히 임의의 값이고 이보다 깊은 재조직은 못 잡는다.**
     */
    REORG_WATCH_BLOCKS: z.coerce.number().int().min(1).default(500),
    /**
     * 사용자 한 명의 Soft 총액 상한 (S15P21A503-356, 정책 §5-3).
     *
     * **상한은 장애 시 손실의 상한이다.** 체인이 죽어 있는 동안 선지급된 Soft 는 계속
     * 쌓이는데, 상한이 없으면 확정 실패 시 회수할 금액이 무한이고 그 사이 그 Soft 로
     * 접수된 베팅이 전부 죽는다.
     *
     * `BIGINT` 컬럼과 비교되는 값이라 읽는 쪽이 `bigint` 로 변환해 쓴다
     * (`point-transactions.service.ts` 의 `softGrantLimits`).
     *
     * **기본값을 둔다.** 틀려도 조용한 오작동이 아니라 명시적 거절(`FAILED` +
     * `REFUND_REQUIRED:` 사유)로 드러난다. `CHARGE_REMINT_AFTER_MINUTES` 가 기본값을
     * 두지 않은 이유는 그쪽이 이중 지급으로 이어지기 때문이고, 이 값은 그렇지 않다.
     *
     * 🔴 **`CHARGE_AMOUNT_MAX`(공유 상수)와 같은 값으로 유지한다** (S15P21A503-914 에서
     * 둘을 `100,000` → `1,000,000` 으로 함께 올렸다). 이 값만 키우면 건당 상한과 미확정
     * 건수 상한(`SOFT_PENDING_MAX_COUNT`)의 곱에 먼저 걸려 **여기 도달할 수 없고**,
     * `SOFT_LIMIT_EXCEEDED` 대신 `SOFT_PENDING_LIMIT_EXCEEDED` 만 나온다 — 한도가 죽는다.
     */
    SOFT_BALANCE_MAX_PER_USER: z.coerce
      .number()
      .int()
      .min(1)
      .default(1_000_000),
    /**
     * 사용자 한 명의 미확정(`PAID`) 충전 건수 상한 (S15P21A503-356, 정책 §5-3).
     *
     * 정책 §5-4 의 *"장기 지연 시 신규 선지급 중단"* 을 이 값이 겸한다 — 확정이 안 되면
     * 미확정 건수가 쌓이고, 상한에 닿으면 그 사용자는 더 선지급받지 못한다.
     * 전역 스위치를 따로 두지 않는다.
     */
    SOFT_PENDING_MAX_COUNT: z.coerce.number().int().min(1).default(5),
    /**
     * 사용자 한 명이 **하루(KST 달력일)에** 충전할 수 있는 총액 상한
     * (S15P21A503-648). 매일 00:00 KST 에 0 으로 돌아간다.
     *
     * 🔴 **기본값 1조는 "일일 한도를 쓰지 않는다"는 결정이다** (S15P21A503-908,
     * 2026-09-23). 도달할 수 없는 값이라 사실상 무제한이고, 판정·진단·잔액 응답의
     * 구조는 전부 남겨 두었다 — **다시 조이려면 이 값 하나만 내리면 된다.** 그때
     * 화면(`fe` `ChargePage`)의 한도 안내도 저절로 돌아온다.
     *
     * 1조인 이유: 아래 `.max()` 경계(2^53)에 딱 붙은 값을 쓰면 나중에 조금만 올려도
     * `Number` 반올림으로 조용히 틀어진다. 네 자리 여유를 두었다.
     *
     * ⚠️ 위 `SOFT_BALANCE_MAX_PER_USER` 와 **세는 대상이 다르다.** 저쪽은 *지금 미확정인
     * Soft* 라 민팅이 확정되면 풀리고, 이쪽은 확정돼도 자정까지 유지된다.
     *
     * `BIGINT` 컬럼과 비교되는 값이라 읽는 쪽이 `bigint` 로 변환해 쓴다
     * (`point-transactions.service.ts` 의 `softGrantLimits`).
     *
     * ⚠️ **`.max()` 가 붙어 있다.** 2^53 을 넘는 값은 `Number` 단계에서 조용히 반올림된 뒤
     * bigint 가 되어, 설정한 값과 다른 한도로 돌아간다(감사 CMN-07). 위 두 키에는 아직
     * 이 방어가 없다 — 별개 결함이라 이 티켓에서 고치지 않았다.
     */
    DAILY_CHARGE_MAX_PER_USER: z.coerce
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(1_000_000_000_000),
    /**
     * 인출 접수 후 이 시간만큼 지나도 `REQUESTED` + `txHash` 가 비어 있으면
     * 전송이 안 나간 것으로 보고 판별에 들어간다 (S15P21A503-199).
     *
     * **`CHARGE_REMINT_AFTER_MINUTES` 와 달리 기본값을 둔다.** 충전은 이 값이 유일한
     * 판단 근거라 틀리면 곧장 이중 지급이 나지만, 인출은 컨트랙트에 논스 소비 여부를
     * 직접 물어보고(`ChainPort.isNonceUsed`) **그 답이 판정을 확정한다.** 이 값은
     * *브로드캐스트 직후 아직 채굴 전인 건을 건드리지 않기 위한 여유*일 뿐이라,
     * 틀려도 조용한 오작동으로 이어지지 않는다.
     */
    /**
     * 접수된 인출을 릴레이어로 배출하는 주기 (ms, S15P21A503-609).
     *
     * 🔴 **서명 마감이 10분이다.** 이 값이 그에 비해 크면 접수가 마감을 넘겨 죽는다 —
     * 사용자가 다시 서명해야 한다. 초 단위로 둔다.
     */
    /**
     * 접수된 수령을 릴레이어로 배출하는 주기 (ms, S15P21A503-693).
     *
     * 🔴 인출과 같은 이유로 초 단위다 — 사용자 서명의 마감이 10분이라, 이 값이 크면
     * 접수가 마감을 넘겨 죽고 사용자가 다시 서명해야 한다.
     */
    CLAIM_SEND_POLL_MS: z.coerce.number().int().min(1000).default(3000),
    /** 한 배출 틱이 다룰 최대 수령 건수. 체인으로 나가는 속도를 이 값이 정한다 */
    CLAIM_SEND_BATCH_SIZE: z.coerce.number().int().min(1).default(20),
    WITHDRAW_SEND_POLL_MS: z.coerce.number().int().min(1000).default(3000),
    /** 한 배출 틱이 다룰 최대 건수. 체인으로 나가는 속도를 이 값이 정한다 */
    WITHDRAW_SEND_BATCH_SIZE: z.coerce.number().int().min(1).default(20),
    WITHDRAW_RECOVER_AFTER_MINUTES: z.coerce.number().int().min(1).default(30),
    /** 미전송 인출 복구 루틴 폴링 주기 (ms) */
    WITHDRAW_RECOVERY_POLL_MS: z.coerce.number().int().min(1000).default(60000),
    /**
     * 목록 배당률 조회 **한 번**이 만들 수 있는 `eth_call` 상한
     * (S15P21A503-641, 감사 CHN-10).
     *
     * `fetchOdds` 는 이벤트 × 선택지만큼 `previewOdds` 를 부르는데 **총량에 상한이 없었다.**
     * 페이지 상한이 100(`MAX_SIZE`)이고 선택지는 최대 255(`@ArrayMaxSize(255)`)라
     * 한 번의 목록 조회가 **최대 25,500 건**을 만들 수 있었다.
     *
     * 넘으면 배당률을 **아예 묻지 않고** 센티널로 응답한다 — 기존 조회 실패 경로와 같은 모양이라
     * 화면이 새로 배울 것이 없다.
     *
     * 🔴 **기본값 200 의 근거**: KBO 승/패 2선택지 × 최대 페이지 100 = 200. 현실의 최대
     * 페이지를 그대로 덮는다. ethers 기본 배치(`batchMaxCount` 100)로는 POST 2개다.
     *
     * ⚠️ **`batchMaxCount` 를 낮추는 것과 다른 처방이다.** 그쪽은 배치를 쪼갤 뿐 총 콜 수를
     * 줄이지 않아 왕복만 늘어난다 — S15P21A503-472 의 완료 기준과 방향이 반대다.
     */
    ODDS_MAX_CALLS: z.coerce.number().int().min(1).default(200),
    /** 화면 마감 여유 마진 (초). 화면 마감 = closesAt - CLOSE_MARGIN_SECONDS */
    CLOSE_MARGIN_SECONDS: z.coerce
      .number({
        error:
          'CLOSE_MARGIN_SECONDS 는 필수입니다 (기본값 없음). 로컬 15 / Amoy 45',
      })
      .int()
      .min(0),
    // 지갑 소유권 챌린지 서명용. 저장소 없는 stateless 논스라 이 시크릿이 유일한 근거다.
    WALLET_CHALLENGE_SECRET: z
      .string()
      .min(32, '시크릿은 32자 이상이어야 합니다'),
    // 액세스 토큰 서명용. 챌린지 시크릿과 **다른 값**을 쓴다 —
    // 하나가 새도 다른 하나가 함께 무력화되지 않게 한다.
    JWT_SECRET: z.string().min(32, '시크릿은 32자 이상이어야 합니다'),
    AI_ADAPTER: z.enum(['http', 'fallback']),
    AI_BASE_URL: z.string().url().optional(),
    // 질의응답(POST /qna) 타임아웃. S15P21A503-182 가 이 값의 첫 사용처다.
    //
    // 15초인 근거: AI 담당자 확인으로 **일반적인 응답이 5초**다. 타임아웃을 그 값에 맞추면
    // 정상 응답의 절반이 502 가 되므로 3배를 여유로 둔다. 모델을 바꿀 수 있다고 해서 더 그렇다.
    // 30초까지 올리면 근거 부족 폴백(RAG → LLM → 웹 검색 → LLM 재호출)까지 덮지만, 그 경로의
    // 결말은 대개 고정 보류 문구라 30초 기다리게 하느니 끊고 재시도시키는 편이 낫다.
    //
    // ⚠️ AI 쪽에는 상한이 없다 — qna_service 의 OpenAI 클라이언트가 timeout 인자를 주지 않아
    // SDK 기본값(600초 + 재시도 2회)으로 돈다. **이 값이 /qna 호출 경로의 유일한 상한이다.**
    AI_TIMEOUT_MS: z.coerce.number().int().default(15000),
    // 사전 정보 조회(GET /api/pregame) 전용 타임아웃 (S15P21A503-504 · 값 재산정 -605).
    //
    // AI_TIMEOUT_MS 와 나눠 둔 이유는 두 호출의 성격이 다르기 때문이다. 이 값을 AI_TIMEOUT_MS
    // 에 쓰면 챗봇(S15P21A503-182)이 분 단위 사용자 요청이 된다. 한쪽은 백그라운드 잡,
    // 한쪽은 화면이 기다리는 요청이다.
    //
    // 140초 = AI 쪽 상한 합계 120초 + 왕복 여유 20초. AI_SCHEDULE_TIMEOUT_MS(30+5)·
    // AI_RECAP_TIMEOUT_MS(60+10)와 같은 규칙이다. 120초 내역은 routers/pregame.py 기준
    // 순위표 30 + 최근 5경기 20×2 + 오늘 경기 조회 10 + /pregame-preview 30 + 뉴스 5×2 이며,
    // -595(/pregame-preview 추가)와 -607(오늘 경기 중복 조회 제거)이 반영된 값이다.
    //
    // ⚠️ LLM 추출 2회는 이 합계에 없다 — 상한이 아예 없기 때문이다. extract_team_info 의
    // OpenAI 클라이언트에 timeout·max_retries 가 없어 SDK 기본값(600초 · 재시도 2회)으로
    // 돌고 앱이 한 번 더 재시도해서, 최악이 팀당 3600초 · 양 팀 2시간이다. **이 값이 그
    // 경로를 끊는 유일한 장치다.**
    //
    // 🔴 짧게 잡으면 조용히 잃는다. 사전 정보는 경기당 한 번만 수집되고, 정오 잡과 이벤트
    // 생성 워커를 합쳐도 실질 기회가 두 번뿐이라(pregame-collect.worker.ts) 여기서 끊긴
    // 경기는 AI 요약이 빈 채로 굳는다.
    //
    // ⚠️ 이 값이 AI_RETRY_MAX_ATTEMPTS 만큼 곱해진다 (S15P21A503-547). 한 경기 최악이
    // 140×3 + 백오프 6초 = 426초이고, 그 대기는 정오 잡뿐 아니라 **이벤트 생성 워커의 5분
    // 틱 안에서도** 일어난다. 밀린 틱보다 사전 정보가 비는 쪽이 나쁘다고 보고 그대로 뒀다.
    AI_PREGAME_TIMEOUT_MS: z.coerce.number().int().default(140000),
    // 경기 일정 조회(GET /api/schedule) 전용 타임아웃 (S15P21A503-490).
    //
    // 위 둘 어느 쪽도 재사용할 수 없다. AI_TIMEOUT_MS(3초)로는 못 끝난다 — AI 가
    // kbo-scraper 를 부를 때 자기 쪽 httpx 타임아웃이 30초라, 스크래퍼가 느린 날은
    // 3초에서 잘리고 그날 일정이 통째로 빈다. 그렇다고 AI_PREGAME_TIMEOUT_MS(140초, LLM
    // 추출용)를 쓰면 이름이 거짓말이 되고 한쪽을 조정할 때 다른 쪽이 딸려 움직인다.
    // 35초 = 저쪽 30초 + 왕복 여유.
    AI_SCHEDULE_TIMEOUT_MS: z.coerce.number().int().default(35000),
    // 경기 복기 생성(POST /api/recap) 전용 타임아웃 (S15P21A503-494).
    //
    // 앞의 셋 어느 쪽도 재사용할 수 없다. AI_TIMEOUT_MS(15초)·AI_SCHEDULE_TIMEOUT_MS(35초)로는
    // 못 끝난다 — routers/recap.py 가 httpx 30초짜리 호출을 둘 연달아 한다(박스스코어 →
    // 복기 생성). 남는 AI_PREGAME_TIMEOUT_MS(140초)는 이름이 거짓말이 되고 한쪽을 조정할 때
    // 다른 쪽이 딸려 움직인다 — AI_SCHEDULE_TIMEOUT_MS 와 같은 이유다.
    //
    // 📝 S15P21A503-605 이전에는 이유가 하나 더 있었다. 그때 AI_PREGAME_TIMEOUT_MS 가 60초로
    //    **AI 자신의 상한과 같은 값**이라, 그것을 쓰면 AI 가 502 를 돌려주기 직전에 BE 가
    //    먼저 끊어 실패 원인이 타임아웃으로 뭉개졌다. 140초로 올라가 그 문제는 없어졌다.
    //
    // ⚠️ 이 값이 AI_RETRY_MAX_ATTEMPTS 만큼 곱해진다 (S15P21A503-546). 70초 = 저쪽 60초 +
    // 왕복 여유이고, 한 경기 최악이 70×3 + 백오프 6초 = 216초다.
    AI_RECAP_TIMEOUT_MS: z.coerce.number().int().default(70000),
    // AI 수집 잡이 한 호출을 최대 몇 번 시도하는가 (S15P21A503-546).
    //
    // 1 이면 재시도하지 않는다 — S15P21A503-546 이전의 동작이다. 복기 수집은 후보 조건이
    // "어제 경기 중 요약이 없는 것" 이라 자정이 지나면 그 경기는 영영 후보가 아니고,
    // 🔴 한 번 실패하면 되살릴 경로가 ai_contents 에 손으로 INSERT 하는 것뿐이었다.
    //
    // 일정 수집(-545)은 대가가 다르다 — 06시 호출이 실패하면 kbo_games 에 그날 줄이 없어
    // 이벤트 생성 워커(-491)의 후보가 0건이 되고 🔴 **그날 베팅이 하나도 안 열린다.**
    //
    // ⚠️ 잡별로 나누지 않았다. **AI 수집 호출 네 자리가 전부 이 값을 쓴다** — 일정 수집 잡의
    // 06시 호출과 복기 수집 잡의 일정 호출(-545), 복기 생성(-546), 사전 정보 수집(-547).
    //
    // 일정 호출은 한 회차 최악이 35초(`AI_SCHEDULE_TIMEOUT_MS`) × 3 + 백오프 6초 = 111초다.
    // 가장 긴 것은 사전 정보로 경기당 426초다 (`AI_PREGAME_TIMEOUT_MS` 주석).
    AI_RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    // 재시도 사이의 첫 대기 (ms). 시도마다 2배가 된다 (S15P21A503-546).
    //
    // 기본값 2000 이면 2초 → 4초다. 이 값이 노리는 것은 스크래퍼·LLM 의 순간 장애를 넘기는
    // 것이지 **AI 컨테이너가 다시 뜨는 시간이 아니다.** 저쪽이 통째로 내려가 있으면 회차
    // 안의 재시도로는 못 넘기고, 스케줄러의 부팅 보충 실행이 맡는다.
    AI_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(0).default(2000),
    NOTI_ADAPTER: z.enum(['console']).default('console'),
    // NFT 이미지를 IPFS 에 올릴 때 쓰는 Pinata 토큰 (S15P21A503-716).
    //
    // 🔴 **비밀값이다.** `CHAIN_RPC_URL`·`JWT_SECRET` 과 같은 취급을 받는다 —
    // `/etc/pred-block/prod.env` 에만 넣고 저장소에 적지 않는다. `echo`·`cat` 으로 꺼내지
    // 않는다(셸 히스토리에 남는다). 발급은 대시보드 API Keys 에서 하고 스코프는
    // `pinning.pinFileToIPFS`(업로드)·`pinning.unpin`(정리) 둘이면 된다
    // (`docs/pinata_integration.md` §2).
    //
    // ⚠️ **`.optional()` 이다.** 필수로 두면 이 토큰이 없는 모든 로컬·CI 부팅이 즉시 깨진다.
    // 지금 `PinataPort` 를 부르는 쪽이 없어 모듈이 조립되지도 않으므로, 없으면 **실제로 쓰는
    // 순간에만** 실패하도록 `PinataModule` 팩토리가 던진다 (`AiModule` 이 `AI_BASE_URL` 에
    // 하는 것과 같은 방식).
    // 어느 Pinata 구현을 쓸지 (S15P21A503-760). `CHAIN_ADAPTER`·`AI_ADAPTER` 와 같은 방식이다.
    //
    // 🔴 **기본값이 `mock` 이다.** `be/.env.test` 에 토큰이 없어 e2e·CI 가 `http` 로는 부팅조차
    // 못 한다. 대신 운영은 `http` 를 **명시**해야 하고, 그때 `PINATA_JWT` 가 필수임을 아래
    // refine 이 부팅 시 강제한다 — 토큰이 없는데 `http` 면 조용히 목으로 떨어지지 않고 죽는다.
    //
    // ⚠️ 운영에 `mock` 이 올라가면 발행이 "성공" 하고 **열리지 않는 CID 가 체인에 박힌다.**
    PINATA_ADAPTER: z.enum(['http', 'mock']).default('mock'),
    PINATA_JWT: z.string().min(1).optional(),
    // 업로드·삭제 호출의 상한 (S15P21A503-716).
    //
    // AI 쪽 값을 빌려 쓰지 않는다 — 저쪽은 LLM 응답 대기이고 이쪽은 **수 MB 전송**이라
    // 성격이 다르다. 30초는 실측이 아니라 넉넉한 쪽으로 잡은 값이고, 발행 파이프라인이
    // 붙어 실제 업로드 시간이 보이면 조정한다.
    PINATA_TIMEOUT_MS: z.coerce.number().int().default(30000),
    // 카드 이미지를 열람할 IPFS 게이트웨이의 뿌리 주소 (S15P21A503-854).
    //
    // ⚠️ **BE 가 이 주소로 무언가를 받아 오지 않는다.** `GET /api/v1/nft-images/{cid}` 가
    // 이 값으로 302 Location 을 만들 뿐이고, 실제로 이미지를 가져오는 것은 브라우저다.
    // (프록시를 만들지 않은 근거는 계획서 `docs/plan/backend/S15P21A503-854-…` §1 에 있다.)
    //
    // 🔴 **FE 가 아니라 여기 있는 이유가 전부다.** `VITE_*` 는 빌드 시점에 번들로 인라인돼
    // 값을 바꾸려면 재빌드·재배포가 필요하다. 이 값은 `env_file` 로 주입되므로
    // (`infra/compose/compose.yml`) **서버 env 한 줄을 고치고 백엔드만 재시작**하면 바뀐다.
    // 게이트웨이가 429 를 뱉기 시작한 순간(S15P21A503-704 가 `ipfs.io` 에서 실측)
    // 시연 중에도 갈아끼울 수 있게 하려는 것이다.
    //
    // 🔴 **기본값이 전용 게이트웨이다** (S15P21A503-912). 원래는 공용
    // `gateway.pinata.cloud` 였는데 **첫 바이트까지 3.4~7.0초**가 걸렸다. 전송량 문제가
    // 아니다 — HEAD 요청도 5.6초였고, CDN 이 `CF-Cache-Status: HIT` 를 주면서도 그랬다.
    // 공용 게이트웨이의 스로틀링으로 본다. 전용으로 바꾸니 **0.48초**다.
    //
    // 전용 게이트웨이라야 `?img-width=` 축소가 동작하는 것도 크다 — 공용은 파라미터를
    // 무시하고 원본(949KB)을 그대로 준다. 목록 카드는 48px 로 그리는 자리다.
    //
    // ⚠️ 이 값은 **공개 호스트명이지 비밀값이 아니다.** 브라우저가 그대로 물고 가는 주소다.
    //
    // env 오버라이드는 그대로 살아 있다 — 게이트웨이가 죽었을 때 **재배포 없이 갈아끼운다**
    // 는 S15P21A503-854 의 목적이 이 키를 만든 이유다. 기본값만 빠른 쪽으로 옮겼다.
    // `be/.env.test` 에 이 키가 없어 기본값이 없으면 e2e 부팅이 깨진다.
    // 끝의 `/` 는 `common/ipfs/ipfs-image-url.ts` 가 벗기므로 있어도 된다.
    IPFS_GATEWAY_BASE_URL: z
      .string()
      .url()
      .default('https://tomato-broad-finch-952.mypinata.cloud'),
    // 어느 GPU 구현을 쓸지 (S15P21A503-759). `PINATA_ADAPTER` 와 같은 방식이다.
    //
    // 🔴 **기본값이 `mock` 이다.** `be/.env.test` 에 주소가 없어 e2e·CI 가 `http` 로는
    // 부팅조차 못 한다. 운영은 `http` 를 **명시**해야 하고, 그때 `GPU_BASE_URL` 이 필수임을
    // 아래 refine 이 부팅 시 강제한다.
    //
    // ⚠️ 운영에 `mock` 이 올라가면 **1×1 투명 PNG 가 카드로 IPFS 에 박힌다.**
    GPU_ADAPTER: z.enum(['http', 'mock']).default('mock'),
    GPU_BASE_URL: z.string().url().optional(),
    // 생성 시작·조회 호출의 상한 (S15P21A503-759).
    //
    // AI 쪽 값을 빌려 쓰지 않는다 — 저쪽은 `ai:8000` 의 LLM 응답 대기이고 이쪽은 **사진
    // 5MB 가 base64 로 부푼 약 6.7MB 전송**이라 성격이 Pinata 에 가깝다.
    //
    // ⚠️ 생성 완료를 기다리는 시간이 **아니다.** 그건 `NFT_GENERATION_TIMEOUT_SECONDS` 다 —
    // 계약이 폴링 구조라 개별 호출은 짧게 끝난다 (`ai_api_contract.md` §7-1).
    GPU_TIMEOUT_MS: z.coerce.number().int().default(30000),
    // 생성 결과 폴링 주기 (ms). 생략하면 5초.
    //
    // 계약 §7-4 의 권장값이다. *"더 촘촘히 불러도 상태가 자주 안 바뀔 뿐 문제는 없다"* —
    // 줄일 이유가 생기면 GPU 부하만 확인하면 된다.
    NFT_GENERATION_POLL_MS: z.coerce.number().int().min(1000).default(5000),
    // GPU 에 동시에 맡겨 둘 수 있는 최대 건수 (S15P21A503-759).
    //
    // 🔴 **GPU 과부하를 막는 유일한 장치다** (2026-09-21 GPU 담당자 합의). 넘으면 접수
    // 단계에서 `NFT_GENERATION_BUSY`(429)로 거절한다 — 받아 놓고 타임아웃 내는 것보다
    // 즉시 "잠시 후 다시" 가 정직하다.
    //
    // ⚠️ **사용자당 1건 제약과 다른 축이다.** `nft_mints_user_active_unique` 는 한 사람이
    // 둘을 시작하지 못하게 할 뿐, 사람이 다르면 막지 않는다. 이 값이 **시스템 전체**를 막는다.
    //
    // 🔴 이 값을 올리면 아래 `NFT_GENERATION_TIMEOUT_SECONDS` 도 함께 올려야 한다 —
    // 둘의 관계는 그쪽 주석의 식에 있다.
    NFT_GENERATION_MAX_INFLIGHT: z.coerce.number().int().min(1).default(10),
    // 생성 한 건의 상한 (초). 넘기면 BE 가 자체적으로 실패 처리한다.
    //
    // ## 240 이 어디서 나왔나 (2026-09-21 실측 반영)
    //
    // **GPU 실측이 한 장당 10~18초**이고 **순차 처리**다(AI 파트 확인). 동시 N 건을
    // 맡기면 마지막 것의 완료 시각이 대략 이렇다.
    //
    // ```text
    // N × 18초 + 폴링 주기 5초  ≤  NFT_GENERATION_TIMEOUT_SECONDS
    // ```
    //
    // 🔴 **`NFT_GENERATION_MAX_INFLIGHT`(10)와 짝을 맞춘 값이다.**
    // `10 × 18 + 5 = 185초` 라, 이전 기본값 180 으로는 **우리가 받아 놓고 우리가 끊는다.**
    // 240 은 거기에 55초 여유를 둔 것이다.
    //
    // ⚠️ 그래서 **둘 중 하나만 바꾸면 안 된다.** 상한을 올리려면 이 값도 올린다.
    //
    // ⚠️ 이 상한은 **시작 요청 실패의 재시도 상한도 겸한다.** 시도 횟수 칸을 따로 두지
    // 않았으므로(`gpuJobId` 가 계속 NULL 이면 여기서 끊긴다) 너무 길게 잡으면 GPU 가 죽어
    // 있을 때 그만큼 오래 두드린다.
    //
    // ⚠️ FE 에도 같은 값이 **하드코딩**돼 있다 (`fe/src/features/nft-cards/model/types.ts`
    // 의 `GENERATION_TIMEOUT_SECONDS`, 안내 문구용). 바꾸면 양쪽을 함께 고친다.
    NFT_GENERATION_TIMEOUT_SECONDS: z.coerce.number().int().min(1).default(240),
    // 생성 결과를 몇 분 동안 들고 있다가 폐기할지 (S15P21A503-763).
    //
    // ADR-0014 가 30분으로 정했다. 설정값으로 뺀 것은 **시연에서 짧게 쓰려는 것**이지
    // 정책을 흔들려는 것이 아니다 — 기본값이 곧 정책이다.
    //
    // ⚠️ 이 값은 **최소 보장 시간**이지 정확한 만료 시각이 아니다. 실제 폐기는 폴링
    // 주기(`NFT_EXPIRY_POLL_MS`)만큼 늦을 수 있다.
    NFT_DECIDE_MINUTES: z.coerce.number().int().min(1).default(30),
    // 만료 폐기 폴링 주기 (ms). 생략하면 1분.
    //
    // 🔴 **결정 시간보다 짧아야 한다.** 길면 폐기가 그만큼 더 늦어져 얼굴 사진 파생물이
    // 의도한 시간보다 오래 DB 에 남는다.
    NFT_EXPIRY_POLL_MS: z.coerce.number().int().min(1000).default(60000),
    // NFT 체인 전송 폴링 주기 (ms). 생략하면 3초.
    //
    // 릴레이어 큐를 수령·인출·배치와 공유하므로 주기를 그쪽(`RELAYER_POLL_MS`·
    // `WITHDRAW_SEND_POLL_MS`)과 맞춰 둔다. 다를 이유가 없다.
    NFT_SEND_POLL_MS: z.coerce.number().int().min(500).default(3000),
    // 서명된 전송을 다시 브로드캐스트하기까지 기다리는 시간 (분).
    //
    // `mintRawTx` 가 있는 줄은 *"보냈을 수도, 안 보냈을 수도"* 다. 매 틱 다시 보내면 정상
    // 채굴 대기 중인 트랜잭션을 계속 재전송해 노드를 두드린다 — 결과는 같지만 무의미하다.
    NFT_RESEND_AFTER_MINUTES: z.coerce.number().int().min(1).default(3),
    // 재브로드캐스트 상한.
    //
    // 🔴 이 상한이 없으면 같은 줄을 영원히 다시 보낸다. 넘긴 줄은 전송 루프에서 빠지고
    // 사람이 봐야 한다 — 자동 처리 절차는 ADR-0016 §결과가 열어 둔 채다.
    NFT_SEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
    // 서명을 기다려 주는 시간 (분). 넘기면 유기로 보고 되돌린다.
    //
    // 🔴 이 시간 동안 사용자의 마일리지가 묶여 있다. 길게 잡을수록 지갑 앞에서 망설이는
    // 사람에게 관대하지만, 거부하고 떠난 사람의 돈이 그만큼 오래 잠긴다.
    //
    // ⚠️ `NFT_DECIDE_MINUTES`(결정 시간)와 **다른 축이다.** 그쪽은 민팅 전, 이쪽은 민팅 후다.
    NFT_SIGN_WAIT_MINUTES: z.coerce.number().int().min(1).default(10),
    // 되돌리기 폴링 주기 (ms). 생략하면 1분.
    //
    // 🔴 `NFT_SIGN_WAIT_MINUTES` 보다 충분히 짧아야 회수가 그 경계 가까이에서 일어난다.
    NFT_REFUND_POLL_MS: z.coerce.number().int().min(1000).default(60000),
  })
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_RPC_URL, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_RPC_URL이 필수',
  })
  // RPC 모드일 때 마켓 및 포인트토큰 컨트랙트 주소 필수 검증
  .refine(
    (e) =>
      e.CHAIN_ADAPTER !== 'rpc' ||
      (!!e.CHAIN_MARKET_ADDRESS && !!e.CHAIN_POINT_TOKEN_ADDRESS),
    {
      message:
        'CHAIN_ADAPTER=rpc이면 CHAIN_MARKET_ADDRESS와 CHAIN_POINT_TOKEN_ADDRESS가 필수',
    },
  )
  // RPC 모드일 때 관리자 트랜잭션 서명용 개인키 필수 검증
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_ADMIN_PRIVATE_KEY, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_ADMIN_PRIVATE_KEY가 필수',
  })
  // 마켓과 포인트토큰 주소 중복 방지 (독립 인덱서 커서 유지)
  .refine(
    (e) =>
      !e.CHAIN_MARKET_ADDRESS ||
      !e.CHAIN_POINT_TOKEN_ADDRESS ||
      e.CHAIN_MARKET_ADDRESS.toLowerCase() !==
        e.CHAIN_POINT_TOKEN_ADDRESS.toLowerCase(),
    {
      message:
        'CHAIN_MARKET_ADDRESS와 CHAIN_POINT_TOKEN_ADDRESS는 서로 달라야 합니다',
    },
  )
  // RPC 모드일 때 릴레이어 배치 서명용 개인키 필수 검증
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_RELAYER_PRIVATE_KEY, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_RELAYER_PRIVATE_KEY가 필수',
  })
  // RPC 모드일 때 PlayerCard 주소 필수 검증.
  //
  // 🔴 없으면 부팅은 되고 **NFT 전송 워커의 첫 틱에서야 터진다.** 그때는 이미 사용자가
  // 마일리지를 내고 이미지를 IPFS 에 올린 뒤다 — 부팅에서 막는 편이 훨씬 싸다.
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_PLAYER_CARD_ADDRESS, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_PLAYER_CARD_ADDRESS가 필수',
  })
  // PlayerCard 주소가 나머지 둘과 겹치지 않는지 검증.
  //
  // 겹치면 `mintFor` 가 엉뚱한 컨트랙트로 나가고, 사용자 서명의 EIP-712 도메인
  // `verifyingContract` 도 어긋나 전부 거부된다.
  .refine(
    (e) =>
      !e.CHAIN_PLAYER_CARD_ADDRESS ||
      ![e.CHAIN_MARKET_ADDRESS, e.CHAIN_POINT_TOKEN_ADDRESS]
        .filter((address): address is string => !!address)
        .map((address) => address.toLowerCase())
        .includes(e.CHAIN_PLAYER_CARD_ADDRESS.toLowerCase()),
    {
      message:
        'CHAIN_PLAYER_CARD_ADDRESS는 CHAIN_MARKET_ADDRESS·CHAIN_POINT_TOKEN_ADDRESS와 달라야 합니다',
    },
  )
  // HTTP 모드일 때 AI 서버 주소 필수 검증 (S15P21A503-504).
  // 없으면 부팅은 되고 첫 수집에서야 터진다 — 그때는 정오라 사람이 안 보고 있다.
  .refine((e) => e.AI_ADAPTER !== 'http' || !!e.AI_BASE_URL, {
    message: 'AI_ADAPTER=http이면 AI_BASE_URL이 필수',
  })
  // 관리자 계정과 릴레이어 계정 분리 검증 (논스 경합 방지 및 권한 분리)
  .refine(
    (e) =>
      !e.CHAIN_ADMIN_PRIVATE_KEY ||
      !e.CHAIN_RELAYER_PRIVATE_KEY ||
      e.CHAIN_ADMIN_PRIVATE_KEY.toLowerCase() !==
        e.CHAIN_RELAYER_PRIVATE_KEY.toLowerCase(),
    {
      message:
        'CHAIN_ADMIN_PRIVATE_KEY와 CHAIN_RELAYER_PRIVATE_KEY는 서로 달라야 합니다',
    },
  )
  // 지갑 챌린지 시크릿과 JWT 시크릿 분리 검증
  .refine((e) => e.WALLET_CHALLENGE_SECRET !== e.JWT_SECRET, {
    message: 'WALLET_CHALLENGE_SECRET과 JWT_SECRET은 서로 달라야 합니다',
  })
  // 🔴 두 마진의 대소관계 검증 (S15P21A503-370 §4 C2)
  //
  // 릴레이어 한 틱은 ① 만료 거절 → ② 화면 마감 전이 → ③ 강제 플러시 순서로 돈다
  // (`relayer.service.ts` `processBatches`). ①이 ③보다 먼저다.
  //
  // 화면 마감 시점은 `now ≈ closesAt − CLOSE_MARGIN_SECONDS` 이고, 그 이벤트의 잔여
  // 베팅은 `deadline` 이 최대 `closesAt` 이다. ①을 통과하려면
  //
  //   closesAt > now + RELAYER_EXPIRY_MARGIN_SECONDS
  //   ⇔ CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS
  //
  // 이어야 한다. 어기면 **강제 플러시가 밀어낼 건을 그 직전 줄이 먼저 거절한다** —
  // 마감 직전 베팅이 통째로 사라지는데 에러도 로그도 "정상 만료" 로만 남는다.
  //
  // 같은 부등식이 접수 계층도 지킨다. `bets.service.ts` 는 `assertOpen`(409)과
  // `assertDeadline`(400)을 둘 다 거는데, 이 관계가 뒤집히면 **화면은 열려 있는데
  // 접수만 400 이 나는 구간**이 생긴다.
  //
  // 등호를 허용하지 않는다 — 같으면 경계에서 갈리는 방향이 정해지지 않는다.
  .refine((e) => e.CLOSE_MARGIN_SECONDS > e.RELAYER_EXPIRY_MARGIN_SECONDS, {
    message:
      'CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다 ' +
      '— 어기면 화면 마감 시점의 강제 플러시 대상이 그 직전 틱에 만료 거절되고, ' +
      '화면은 열려 있는데 접수만 400 이 나는 구간이 생깁니다',
  })
  // 🔴 퍼블릭 체인에서 인덱서 시작 블록을 안 정한 조합 검증 (S15P21A503-454)
  //
  // `INDEXER_START_BLOCK` 은 필드 하나만 보면 1 이 완벽히 정상이다 — 로컬 hardhat 은
  // 블록 1 부터 훑는 것이 맞다. **틀린 것은 조합이다.**
  //
  // 퍼블릭 체인은 블록이 이미 수천만 개다. 1 부터 `INDEXER_BATCH_BLOCKS`(500)씩 훑으면
  // Amoy 기준 9만 틱을 돌아야 하고 그 전에 공개 RPC 가 차단한다. 그동안 이벤트를 하나도
  // 잡지 못하는데 **에러도 로그도 나지 않는다** — 서버는 정상으로 보인다.
  //
  // mock 어댑터는 체인을 읽지 않으므로 이 조합이 무의미하다. 먼저 걸러 낸다.
  .refine(
    (e) =>
      e.CHAIN_ADAPTER !== 'rpc' ||
      LOCAL_CHAIN_IDS.has(e.CHAIN_ID) ||
      e.INDEXER_START_BLOCK > 1,
    {
      message:
        '퍼블릭 체인(로컬 31337·1337 외)에서는 INDEXER_START_BLOCK 을 1 로 둘 수 없습니다 ' +
        '— contracts/deployments/ 의 그 환경 산출물(예: 80002.dev.json · 80002.prod.json)에서 ' +
        '배포 블록 중 앞선 값을 넣으세요. 1 부터 훑으면 9만 틱 이상 공회전하다 공개 RPC 에 ' +
        '차단되고, 그동안 아무 오류도 나지 않습니다',
    },
  )
  // 실 Pinata 를 쓰겠다고 했으면 토큰이 있어야 한다 (S15P21A503-760).
  //
  // 🔴 이 검사가 없으면 `http` 인데 토큰이 없을 때 **모듈 조립 시점**에야 터진다 — 부팅은
  // 지나가고 첫 발행 요청에서 500 이 난다. 그때는 이미 사용자가 민팅을 누른 뒤다.
  .refine((e) => e.PINATA_ADAPTER !== 'http' || !!e.PINATA_JWT, {
    message: 'PINATA_ADAPTER=http이면 PINATA_JWT가 필수',
  })
  // 실 GPU 를 쓰겠다고 했으면 주소가 있어야 한다 (S15P21A503-759).
  //
  // 🔴 Pinata 와 같은 이유다. 이 검사가 없으면 모듈 조립 시점에야 터지고, 그때는 이미
  // 사용자가 사진을 올린 뒤다 — 행이 `GENERATING` 에 갇혀 재업로드까지 막힌다.
  .refine((e) => e.GPU_ADAPTER !== 'http' || !!e.GPU_BASE_URL, {
    message: 'GPU_ADAPTER=http이면 GPU_BASE_URL이 필수',
  });

export type Env = z.infer<typeof envSchema>;
