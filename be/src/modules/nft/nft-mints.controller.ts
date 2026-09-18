/**
 * @file NFT 카드 발행 컨트롤러
 * @description 결정 대기 중인 생성 결과를 IPFS 에 올리고 관문을 통과시킨다.
 */

import { Controller, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { NFT_MINT_COST } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { MintNftResponseDto } from './dto/mint-nft.response.dto';
import { NftMintsService } from './nft-mints.service';

/**
 * NFT 카드 발행 컨트롤러 (S15P21A503-760).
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

    return { cid: pinned.cid, spentMileage: NFT_MINT_COST.toString() };
  }
}
