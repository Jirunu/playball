// 상세 조회에서 잡은 unknown 을 오류 카드가 그릴 모양으로 분류한다.
//
// 화면에서 인라인으로 하지 않는 이유는 경우가 여섯이고, 그중 하나(재시도 판정)를 이미 한 번
// 틀렸기 때문이다. 여기로 빼면 여섯 경우를 전부 단언할 수 있다.

import { ApiError } from '@/app/api/client'
import { isRetryableError } from '@/app/api/errorView'

/** 오류 카드가 쓰는 값. `requestId` 는 서버가 낸 오류에만 붙는다. */
export type DetailError = {
  message: string
  requestId?: string
  /** 같은 요청을 다시 보내볼 만한가. 이 값이 재시도 버튼의 유일한 근거다. */
  retryable: boolean
}

/**
 * 주소 형식이 틀렸다. `/events/abc` · `/events/007` 처럼 주소창에서 바로 들어온 경우다.
 * 서버의 `VALIDATION_FAILED` 문구("입력값을 확인해 주세요.")는 이 화면에서 뜻이 통하지 않는다.
 */
const INVALID_ADDRESS = '이벤트 주소가 올바르지 않습니다.'

/**
 * 그 이벤트가 없다.
 *
 * 서버는 "요청한 정보를 찾을 수 없습니다.", 목업 어댑터는 "경기를 찾을 수 없습니다." 를 준다.
 * 두 문구가 화면에 섞여 나오지 않게 여기서 하나로 정한다.
 */
const NOT_FOUND = '이벤트를 찾을 수 없습니다.'

/**
 * 응답을 읽을 수 없다. 파서가 던진 형식 오류와 예상하지 못한 버그가 함께 온다.
 *
 * **둘을 구분하지 않는다.** 화면에서 가를 방법이 없고(둘 다 `ApiError` 가 아닌 `Error`),
 * 사용자가 할 수 있는 일도 같다.
 */
const UNREADABLE = '이벤트 정보를 읽을 수 없습니다. 잠시 후에도 같으면 관리자에게 알려주세요.'

/**
 * 잡은 오류를 문구·오류 번호·재시도 가능 여부로 가른다.
 *
 * **`ApiError` 가 아닌 오류의 `message` 를 화면에 쓰지 않는다.** 그러면
 * `Cannot read properties of undefined` 같은 문구가 오류 카드에 그대로 뜬다. 파서가 던지는
 * 문구는 한국어라 읽을 만하지만, 예상하지 못한 버그까지 같은 경로로 나오므로 종류별 문구를
 * 화면이 정한다.
 *
 * @param cause `catch` 로 잡은 값. `Error` 가 아닐 수도 있다
 */
export function toDetailError(cause: unknown): DetailError {
  if (!(cause instanceof ApiError)) {
    return { message: UNREADABLE, retryable: false }
  }

  const retryable = isRetryableError(cause)

  if (cause.status === 400) return { message: INVALID_ADDRESS, requestId: cause.requestId, retryable }
  if (cause.status === 404) return { message: NOT_FOUND, requestId: cause.requestId, retryable }

  // 통신 실패("서버에 연결할 수 없습니다.")와 서버 오류는 client.ts 가 정한 문구를 쓴다.
  // 이 화면이 다시 쓰면 같은 상황에 화면마다 다른 문장이 나온다.
  return { message: cause.message, requestId: cause.requestId, retryable }
}
