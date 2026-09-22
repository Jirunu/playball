/**
 * @file NFT 카드 발행 컨트롤러
 * @description 사진을 접수해 생성을 시작하고, 결정 대기 중인 생성 결과를 IPFS 에 올려 관문을 통과시킨다.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { NFT_MINT_COST } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { GeneratedImageResponseDto } from './dto/generated-image.response.dto';
import { MintNftResponseDto } from './dto/mint-nft.response.dto';
import { NftMintIdParamDto, toNftMintId } from './dto/nft-mint-id.param.dto';
import {
  NFT_GENDERS,
  StartGenerationRequestDto,
} from './dto/start-generation.request.dto';
import { SubmitMintSignatureRequestDto } from './dto/submit-mint-signature.request.dto';
import { NftMintStatusResponseDto } from './dto/nft-mint-status.response.dto';
import {
  NFT_IMAGE_FIELD,
  NFT_IMAGE_MAX_BYTES,
  NFT_IMAGE_MIME_TYPES,
  NftImageInterceptor,
  type UploadedImage,
} from './nft-image-upload';
import { NftMintsService } from './nft-mints.service';

/**
 * NFT 카드 발행 컨트롤러 (S15P21A503-760 · 업로드는 S15P21A503-758).
 *
 * **`/users/{userId}` 하위에 둔다** — `claims`·`entries`·`withdrawals` 와 같은 배치다.
 * 소유권 검사는 전역 `SelfOnlyGuard` 가 하므로 이 파일에 `@UseGuards` 가 없는 것이 정상이다
 * (S15P21A503-480).
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다.** 실제 조회·차감은 `@CurrentUser()` 의 세션 값으로
 * 한다 — 이것은 **돈이 빠지는 쓰기**라 가드에 구멍이 나면 남의 마일리지가 나간다.
 */
