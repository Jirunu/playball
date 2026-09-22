import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { IS_PUBLIC_KEY } from '../../common/auth/public.decorator';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { NftImagesController } from './nft-images.controller';

/**
 * 카드 이미지 열람 리다이렉트 (S15P21A503-854).
 *
 * ## 여기서 지키는 것
 *
 * 1. **`@Public()` 이 붙어 있다** — 빠지면 모든 카드 이미지가 401 이다
 * 2. **CID 검증** — 이 값이 `Location` 헤더에 들어가므로 검사가 곧 보안 장치다
 * 3. **캐시 헤더** — 없으면 302 가 캐시되지 않아 이미지를 그릴 때마다 서버를 두드린다
 *
 * e2e 는 실 DB 를 요구해 CI 에서 돌지 않으므로, **CI 가 실제로 지켜 주는 것은 이 파일이다.**
 */
describe('NftImagesController', () => {
  const GATEWAY = 'https://gateway.test';
  const CID = 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4';

  function build() {
    const config = {
      get: (key: keyof Env) => {
        if (key !== 'IPFS_GATEWAY_BASE_URL') {
          throw new Error(`스텁이 모르는 키를 읽었다: ${key}`);
        }
        return GATEWAY;
      },
    } as unknown as ConfigService<Env, true>;

    const setHeader = jest.fn();
    const redirect = jest.fn();
    const res = { setHeader, redirect } as unknown as Response;

    return {
      controller: new NftImagesController(config),
      res,
      setHeader,
      redirect,
    };
  }

  it('게이트웨이 열람 주소로 302 를 낸다', () => {
    const { controller, res, redirect } = build();

    controller.redirectToGateway(CID, res);

    expect(redirect).toHaveBeenCalledWith(302, `${GATEWAY}/ipfs/${CID}`);
  });

  /**
   * 🔴 없으면 302 가 캐시되지 않는다 — 이미지를 그릴 때마다 우리 서버를 한 번씩 더 탄다.
   * 값이 길어지면 게이트웨이 교체가 늦게 반영되므로 **숫자 자체가 계약**이다.
   */
  it('5분짜리 캐시 헤더를 붙인다', () => {
    const { controller, res, setHeader } = build();

    controller.redirectToGateway(CID, res);

    expect(setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'public, max-age=300',
    );
  });

  /**
   * 🔴 **이 검사가 보안 장치다.** CID 가 `Location` 헤더에 들어가므로, 통과시키면
   * 헤더 인젝션(CR·LF)과 경로 조작(`../`)이 열린다.
   */
  describe('CID 모양이 아니면 거절한다 — 리다이렉트하지 않는다', () => {
    it.each([
      ['짧다', 'bafkrei'],
      ['빈 값', ''],
      ['경로 조작', '../'.repeat(20)],
      ['슬래시가 섞였다', `${CID.slice(0, 40)}/evil`],
      ['개행이 섞였다 — 헤더 인젝션', `${CID}\r\nX-Injected: 1`],
      ['콜론이 섞였다', `https://evil.com/${CID}`],
      ['100자를 넘는다', 'a'.repeat(101)],
    ])('%s', (_label, badCid) => {
      const { controller, res, redirect } = build();

      let thrown: unknown;
      try {
        controller.redirectToGateway(badCid, res);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(AppException);
      expect((thrown as AppException).code).toBe(ERROR_CODES.VALIDATION_FAILED);
      // 던지고 끝나는 것이 아니라 **아무 데로도 보내지 않았는지**를 본다.
      expect(redirect).not.toHaveBeenCalled();
    });
  });

  /**
   * 🔴 `<img src>` 는 `Authorization` 헤더를 보낼 수 없다. 이 데코레이터가 빠지면
   * 전역 `JwtAuthGuard` 가 401 을 내고 **카드 이미지가 한 장도 안 뜬다.**
   */
  it('@Public() 이 붙어 있다', () => {
    const handler = Object.getOwnPropertyDescriptor(
      NftImagesController.prototype,
      'redirectToGateway',
    )?.value as object;

    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
  });
});
