/**
 * @file 추첨 실행 서비스
 * @description 관리자가 마감된 응모 이벤트에 대해 가중 추첨을 실행하고,
 * 1인 1당첨 규칙을 준수하며 감사 로그(시드·계산식·일시)와 당첨자를 트랜잭션으로 확정한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { DrawRaffleEventResponseDto } from './dto/draw-raffle-event.response.dto';

const [OPEN, , DRAWN] = RAFFLE_EVENT_STATUSES;

/**
 * 사후 재현 검증을 위한 표준 계산식 설명 문구.
 * DB `raffle_events.formula` 에 저장된다.
 */
export const RAFFLE_DRAW_FORMULA =
  '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)';

/**
 * 가중 추첨 후보자 구조.
 */
export type DrawCandidate = {
  userId: bigint;
  weight: number;
};

/**
 * 선발된 당첨자 구조.
 */
export type SelectedWinner = {
  userId: bigint;
  rank: number;
};

/**
 * 결정론적 가중 추첨 알고리즘 (Sampling Without Replacement with Seed).
 *
 * 동일한 시드(`seed`)와 동일한 후보 목록(`candidates`)이 주어지면
 * 항상 100% 동일한 당첨자 목록과 순서를 반환한다.
 *
 * @param candidates 정렬된 참여 후보 목록 (`userId` 오름차순)
 * @param targetCount 당첨 정원 (`quantity`)
 * @param seed 암호학적 난수 시드 (66자 hex 문자열)
 * @returns 선발된 당첨자 목록 (1인 1당첨 보장)
 */
export function selectWinnersWithSeed(
  candidates: DrawCandidate[],
  targetCount: number,
  seed: string,
): SelectedWinner[] {
  if (candidates.length === 0 || targetCount <= 0) {
    return [];
  }

  // 참여자가 당첨 정원 이하인 경우: 전원 당첨 (1인 1당첨이므로 후보 수만큼만 선발)
  if (candidates.length <= targetCount) {
    return candidates.map((c) => ({ userId: c.userId, rank: 1 }));
  }

  const pool = candidates.map((c) => ({ ...c }));
  const winners: SelectedWinner[] = [];

  for (let round = 0; round < targetCount; round += 1) {
    if (pool.length === 0) break;

    const totalWeight = pool.reduce((sum, c) => sum + BigInt(c.weight), 0n);
    if (totalWeight <= 0n) break;

    // 결정론적 라운드 해시: SHA-256(seed:round)
    const roundHash = createHash('sha256').update(`${seed}:${round}`).digest();
    const bigIntHash = BigInt(`0x${roundHash.toString('hex')}`);
    const ticket = bigIntHash % totalWeight; // 0 <= ticket < totalWeight

    // 누적 가중치 반열린 구간 [accumulated_prev, accumulated_curr) 탐색
    let accumulated = 0n;
    let selectedIndex = -1;
    for (let i = 0; i < pool.length; i += 1) {
      const candidate = pool[i];
      if (candidate === undefined) continue;
      accumulated += BigInt(candidate.weight);
      if (ticket < accumulated) {
        selectedIndex = i;
        break;
      }
    }

    if (selectedIndex === -1) {
      selectedIndex = pool.length - 1;
    }

    const wonCandidate = pool[selectedIndex];
    if (wonCandidate === undefined) break;

    winners.push({ userId: wonCandidate.userId, rank: 1 });

    // 1인 1당첨: 당첨자의 잔여 엔트리를 다음 라운드 풀에서 즉시 제외
    pool.splice(selectedIndex, 1);
  }

  return winners;
}

/**
 * 응모 추첨 실행 서비스.
 */
