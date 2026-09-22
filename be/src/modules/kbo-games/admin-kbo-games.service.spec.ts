import { HttpStatus } from '@nestjs/common';
import { AiError } from '../../clients/ai/ai.port';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { kstCalendarDate } from '../../common/time/kst';
import { AdminKboGamesService } from './admin-kbo-games.service';
import type { EventCreationWorker } from './event-creation.worker';
import type {
  ScheduleCollectResult,
  ScheduleCollectWorker,
} from './schedule-collect.worker';

/**
 * 관리자 수동 일정 수집 (S15P21A503-863).
 *
 * ## 왜 이 스펙만 있고 나머지는 e2e 인가
 *
 * -862 가 만든 두 경로(목록 · 이벤트 생성)는 `admin-kbo-games.e2e-spec.ts` 19건이 실 DB 로
 * 덮는다. 목이 아니라 진짜 DB 라야 확인되는 것들(유니크 제약 · 판정 드리프트)이 많아서다.
 *
 * **딱 한 칸이 그쪽으로 못 간다** — `AiError` → 502 번역이다. e2e 는 `AI_ADAPTER=fallback`
 * 으로 도는데 `FallbackAiAdapter.fetchSchedule` 은 **빈 일정을 돌려줄 뿐 던지지 않는다.**
 * 워커 스펙에는 HTTP 번역이 없다. 그래서 이 파일이 생겼다.
 *
 * 나머지 검증(가드 · 입력 · 응답 모양 · 실제 저장)은 e2e 와 통합 스펙에 있다.
 */

/** 오늘을 고정하지 않는다 — 서비스가 `new Date()` 를 직접 읽으므로 같은 식으로 계산해 맞춘다. */
function todayKst(): Date {
  return kstCalendarDate(new Date());
}

function makeService(collect: () => Promise<ScheduleCollectResult>): {
  service: AdminKboGamesService;
  collectFor: jest.Mock;
} {
  const collectFor = jest.fn(collect);

  const service = new AdminKboGamesService(
    {} as unknown as PrismaService,
    // 이 경로는 이벤트 생성을 건드리지 않는다. 불리면 그 자체가 버그다.
    {} as unknown as EventCreationWorker,
    { collectFor } as unknown as ScheduleCollectWorker,
  );

  return { service, collectFor };
}

function ok(saved: number, skipped = 0): () => Promise<ScheduleCollectResult> {
  return () => Promise.resolve({ saved, skipped });
}

async function expectAppException(
  run: Promise<unknown>,
  code: string,
  status: HttpStatus,
): Promise<void> {
  await expect(run).rejects.toMatchObject({ code, status });
  await expect(run).rejects.toBeInstanceOf(AppException);
}

describe('AdminKboGamesService.collectSchedule', () => {
  describe('날짜 결정', () => {
    it('date 를 생략하면 오늘 KST 를 수집한다', async () => {
      const { service, collectFor } = makeService(ok(5));

      const result = await service.collectSchedule({});

      expect(collectFor).toHaveBeenCalledWith(todayKst());
      // 🔴 응답에 날짜를 싣는 이유 — 서버가 정한 날을 호출자가 알아야 한다.
      expect(result.date).toBe(todayKst().toISOString().slice(0, 10));
    });

    it('date 를 주면 그 날짜를 수집한다', async () => {
      const { service, collectFor } = makeService(ok(3, 1));

      const result = await service.collectSchedule({ date: '2026-09-23' });

      expect(collectFor).toHaveBeenCalledWith(
        new Date('2026-09-23T00:00:00.000Z'),
      );
      expect(result).toEqual({ date: '2026-09-23', saved: 3, skipped: 1 });
    });

    it('🔴 달력에 없는 날짜는 400 이고 AI 를 부르지 않는다', async () => {
      const { service, collectFor } = makeService(ok(0));

      // `new Date('2026-02-31')` 은 던지지 않고 3월로 굴러간다. 막지 않으면 관리자가 요청한
      // 날과 다른 날이 조용히 수집된다.
      await expectAppException(
        service.collectSchedule({ date: '2026-02-31' }),
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
      );
      expect(collectFor).not.toHaveBeenCalled();
    });

    it('미래 날짜에 상한이 없다', async () => {
      const { service, collectFor } = makeService(ok(5));

      // 되돌릴 수 없는 것이 없어서 열어 뒀다. 막는 것은 -862 의 `TOO_EARLY` 판정이다.
      await service.collectSchedule({ date: '2026-12-25' });

      expect(collectFor).toHaveBeenCalledWith(
        new Date('2026-12-25T00:00:00.000Z'),
      );
    });
  });

  describe('AI 실패 번역', () => {
    it('AiError 를 502 AI_UNAVAILABLE 로 바꾼다', async () => {
      const { service } = makeService(() =>
        Promise.reject(new AiError('HTTP 503 서버 점검')),
      );

      // 재시도까지 소진한 뒤다. 재시도 가능함을 알리는 502 — 챗봇 경로와 같은 번역이다.
      await expectAppException(
        service.collectSchedule({}),
        ERROR_CODES.AI_UNAVAILABLE,
        HttpStatus.BAD_GATEWAY,
      );
    });

    it('AI 응답 본문을 사용자 메시지에 싣지 않는다', async () => {
      const { service } = makeService(() =>
        Promise.reject(new AiError('HTTP 500 GMS_API_KEY 인증 실패: sk-xxxx')),
      );

      // api_convention §4 — 5xx 에 내부 정보를 담지 않는 것은 던지는 쪽 책임이다.
      await expect(service.collectSchedule({})).rejects.not.toThrow(/sk-xxxx/);
    });

    it('AiError 가 아닌 예외는 그대로 올려보낸다', async () => {
      const { service } = makeService(() =>
        Promise.reject(new TypeError('우리 버그')),
      );

      // 우리 버그를 502 로 덮으면 "AI 가 느린가 보다" 로 오해받고 원인이 안 드러난다.
      await expect(service.collectSchedule({})).rejects.toThrow(TypeError);
    });
  });
});