@ApiTags('nft-mints')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/nft-mints/{mintId}/mint` 가 된다.
@Controller('users/:userId/nft-mints')
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class NftMintsController {
  constructor(private readonly nftMintsService: NftMintsService) {}

  /**
   * 사진을 접수해 생성 대기 행을 만든다 (S15P21A503-758).
   *
   * **멀티파트로 받는다.** JSON 본문에 base64 로 싣지 않는 이유는 Express 의 본문 한도가
   * 100KB 라서다 — 사진을 넣으려면 그 한도를 **전역으로** 풀어야 하고, 그러면 저장소의 모든
   * JSON 엔드포인트가 함께 커진다. 멀티파트는 이 라우트에만 한도를 걸고 초과분을 스트림
   * 도중에 끊는다.
   *
   * @param user 올리는 사용자 (세션 값)
   * @param body 파일이 아닌 칸. 지금은 성별 하나다
   * @param file 원본 사진 한 장
   * @returns 만들어진 행의 현재 상태 (`GENERATING`)
   */
  @Post()
  @UseInterceptors(NftImageInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [NFT_IMAGE_FIELD, 'gender'],
      properties: {
        [NFT_IMAGE_FIELD]: {
          type: 'string',
          format: 'binary',
          description: `원본 사진. ${NFT_IMAGE_MIME_TYPES.join(' · ')}, 최대 ${(
            NFT_IMAGE_MAX_BYTES /
            1024 /
            1024
          ).toString()}MB`,
        },
        // 🔴 **`@ApiBody` 로 스키마를 직접 쓰고 있어 DTO 의 `@ApiProperty` 가 여기에
        //    반영되지 않는다.** 칸을 늘리면 이 목록에도 적어야 Swagger 가 보여 준다.
        gender: {
          type: 'string',
          enum: [...NFT_GENDERS],
          description:
            '성별. **외부 GPU 계약이 정한 두 값뿐이다** — 서버에 저장되지 않고 이 요청 안에서만 쓰인다.',
        },
      },
    },
  })
  @ApiOperation({
    summary: '사진 업로드 (발행 시작)',
    description:
      '사진을 받아 **그 자리에서 GPU 에 넘기고** 발행 행을 `GENERATING` 으로 만든다.\n\n' +
      '⚠️ **응답이 왔다고 이미지가 만들어진 것이 아니다.** 넘기는 것만 즉시 끝나고 생성은 ' +
      '수십 초가 걸린다. EC2 인바운드가 막혀 콜백도 받지 못해(ADR-0014 §맥락 ④) 서버가 ' +
      '주기적으로 결과를 물어 온다. 화면은 `GET status` 를 폴링해 `DECIDING` 을 기다린다.\n\n' +
      '🔴 **원본 사진은 서버에 저장되지 않는다.** 이 요청 안에서 GPU 로 흘러가고 DB 에는 ' +
      '남지 않는다. 그래서 **생성이 실패하면 사진을 다시 올려야 한다** — 서버가 들고 있지 ' +
      '않아 알아서 다시 시도할 수 없다.\n\n' +
      '⚠️ **동시 처리에 상한이 있다.** GPU 는 한 장당 10~18초 순차 처리라, 이미 10건을 ' +
      '물고 있으면 429 로 거절한다. 더 보내도 빨라지지 않고 뒤쪽이 타임아웃될 뿐이다.\n\n' +
      '🔴 **되돌릴 수 있는 구간이다.** 마일리지도 빠지지 않고 IPFS 에도 올라가지 않는다 — ' +
      '그 둘은 `POST :mintId/mint` 에서 한꺼번에 일어난다.\n\n' +
      '발행은 **사용자당 1회**지만 그 기준은 핀 완료다. 생성이 실패하거나 30분 안에 ' +
      '결정하지 않아 폐기된 사용자는 **다시 올릴 수 있다.**\n\n' +
      '🔴 **응원 구단을 고른 사용자만 올릴 수 있다.** GPU 가 어느 구단 유니폼을 입힐지 ' +
      '알아야 해서다(`ai_api_contract.md` §7-2). 미선택이면 422 로 막는다 — ' +
      '화면은 프로필의 구단 선택으로 보내야 한다.\n\n' +
      '🔴 **`gender` 가 필수다**(S15P21A503-873). 구단과 달리 **프로필에서 읽어 오지 않고 ' +
      '이 요청에서 받는다** — 사용자 테이블에 성별 칸이 없다. 빠지거나 목록 밖이면 400 이고, ' +
      '구단 미선택(422)과 코드를 가른 이유는 **고치는 자리가 다르기 때문**이다. 이쪽은 ' +
      '이 폼 안에서 고칠 수 있다.',
  })
  @ApiEnvelope(NftMintStatusResponseDto, {
    status: 201,
    description: '접수됐다. `status` 는 `GENERATING` 이다',
  })
  @ApiErrorEnvelope(
    400,
    '사진이나 성별이 없거나 성별이 목록 밖이다(VALIDATION_FAILED). 또는 사진이 5MB 를 넘었거나(NFT_IMAGE_TOO_LARGE) ' +
      'PNG·JPEG 가 아니다(NFT_IMAGE_UNSUPPORTED_TYPE). 형식은 **헤더와 실제 시그니처 바이트를 모두** 본다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    409,
    '이미 발행을 마쳤거나(NFT_ALREADY_MINTED) 진행 중인 발행이 있다(NFT_MINT_IN_PROGRESS). ' +
      '**앞은 발행 버튼을 없애야 하고 뒤는 진행 화면으로 보내야 한다** — 사용자가 잃은 것이 다르다',
  )
  @ApiErrorEnvelope(
    422,
    '응원 구단을 고르지 않았다(NFT_MINT_TEAM_REQUIRED). **프로필의 구단 선택으로 보내야 한다** — ' +
      '문구만 띄우면 사용자가 어디서 고치는지 모른다',
  )
  @ApiErrorEnvelope(
    429,
    'GPU 가 이미 상한(기본 10건)만큼 물고 있다(NFT_GENERATION_BUSY). GPU 는 한 장당 10~18초 ' +
      '**순차 처리**라 더 보내도 빨라지지 않는다. **사용자 잘못이 아니므로** 잠시 뒤 그대로 ' +
      '다시 누르면 된다. `details.inFlight` · `details.maxInFlight` 가 실린다',
  )
  @ApiErrorEnvelope(
    502,
    'GPU 서버가 생성 요청을 받지 못했다(NFT_GENERATION_UNAVAILABLE). **재시도 가능하다** — ' +
      '다만 서버가 사진을 들고 있지 않으므로 사용자가 **같은 사진을 다시 올려야** 한다',
  )
  async upload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: StartGenerationRequestDto,
    @UploadedFile() file: UploadedImage | undefined,
  ): Promise<NftMintStatusResponseDto> {
    // 파일 칸이 비어 있는 요청은 인터셉터가 막지 못한다 — multer 에게는 "파일이 없는
    // 멀티파트" 가 정상이다. `@Body()` 검증은 텍스트 칸만 보므로 파일은 여기서 본다.
    // 코드는 파이프가 내는 것과 같은 `VALIDATION_FAILED` 로 맞춘다.
    //
    // ⚠️ 둘 다 빠진 요청은 **파이프가 먼저 돌아** 성별 쪽 메시지가 나간다. 코드가 같아
    // 화면이 갈릴 일은 없다.
    if (file === undefined) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '사진을 첨부해 주세요.',
        [{ field: NFT_IMAGE_FIELD, reasons: ['사진 파일이 필요합니다.'] }],
      );
    }

    return this.nftMintsService.startGeneration(
      BigInt(user.userId),
      file.buffer,
      body.gender,
    );
  }

  /**
   * 현재 발행 상태를 돌려준다.
   *
   * 🔴 **리터럴 경로를 `:mintId` 계열보다 먼저 선언한다.** 지금은 `:mintId` 계열에 `GET` 이
   * 없어 충돌이 없지만, 나중에 `@Get(':mintId')` 가 생기면 `status` 가 그쪽으로 잡힌다.
   *
   * @param user 조회하는 사용자 (세션 값)
   * @returns 현재 발행 상태. 시작한 적이 없으면 `status` 가 `null`
   */
  @Get('status')
  @ApiOperation({
    summary: '내 발행 현재 상태 조회',
    description:
      '화면 셋이 같은 값을 읽는다 — 업로드 화면의 "이미 발행했는가", 결정 화면의 ' +
      '"남은 시간", 조회 화면의 "tokenId".\n\n' +
      '**`status` 가 `null` 이면 발행을 시작한 적이 없다는 뜻**이고, 그것은 상태값이 아니다.\n\n' +
      '⚠️ **생성 결과 이미지는 이 응답에 없다.** 화면이 이 API 를 폴링하므로 수 MB 짜리 ' +
      '이미지를 실을 수 없다 — `GET :mintId/generated-image` 를 따로 부른다.',
  })
  @ApiEnvelope(NftMintStatusResponseDto, {
    description: '현재 상태. 발행 이력이 없어도 200 이다',
  })
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  async findStatus(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NftMintStatusResponseDto> {
    return this.nftMintsService.findStatus(BigInt(user.userId));
  }

  /**
   * 결정 대기 중인 생성 결과 이미지를 돌려준다.
   *
   * @param user 조회하는 사용자 (세션 값)
   * @param mintId 생성 결과를 담고 있는 발행 행
   * @returns data URI 한 개
   */
  @Get(':mintId/generated-image')
  @ApiParam({ name: 'mintId', description: '발행 행 ID', example: '7' })
  @ApiOperation({
    summary: '생성 결과 이미지 조회 (결정 대기 구간 전용)',
    description:
      '`<img src>` 에 그대로 넣을 수 있는 **data URI** 로 내려준다. ' +
      '바이너리가 아닌 이유는 전역 응답 봉투 때문이다 — 자세한 근거는 응답 스키마 설명에 있다.\n\n' +
      '⚠️ **민팅이 확정되면 이 이미지는 비워진다.** 그 뒤에는 `imageCid` 로 IPFS 게이트웨이에서 ' +
      '직접 읽는다. 비워진 행은 404 다.',
  })
  @ApiEnvelope(GeneratedImageResponseDto, {
    description: '생성 결과 data URI',
  })
  @ApiErrorEnvelope(400, '`mintId` 형식이 틀렸다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '볼 수 있는 생성 결과가 없다(NOT_FOUND). **없는 행 · 남의 행 · 이미 비워진 이미지가 전부 같은 404 다** — ' +
      '가르면 남의 발행이 어느 단계인지가 응답 코드로 새어 나간다',
  )
  async findGeneratedImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NftMintIdParamDto,
  ): Promise<GeneratedImageResponseDto> {
    return this.nftMintsService.loadGeneratedImage(
      BigInt(user.userId),
      toNftMintId(params.mintId),
    );
  }

  /**
   * 결정 대기 중인 생성 결과를 지금 폐기한다 (S15P21A503-852).
   *
   * @param user 폐기하는 사용자 (세션 값)
   * @param params 경로 파라미터
   */
  @Delete(':mintId')
  // 🔴 **204 다.** 돌려줄 리소스가 없다. `api_convention` §2 의 *"204 를 쓰지 않는다"* 는
  // `PATCH` 문단의 규칙이고 근거도 *"수정된 리소스를 그대로 돌려준다"* 라, 삭제에는 걸리지
  // 않는다. 저장소의 다른 `DELETE`(`comments.controller.ts`)도 204 이고 FE 의 공용
  // `client.ts` 가 204 를 이미 갈라낸다. 봉투는 인터셉터가 만들지만 Express 가 204 응답의
  // 본문을 버린다.
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'mintId', description: '발행 행 ID', example: '7' })
  @ApiOperation({
    summary: '생성 결과 폐기 (결정 대기 구간 전용)',
    description:
      '**만료 배치가 30분 뒤 하는 일을 사용자가 당겨서 하는 것**이다. 이미지를 비우고 ' +
      '`EXPIRED` 로 내린다 — 시간이 지나 폐기된 것과 남는 결과가 같아 새 상태값을 두지 않았다.\n\n' +
      '🔴 **폐기하면 "다시 만들기" 가 함께 열린다.** 재업로드를 막고 있는 것은 부분 유니크 ' +
      '인덱스인데 `EXPIRED` 는 그 조건 밖이라, 이 호출이 끝나는 즉시 같은 사용자가 사진을 ' +
      '다시 올릴 수 있다. 화면은 폐기와 다시 만들기에 **같은 엔드포인트**를 쓴다.\n\n' +
      '⚠️ **`DECIDING` 구간 전용이다.** 마일리지가 빠지고 IPFS 에 올라간 뒤(`MINTING` 이후)는 ' +
      '절대 건드리지 않는다 — 지우면 사용자는 비용은 냈는데 NFT 도 없고 되돌릴 근거도 ' +
      '사라진다. 만료 배치가 `DECIDING` 만 건드리는 이유와 같다.\n\n' +
      '**본문이 없는 204 다.** 돌려줄 리소스가 없어 전역 봉투가 실리지 않는다.',
  })
  @ApiErrorEnvelope(400, '`mintId` 형식이 틀렸다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '그 발행 행이 없다(NOT_FOUND). **남의 행을 지정한 경우도 같은 404 다** — 남의 발행 존재 여부를 흘리지 않는다',
  )
  @ApiErrorEnvelope(
    409,
    '결정 대기 상태가 아니다(NFT_MINT_NOT_READY). 이미 폐기됐거나 30분이 지나 만료된 경우, ' +
      '민팅으로 넘어간 경우가 모두 여기다. **화면은 현재 상태를 다시 읽어야 한다** — ' +
      '만료 배치가 한발 먼저 내렸다면 사용자가 원한 결과는 이미 이뤄져 있다',
  )
  async discard(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NftMintIdParamDto,
  ): Promise<void> {
    await this.nftMintsService.discard(
      BigInt(user.userId),
      toNftMintId(params.mintId),
    );
  }

  /**
   * 생성 결과를 IPFS 에 올리고 관문을 통과시킨다.
   *
   * @param user 발행하는 사용자 (세션 값)
   * @param mintId 결정 대기 중인 발행 행
   * @returns 서명에 쓸 `cid` 와 차감된 마일리지
   */
  @Post(':mintId/mint')
  @ApiParam({ name: 'mintId', description: '발행 행 ID', example: '7' })
  @ApiOperation({
    summary: '카드 발행 (되돌릴 수 없는 지점)',
    description:
      '🔴 **이 호출이 성공하면 되돌릴 수 없다.** 이미지가 IPFS 에 영구히 올라가고 ' +
      `마일리지 **${NFT_MINT_COST.toString()} MLG** 가 빠진다. 부르기 전에 사용자 동의를 받아야 한다.\n\n` +
      '**순서가 정해져 있다** — 업로드 → `imageCid` 기록(관문) → 차감이 한 트랜잭션이고, ' +
      '관문에 실패하면 방금 올린 파일을 되돌린다. 발행은 **사용자당 1회**이고 그것을 강제하는 ' +
      '것은 앱이 아니라 **DB 의 부분 유니크 인덱스**다.\n\n' +
      '⚠️ **여기서 체인 전송이 일어나지 않는다.** 응답의 `cid` 로 `MintCard` 에 서명해 ' +
      '별도로 제출해야 실제 발행이 나간다 — **서명에 `cid` 가 들어가는데 그 값은 업로드가 ' +
      '끝나야 존재하기 때문**이다(ADR-0015 §결정 4).',
  })
  @ApiEnvelope(MintNftResponseDto, {
    description: '관문 통과. 차감과 핀이 **이미 끝났다**',
  })
  @ApiErrorEnvelope(
    400,
    '`userId` 나 `mintId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '그 발행 행이 없다(NOT_FOUND). **남의 행을 지정한 경우도 같은 404 다** — 남의 발행 존재 여부를 흘리지 않는다',
  )
  @ApiErrorEnvelope(
    409,
    '이미 발행을 마쳤거나(NFT_ALREADY_MINTED) 결정 대기 상태가 아니다(NFT_MINT_NOT_READY). 30분이 지나 폐기된 경우도 후자다',
  )
  @ApiErrorEnvelope(
    422,
    '마일리지가 부족하다(NFT_MINT_INSUFFICIENT_MILEAGE). **이 경우 핀도 차감도 남지 않는다**',
  )
  async mint(
    @CurrentUser() user: AuthenticatedUser,
    @Param('mintId') mintId: string,
  ): Promise<MintNftResponseDto> {
    const pinned = await this.nftMintsService.mint(
      BigInt(user.userId),
      BigInt(mintId),
    );

    return {
      cid: pinned.cid,
      spentMileage: NFT_MINT_COST.toString(),
      // 서명 문서를 여기서 함께 내려준다 — 별도 `intents` 엔드포인트를 두지 않는 이유는
      // **이 호출이 이미 그 역할**이기 때문이다. `cid` 가 여기서야 확정되므로 서명 문서도
      // 이 시점보다 먼저 만들어질 수 없다.
      signingPayload: this.nftMintsService.buildSigningPayload(
        user.walletAddress,
        pinned.cid,
      ),
    };
  }

  /**
   * 사용자가 만든 `MintCard` 서명을 접수한다.
   *
   * @param user 제출하는 사용자 (세션 값)
   * @param params 경로 파라미터
   * @param body 서명 세 칸
   * @returns 갱신된 현재 상태
   */
  @Post(':mintId/signature')
  // 리소스를 만들지 않고 기존 행을 갱신하므로 **201 이 아니라 200** 이다(api_convention §2).
  // 204 도 쓰지 않는다 — 전역 봉투가 본문 없는 응답과 어긋난다.
  @HttpCode(200)
  @ApiParam({ name: 'mintId', description: '발행 행 ID', example: '7' })
  @ApiOperation({
    summary: '민팅 서명 제출 (전송의 방아쇠)',
    description:
      '`POST :mintId/mint` 가 돌려준 `cid` 로 만든 EIP-712 `MintCard` 서명을 접수한다. ' +
      '**이 호출이 성공해야 체인 전송이 시작된다** — 관문을 지난 행이라도 서명이 없으면 ' +
      '워커가 집지 않는다.\n\n' +
      '서명 대상은 `MintCard(address owner, string cid, uint256 nonce, uint64 deadline)` 이고, ' +
      '`owner`(세션 지갑)와 `cid`(행에 적힌 값)는 **서버가 채운다** — 요청 본문에 싣지 않는다.\n\n' +
      '🔴 **서명을 서버에서 한 번 검증한다.** 컨트랙트도 같은 검사를 하지만, 여기서 막아야 ' +
      '잘못된 서명이 릴레이어 가스를 태우지 않고 환불 경로를 잘못 깨우지 않는다.',
  })
  @ApiEnvelope(NftMintStatusResponseDto, {
    description: '서명이 접수됐다. 전송은 워커가 이어서 한다',
  })
  @ApiErrorEnvelope(
    400,
    '`mintId` 형식이나 본문이 틀렸다(VALIDATION_FAILED). `deadline` 에 UTC 오프셋이 없는 경우도 여기다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '그 발행 행이 없다(NOT_FOUND). **남의 행을 지정한 경우도 같은 404 다**',
  )
  @ApiErrorEnvelope(
    409,
    '관문을 지나지 않았거나 **이미 서명이 제출됐다**(NFT_MINT_NOT_READY). 서명은 덮어쓸 수 없다 — 바뀌면 이미 서명된 전송 바이트와 어긋난다',
  )
  @ApiErrorEnvelope(
    422,
    '서명 유효 시간이 지났거나 임박했다(NFT_MINT_SIGNATURE_EXPIRED). 또는 복원한 주소가 본인 지갑이 아니다(NFT_MINT_SIGNATURE_INVALID)',
  )
  async submitSignature(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NftMintIdParamDto,
    @Body() body: SubmitMintSignatureRequestDto,
  ): Promise<NftMintStatusResponseDto> {
    return this.nftMintsService.submitSignature(
      BigInt(user.userId),
      toNftMintId(params.mintId),
      body,
    );
  }
}
