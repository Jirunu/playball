/**
 * @file 발행 서명 제출 요청 DTO
 * @description 사용자가 지갑으로 만든 `MintCard` 서명 세 칸을 받는다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, Matches } from 'class-validator';

/**
 * `MintCard` 서명 제출 (S15P21A503-761).
 *
 * ## 세 칸이 전부 서명 대상의 일부다
 *
 * 사용자는 `MintCard(address owner, string cid, uint256 nonce, uint64 deadline)` 에 서명한다.
 * 그중 `owner` 는 세션의 지갑 주소이고 `cid` 는 이미 행에 적혀 있으므로 **받지 않는다** —
 * 받으면 클라이언트가 보낸 값과 서버가 아는 값이 갈리는 자리가 생긴다.
 *
 * 🔴 **서버는 이 값들을 바꿔 보낼 수 없다.** 하나라도 다르면 컨트랙트가 복원한 서명자가
 * 달라져 `InvalidSignature` 로 되돌아온다. 그 성질이 릴레이어가 남의 카드를 마음대로
 * 발행하지 못하게 막는 장치다.
 */
export class SubmitMintSignatureRequestDto {
  @ApiProperty({
    description:
      'EIP-712 논스. `packages/shared` 의 `issueNonce()` 가 발급한 **uint256 10진수 문자열**이다. ' +
      '⚠️ 트랜잭션 순번을 뜻하는 계정 논스와 다른 값이다.',
    example: '38217409128374091283740912837409128374',
  })
  @Matches(/^(0|[1-9]\d{0,77})$/, {
    message: 'nonce 는 앞자리 0 이 없는 uint256 10진수 문자열이어야 합니다.',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **UTC 오프셋이 필수다** (`Z` 또는 `±HH:MM`) — 없으면 서버가 자기 ' +
      '시간대로 해석해 마감이 흔들린다.',
    example: '2026-09-18T08:30:00.000Z',
  })
  @IsISO8601(
    { strict: true, strictSeparator: true },
    { message: 'deadline 은 UTC 오프셋을 포함한 ISO 8601 이어야 합니다.' },
  )
  @Matches(/(Z|[+-]\d{2}:\d{2})$/, {
    message: 'deadline 에는 UTC 오프셋(Z 또는 ±HH:MM)이 있어야 합니다.',
  })
  deadline!: string;

  @ApiProperty({
    description: 'EIP-712 `MintCard` 서명 65바이트. `0x` + 130자 hex.',
    example: '0x' + 'ab'.repeat(65),
  })
  @Matches(/^0x[0-9a-fA-F]{130}$/, {
    message: 'signature 는 0x + 130자 hex 여야 합니다.',
  })
  signature!: string;
}