@Injectable()
export class RaffleDrawService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 마감된 이벤트에 대해 가중 추첨을 실행하고 결과를 DB 에 확정한다.
   *
   * @param eventId 대상 응모 이벤트 ID
   * @returns 추첨 결과 및 감사 로그, 당첨자 명단
   * @throws {AppException} 404 NOT_FOUND 이벤트가 존재하지 않을 때
   * @throws {AppException} 409 RAFFLE_NOT_CLOSED 아직 마감 전 · RAFFLE_ALREADY_DRAWN 이미 추첨 완료/진행 중
   */
  async draw(eventId: bigint): Promise<DrawRaffleEventResponseDto> {
    const event = await this.prisma.raffleEvent.findUnique({
      where: { id: eventId },
      include: { prizes: true },
    });

    if (event === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '이벤트를 찾을 수 없습니다.',
      );
    }

    const now = new Date();
    assertReadyToDraw(event, now);

    const prize = event.prizes[0];
    if (prize === undefined) {
      throw new AppException(
        ERROR_CODES.INTERNAL_ERROR,
        HttpStatus.INTERNAL_SERVER_ERROR,
        '추첨 대상 상품이 존재하지 않습니다.',
      );
    }

    // 1. 참여자별 투입 누적 엔트리 집계
    const grouped = await this.prisma.raffleEntry.groupBy({
      by: ['userId'],
      where: { raffleEventId: eventId },
      _sum: { quantity: true },
    });

    const candidates: DrawCandidate[] = grouped
      .map((row) => ({
        userId: row.userId,
        weight: row._sum.quantity ?? 0,
      }))
      .filter((c) => c.weight > 0);

    // 결정론성(Determinism) 보장을 위해 userId 오름차순 명시적 정렬
    candidates.sort((a, b) =>
      a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0,
    );

    const totalParticipants = candidates.length;
    const totalEntries = candidates.reduce((sum, c) => sum + c.weight, 0);

    // 2. 마감 확인 직후 암호학적 난수 시드 채번 (66자 hex)
    const seed = `0x${randomBytes(32).toString('hex')}`;
    const formula = RAFFLE_DRAW_FORMULA;

    // 3. 가중 추첨 및 1인 1당첨 선발
    const winners = selectWinnersWithSeed(candidates, prize.quantity, seed);

    // 4. 단일 트랜잭션 원자적 확정 (CAS 동시성 방어)
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.raffleEvent.updateMany({
        where: { id: eventId, status: OPEN },
        data: {
          status: DRAWN,
          randomValue: seed,
          formula,
          drawnAt: now,
        },
      });

      if (updated.count === 0) {
        throw new AppException(
          ERROR_CODES.RAFFLE_ALREADY_DRAWN,
          HttpStatus.CONFLICT,
          '이미 추첨이 완료되었거나 진행 중입니다.',
        );
      }

      if (winners.length > 0) {
        await tx.raffleWinner.createMany({
          data: winners.map((w) => ({
            raffleEventId: eventId,
            userId: w.userId,
            rank: w.rank,
          })),
        });
      }
    });

    // 5. 관리자 화면 편의를 위한 당첨자 닉네임 조회
    const winnerUserIds = winners.map((w) => w.userId);
    const winnerUsers =
      winnerUserIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: winnerUserIds } },
            select: { id: true, nickname: true },
          })
        : [];
    const nicknameMap = new Map(
      winnerUsers.map((u) => [u.id.toString(), u.nickname]),
    );

    return {
      id: event.id.toString(),
      title: event.title,
      status: DRAWN,
      opensAt: event.opensAt.toISOString(),
      closesAt: event.closesAt.toISOString(),
      randomValue: seed,
      formula,
      drawnAt: now.toISOString(),
      prize: {
        id: prize.id.toString(),
        rank: prize.rank,
        name: prize.name,
        quantity: prize.quantity,
        description: prize.description,
        imageUrl: prize.imageUrl,
      },
      totalParticipants,
      totalEntries,
      totalWinners: winners.length,
      winners: winners.map((w) => ({
        userId: w.userId.toString(),
        nickname: nicknameMap.get(w.userId.toString()) ?? '',
        rank: w.rank,
      })),
    };
  }
}

/**
 * 추첨 가능한 상태인지 검증한다.
 *
 * 명단 고정 판정은 `status` 가 아니라 `closesAt` 이다 — 마감 잡을 두지 않아 `CLOSED` 는
 * 저장되지 않는 파생값이다. `status === 'CLOSED'` 로 판정하면 영원히 거짓이 되므로
 * `closesAt <= now` 를 직접 비교해야 한다.
 *
 * @param event 대상 응모 이벤트 레코드
 * @param now 판정 기준 일시
 * @throws {AppException} 409 RAFFLE_ALREADY_DRAWN 이미 추첨 완료 · RAFFLE_NOT_CLOSED 아직 마감 전
 */
function assertReadyToDraw(
  event: { status: string; closesAt: Date },
  now: Date,
): void {
  if (event.status === DRAWN) {
    throw new AppException(
      ERROR_CODES.RAFFLE_ALREADY_DRAWN,
      HttpStatus.CONFLICT,
      '이미 추첨이 끝난 이벤트입니다.',
    );
  }

  if (now.getTime() < event.closesAt.getTime()) {
    throw new AppException(
      ERROR_CODES.RAFFLE_NOT_CLOSED,
      HttpStatus.CONFLICT,
      '아직 응모가 마감되지 않았습니다.',
    );
  }
}
