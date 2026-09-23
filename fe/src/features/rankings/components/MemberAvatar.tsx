import { type CSSProperties } from 'react'

import { useCardImage } from '../lib/useCardImage'

/**
 * 시상대의 회원 아바타 — **카드 사진이 있으면 사진, 없으면 닉네임 첫 글자** (S15P21A503-858).
 *
 * ## 🔴 여기만 동그라미다
 *
 * 목록과 회원 상세는 선수 카드 모양(`MemberCard`)을 쓴다. 시상대가 예외인 것은 **메달 고리·
 * 월계관·후광이 이미 카드 노릇**을 하고 있어서다 — 그 안에 또 카드를 넣으면 테두리가 세 겹이
 * 되고, 그 자리 주석이 *"아무것도 더 두르지 않는다"* 며 왜 고리를 하나로 유지하는지를 길게
 * 적어 뒀다.
 *
 * ## 🔴 크기와 글자 스타일은 **여기서 정하지 않는다**
 *
 * 1등은 128px·`text-metric-lg`, 2·3등은 96px·`text-metric-md` 다. 첫 글자는 이 `<span>` 의
 * 글자 스타일을 그대로 물려받으므로, 기본 클래스에 색이나 크기를 박으면 호출부를 덮는다.
 *
 * ## 🔴 `overflow-hidden` 이 빠지면 사진이 원으로 안 잘린다
 *
 * `rounded-full` 은 배경만 둥글게 한다. 안의 `<img>` 는 네모 그대로라 원 밖으로 삐져나온다.
 */
export function MemberAvatar({
  cardImageCid,
  nickname,
  imageWidth,
  className = '',
  style,
}: {
  /** `null` = 카드를 발행하지 않았다 */
  cardImageCid: string | null
  nickname: string
  /**
   * 사진을 요청할 가로 픽셀 (S15P21A503-912). `CARD_IMAGE_WIDTH` 에서 고른다.
   *
   * 🔴 **크기를 `className`·`style` 로 주는 것과 같은 이유로 여기서도 호출부가 준다.**
   * 이 컴포넌트는 자기 크기를 모른다 — 시상대만 해도 1위 128px, 2·3위 96px 이다.
   */
  imageWidth: number
  /** 크기 · 글자 스타일 · 배경. 호출부가 정한다 */
  className?: string
  /** 픽셀 크기처럼 클래스로 못 쓰는 것 */
  style?: CSSProperties
}) {
  const { src, onError } = useCardImage(cardImageCid, imageWidth)

  return (
    // `aria-hidden` 이다 — 바로 아래에 닉네임이 글자로 있어 읽어 주면 두 번 들린다.
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}
      style={style}
    >
      {src === null ? (
        nickname.slice(0, 1)
      ) : (
        // 🔴 `object-cover` — 표본이 정사각(1024×1024)이고 얼굴이 가운데라 채우는 쪽이 맞다.
        <img alt="" className="h-full w-full object-cover" onError={onError} src={src} />
      )}
    </span>
  )
}
