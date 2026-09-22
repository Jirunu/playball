/**
 * @file 카드 발행 응답 DTO
 * @description 관문을 통과한 뒤 사용자가 서명할 CID 를 돌려준다.
 */

import { ApiProperty } from '@nestjs/swagger';
import type { MintCardSigningPayload } from '../mint-card-signature';

/**
 * 발행(관문 통과) 응답 (S15P21A503-760).
 *
 * ## 🔴 이 응답을 받았다는 것은 **마일리지가 이미 빠졌다**는 뜻이다
 *
 * 관문을 통과한 시점에 차감과 핀이 끝나 있다. 화면은 이 응답을 받으면 **되돌릴 수 없는
 * 구간에 들어왔다**고 보고, 바로 서명 단계로 넘어가야 한다.
 *
 * ## 왜 `cid` 를 돌려주나
 *
 * 사용자가 서명할 `MintCard(address owner, string cid, uint256 nonce, uint64 deadline)` 에
 * **`cid` 가 들어간다**(ADR-0015 §결정 4). 그런데 CID 는 IPFS 업로드가 끝나야 존재하므로,
 * 사용자는 **이 응답을 받은 뒤에야** 서명할 수 있다. 발행이 두 단계인 이유가 이것이다.
 *
 * ⚠️ **`ipfs://` 접두사가 없다.** 온체인에 들어가는 형태로 조립하는 것은 서명·전송 쪽이고,
 * 열람 URL 로 바꾸는 것은 FE 다(`pinata_integration.md` §6).
 */
export class MintNftResponseDto {
  @ApiProperty({
    description:
      '컨트랙트에 저장될 이미지 CID. **이 값으로 `MintCard` 에 서명한다.** `ipfs://` 접두사는 없다.',
    example: 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4',
  })
  cid!: string;

  @ApiProperty({
    description:
      '차감된 마일리지. 차감 **시점의 금액**이라 비용 상수가 나중에 바뀌어도 이 값은 그대로다.',
    example: '1000',
  })
  spentMileage!: string;

  @ApiProperty({
    description:
      '지갑에 그대로 넘기는 EIP-712 서명 문서 (S15P21A503-761). ' +
      '`provider.request({ method: "eth_signTypedData_v4", params: [address, JSON.stringify(signingPayload)] })`.\n\n' +
      '🔴 **`nonce` 와 `deadline` 은 서버가 발급한다.** 서명한 뒤 `POST :mintId/signature` 에 ' +
      '그 둘을 **그대로 되돌려줘야** 한다 — 값이 바뀌면 복원한 서명자가 달라져 거절된다. ' +
      '유효 기간은 10분이다.\n\n' +
      '⚠️ `domain.verifyingContract` 는 `CHAIN_ADAPTER=mock` 환경에서 자리표시자 주소다. ' +
      '실제 체인에 붙는 환경에서는 env 검증이 진짜 주소를 강제한다.',
    type: 'object',
    additionalProperties: true,
    example: {
      primaryType: 'MintCard',
      domain: {
        name: 'PlayerCard',
        version: '1',
        chainId: 31337,
        verifyingContract: '0x0000000000000000000000000000000000000761',
      },
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }],
        MintCard: [{ name: 'owner', type: 'address' }],
      },
      message: {
        owner: '0xabc…',
        cid: 'bafkrei…',
        nonce: '38217409128374091283740912837409128374',
        deadline: 1789012345,
      },
    },
  })
  signingPayload!: MintCardSigningPayload;
}
