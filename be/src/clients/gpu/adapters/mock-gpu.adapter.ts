/**
 * @file MockGpuAdapter
 * @description 외부 호출 없이 도는 GPU 대역. 주소가 없는 로컬·CI 환경을 위한 것이다.
 */

import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { GpuGender, GpuGenerationResult, GpuPort } from '../gpu.port';

/**
 * 1×1 투명 PNG. **생성 결과 자리를 채우는 최소 바이트**다.
 *
 * 그림을 흉내 내지 않는다 — 대역이 그럴듯한 카드를 돌려주면 *"생성이 실제로 됐다"* 는
 * 착각을 부른다. 형식(PNG)만 맞춰 두면 `loadGeneratedImage` 의 `data:image/png` 전제와
 * 파이프라인 뒷단(Pinata 업로드)이 그대로 돈다.
 */
const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 외부 호출을 하지 않는 `GpuPort` 대역 (S15P21A503-759).
 *
 * ## 이 대역이 없으면 부팅이 깨진다
 *
 * `NftModule` 이 `GpuModule` 을 import 하는데 `be/.env.test` 에 GPU 주소가 없다. 목이
 * 없으면 **e2e 와 CI 부팅이 통째로 깨진다** — `PinataModule` 이 -716 → -760 에서 정확히
 * 이 함정을 밟았다.
 *
 * ## 🔴 항상 바로 `DONE` 이다
 *
 * 실제 GPU 는 수십 초 `PENDING` 이지만 대역은 기다리지 않는다. 시간을 흉내 내면 테스트가
 * 그 시간만큼 느려지기만 하고, **`PENDING` 경로는 유닛 테스트의 가짜 포트가 따로 검증한다**
 * (`nft-generation.worker.spec.ts`). 폴링 자체는 여전히 한 틱 뒤에 일어난다 — 워커가
 * 조회 패스를 시작 패스보다 **먼저** 돌리기 때문이다.
 *
 * ⚠️ **운영에서 이 어댑터가 선택되면 1×1 투명 PNG 가 NFT 로 박힌다.** 그래서
 * `GPU_ADAPTER` 를 명시적으로 `http` 로 두어야 실서버를 부른다.
 */
export class MockGpuAdapter implements GpuPort {
  private readonly logger = new Logger(MockGpuAdapter.name);

  startGeneration(
    mintId: bigint,
    imageDataUri: string,
    teamKey: string,
    gender: GpuGender,
  ): Promise<string> {
    // 같은 입력이 같은 job_id 를 내도록 한다 — 재시도가 같은 결과를 내는 성질을
    // 대역에서도 지킨다 (`MockPinataAdapter` 와 같은 판단). **입력 칸이 늘면 여기에도
    // 넣는다** — 빠뜨리면 성별만 다른 두 요청이 같은 job_id 를 받는다.
    const digest = createHash('sha256')
      .update(
        `${mintId.toString()}:${teamKey}:${gender}:${imageDataUri.length}`,
      )
      .digest('hex');
    const jobId = `mock-job-${digest.slice(0, 24)}`;

    this.logger.debug(
      `[mock] 생성을 시작한 척한다 — mint=${mintId.toString()} team=${teamKey} gender=${gender} → ${jobId}`,
    );
    return Promise.resolve(jobId);
  }

  getGeneration(jobId: string): Promise<GpuGenerationResult> {
    this.logger.debug(`[mock] 생성이 끝난 척한다 — ${jobId}`);
    return Promise.resolve({
      status: 'DONE',
      image: `data:image/png;base64,${MOCK_PNG_BASE64}`,
    });
  }
}
