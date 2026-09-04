/**
 * @file sign-up.response.dto.ts
 * @description 사용자 회원가입 성공 응답 DTO.
 * 가입 완료된 사용자의 기본 프로필 정보를 반환한다.
 */

import { AuthUserDto } from './auth-user.dto';

/**
 * 회원가입 성공 응답 DTO.
 * {@link AuthUserDto}를 상속하여 일관된 인증 사용자 필드를 제공하며, 민감한 개인정보는 제외된다.
 */
export class SignUpResponseDto extends AuthUserDto {}
