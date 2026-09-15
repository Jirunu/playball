/**
 * @file reconcile.cli.ts
 * @description 잔액 대사 CLI 진입점. HTTP 서버 없이 독립형 NestJS ApplicationContext 로 구동된다 (S15P21A503-586).
 */

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ReconcileModule } from './reconcile.module';
import { ReconcileService, type ReconcileOptions } from './reconcile.service';

/**
 * 종료 코드. **운영 자동화가 이 값을 본다.**
 *
 * | 코드 | 뜻 |
 * |---|---|
 * | 0 | 어긋난 것이 없다 |
 * | 1 | **불일치를 찾았다** — 사람이 봐야 한다 |
 * | 2 | 대사 자체가 실패했다 (DB·설정 오류). **"정상" 이 아니다** |
 *
 * 🔴 1 과 2 를 가르는 이유: 둘 다 0 이 아니라고 뭉개면 *"불일치 없음"* 과 *"검사를 못 했음"*
 * 이 같은 신호가 된다. 후자를 전자로 읽으면 사고를 놓친다.
 */
const EXIT = { CLEAN: 0, MISMATCH: 1, ERROR: 2 } as const;

/**
 * `--key=value` 꼴 인자를 읽는다.
 *
 * @param name 인자 이름
 * @returns 값. 없으면 `undefined`
 */
function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found?.slice(prefix.length);
}

/**
 * 인자를 해석한다. 잘못된 값은 **조용히 무시하지 않고** 던진다 — 오타 하나로 전 사용자를
 * 훑거나 한 명만 보고 끝나면 그 결과를 믿게 된다.
 *
 * @returns 대사 실행 조건
 */
function parseOptions(): ReconcileOptions {
  const options: ReconcileOptions = {};

  const userId = arg('userId');
  if (userId !== undefined) {
    if (!/^\d+$/.test(userId)) {
      throw new Error(`--userId 는 양의 정수여야 합니다: "${userId}"`);
    }
    options.userId = BigInt(userId);
  }

  const limit = arg('limit');
  if (limit !== undefined) {
    if (!/^[1-9]\d*$/.test(limit)) {
      throw new Error(`--limit 은 1 이상의 정수여야 합니다: "${limit}"`);
    }
    options.limit = Number(limit);
  }

  return options;
}

/**
 * 잔액 대사 스크립트 부트스트랩.
 */
async function bootstrap(): Promise<void> {
  const logger = new Logger('reconcile');

  let options: ReconcileOptions;
  try {
    options = parseOptions();
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    logger.error('사용법: pnpm reconcile [--userId=<id>] [--limit=<n>]');
    process.exitCode = EXIT.ERROR;
    return;
  }

  const app = await NestFactory.createApplicationContext(ReconcileModule, {
    logger: ['log', 'warn', 'error'],
  });

  try {
    const service = app.get(ReconcileService);
    const result = await service.run(options);

    // 보고서는 로그 접두사 없이 그대로 내보낸다 — 사람이 읽고 붙여 넣는 글이다.
    process.stdout.write(`${service.format(result)}\n`);

    process.exitCode = result.mismatched > 0 ? EXIT.MISMATCH : EXIT.CLEAN;
  } catch (error) {
    logger.error(
      '대사 실패 — 아무것도 고치지 않았습니다 (이 도구는 읽기만 합니다)',
      error instanceof Error ? error.stack : String(error),
    );
    process.exitCode = EXIT.ERROR;
  } finally {
    await app.close();
  }
}

void bootstrap();
