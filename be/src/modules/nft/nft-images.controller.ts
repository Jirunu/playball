/**
 * @file nft-images.controller.ts
 * @description 카드 이미지 CID 를 IPFS 게이트웨이 열람 주소로 넘겨주는 리다이렉트 컨트롤러.
 */

import { Controller, Get, HttpStatus, Param, Query, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { ipfsImageUrl } from '../../common/ipfs/ipfs-image-url';

/**
 * 받아들일 CID 모양.
 *
 * ## 🔴 이 검사가 보안 장치다 — 느슨하게 만들지 않는다
 *
 * 이 값이 **`Location` 헤더에 들어간다.** 검사 없이 통과시키면 두 가지가 열린다.
 *
 * - **헤더 인젝션** — CR·LF 가 섞이면 응답 헤더를 쪼갤 수 있다
 * - **경로 조작** — `../` 로 게이트웨이의 다른 경로를 가리킬 수 있다
 *
 * 그래서 *"위험한 문자를 막는다"* 가 아니라 **"영숫자만 허용한다"** 로 짠다. 막을 목록을
 * 세는 방식은 빠뜨린 하나가 곧 구멍이다.
 *
 * 길이 하한 40 은 CIDv0(`Qm…` 46자)·CIDv1 base32(59자)보다 낮게 잡은 값이고, 상한 100 은
 * `schema.prisma` 의 `imageCid VarChar(100)` 과 같다 — DB 가 담을 수 없는 값을 받을 이유가 없다.
 */
const CID_PATTERN = /^[A-Za-z0-9]{40,100}$/;

/**
 * 축소본으로 내줄 **허용 가로 픽셀** (S15P21A503-912).
 *
 * ## 🔴 목록으로 막는 것이 여기의 보안 경계다
 *
 * 이 라우트는 `@Public()` 이다. 임의 폭을 통과시키면 누구나 `?w=1,2,3…` 으로 **우리 Pinata
 * 이미지 변환 할당량을 태우고** 게이트웨이 CDN 캐시를 서로 다른 수천 개 항목으로 오염시킬 수
 * 있다. 위의 `CID_PATTERN` 이 *"위험한 값을 막는다"* 가 아니라 *"허용하는 것만 통과시킨다"*
 * 로 짜여 있는 것과 같은 방식이다.
 *
 * ## 값이 어디서 왔나 — 실제 렌더 크기 × 2 (레티나)
 *
 * | 소비처 | CSS | 2x | 고른 값 |
 * |---|---|---|---|
 * | 헤더 아바타 | 32 | 64 | 96 |
 * | 랭킹 목록 카드 | 48 | 96 | 96 |
 * | 시상대 2·3위 | 96 | 192 | 192 |
 * | 시상대 1위 | 128 | 256 | 288 |
 * | 랭킹 상세 카드 | 144 | 288 | 288 |
 * | 내 카드 페이지 | 원본 | — | (안 붙인다) |
 *
 * ⚠️ 값을 늘리고 싶어지면 **이 표를 다시 채우고 나서** 늘린다. 화면에 없는 크기를 미리 열어
 * 두면 그만큼 캐시가 쪼개지고 변환 할당량이 샌다.
 */
const ALLOWED_WIDTHS = [96, 192, 288];

/**
 * 리다이렉트를 브라우저가 기억하는 시간(초).
 *
 * ## 왜 5분인가 — 두 요구가 반대 방향이다
 *
 * 길게 잡으면 요청이 줄지만 **게이트웨이를 갈아끼워도 이미 본 사용자는 옛 주소로 계속 간다.**
 * 이 엔드포인트가 존재하는 이유가 *"장애 났을 때 갈아끼우기"* 라 그 지연이 곧 기능 상실이다.
 * 짧게 잡으면 반대로 이미지를 그릴 때마다 우리 서버를 두드린다.
 *
 * 5분은 교체가 **한 번의 새로고침 안쪽**에 반영되게 하면서, 한 세션 동안 같은 카드를 여러 번
 * 그려도 리다이렉트를 한 번만 타게 하는 값이다.
 *
 * 🔴 **`301` 을 쓰면 안 된다.** 영구 리다이렉트는 브라우저가 무기한 기억해서 게이트웨이를
 * 영영 못 바꾸게 된다. `302` + 짧은 `max-age` 가 이 자리의 정답이다.
 */
const REDIRECT_CACHE_SECONDS = 300;

/**
 * 카드 이미지 열람 리다이렉트 (S15P21A503-854).
 *
 * ## 무엇을 하나
 *
 * ```text
 * <img src=".../api/v1/nft-images/bafkrei…?w=96">
 *        │
 *        ▼
 *   302 Location: https://<전용>.mypinata.cloud/ipfs/bafkrei…?img-width=96&img-format=webp
 *        │
 *        ▼
 *   브라우저가 게이트웨이에서 이미지를 받는다
 * ```
 *
 * `?w` 는 선택이다 — 없으면 원본을 준다. 붙는 이유는 **목록 카드가 48px 인데 원본이 949KB**
 * 라서다 (S15P21A503-912). 축소본은 1.8KB 다.
 *
 * ## ⚠️ 프록시가 아니다
 *
 * **이미지 바이트가 우리 서버를 지나지 않는다.** 리다이렉트 헤더만 낸다. 프록시였다면 5MB
 * 짜리 이미지(`NFT_IMAGE_MAX_BYTES`)를 우리가 받아서 다시 보내야 하고, 그 트래픽이 백엔드
 * 전체를 넘어뜨릴 수 있다. 여기서는 그 위험이 없다.
 *
 * ## 왜 조회 응답에 URL 을 싣지 않고 이 엔드포인트를 두나
 *
 * 카드 상태 조회는 **5초마다 폴링**되고(`STATUS_SELECT` 주석) 프로필 조회는 개인정보를
 * 싣는다. 표시용 URL 을 그 응답들에 얹으면 관심사가 섞인다. 화면은 CID 만 받아 **우리 서버의
 * 경로**를 만들면 되므로 게이트웨이 주소를 알 필요가 없고, 설정을 따로 받아 오는 왕복도 없다.
 *
 * ## 🔴 `@Public()` 이어야만 한다 — 선택이 아니다
 *
 * `<img src>` 는 **`Authorization` 헤더를 보낼 수 없다.** 우리 인증은 Bearer 토큰이므로
 * 이 라우트가 잠겨 있으면 **모든 카드 이미지가 401 이 되어 한 장도 뜨지 않는다.**
 *
 * 공개해도 잃는 것이 없다 — CID 는 `PlayerCard.tokenURI()` 가 이미 온체인에 공개하고
 * 이미지도 IPFS 공개망(`network=public`)에 있다. 이 엔드포인트가 알려 주는 것은 **누구나
 * 컨트랙트에서 알아낼 수 있는 것**뿐이다.
 */
@ApiTags('nft')
@Controller('nft-images')
export class NftImagesController {
  private readonly gatewayBaseUrl: string;

  constructor(config: ConfigService<Env, true>) {
    // 부팅 시 한 번 읽는다. 바꾸려면 백엔드를 재시작하는 것이 이 값의 운용 방식이다.
    this.gatewayBaseUrl = config.get('IPFS_GATEWAY_BASE_URL', { infer: true });
  }

  /**
   * CID 를 게이트웨이 열람 주소로 넘긴다.
   *
   * ## 🔴 왜 `@Res()` 인가 — 전역 응답 봉투를 피할 다른 방법이 없다
   *
   * `ResponseInterceptor` 는 전역이고 예외가 없어 핸들러 반환값을 `{ success, data }` 로
   * 감싼다. Nest 의 `@Redirect()` 는 **인터셉터를 지난 값**에서 `url` 을 찾으므로, 봉투
   * 안으로 들어간 `url` 을 보지 못하고 리다이렉트가 조용히 실패한다.
   *
   * `generated-image.response.dto.ts` 가 같은 제약을 만나 data URI 를 택하면서
   * *"`@Res()` 는 응답 계약에 구멍을 내는 변경"* 이라고 적어 뒀다. 여기서 그것을 쓰는 이유는
   * **리다이렉트가 애초에 JSON 응답이 아니기 때문**이다 — 봉투로 감쌀 대상이 없다. 저쪽은
   * 봉투 안에 담을 수 있는 표현(data URI)이 있었지만 302 에는 그런 선택지가 없다.
   *
   * ⚠️ 이 판단은 **이 라우트 하나에 한정**한다. JSON 을 돌려주는 자리에 `@Res()` 를 퍼뜨리면
   * 그때는 정말로 응답 계약이 무너진다.
   *
   * @param cid 카드 이미지의 CID. `ipfs://` 접두사 없이 받는다
   * @param res 리다이렉트를 직접 쓰기 위한 raw 응답
   * @throws {AppException} VALIDATION_FAILED CID 모양이 아닐 때
   */
  @Public()
  @Get(':cid')
  @ApiOperation({
    summary: '카드 이미지 열람 리다이렉트',
    description:
      '`<img src>` 에 이 경로를 그대로 넣는다. 서버가 IPFS 게이트웨이 주소로 **302** 를 낸다.\n\n' +
      '⚠️ **이미지 바이트가 서버를 지나지 않는다** — 주소만 알려 준다. 프록시가 아니다.\n\n' +
      '인증이 필요 없다 — `<img>` 태그는 `Authorization` 헤더를 보낼 수 없기 때문이다.\n\n' +
      '응답은 **전역 봉투(`{ success, data }`)를 쓰지 않는다.** 리다이렉트라 감쌀 본문이 없다.',
  })
  @ApiParam({
    name: 'cid',
    description: '카드 이미지 CID (영숫자 40~100자)',
    example: 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4',
  })
  @ApiQuery({
    name: 'w',
    required: false,
    enum: ALLOWED_WIDTHS,
    description:
      '축소본 가로 픽셀. **그리는 자리의 크기 × 2(레티나)** 에 맞춰 고른다.' +
      ' 생략하면 원본을 준다. ⚠️ **목록에 없는 값은 400 이 아니라 원본으로 떨어진다** — ' +
      '이 주소는 `<img src>` 라 400 이면 사진이 아예 안 뜬다.',
  })
  @ApiResponse({ status: 302, description: '게이트웨이 열람 주소로 넘긴다' })
  @ApiResponse({
    status: 400,
    description: 'CID 모양이 아니다(VALIDATION_FAILED)',
  })
  redirectToGateway(
    @Param('cid') cid: string,
    @Query('w') w: string | undefined,
    @Res() res: Response,
  ): void {
    if (!CID_PATTERN.test(cid)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '이미지 주소가 올바르지 않습니다.',
      );
    }

    /*
      🔴 **모르는 폭은 400 이 아니라 원본으로 떨어뜨린다** (S15P21A503-912).

      이 URL 은 `<img src>` 에 그대로 들어간다. 400 을 내면 **사진이 아예 안 뜬다.** 폭은
      화질·대역폭 최적화이지 정확성 요구가 아니므로, 틀렸을 때 **느려질지언정 보이는 쪽**이
      옳다. CID 와 다루는 방식이 다른 이유가 이것이다 — CID 가 틀리면 보여 줄 것이 없지만,
      폭이 틀리면 보여 줄 것이 있다.

      `Number()` 는 `''` 를 0 으로, `'abc'` 를 NaN 으로 만든다. 둘 다 목록에 없어 함께 걸린다.
    */
    const requested = Number(w);
    const width = ALLOWED_WIDTHS.includes(requested) ? requested : undefined;

    res.setHeader('Cache-Control', `public, max-age=${REDIRECT_CACHE_SECONDS}`);
    res.redirect(
      HttpStatus.FOUND,
      ipfsImageUrl(this.gatewayBaseUrl, cid, width),
    );
  }
}
