import { AuthUserDto } from './auth-user.dto';

/**
 * 가입 결과.
 *
 * 프론트의 `parseAuthUser` 가 요구하는 네 필드다(`fe/src/features/auth/api/authApi.ts`).
 * 그 넷의 정의는 {@link AuthUserDto} 에 있다 — 로그인 응답(S15P21A503-170)이 같은 넷을
 * 돌려주고 프론트도 같은 파서로 읽어서, 정의를 한 곳에 두었다.
 *
 * **액세스 토큰은 없다** — `authApi.signUp` 의 반환 타입이 `AuthUser` 이고 `LogInResult` 가
 * 아니다. 가입 직후 로그인 화면으로 보내는 흐름이고, 토큰 발급은 로그인(170)이 한다.
 *
 * 비밀번호 해시·이메일·전화번호는 담지 않는다. 가입 응답이 알려 줄 이유가 없다.
 *
 * 가입은 항상 `role: 'USER'` 다 — 요청으로 지정할 수 없다(`SignUpRequestDto` 참고).
 */
export class SignUpResponseDto extends AuthUserDto {}
