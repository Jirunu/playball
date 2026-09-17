/**
 * @file create-comment.request.dto.ts
 * @description 댓글 작성 요청 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * 본문 최대 길이. `EventComment.body` 의 `@db.VarChar(200)` 과 같아야 한다.
 *
 * 야구 응원 댓글 성격에 맞춘 값이다. ⚠️ **늘리는 것은 쉽고 줄이는 것은 어렵다** — 200자를
 * 넘는 행이 하나라도 생기면 컬럼을 줄일 때 마이그레이션이 실패한다.
 */
export const MAX_BODY_LENGTH = 200;

/**
 * 댓글 작성 요청 (S15P21A503-723).
 *
 * 🔴 **앞뒤 공백을 잘라내고 검증한다.** 자르지 않으면 공백만 있는 본문이 `MinLength(1)` 을
 * 통과해 **빈 말풍선**이 목록에 남는다. 지우는 것 말고는 되돌릴 방법이 없다(수정 기능이 없다).
 *
 * 잘라낸 값이 그대로 저장되므로 화면이 받는 것도 잘린 값이다 — 줄바꿈은 보존된다.
 */
export class CreateCommentRequestDto {
  @ApiProperty({
    description:
      '댓글 본문. 앞뒤 공백은 잘라낸다. 빈 문자열과 공백만 있는 값은 400 이다.\n\n' +
      '부적절한 표현이 들어 있으면 **400 `COMMENT_PROFANITY_DETECTED`** 이고 ' +
      '**저장되지 않는다.**',
    maxLength: MAX_BODY_LENGTH,
    example: '지금 들어왔는데 분위기 어때요',
  })
  /*
    `TransformFnParams.value` 는 `any` 라 그대로 돌려주면 `no-unsafe-return` 에 걸린다.
    문자열일 때만 다듬고 **그 외에는 손대지 않은 채 넘긴다** — 숫자나 객체가 와도 여기서
    판정하지 않고 `@IsString()` 이 400 으로 답하게 둔다. 여기서 `String(value)` 로 바꾸면
    `{}` 가 `"[object Object]"` 가 되어 검증을 통과한다.
  */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1, { message: '댓글 본문은 비어 있을 수 없습니다.' })
  @MaxLength(MAX_BODY_LENGTH, {
    message: `댓글 본문은 ${MAX_BODY_LENGTH}자를 넘을 수 없습니다.`,
  })
  body!: string;
}
