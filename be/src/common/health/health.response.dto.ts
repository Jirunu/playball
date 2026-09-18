/**
 * @file health.response.dto.ts
 * @description 헬스체크 성공 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 인덱서 지연 지표 (S15P21A503-457).
 *
 * 🔴 **`null` 은 "0" 이 아니라 "모른다" 다.** 부팅 직후처럼 틱이 한 번도 안 돈 상태에서
 * 0 을 답하면 *"따라잡았다"* 와 구분되지 않아 **정지를 건강으로 읽는다.**
 */
export class IndexerHealthDto {
  @ApiProperty({
    description:
      '가장 뒤처진 커서의 마지막 처리 블록. 커서 행이 아직 없으면 null. ' +
      '주소별로 커서가 따로 있어 **가장 뒤처진 것**을 보고한다 — 하나라도 밀리면 그것이 병목이다. ' +
      'BIGINT 라 문자열이다.',
    nullable: true,
    example: '1234',
  })
  lastProcessedBlock!: string | null;

  @ApiProperty({
    description:
      '인덱서가 마지막 틱에서 관측한 체인 머리(latest). 아직 틱이 안 돌았으면 null. ' +
      '🔴 **safeHead 와 갱신 시점이 다르다** — 머리는 틱이 latest 를 읽자마자, ' +
      'safeHead 는 틱이 끝까지 성공해야 남는다. 그 차이가 finalityLag 를 만든다. ' +
      'BIGINT 라 문자열이다.',
    nullable: true,
    example: '1266',
  })
  chainHead!: string | null;

  @ApiProperty({
    description:
      '인덱서가 마지막 틱에서 관측한 안전 블록(safeHead). 아직 틱이 안 돌았으면 null. ' +
      '틱이 실패해도 마지막으로 알았던 값을 유지한다 — 지워 버리면 정지가 길어질수록 격차가 안 보인다.',
    nullable: true,
    example: '1250',
  })
  safeHead!: string | null;

  @ApiProperty({
    description:
      '🔴 확정 태그가 체인 머리보다 얼마나 뒤졌나 (chainHead − safeHead, S15P21A503-596). ' +
      '아래 `lag` 과 **뜻이 다르다** — 이 값이 크면 **노드·제공자 문제**이고, ' +
      '`lag` 이 크면 **인덱서가 밀린 것**이다. ' +
      '⚠️ 태그가 멈추면 커서가 그 멈춘 경계를 따라잡아 `lag` 은 **0** 이 된다. ' +
      '가장 건강한 숫자와 완전한 정지가 같은 값으로 보이는데, 그 구분이 이 필드의 존재 이유다. ' +
      '둘 중 하나라도 모르면 0 이 아니라 null 이다.',
    nullable: true,
    example: 16,
  })
  finalityLag!: number | null;

  @ApiProperty({
    description:
      '체인 머리와 커서의 격차 (safeHead − lastProcessedBlock). ' +
      '🔴 둘 중 하나라도 모르면 **0 이 아니라 null** 이다.',
    nullable: true,
    example: 16,
  })
  lag!: number | null;

  @ApiProperty({
    description:
      '마지막으로 틱이 돈 시각 (ISO 8601). 성공·실패를 가리지 않는다. ' +
      '이 값이 한참 전이면 폴링 루프 자체가 죽은 것이다.',
    nullable: true,
    example: '2026-09-11T03:00:00.000Z',
  })
  lastTickAt!: string | null;

  @ApiProperty({
    description: '연속 틱 실패 횟수. 성공 한 번이 0 으로 되돌린다.',
    example: 0,
  })
  consecutiveFailures!: number;
}

/**
 * 경기 정보 워커 하나의 실행 상태 (S15P21A503-614).
 *
 * 🔴 **이 칸이 없으면 밖에서 셋을 구별할 수 없다** — *"아예 안 돌았다"* · *"돌았는데
 * 실패했다"* · *"정상인데 할 일이 없었다"*. 워커는 실패를 로그로만 남기는데 배포 환경에
 * 그 로그를 꺼낼 수단이 없고, DB 에는 **성공한 결과물만** 남기 때문이다.
 */
export class WorkerHealthDto {
  @ApiProperty({
    description:
      '마지막으로 회차가 끝난 시각 (ISO 8601). 성공·실패를 가리지 않는다. ' +
      '한 번도 안 돌았으면 null. ' +
      '⚠️ **기동 5분 뒤에도 null 이면 그 자체가 고장 신호다** — 셋은 부팅 때 한 번 보충 ' +
      '실행하고 `eventCreation` 은 5분 주기라, 정상이라면 이 값이 비어 있을 수 없다.',
    nullable: true,
    example: '2026-09-18T03:00:00.000Z',
  })
  lastRunAt!: string | null;

