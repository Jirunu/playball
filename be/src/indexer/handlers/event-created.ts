/**
 * @file event-created
 * @description EventCreated 온체인 로그와 오프체인 대기소(PendingEventMetadata) 메타데이터를 결합하여 BettingEvent 및 BettingOption을 프로젝션하는 핸들러
 */

import { Logger } from '@nestjs/common';
import { BETTING_EVENT_STATUSES, computeMetadataHash } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseEventCreated } from './args';

const logger = new Logger('EventCreatedHandler');

/**
 * 대기소에 저장된 JSON 배열 문자열 형태의 선택지 라벨들을 파싱합니다.
 *
 * @param raw - JSON 직렬화된 라벨 문자열
 * @returns 유효한 문자열 배열 또는 파싱 실패 시 undefined
 */
function parseLabels(raw: string): string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  if (!parsed.every((item) => typeof item === 'string')) return undefined;

  return parsed;
}

/**
 * EventCreated 온체인 이벤트를 데이터베이스에 프로젝션합니다.
 *
 * 불변식 및 처리 원칙:
 * 1. 온체인 로그와 pending_event_metadata를 metadataHash로 매칭하고, 해시 재계산 및 선택지 개수를 엄격히 대조합니다.
 * 2. 매칭 실패나 메타데이터 누락 시 예외를 던지지 않고 경고 로그 후 건너뜁니다 (인덱서 파이프라인 중단 방지).
 * 3. 리플레이 및 재처리의 멱등성을 보장하기 위해 bettingEvent와 bettingOption에 upsert를 적용합니다.
 * 4. 대기 줄에 경기가 적혀 있으면 그 경기 줄에 이벤트를 연결합니다 (S15P21A503-488).
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - EventCreated 정규화 온체인 이벤트
 */
export async function handleEventCreated(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  // 로그의 값은 여기서만 꺼낸다. args 가 Record<string, unknown> 이라
  // 파서를 통하지 않으면 틀린 값도 타입이 잡지 못한다 (args.ts 머리말).
  const parsed = parseEventCreated(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  const pending = await tx.pendingEventMetadata.findUnique({
    where: { metadataHash: args.metadataHash },
  });
  if (pending === null) {
    // 관리자 API 가 메타를 넣기 전에 로그가 먼저 도착한 경우도 여기로 온다.
    // 영구 실패가 아니므로 원인이 해소된 뒤 replay 로 되살린다.
    logger.warn(
      `대기 줄이 없어 건너뜀 — metadataHash=${args.metadataHash} eventId=${args.eventId}`,
    );
    return;
  }

  const labels = parseLabels(pending.labels);
  if (labels === undefined) {
    logger.warn(
      `대기 줄의 labels 가 JSON 문자열 배열이 아니라 건너뜀 — metadataHash=${args.metadataHash} eventId=${args.eventId}`,
    );
    return;
  }

  // **표시 메타 바꿔치기 검출.** 온체인에 커밋된 해시와 대기소의 메타로 재계산한 해시를
  // 대조한다. 양쪽이 `@app/shared` 의 같은 함수를 써야 이 대조가 성립한다 —
  // 구현이 둘이 되면 검출 장치 자체가 사라진다 (metadata-hash.ts 머리말).
  const recomputed = computeMetadataHash({
    title: pending.title,
    description: pending.description,
    labels,
    startsAt: pending.startsAt,
  });
  if (recomputed !== args.metadataHash) {
    logger.warn(
      `메타 해시 불일치로 건너뜀 — eventId=${args.eventId} ` +
        `온체인=${args.metadataHash} 재계산=${recomputed}`,
    );
    return;
  }

  // 해시가 맞는데 개수가 다르면 **컨트랙트나 생성 API 쪽 버그**다.
  // 해시는 labels 배열을 덮으므로, 대기소가 바뀐 것은 위에서 이미 걸러졌다.
  if (labels.length !== args.optionCount) {
    logger.warn(
      `선택지 개수 불일치로 건너뜀 — metadataHash=${args.metadataHash} eventId=${args.eventId} ` +
        `온체인=${args.optionCount} 대기소=${labels.length}`,
    );
    return;
  }

  const projection = {
    chainId: event.chainId,
    txHash: event.txHash,
    logIndex: event.logIndex,
    blockNumber: event.blockNumber,
  };

  // 멱등성 보장을 위해 upsert 적용 (리플레이 및 재처리 시 동일 결과 보장)
  const created = await tx.bettingEvent.upsert({
    where: { chainEventId: args.eventId },
    create: {
      chainEventId: args.eventId,
      category: pending.category,
      title: pending.title,
      description: pending.description,
      startsAt: pending.startsAt,
      metadataHash: args.metadataHash,
      minBet: args.minBet,
      maxBet: args.maxBet,
      closesAt: args.closesAt,
      status: BETTING_EVENT_STATUSES[0],
      createdBy: pending.createdBy,
      ...projection,
    },
    update: {
      category: pending.category,
      title: pending.title,
      description: pending.description,
      startsAt: pending.startsAt,
      metadataHash: args.metadataHash,
      minBet: args.minBet,
      maxBet: args.maxBet,
      closesAt: args.closesAt,
      ...projection,
    },
    select: { id: true },
  });

  // 온체인 로그로 확정된 개수만큼 선택지 upsert
  for (const [optionIndex, label] of labels.entries()) {
    await tx.bettingOption.upsert({
      where: {
        eventId_optionIndex: { eventId: created.id, optionIndex },
      },
      create: { eventId: created.id, optionIndex, label, ...projection },
      update: { label, ...projection },
    });
  }

  // KBO 경기에서 자동 생성된 이벤트면 대기 줄에 경기가 적혀 있다(S15P21A503-488).
  // 관리자가 손으로 만든 이벤트는 null 이고, 그것이 "AI 기능이 붙지 않는 이벤트" 라는 표시다.
  //
  // 대기 줄은 위에서 이미 조회했다 — 경기를 찾으려고 다시 묻지 않는다.
  // `update` 가 아닌 이유는 이 파일의 원칙 2번이다: 대상이 없어도 던지지 않는다.
  // 인덱서 트랜잭션 안에서 던지면 커서가 멈춘다.
  if (pending.gameId !== null) {
    await tx.kboGame.updateMany({
      where: { id: pending.gameId },
      data: { bettingEventId: created.id },
    });
  }
}
