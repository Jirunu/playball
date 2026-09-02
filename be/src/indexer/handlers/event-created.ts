import { Logger } from '@nestjs/common';
import { BETTING_EVENT_STATUSES, computeMetadataHash } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type {
  PendingEventMetadata,
  Prisma,
} from '../../generated/prisma/client';
import { parseEventCreated } from './args';

/**
 * `EventCreated` → `betting_events` + `betting_options`.
 *
 * **저장소의 첫 실제 프로젝션 핸들러다**(S15P21A503-178). 나머지 5개가 이 모양을 따른다.
 *
 * ## 이 핸들러가 하는 일 — 두 출처를 결합한다
 *
 * 체인 로그 하나만으로는 화면에 보여줄 것이 없다. 로그는 숫자만 싣고, 사람이 읽는 메타는
 * 관리자가 대기소(`pending_event_metadata`)에 따로 넣어 둔다.
 *
 * ```
 * EventCreated 로그   eventId · metadataHash · closesAt · optionCount · minBet · maxBet
 * 대기소             title · description · labels · startsAt · createdBy
 *                    ↓ chainEventId 로 매칭
 * betting_events + betting_options
 * ```
 *
 * ## 던지지 않는다 — 이 파일에서 가장 중요한 성질
 *
 * 핸들러가 던지면 **인덱서 트랜잭션이 롤백되고 커서가 안 움직인다.** 그러면 같은 구간을
 * 영영 통과하지 못하고 매 틱 실패만 반복한다. 이벤트 하나가 인덱서 전체를 세운다.
 *
 * 그래서 이상 상황은 전부 `warn` 을 남기고 **그 이벤트만 건너뛴다.** 원장에는 이미
 * 들어가 있으므로 원인을 고친 뒤 replay 로 되살릴 수 있다.
 *
 * ## 대기 줄을 지우지 않는다
 *
 * `pending_event_metadata` 는 **DB 원본**이다(`schema.prisma` 머리말의 소유권 분류).
 * 인덱서가 DB 원본을 지우는 것은 소유권 위반이고, 더 실질적으로는 **지우면 replay 가
 * 프로젝션을 복구할 수 없다** — 결합할 메타가 사라지기 때문이다.
 *
 * 지우지 않아도 `-177` 의 "장기 잔류 대기 건" 은 파생으로 나온다.
 * *대기 줄은 있는데 `betting_events` 에 짝이 없다* (LEFT JOIN + `createdAt` 임계).
 * 부수 이득 — 해시 불일치로 건너뛴 건이 그 화면에 드러난다. 조용히 사라지지 않는다.
 */
const logger = new Logger('EventCreatedHandler');

/**
 * `betting_events.category` 에 넣을 값. **아직 출처가 없어서 상수다.**
 *
 * 로그에도, 대기소에도, 해시 대상(합의 가이드 D7)에도 `category` 가 없는데 컬럼은
 * NOT NULL 이다. `-177` 에 `pending_event_metadata.category` 추가를 요청했으나 미착수라,
 * 이 티켓의 완료 기준 5개가 전부 `category` 와 무관한 점을 근거로 상수로 진행했다
 * (계획서 §9). `seed.ts` 도 같은 값을 박고 있다.
 *
 * ## 타입이 인계를 강제한다
 *
 * 이 상수의 위험은 **`-177` 이 컬럼을 넣었는데 여기를 안 고치는 것**이다. 그러면 관리자가
 * 고른 종목과 무관하게 전부 `'KBO'` 가 박히는데, **테스트로는 잡히지 않는다** — 실제로
 * `'MLB'` 로 바꿔 봐도 유닛 25건이 전부 통과했다.
 *
 * 그래서 타입에 걸어 뒀다. `PendingEventMetadata` 에 `category` 가 생기는 순간
 * `CategoryFallback` 이 `never` 가 되고 **아래 대입이 타입 에러가 되어 `pnpm typecheck`
 * 가 깨진다.** 그때 할 일은 이 상수를 지우고 `pending.category` 를 쓰는 것이다.
 */
type CategoryFallback = 'category' extends keyof PendingEventMetadata
  ? never
  : string;

