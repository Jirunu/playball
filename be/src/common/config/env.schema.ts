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
  );

export type Env = z.infer<typeof envSchema>;
