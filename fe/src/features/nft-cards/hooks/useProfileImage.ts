import { useCallback, useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { notifyProfileImageChanged } from '@/app/api/profileSignal'
import { authAdapter } from '@/features/auth'

/**
 * 발행한 카드를 프로필 사진으로 쓰는 상태 (S15P21A503-830).
 *
 * **`features/auth` 의 어댑터를 부르지만 이 feature 에 둔다.** 관심사가 *"카드를 프로필로
 * 쓴다"* 이고 쓰는 화면이 둘 다 여기(`/card` · `/card/decide`)이기 때문이다. 배럴만
 * 거치므로 기존 규칙과 같다 — `-767` 이 `useWalletBinding` 을 같은 방식으로 쓴다.
 *
 * ## 모르면 `null` 이 아니라 `undefined` 다
 *
 * `null` 은 **"안 쓰기로 했다"** 라는 확정된 상태이고, `undefined` 는 **"아직 모른다"**
 * (조회 전·실패)이다. 뭉개면 조회가 끝나기 전에 *"프로필 사진으로 쓸까요?"* 가 깜빡였다가
 * 이미 쓰고 있다는 화면으로 바뀐다.
 *
 * @param userId 조회 대상 (본인). 로그인한 자리에서만 부른다
 */
export function useProfileImage(userId: string): {
  /** 지금 프로필로 쓰는 CID. `null` 은 안 씀, `undefined` 는 아직 모름 */
  cid: string | null | undefined
  /** 설정(`cid`) 또는 해제(`null`). 성공하면 위 값이 갱신된다 */
  save: (next: string | null) => Promise<boolean>
  /** 저장이 도는 중 */
  saving: boolean
  /** 저장 실패. 조회 실패는 여기 오지 않는다 — 그건 `cid` 가 `undefined` 로 남는 것으로 드러난다 */
  error: ErrorView | null
} {
  const [cid, setCid] = useState<string | null | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<ErrorView | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void authAdapter.getMyProfile(userId, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setCid(profile.profileImageCid)
      },
      () => {
        // 모르는 채로 둔다 — 위 머리말 참고. 끊긴 요청도 여기로 온다.
      },
    )

    return () => controller.abort()
  }, [userId])

  const save = useCallback(
    async (next: string | null): Promise<boolean> => {
      if (saving) return false

      setSaving(true)
      setError(null)
      try {
        const profile = await authAdapter.setProfileImage(userId, next)
        setCid(profile.profileImageCid)
        // 🔴 헤더 아바타를 갱신시킨다 (S15P21A503-831). `AppHeader` 는 SPA 에서
        // 언마운트되지 않아 이 신호가 없으면 **새로고침하기 전까지 헤더가 낡은 채로 남는다**
        // — 프로필로 걸었는데 헤더가 안 바뀌면 설정이 안 된 것으로 읽힌다.
        // 어댑터가 아니라 여기서 보내는 이유는 `app/api/profileSignal.ts` 머리말에 있다.
        notifyProfileImageChanged()
        return true
      } catch (cause) {
        setError(toErrorView(cause, '프로필 사진을 바꾸지 못했어요.'))
        return false
      } finally {
        setSaving(false)
      }
    },
    [userId, saving],
  )

  return { cid, save, saving, error }
}
