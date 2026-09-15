/**
 * @file ReconcileService
 * @description 사용자 잔액을 네 기준(I3·I4·I5·I7)과 대조해 차이를 보고하는 서비스. 고치지 않는다 (S15P21A503-586).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHAIN_PORT, type ChainPort } from '../clients/chain/chain.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  CHECK_LABEL,
  type ReconcileChainTarget,
  type UserReconcileReport,
  reconcileUser,
} from './reconcile.report';

/** 한 번에 훑는 기본 상한. 넘으면 잘렸다고 알린다 */
export const DEFAULT_LIMIT = 500;

/** 대사 한 번의 결과 */
export interface ReconcileResult {
  /** 검사한 사용자 수 */
  scanned: number;
  /** 어긋난 항목이 하나 이상인 사용자 수 */
  mismatched: number;
  /** 기준별 어긋난 건수 */
  byCheck: Record<string, number>;
  /** 건너뛴 건수 */
  skipped: number;
  /** 상한에 걸려 못 본 사용자가 있는지 */
  truncated: boolean;
  /** 어긋남이 있는 사용자만 */
  reports: UserReconcileReport[];
}

/** 대사 실행 조건 */
export interface ReconcileOptions {
  /** 이 사용자 하나만 본다 */
  userId?: bigint;
  /** 한 번에 훑을 상한 */
  limit?: number;
}

/**
 * 잔액 대사 서비스.
 *
 * ## 359 의 폴링과 무엇이 다른가
 *
 * `ChargeRecoveryService` §③ `reconcileBalances` 도 대사를 한다. 셋이 다르다.
 *
 * | | 359 폴링 | 이 서비스 |
 * |---|---|---|
 * | 언제 | 60초마다 자동 | **사람이 부를 때** |
 * | 무엇을 | **I7 만** | I3 · I4 · I5 · I7 |
 * | 범위 | 잔액이 바뀐 사용자 조금씩 | **지금 전부** |
 * | 출력 | 경고 로그 | 보고서 |
 *
 * 그래서 합치지 않았다 — 주기·범위·출력이 전부 다르다. **판정식은 이쪽이 정본이고**,
 * 359 를 그 위로 옮길지는 별건이다(계획서 Q2).
 *
 * ## 🔴 고치지 않는다
 *
 * 쓰기 경로가 없다. 자세한 이유는 {@link reconcileUser} 참고.
 */
@Injectable()
export class ReconcileService {
  private readonly logger = new Logger(ReconcileService.name);

  private readonly adapter: string;
  private readonly tokenAddress: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    config: ConfigService<Env, true>,
  ) {
    this.adapter = config.get('CHAIN_ADAPTER', { infer: true });
    this.tokenAddress = config.get('CHAIN_POINT_TOKEN_ADDRESS', {
      infer: true,
    });
  }

  /**
   * 대사를 한 번 실행한다.
   *
   * @param options 대상과 상한
   * @returns 집계와 어긋난 사용자들의 보고서
   */
  async run(options: ReconcileOptions = {}): Promise<ReconcileResult> {
    const limit = options.limit ?? DEFAULT_LIMIT;

    const users = await this.prisma.user.findMany({
      where: options.userId === undefined ? {} : { id: options.userId },
      orderBy: { id: 'asc' },
      // 🔴 하나 더 집어 **잘렸는지**를 안다. 상한만큼 나왔다고 잘린 것은 아니다
      // (S15P21A503-469 에서 쓴 방식).
      take: limit + 1,
      select: { id: true },
    });

    const truncated = users.length > limit;
    const targets = truncated ? users.slice(0, limit) : users;

    const result: ReconcileResult = {
      scanned: 0,
      mismatched: 0,
      byCheck: {},
      skipped: 0,
      truncated,
      reports: [],
    };

    for (const { id } of targets) {
      const report = await reconcileUser(this.prisma, id, this.chainTarget());
      result.scanned += 1;
      result.skipped += report.skipped.length;

      if (report.mismatches.length === 0) continue;

      result.mismatched += 1;
      result.reports.push(report);
      for (const m of report.mismatches) {
        result.byCheck[m.check] = (result.byCheck[m.check] ?? 0) + 1;
      }
    }

    return result;
  }

  /**
   * I7 을 볼 수 있는 조건인지 판단한다.
   *
   * 🔴 **목 어댑터에서는 보지 않는다.** `MockChainAdapter.balanceOf` 는 우리가 넣어 둔
   * 값을 돌려주므로 대조가 아무것도 말해 주지 않는다 — 통과해도 의미가 없고, 그것을
   * 통과로 적으면 보고서가 거짓 확신을 준다.
   *
   * @returns I7 대조에 쓸 포트와 토큰 주소. 볼 수 없으면 `undefined`
   */
  private chainTarget(): ReconcileChainTarget | undefined {
    if (this.adapter !== 'rpc') return undefined;
    if (this.tokenAddress === undefined || this.tokenAddress === '') {
      this.logger.warn('CHAIN_POINT_TOKEN_ADDRESS 가 없어 I7 을 건너뜁니다');
      return undefined;
    }
    return { port: this.chain, tokenAddress: this.tokenAddress };
  }

  /**
   * 보고서를 사람이 읽는 여러 줄 문자열로 만든다.
   *
   * **어긋난 것만 자세히 적는다.** 전부 찍으면 운영에서 못 읽는다.
   *
   * @param result 대사 결과
   * @returns 출력 문자열
   */
  format(result: ReconcileResult): string {
    const lines: string[] = [
      `잔액 대사 — CHAIN_ADAPTER=${this.adapter}` +
        (this.adapter === 'rpc' ? '' : ' (I7 은 목 어댑터라 건너뜁니다)'),
      '',
    ];

    for (const report of result.reports) {
      lines.push(
        `userId=${report.userId} wallet=${report.walletAddress}` +
          (report.isQuiescent ? ' (정지 상태)' : ''),
      );
      for (const m of report.mismatches) {
        const diff = m.actual - m.expected;
        lines.push(
          `  ${m.check}  DB ${m.actual}  기대 ${m.expected}  ` +
            `차이 ${diff > 0n ? '+' : ''}${diff}  (${m.detail})`,
        );
        lines.push(`      ${CHECK_LABEL[m.check]}`);
      }
      for (const s of report.skipped) {
        lines.push(`  ${s.check}  [SKIPPED] ${s.reason}`);
      }
      lines.push('');
    }

    const byCheck = Object.entries(result.byCheck)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k} ${v}건`)
      .join(' · ');

    lines.push(
      `요약: 사용자 ${result.scanned}명 검사 · 불일치 ${result.mismatched}명` +
        (byCheck === '' ? '' : ` · ${byCheck}`) +
        ` · 건너뜀 ${result.skipped}건`,
    );

    if (result.truncated) {
      // 🔴 잘린 것을 알리지 않으면 **못 본 사용자가 정상으로 읽힌다.**
      lines.push(
        '⚠️ 상한에 걸려 일부만 검사했습니다 — --limit 을 올리거나 --userId 로 좁히세요.',
      );
    }

    return lines.join('\n');
  }
}
