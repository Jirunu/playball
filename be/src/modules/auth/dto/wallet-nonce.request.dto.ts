/**
 * @file wallet-nonce.request.dto.ts
 * @description 지갑 소유권 증명용 논스 발급 요청 DTO.
 * 대상 지갑 주소의 유효성을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsEthereumAddress } from 'class-validator';

/**
 * 지갑 논스 발급 요청 DTO.
 */
export class WalletNonceRequestDto {
  @ApiProperty({
    description:
      '논스를 발급받을 지갑 주소. 대소문자가 섞여 있어도 되고 서버가 소문자로 맞춘다 — ' +
      'EIP-55 대소문자는 체크섬일 뿐 주소의 정체성이 아니다.',
    example: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  })
  // @IsEthereumAddress 는 `0x` + 40자 hex 인지 본다. 체크섬까지 맞는지는 보지 않는데,
  // 어차피 소문자로 정규화하므로 검사할 대상이 아니다.
  @IsEthereumAddress()
  walletAddress!: string;
}
