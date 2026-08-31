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
    CHAIN_CONTRACT_ADDRESS: z.string().optional(),
    // PredictionMarket 주소. 인덱서가 읽는 CHAIN_CONTRACT_ADDRESS 와 별개다 —
    // 두 고정 주소로 나누는 정리는 S15P21A503-155·-157 이 한다.
    CHAIN_MARKET_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/, '주소는 0x + 40자 hex 여야 합니다')
      .optional(),
    // 관리자 전송용 개인키. .env 에만 두고 절대 커밋하지 않는다.
    CHAIN_ADMIN_PRIVATE_KEY: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/, '개인키는 0x + 64자 hex 여야 합니다')
      .optional(),
    CHAIN_CONFIRMATIONS: z.coerce.number().int().min(0).default(5),
    INDEXER_POLL_MS: z.coerce.number().int().min(500).default(3000),
    INDEXER_BATCH_BLOCKS: z.coerce.number().int().min(1).default(500),
    AI_ADAPTER: z.enum(['http', 'fallback']),
    AI_BASE_URL: z.string().url().optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().default(3000),
    NOTI_ADAPTER: z.enum(['console']).default('console'),
  })
  .refine(
    (e) =>
      e.CHAIN_ADAPTER !== 'rpc' ||
      (!!e.CHAIN_RPC_URL && !!e.CHAIN_CONTRACT_ADDRESS),
    {
      message:
        'CHAIN_ADAPTER=rpc이면 CHAIN_RPC_URL과 CHAIN_CONTRACT_ADDRESS가 필수',
    },
  )
  // 관리자 전송 경로(clients/chain/admin-tx.port.ts)가 요구하는 값들.
  // 조건부로 둔 덕에 CHAIN_ADAPTER=mock 인 .env.test 는 비밀값 없이 통과한다.
  .refine(
    (e) =>
      e.CHAIN_ADAPTER !== 'rpc' ||
      (!!e.CHAIN_MARKET_ADDRESS && !!e.CHAIN_ADMIN_PRIVATE_KEY),
    {
      message:
        'CHAIN_ADAPTER=rpc이면 CHAIN_MARKET_ADDRESS와 CHAIN_ADMIN_PRIVATE_KEY가 필수',
    },
  );

export type Env = z.infer<typeof envSchema>;
