/**
 * @file 생성 결과 이미지 응답 DTO
 * @description 결정 대기 중인 생성 결과를 data URI 로 내려준다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 생성 결과 이미지 (S15P21A503-764).
 *
 * ## 왜 바이너리가 아니라 data URI 인가
 *
 * `ResponseInterceptor` 가 **전역이고 예외가 없다.** 핸들러 반환값을 통째로
 * `JSON.parse(JSON.stringify(...))` 에 넣고 `{ success, data }` 로 감싼다. `Buffer` 를
 * 돌려주면 `{"type":"Buffer","data":[137,80,…]}` 가 봉투 안에 박혀 **이미지가 아니라 숫자
 * 배열이 나간다.** 빠져나가려면 `@Res()` 로 raw 응답에 직접 쓰거나 인터셉터에 예외를
 * 파야 하는데, 둘 다 저장소 전체의 응답 계약에 구멍을 내는 변경이다.
 *
 * ## 그래서 엔드포인트를 나눴다
 *
 * data URI 의 문제는 **폴링마다 수 MB 가 실리는 것**이었다. 상태 조회와 이미지를 나누면
 * 그 문제가 사라진다 — 상태는 수 초마다, 이미지는 결정 화면 진입 시 **한 번** 부른다.
 *
 * ⚠️ **감수하는 것**: base64 라 원본보다 약 33% 크고 브라우저 캐시를 쓸 수 없다.
 * 한 번만 부르는 화면이라 값이 작다.
 *
 * ## 민팅 뒤에는 이것을 쓰지 않는다
 *
 * 핀이 끝나면 화면은 IPFS 게이트웨이에서 직접 읽는다. 이 엔드포인트는 **`DECIDING` 구간
 * 전용**이고, 이미지가 비워진 행은 404 다.
 */
export class GeneratedImageResponseDto {
  @ApiProperty({
    description:
      '생성 결과 이미지의 data URI. `<img src>` 에 그대로 넣는다. ' +
      '**fetch 로 받아 blob 으로 다시 만들 필요가 없다.**',
    example: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA…',
  })
  image!: string;
}
