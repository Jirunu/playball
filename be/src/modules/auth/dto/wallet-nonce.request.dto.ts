import { ApiProperty } from '@nestjs/swagger';
import { IsEthereumAddress } from 'class-validator';

/**
 * 논스를 발급받을 지갑 주소.
 *
 * 검증과 Swagger 스키마를 이 클래스 하나가 만든다 (ADR-0004).
 * 전역 `ValidationPipe` 가 처리하므로 컨트롤러에서 다시 검사하지 않는다.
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
