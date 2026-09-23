/**
 * 추첨 결과 스티커. **`RaffleCard` 안에 있던 것을 파일로 뺐다** (S15P21A503-866).
 *
 * 내 응모 내역 화면(`features/raffle-entries`)이 같은 스티커를 써야 해서 옮겼다. 베끼면
 * 원 크기·각도·파문 주기·`prefers-reduced-motion` 처리·글자 보정(`pb-*`)까지 여덟 군데가
 * 갈라진다. **옮기기만 했고 내용은 그대로다.**
 *
 * ⚠️ **감싸는 카드에 `relative overflow-hidden` 이 있어야 한다.** 카드 밖으로 나간 부분을
 * 그것이 잘라 낸다.
 */

/**
 * `결과 확인` 원형 스티커 (S15P21A503-718).
 *
 * ## 붙이는 것이지 자리를 차지하는 것이 아니다
 *
 * 🔴 **카드 레이아웃을 건드리지 않는다.** 흐름에 두면 카드가 한 줄 길어지고 가운데 패널의
 * 문구까지 바꿔야 한다. `absolute` 로 **카드 위에 얹고**, 카드 밖으로 나간 부분은
 * `overflow-hidden` 이 자른다 — 베팅 카드의 `참여 완료` 도장(`PLACED_STAMP`)과 같은 수법이고,
 * 잘린 단면이 오히려 "붙인 것" 처럼 보인다.
 *
 * | 폭 | 지름 | 자리 | 잘리는 쪽 |
 * |---|---|---|---|
 * | 640px 이상 | 224px | `-bottom-16 right-20` | 아래 |
 * | 640px 미만 | 112px | `-bottom-6 -right-5` | 아래 · 오른쪽 |
 *
 * ⚠️ **좁은 화면에서 더 작고 더 오른쪽이다.** 카드 폭이 343px 뿐이라 같은 크기·자리를 쓰면
 * 가운데 정렬한 `총 응모권 N장이 쌓였어요.` 와 상품 이름을 덮는다.
 *
 * ⚠️ **그 도장과 달리 `-z-10` 으로 글자 뒤에 깔지 않는다.** 베팅 카드의 도장은 읽을 필요가
 * 없는 장식이라 뒤에 깔려도 되지만, 이쪽은 `결과 확인 →` 이라는 **라벨**이다. 뒤로 보내면
 * 카드 글자와 포개져 둘 다 못 읽는다(실제로 마감 시각 줄과 겹쳤다). 위에 얹는 대신, 덮이는
 * 마감 시각 줄을 이 카드에서만 빼는 쪽을 택했다(`RaffleCard` 아래쪽).
 *
 * ## 🔴 당첨이라고 말하지 않는다
 *
 * 목록 응답(`RaffleEvent`)에 당락이 없다 — `isWinner` 는 결과 API(`MyRaffleResult`)에만
 * 있다. 스티커가 당첨을 암시하면 **낙첨자에게 거짓**이 된다.
 *
 * ## 스티커는 링크가 아니다
 *
 * 카드 전체가 이미 `<Link>` 다. 대신 **그 카드만 목적지가 결과 페이지**로 바뀐다.
 * `pointer-events-none` 이라 마우스 이벤트도 카드가 받는다.
 */
const RESULT_STAMP =
  'pointer-events-none absolute -bottom-6 -right-5 size-28 -rotate-12 sm:-bottom-16 sm:right-20 sm:size-56'

/**
 * 퍼지는 파문.
 *
 * 🔴 `prefers-reduced-motion` 에서는 **멈추는 것이 아니라 사라진다**(`motion-reduce:hidden`).
 * 멈춘 채로 두면 반투명 원이 겹친 의미 없는 잔상이 남는다. 장식이라 없어져도 원·문구·
 * 목적지가 그대로여서 잃는 정보가 없다. 주기 2.4초 — 기본 1초는 재촉하는 인상이 된다.
 */
const RESULT_STAMP_RING =
  'absolute inset-6 rounded-full bg-lime opacity-60 animate-ping [animation-duration:2.4s] motion-reduce:hidden'

/**
 * 라임 채움에 네이비 글자.
 *
 * 흰 카드 위에서 라임 면이 가장 멀리서 보이고, 겹치는 글자들과도 대비가 남는다 —
 * 네이비 10.53:1 · `n-500` 8.09:1 · `n-400` 4.65:1 로 전부 AA(4.5)를 넘는다.
 *
 * 가로 한 줄이다. 두 줄로 쓰면 윗줄이 불투명한 가운데 패널(`bg-n-50`) 뒤로 숨는다.
 *
 * ⚠️ **`font-medium` 을 쓰지 않는다.** `text-h2` 는 크기뿐 아니라 굵기(700)도 함께 나르는
 * 토큰인데(`--text-h2--font-weight`), `font-medium` 을 같이 걸면 500 이 이겨 **디자인시스템이
 * 제목에 준 굵기가 조용히 사라진다.** 좁은 화면의 `text-body-sm` 에는 굵기 토큰이 없어
 * 양쪽 모두에 `font-bold` 를 명시한다.
 *
 * 🔴 **글자가 원의 기하 중심이 아니라 `보이는` 중심에 온다**(`pb-*`). 원은 아래가 카드 밖으로
 * 잘리므로(224px 중 64px) 가운데 정렬하면 글자가 눈에 32px 아래로 처져 보인다. 아래쪽
 * 패딩으로 잘리는 만큼을 상쇄한다 — 좁은 화면은 24px 이 잘리므로 절반인 12px 만큼.
 */
const RESULT_STAMP_FACE =
  'relative flex size-full items-center justify-center whitespace-nowrap rounded-full bg-lime pb-6 text-body-sm font-bold text-navy sm:pb-16 sm:text-h2'

export default function RaffleResultStamp() {
  return (
    <span className={RESULT_STAMP}>
      <span aria-hidden="true" className={RESULT_STAMP_RING} />
      <span className={RESULT_STAMP_FACE}>결과 확인 →</span>
    </span>
  )
}
