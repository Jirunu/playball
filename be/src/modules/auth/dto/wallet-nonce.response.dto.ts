/**
 * @file wallet-nonce.response.dto.ts
 * @description 지갑 소유권 증명용 논스 발급 응답 DTO.
 * HMAC 서명된 논스, 서명 대상 안내 메시지 및 만료 시각을 반환한다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 지갑 논스 발급 응답 DTO.
 */
export class WalletNonceResponseDto {
  @ApiProperty({
    description:
      '`<random>.<exp>.<mac>` 형태의 챌린지 논스. 가입 요청에 그대로 실어 보낸다 — ' +
      '서버가 저장하지 않으므로 이 값 자체가 발급 근거다.',
    example:
      'Zm9vYmFyYmF6cXV1eA.1767225600.qmY3xk1Hs0Q9c7VJr2bN4tLpWgKdXe8ZaSfMuOiTyRc',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '지갑에 서명을 요청할 문구. **서버가 완성해 내려준다 — 프론트가 조립하지 않는다.** ' +
      'MetaMask 창에 이 문자열이 그대로 뜬다. 마지막 줄의 만료는 사람이 읽는 **KST 표기**라 ' +
      '아래 `expiresAt`(ISO)과 같은 시각을 다른 형식으로 적은 것이다.',
    example:
      '예측 서비스 지갑 소유권 확인\n' +
      '주소: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266\n' +
      '논스: Zm9vYmFyYmF6cXV1eA.1767225600.qmY3xk1Hs0Q9c7VJr2bN4tLpWgKdXe8ZaSfMuOiTyRc\n' +
      '만료: 2026-01-01 09:00 (KST)',
  })
  message!: string;

  @ApiProperty({
    description:
      '만료 시각 (ISO 8601). 논스 안의 `exp` 와 같은 시각이다 — 화면 안내용이고, ' +
      '검증은 논스 안의 값으로 한다.',
    example: '2026-01-01T00:00:00.000Z',
  })
  expiresAt!: string;
}