  @ApiProperty({
    description: '예외 없이 끝난 회차 수. `startedAt` 이후의 누계다.',
    example: 2,
  })
  successCount!: number;

  @ApiProperty({
    description: '예외로 끝난 회차 수. `startedAt` 이후의 누계다.',
    example: 0,
  })
  failureCount!: number;

  @ApiProperty({
    description: '연속 실패 회차 수. 성공 한 번이 0 으로 되돌린다.',
    example: 0,
  })
  consecutiveFailures!: number;

  @ApiProperty({
    description:
      '마지막 회차가 저장하지 못한 경기 수. ' +
      '🔴 **회차 성공/실패와 다른 층이다** — 워커는 한 경기의 실패를 삼키고 회차는 성공으로 ' +
      '끝내므로, 이 숫자가 없으면 *"그날 경기 전부가 AI 실패"* 가 정상 회차와 같아 보인다. ' +
      '🔴 **null 은 0 이 아니라 "모른다" 다**: `scheduleCollect` 는 결과에 실패 칸이 없어 ' +
      '항상 null 이고, 회차가 예외로 끝났으면 세다 말았으므로 null 이다.',
    nullable: true,
    example: 0,
  })
  lastRunFailedItems!: number | null;
}

/**
 * 경기 정보 워커 4종의 실행 상태 (S15P21A503-614).
 *
 * 키는 `KboGamesModule` 의 스케줄러와 1:1 이다. 하루의 흐름은 그 모듈 머리말에 있다.
 */
export class WorkersHealthDto {
  @ApiProperty({
    description: '경기 일정 수집 (매일 06시 KST · 부팅 보충 실행 있음).',
    type: WorkerHealthDto,
  })
  scheduleCollect!: WorkerHealthDto;

  @ApiProperty({
    description: '경기 사전 정보 수집 (매일 12시 KST · 부팅 보충 실행 있음).',
    type: WorkerHealthDto,
  })
  pregameCollect!: WorkerHealthDto;

  @ApiProperty({
    description: '베팅 이벤트 생성 (5분 주기 · 부팅 보충 실행 없음).',
    type: WorkerHealthDto,
  })
  eventCreation!: WorkerHealthDto;

  @ApiProperty({
    description: '경기 결과 요약 수집 (매일 00시 KST · 부팅 보충 실행 있음).',
    type: WorkerHealthDto,
  })
  resultSummaryCollect!: WorkerHealthDto;
}

/**
 * 헬스체크 성공 응답 DTO.
 */
export class HealthResponseDto {
  @ApiProperty({
    description: 'DB 연결 확인 결과. 실패하면 이 응답이 아니라 5xx 가 나간다.',
    example: 'ok',
  })
  db!: 'ok';

  @ApiProperty({
    description:
      '이 프로세스가 뜬 시각 (ISO 8601). ' +
      '🔴 **`workers` 의 건수는 전부 이 시각 이후의 누계다** — 기준점이 없으면 ' +
      '`successCount: 2` 가 *"오늘 두 번"* 인지 *"일주일 동안 두 번"* 인지 알 수 없다. ' +
      '이 값이 방금 전이면 프로세스가 재시작된 것이고, 그때 건수가 0 인 것은 정상이다.',
    example: '2026-09-18T00:00:00.000Z',
  })
  startedAt!: string;

  @ApiProperty({
    description:
      '인덱서 지연 지표 (S15P21A503-457). ' +
      '⚠️ **지연이 커도 이 응답은 200 이다** — 이 엔드포인트는 로드밸런서가 부르는 자리라, ' +
      '인덱서 문제로 5xx 를 내면 API 는 멀쩡한데 인스턴스가 로테이션에서 빠진다. ' +
      '숫자를 싣는 것까지가 서버의 몫이고, 임계 판단은 보는 쪽이 한다.',
    type: IndexerHealthDto,
  })
  indexer!: IndexerHealthDto;

  @ApiProperty({
    description:
      '경기 정보 워커 4종의 실행 상태 (S15P21A503-614). ' +
      '⚠️ **워커가 전부 실패해도 이 응답은 200 이다** — `indexer` 와 같은 이유이고, ' +
      '여기서는 더 직접적이다: 컨테이너 헬스체크가 이 경로의 성공 여부만 보므로 ' +
      'AI 서버 하나가 죽었을 때 5xx 를 내면 **API 컨테이너가 롤백된다.**',
    type: WorkersHealthDto,
  })
  workers!: WorkersHealthDto;
}
