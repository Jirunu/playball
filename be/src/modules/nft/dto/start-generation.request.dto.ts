/**
 * @file 카드 생성 시작 요청 DTO
 * @description 사진과 함께 올라오는 텍스트 칸을 받는다. 지금은 성별 하나다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import type { GpuGender } from '../../../clients/gpu/gpu.port';

/**
 * GPU 에 보낼 수 있는 성별 값 (S15P21A503-873, 계약 §7-2).
 *
 * **우리가 정한 값이 아니다.** GPU 쪽 생성 파이프라인이 받는 두 값이고, 다른 문자열은
 * 그쪽에서 400 으로 되돌아온다. 그래서 여기 적힌 것이 *"우리 도메인의 성별 분류"* 가
 * 아니라 **외부 계약의 허용 목록**이다 — `nft-team-key.ts` 의 구단 코드와 같은 성격이다.
 *
 * `@app/shared` 에 두지 않았다. 저쪽은 BE·FE·컨트랙트가 **함께 소유하는** 값들이 가는
 * 자리인데(`KBO_TEAMS` · `NFT_MINT_STATUSES`), 이 둘은 외부 서버가 소유한다.
 */
export const NFT_GENDERS = ['male', 'female'] as const;

/**
 * 사진 업로드 요청의 텍스트 칸 (S15P21A503-873).
 *
 * ## 멀티파트인데 `@Body()` 가 도는 이유
 *
 * 이 라우트는 `multipart/form-data` 이고 파일은 `@UploadedFile()` 로 간다. 파일이 아닌
 * 칸은 multer 가 `req.body` 에 넣어 주는데, **인터셉터가 파이프보다 먼저 돌기 때문에**
 * 전역 `ValidationPipe` 가 그 값을 그대로 본다. JSON 라우트와 같은 방식으로 검증된다.
 *
 * ## 🔴 왜 프로필이 아니라 요청에서 받나
 *
 * `team_key` 는 `users.supportedTeam` 을 읽어서 보내지만(`-816`), **성별은 저장하는 칸이
 * 없다.** 짝 티켓 `-875` 가 업로드 화면에서 고르게 하고 이 요청에 실어 보내기로 정했다.
 * 개인정보를 한 칸 더 보관하지 않고 **그 요청 안에서만 쓰고 버리는** 모양이다 — 원본
 * 사진을 저장하지 않는 것과 같은 판단이다.
 *
 * ## 거절은 400 이다
 *
 * 누락·범위 밖 둘 다 전역 파이프의 `VALIDATION_FAILED`(400)로 나간다. 구단 미선택이
 * 422 `NFT_MINT_TEAM_REQUIRED` 인 것과 **다른 이유가 있다** — 저쪽은 *"프로필에 가서
 * 고쳐야 하는"* 상태 문제라 화면이 사용자를 다른 곳으로 보내야 하고, 이쪽은 **이 폼 안에서
 * 고칠 수 있는** 입력 문제다. 그래서 새 에러 코드를 만들지 않는다.
 */
export class StartGenerationRequestDto {
  @ApiProperty({
    description:
      'GPU 가 어떤 카드를 만들지 가르는 값. `male` · `female` 둘뿐이고 **외부 GPU 계약이 정한 목록**이다.\n\n' +
      '⚠️ 누락하거나 다른 문자열을 보내면 400 `VALIDATION_FAILED` 다. 서버에 저장되지 않고 이 요청 안에서만 쓰인다.',
    enum: NFT_GENDERS,
    example: 'male',
  })
  @IsIn(NFT_GENDERS, {
    message: `gender 는 ${NFT_GENDERS.join(' 또는 ')} 여야 합니다.`,
  })
  gender!: GpuGender;
}
