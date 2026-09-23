import { useEffect, useRef } from 'react'

import { notifyProfileImageChanged } from '@/app/api/profileSignal'
import { authAdapter } from '@/features/auth'

/**
 * 발행한 카드를 프로필 사진으로 **자동 등록한다** (S15P21A503-906).
 *
 * ## 고르게 하지 않는다
 *
 * 발행은 계정당 한 번이라 고를 대상이 하나뿐이다. `-830` 은 `/card/decide` 에서 묻고
 * `/card` 에 토글을 뒀는데, 그 토글이 `MINTING` 동안 숨겨져 **켜 놓고도 못 끄는 구간**이
 * 생겼다 — `MINTED` 까지는 `finalized` 대기라 2분이 걸릴 수 있다. 선택을 없애고 발행
 * 버튼 아래에서 미리 알리는 쪽으로 바꿨다.
 *
 * ## 🔴 실패를 삼킨다
 *
 * 발행은 이미 끝났고 프로필은 그 부수 효과다. 여기서 오류를 띄우면 사용자가 *"발행이
 * 잘못됐나"* 로 읽는다. 놓친 등록은 **다음 `/card` 진입이 받는다** — 그 화면도 이 훅을
 * 부르기 때문이다. 그래서 반환값이 없다.
 *
 * ## ⚠️ `MINTING` 에서 불러도 되는 것이 BE 계약이다
 *
 * 소유 확인이 상태를 보지 않고(`be/src/modules/users/users.service.ts`, *"화면은 체인
 * 확정 전에 묻는다"*), 발행이 엎어지면 환불이 `users.profileImageCid` 까지 함께 내린다
 * (S15P21A503-832). 그래서 서명 전에 걸어도 가리키는 카드가 없는 CID 가 남지 않는다.
 *
 * @param userId 본인. 로그인한 자리에서만 부른다
 * @param cid 걸 카드의 CID. `null` 이면 아무것도 하지 않는다 (발행 전 · 조회 전)
 */
export function useAutoProfileImage(userId: string, cid: string | null): void {
  /*
    끝난 CID 를 기억한다. 부모가 다시 그릴 때마다 쏘면 같은 값을 반복 조회·저장한다 —
    `/card` 는 `MINTING` 동안 10초마다 폴링하므로 실제로 그렇게 된다.

    🔴 **시작이 아니라 끝에 적는다.** 시작에 적으면 StrictMode 의 두 번 실행에서 첫 번째가
    끊긴 뒤 두 번째가 건너뛰어 **개발 중에는 등록이 아예 안 된다.**
  */
  const saved = useRef<string | null>(null)

  useEffect(() => {
    if (cid === null || saved.current === cid) return

    const controller = new AbortController()

    void (async () => {
      try {
        const profile = await authAdapter.getMyProfile(userId, controller.signal)
        // 끊긴 조회는 보통 여기까지 오지 않지만, 끊기 직전에 응답이 도착하는 순서도 있다.
        // 그 경우 쓰기를 두 번 보내지 않는다.
        if (controller.signal.aborted) return

        if (profile.profileImageCid !== cid) {
          // 🔴 `AbortSignal` 을 넘기지 않는다 — 쓰기다 (coding.md 규칙 9).
          await authAdapter.setProfileImage(userId, cid)
          // 헤더 아바타는 SPA 에서 언마운트되지 않아, 이 신호가 없으면 새로고침 전까지
          // 낡은 채로 남는다 (S15P21A503-831).
          notifyProfileImageChanged()
        }

        saved.current = cid
      } catch {
        // 🔴 삼킨다 — 머리말 참고. 다음 `/card` 진입이 다시 시도한다.
      }
    })()

    return () => controller.abort()
  }, [userId, cid])
}