const CATEGORY_FALLBACK: CategoryFallback = 'KBO';

/**
 * 대기소 `labels` 는 **JSON 배열 문자열**이다.
 *
 * `PendingEventMetadata.labels` 가 `String` 한 칸이고(배열 타입이 아니다), 쓰는 쪽인
 * `-177` 이 미착수라 **형식이 정해진 적이 없다.** 읽는 쪽인 이 티켓이 먼저 정하고 테스트로
 * 고정한다 — `-153`(함수 시그니처)·`-154`(EIP-712 도메인)가 같은 순서로 진행했다.
 *
 * ```
 * labels = '["두산 베어스","LG 트윈스"]'
 * ```
 *
 * 구분자 방식(`'A|B'`)을 쓰지 않는 이유는 **라벨에 그 문자가 들어가면 깨지기** 때문이다.
 * 팀명에 특수문자가 없다고 단정할 수 없다.
 *
 * `computeMetadataHash` 가 `labels: string[]` 을 받으므로 파싱한 것을 그대로 넘긴다.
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
    where: { chainEventId: args.eventId },
  });
  if (pending === null) {
    // 관리자 API 가 메타를 넣기 전에 로그가 먼저 도착한 경우도 여기로 온다.
    // 영구 실패가 아니므로 원인이 해소된 뒤 replay 로 되살린다.
    logger.warn(`대기 줄이 없어 건너뜀 — chainEventId=${args.eventId}`);
    return;
  }

  const labels = parseLabels(pending.labels);
  if (labels === undefined) {
    logger.warn(
      `대기 줄의 labels 가 JSON 문자열 배열이 아니라 건너뜀 — chainEventId=${args.eventId}`,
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
      `메타 해시 불일치로 건너뜀 — chainEventId=${args.eventId} ` +
        `온체인=${args.metadataHash} 재계산=${recomputed}`,
    );
    return;
  }

  // 해시가 맞는데 개수가 다르면 **컨트랙트나 생성 API 쪽 버그**다.
  // 해시는 labels 배열을 덮으므로, 대기소가 바뀐 것은 위에서 이미 걸러졌다.
  if (labels.length !== args.optionCount) {
    logger.warn(
      `선택지 개수 불일치로 건너뜀 — chainEventId=${args.eventId} ` +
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

  // upsert 인 이유 — replay 가 성립하려면 재실행해도 같은 결과여야 한다
  // (handler.type.ts 규칙 2). create 로 두면 두 번째 replay 에서 UNIQUE 로 터진다.
  const created = await tx.bettingEvent.upsert({
    where: { chainEventId: args.eventId },
    create: {
      chainEventId: args.eventId,
      // 출처가 없어 상수다. 왜, 그리고 언제 무엇으로 바뀌는지는 위 선언 참조.
      category: CATEGORY_FALLBACK,
      title: pending.title,
      description: pending.description,
      startsAt: pending.startsAt,
      metadataHash: args.metadataHash,
      minBet: args.minBet,
      maxBet: args.maxBet,
      closesAt: args.closesAt,
      // 갓 생성된 이벤트는 열려 있다. 이후 전이는 마감 잡과 다른 핸들러가 맡는다.
      status: BETTING_EVENT_STATUSES[0],
      createdBy: pending.createdBy,
      ...projection,
    },
    // 같은 로그를 다시 흘렸을 때 결합 결과가 달라지지 않게 덮는다.
    // chainEventId 와 createdBy 는 키·원본이라 손대지 않는다.
    update: {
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

  // **로그가 확정한 개수만큼만 만든다.** 바로 위에서 개수가 같음을 확인했으므로
  // labels 를 순회하는 것이 optionCount 를 순회하는 것과 같다. 이렇게 쓰면
  // noUncheckedIndexedAccess 아래에서 label 이 string 으로 좁혀진다.
  for (const [optionIndex, label] of labels.entries()) {
    await tx.bettingOption.upsert({
      where: {
        eventId_optionIndex: { eventId: created.id, optionIndex },
      },
      create: { eventId: created.id, optionIndex, label, ...projection },
      update: { label, ...projection },
    });
  }
}
