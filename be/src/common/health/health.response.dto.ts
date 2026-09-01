import { ApiProperty } from '@nestjs/swagger';

export class HealthResponseDto {
  @ApiProperty({
    description: 'DB 연결 확인 결과. 실패하면 이 응답이 아니라 5xx 가 나간다.',
    example: 'ok',
  })
  db!: 'ok';
}
