/**
 * @file NFT 발행 현재 상태 응답 DTO
 * @description 사용자의 진행 중인 발행 하나를 요약한다. 세 화면이 같은 값을 읽는다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { NFT_MINT_STATUSES, type NftMintStatus } from '@app/shared';

/**
 * 발행 현재 상태 (S15P21A503-764).
 *
 * ## 🔴 `Bytes` 컬럼이 여기 없는 것이 계약이다
 *
 * `sourceImage`(얼굴 원본)·`generatedImage`(생성 결과)는 수 MB 이고, 화면이 이 응답을
 * **폴링**한다. 실리면 그대로 대역폭이 된다. 생성 결과를 볼 필요가 있으면
 * `GET :mintId/generated-image` 를 따로 부른다.
 *
 * ## "현재" 를 고르는 규칙
 *
 * 1인 1민팅이지만 실패·만료 행이 쌓일 수 있어 우선순위가 필요하다.
 *
 * ```text
 * ① imageCid 가 있는 행   부분 유니크 인덱스가 최대 1개를 보장한다
 * ② GENERATING · DECIDING 중 가장 최근
 * ③ 그 밖의 가장 최근 (FAILED · EXPIRED 이력)
 * ④ 없으면 status = null
 * ```
 *
 * ① 이 ② 보다 먼저인 것이 핵심이다 — 되돌릴 수 없는 구간에 들어간 발행이 있으면 그것이
 * 언제나 "현재" 다.
 */
export class NftMintStatusResponseDto {
  @ApiProperty({
    description: '발행 행 ID. 발행을 시작한 적이 없으면 `null`.',
    example: '7',
    nullable: true,
    type: String,
  })
  mintId!: string | null;

  @ApiProperty({
    description:
      '현재 발행 상태. **`null` 은 "발행을 시작한 적이 없다"** 이고 상태값이 아니다.\n\n' +
      '- `GENERATING` — AI 가 이미지를 만드는 중\n' +
      '- `DECIDING` — 결과가 나왔고 사용자가 민팅 여부를 고르는 중. `decideExpiresAt` 이 함께 온다\n' +
      '- `MINTING` — 🔴 되돌릴 수 없다. 마일리지가 빠졌고 이미지가 IPFS 에 올라갔다\n' +
      '- `MINTED` — 체인에 토큰이 생겼다. `tokenId` 가 채워져 있다\n' +
      '- `FAILED` — 발행이 실패했다. 마일리지는 돌려받았다\n' +
      '- `EXPIRED` — 결정 시간을 넘겨 생성 결과가 폐기됐다',
    enum: NFT_MINT_STATUSES,
    nullable: true,
    example: 'DECIDING',
  })
  status!: NftMintStatus | null;

  @ApiProperty({
    description:
      'IPFS 에 핀된 이미지 CID. **`ipfs://` 접두사가 없다.** ' +
      '채워져 있으면 그 사용자의 발행은 이미 잠겨 있다.\n\n' +
      '이미지를 보여 줄 때는 이 CID 로 `GET /api/v1/nft-images/{cid}` 를 부른다 ' +
      '(S15P21A503-854). **이 응답에 열람 URL 을 싣지 않는 것은 의도다** — ' +
      '화면이 이 응답을 5초마다 폴링하므로 표시용 값을 얹지 않는다.',
    example: 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4',
    nullable: true,
    type: String,
  })
  imageCid!: string | null;

  @ApiProperty({
    description:
      '발행된 토큰 번호. **1 부터 순차이고 0 을 쓰지 않는다.** 체인이 정하는 값이라 ' +
      '채굴돼 인덱서가 반영할 때까지 `null` 이다 — `MINTING` 인데 `null` 인 구간이 정상이다.',
    example: '1',
    nullable: true,
    type: String,
  })
  tokenId!: string | null;

  @ApiProperty({
    description: '체인 전송 트랜잭션 해시. 전송 전에는 `null`.',
    example:
      '0x9f2c1a8e4b7d3f5029c6a1b8e4d7f3a5029c6b1a8e4d7f3a5029c6b1a8e4d7f3a',
    nullable: true,
    type: String,
  })
  txHash!: string | null;

  @ApiProperty({
    description:
      '결정 시간이 끝나는 시각. **`DECIDING` 일 때만 값이 있다.**\n\n' +
      '남은 초가 아니라 **만료 시각**을 준다 — 응답 지연과 시계 차이로 남은 초가 어긋나면 ' +
      '화면의 카운트다운이 튄다. 만료 배치가 보는 기준과 같은 식이라 화면과 서버가 어긋나지 않는다.',
    example: '2026-09-18T08:05:00.000Z',
    nullable: true,
    type: String,
  })
  decideExpiresAt!: string | null;

  @ApiProperty({
    description: '발행을 시작한 시각.',
    example: '2026-09-18T07:35:00.000Z',
    nullable: true,
    type: String,
  })
  createdAt!: string | null;
}
