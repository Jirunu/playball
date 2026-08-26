import { config } from 'dotenv';
import { resolve } from 'node:path';

// e2e 는 AppModule 을 통째로 띄우므로 ConfigModule 의 env 검증을 통과해야 한다.
// be/.env 는 로컬 전용이라 커밋되지 않으므로, 커밋된 .env.test 로 최소값을 채운다.
// dotenv 는 이미 설정된 값을 덮지 않는다 — CI 가 주입한 값이 항상 우선한다.
config({ path: resolve(__dirname, '..', '.env.test') });
