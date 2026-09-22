/**
 * @file MockPinataAdapter
 * @description 외부 호출 없이 도는 Pinata 대역. 토큰이 없는 로컬·CI 환경을 위한 것이다.
 */

import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { PinataPort, PinnedFile } from '../pinata.port';

/**
 * 외부 호출을 하지 않는 `PinataPort` 대역 (S15P21A503-760).
 *
 * ## 왜 이제서야 생겼나
 *
 * [-716](https://ssafy.atlassian.net/browse/S15P21A503-716) 은 목을 **일부러 만들지 않았다** —
 * *"이 포트를 부르는 쪽이 없어 목이 해결할 문제가 아직 없다"* 는 판단이었고, 그 결과 문서에
 * *"파이프라인 티켓이 `PinataModule` 을 import 하는 순간 토큰 없는 환경의 부팅이 깨진다 —
 * 그 티켓에서 목이 필요한지 판단해야 한다"* 고 남겨 뒀다.
 *
 * **이 티켓이 그 순간이다.** `NftModule` 이 `PinataModule` 을 쓰는데 `be/.env.test` 에
 * `PINATA_JWT` 가 없어, 목이 없으면 **e2e 와 CI 부팅이 통째로 깨진다.**
 *
 * ## 🔴 진짜로 올리지 않는다
 *
 * 돌려주는 `cid` 는 **내용 해시로 만든 가짜**다. 형식만 CID 처럼 생겼을 뿐 IPFS 에 아무것도
 * 없다 — 게이트웨이로 열면 안 나온다. 같은 바이트가 같은 값을 내도록 한 것은 **재시도가
 * 같은 결과를 내는 성질**(문서 §3)을 대역에서도 지키기 위해서다.
 *
 * ⚠️ **운영에서 이 어댑터가 선택되면 조용히 망가진다** — 발행이 "성공" 하고 체인에는 열리지
 * 않는 CID 가 박힌다. 그래서 스위치 기본값이 아니라 **`PINATA_ADAPTER` 를 명시적으로
 * `mock` 으로 두어야만** 선택된다.
 */
export class MockPinataAdapter implements PinataPort {
  private readonly logger = new Logger(MockPinataAdapter.name);

  /** 지운 파일 id. `remove` 가 멱등한지 테스트가 확인할 수 있게 남긴다. */
  private readonly removed = new Set<string>();

  upload(image: Uint8Array, fileName: string): Promise<PinnedFile> {
    // 내용 해시를 CID 처럼 보이게 감싼다. 실제 IPFS CID 계산이 아니다 —
    // 그것을 흉내 내면 "진짜 같은데 다른 값" 이 되어 더 헷갈린다.
    const digest = createHash('sha256').update(image).digest('hex');
    const pinned: PinnedFile = {
      cid: `mock-bafy-${digest.slice(0, 46)}`,
      id: `mock-${digest.slice(0, 32)}`,
    };

    this.logger.debug(
      `[mock] 업로드한 척한다 — ${fileName} ${image.byteLength} bytes → ${pinned.cid}`,
    );
    return Promise.resolve(pinned);
  }

  remove(fileId: string): Promise<void> {
    // 이미 지운 것에도 조용히 성공한다 — 실제 어댑터가 404 를 성공으로 보는 것과 같다.
    this.removed.add(fileId);
    this.logger.debug(`[mock] 지운 척한다 — ${fileId}`);
    return Promise.resolve();
  }
}
