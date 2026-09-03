import { z } from 'zod';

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
    // 인덱서가 읽고 관리자가 쓰는 두 고정 주소. 커서가 주소마다 따로다(S15P21A503-157).
    // 데모 시절의 CHAIN_CONTRACT_ADDRESS 는 제거됐다 — 가리키던 컨트랙트가 사라졌다.
    CHAIN_MARKET_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    CHAIN_POINT_TOKEN_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    // 관리자 전송용 개인키. createEvent·settle·cancel 과 포인트 민팅을 이 계정으로 보낸다.
    // 민터 키를 따로 두지 않은 근거는 ADR(S15P21A503-166)에 남긴다.
    // .env 에만 두고 절대 커밋하지 않는다.
    CHAIN_ADMIN_PRIVATE_KEY: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/, '개인키는 0x + 64자 hex 여야 합니다')
      .optional(),
    // 배치 릴레이어용 개인키. 관리자 키와 **분리한다** —
    // 이 키가 새면 가스만 털리고, 관리자 키가 새면 이벤트를 임의로 생성·정산할 수 있다.
    CHAIN_RELAYER_PRIVATE_KEY: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/, '개인키는 0x + 64자 hex 여야 합니다')
      .optional(),
    CHAIN_CONFIRMATIONS: z.coerce.number().int().min(0).default(5),
    INDEXER_POLL_MS: z.coerce.number().int().min(500).default(3000),
    INDEXER_BATCH_BLOCKS: z.coerce.number().int().min(1).default(500),
    RELAYER_POLL_MS: z.coerce.number().int().min(500).default(3000),
    RELAYER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    RELAYER_MAX_WAIT_MS: z.coerce.number().int().min(500).default(5000),
    RELAYER_EXPIRY_MARGIN_SECONDS: z.coerce.number().int().min(0).default(10),
    // 화면 마감 = closesAt − 이 값(초). 접수는 화면 마감까지만 받고, 그 시점에 남은 대기 건을
    // 강제 제출한다. 배치가 체인에 도착할 때 아직 closesAt 이전이므로 정상 수용된다.
    //
    // 이름·단위는 합의 가이드 D13 이 정했다 — 초 단위이고 CLOSE_MARGIN_SECONDS 다.
    // **기본값을 두지 않는다.** 환경마다 맞는 값이 다르고(로컬 15초 / Sepolia 60초),
    // 틀려도 아무 에러 없이 조용히 오작동한다 — CHAIN_CONFIRMATIONS 의 기본값 5가
    // 로컬에서 "이벤트가 하나도 안 잡히는데 에러도 안 나는" 함정이 된 것과 같은 성질이다.
    // 한 번은 의식적으로 정하게 한다.
    CLOSE_MARGIN_SECONDS: z.coerce
      .number({
        // 기본값이 없으므로 이 메시지가 "왜 안 뜨는지" 를 알려주는 유일한 단서다.
        // coerce 는 값이 없으면 NaN 이 되어 기본 메시지가 'expected number, received NaN' 이다.
        error:
          'CLOSE_MARGIN_SECONDS 는 필수입니다 (기본값 없음). 로컬 15 / Sepolia 60',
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
    AI_TIMEOUT_MS: z.coerce.number().int().default(3000),
    NOTI_ADAPTER: z.enum(['console']).default('console'),
  })
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_RPC_URL, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_RPC_URL이 필수',
  })
  // 인덱서가 두 주소를 각자의 커서로 읽는다(S15P21A503-157).
  // 하나만 있으면 그쪽 로그만 들어와 반쪽짜리 화면이 되므로 둘을 함께 요구한다.
  .refine(
    (e) =>
      e.CHAIN_ADAPTER !== 'rpc' ||
      (!!e.CHAIN_MARKET_ADDRESS && !!e.CHAIN_POINT_TOKEN_ADDRESS),
    {
      message:
        'CHAIN_ADAPTER=rpc이면 CHAIN_MARKET_ADDRESS와 CHAIN_POINT_TOKEN_ADDRESS가 필수',
    },
  )
  // 관리자 전송 경로(clients/chain/admin-tx.port.ts)가 요구하는 값.
  // 조건부로 둔 덕에 CHAIN_ADAPTER=mock 인 .env.test 는 비밀값 없이 통과한다.
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_ADMIN_PRIVATE_KEY, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_ADMIN_PRIVATE_KEY가 필수',
  })
  // 두 주소가 같으면 커서 두 행이 같은 id 가 되어 서로를 덮어쓴다.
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
  // 릴레이어(S15P21A503-186)가 요구하는 값. 위와 따로 둔 이유는 메시지를 나눠서
  // "무엇이 빠졌는지" 가 각각 보이게 하기 위해서다.
  .refine((e) => e.CHAIN_ADAPTER !== 'rpc' || !!e.CHAIN_RELAYER_PRIVATE_KEY, {
    message: 'CHAIN_ADAPTER=rpc이면 CHAIN_RELAYER_PRIVATE_KEY가 필수',
  })
  // 관리자와 릴레이어는 서로 다른 계정이어야 한다. 같으면 키 분리의 의미가 사라지고,
  // 배치 제출과 관리자 트랜잭션이 같은 논스 공간을 다투게 된다.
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
  // 두 시크릿을 같은 값으로 두면 하나가 새는 순간 둘 다 무력화된다.
  .refine((e) => e.WALLET_CHALLENGE_SECRET !== e.JWT_SECRET, {
    message: 'WALLET_CHALLENGE_SECRET과 JWT_SECRET은 서로 달라야 합니다',
  });

export type Env = z.infer<typeof envSchema>;
