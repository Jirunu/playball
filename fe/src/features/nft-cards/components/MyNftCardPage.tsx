import { useState } from 'react'
import { Link, Navigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useCurrentUserId } from '@/features/auth'
import { useAutoProfileImage } from '@/features/nft-cards/hooks/useAutoProfileImage'
import { useMintStatus } from '@/features/nft-cards/hooks/useMintStatus'
import { nftImageUrl } from '@/features/nft-cards/lib/nftImageUrl'
import type { NftMint } from '@/features/nft-cards/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const ACCENT_BUTTON =
  'inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const OUTLINE_BUTTON =
  'inline-block rounded-md border border-n-400 bg-n-0 px-4 py-3 font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const TEXT_LINK =
  'inline-block text-body-sm text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 체인 확정을 기다린다. 모듈 상수여야 한다 — 훅의 effect 의존성에 들어간다. */
const POLL_WHILE = ['MINTING'] as const

/**
 * 🔴 **10초다.** 다른 화면(생성 대기)의 5초보다 느린 것이 의도다.
 *
 * `MINTING → MINTED` 는 인덱서가 `CardMinted` 로그를 읽어야 일어나는데, 인덱서는
 * **`finalized` 아래만 읽는다**(S15P21A503-757 · -509). Amoy 에서 그 태그가 언제 오는지
 * **실측된 적이 없고**, 태그를 주지 않는 노드면 64블록 폴백이라 2분쯤 걸린다. 그 구간을
 * 5초로 두드리면 요청이 24회를 넘는다.
 */
const POLL_INTERVAL_MS = 10_000

/**
 * 내 NFT 카드 조회 화면 — `/card` (S15P21A503-768).
 *
 * ## 이 화면이 NFT 흐름의 입구다
 *
 * 발행 전이면 만들러 가는 길을, 발행했으면 카드를 보여준다. 헤더 메뉴가 여기를 가리킨다.
 *
 * ## 서버 status 가 화면을 정한다 (앞의 두 화면과 같은 규칙)
 *
 * | status | 화면 |
 * |---|---|
 * | `null` · `FAILED` · `EXPIRED` | 아직 없음 + 만들러 가기 |
 * | `GENERATING` | `/card/new` (거기가 진행 패널을 갖고 있다) |
 * | `DECIDING` | `/card/decide` (결정이 먼저다) |
 * | `MINTING` | **이미지는 보인다.** 번호만 배정 중 |
 * | `MINTED` | 카드 + `tokenId` |
 */
export default function MyNftCardPage() {
  const userId = useCurrentUserId()
  const { state, reload } = useMintStatus(userId, POLL_WHILE, POLL_INTERVAL_MS)

  /*
    🔴 **"해제할 수 없다" 를 실제로 지키는 자리다** (S15P21A503-906).

    `/card/decide` 가 발행 직후에 걸지만 그 호출은 실패해도 조용히 넘어가고, 새로고침 뒤
    들어온 사람은 애초에 그 화면을 지나지 않는다. 카드가 있는 사람이 이 화면에 오면
    프로필이 카드와 같은지 여기서 한 번 더 맞춘다.

    ⚠️ `MINTING` 에서도 건다 — 근거는 훅 머리말에 있다. 훅이 조회부터 하므로 이미 같은
    값이면 쓰기가 나가지 않는다.
  */
  const cardCid =
    state.kind === 'ready' &&
    (state.mint.status === 'MINTING' || state.mint.status === 'MINTED')
      ? state.mint.imageCid
      : null
  useAutoProfileImage(userId, cardCid)

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className={`${CARD} max-w-read`} role="alert">
        <p className="text-body break-words text-failed">{state.error.message}</p>
        {state.retryable ? (
          <button className={`${OUTLINE_BUTTON} mt-3`} onClick={reload} type="button">
            다시 시도
          </button>
        ) : null}
      </section>
    )
  }

  const { mint } = state

  /*
    아직 결정할 것이 남은 단계는 그 화면이 맡는다. `replace` 라 뒤로가기가 여기로
    되돌아오지 않는다 — 되돌아와도 같은 판정을 다시 해 제자리로 튕길 뿐이다.
  */
  if (mint.status === 'GENERATING') return <Navigate replace to={ROUTE_PATHS.cardNew} />
  if (mint.status === 'DECIDING') return <Navigate replace to={ROUTE_PATHS.cardDecide} />

  const minted = mint.status === 'MINTING' || mint.status === 'MINTED'

  return (
    <section aria-labelledby="my-card-heading" className="space-y-6">
      {/* 제목은 폭 전체를 쓰되 **글줄은 좁게** 둔다 — 설명이 1200px 한 줄로 늘어나면 읽히지 않는다. */}
      <div className="max-w-read">
        <h1 className="break-keep text-h1" id="my-card-heading">
          내 카드
        </h1>
        <p className="mt-2 text-body text-n-400">
          {minted
            ? '발행한 카드는 옮기거나 지울 수 없어요. 계정에 그대로 남아요.'
            : '사진을 올리면 AI 가 나만의 카드를 만들어 줘요. 계정당 한 번 발행할 수 있어요.'}
        </p>
      </div>

      {minted ? <CardView mint={mint} /> : <EmptyView />}
    </section>
  )
}

/** 아직 카드가 없다. `null`(시작한 적 없음)·`FAILED`·`EXPIRED` 가 여기로 온다. */
function EmptyView() {
  return (
    /*
      🔴 **가로로 눕힌 띠다** (S15P21A503-907). 720px 상자를 왼쪽에 세워 두면 짧은 문장 두
      줄 옆으로 화면 절반이 빈 채 남는다 — 카드가 없다는 사실보다 **빈 여백이 먼저 보인다.**
      글은 왼쪽, 버튼은 오른쪽 끝에 두어 콘텐츠 폭을 쓰면서도 제목과 같은 선에서 시작한다.

      `justify-between` 과 `flex-wrap` 이 짝이다. 좁아지면 버튼이 글 아래로 내려온다.
    */
    <div className={`${CARD} flex flex-wrap items-center justify-between gap-6`}>
      <div className="min-w-0">
        <p className="text-body font-medium">아직 발행한 카드가 없어요.</p>
        <p className="mt-1 text-body-sm break-keep text-n-400">
          내 사진으로 나만의 NFT 카드를 만들고 자랑해보세요!
        </p>
      </div>
      <Link className={ACCENT_BUTTON} to={ROUTE_PATHS.cardNew}>
        카드 만들러 가기
      </Link>
    </div>
  )
}

/**
 * 발행된 카드.
 *
 * **`MINTING` 에서도 이미지를 보여준다.** 핀이 이미 끝나 게이트웨이에서 읽히기 때문이다 —
 * 없는 것은 번호뿐이고, `tokenId` 가 `null` 인 구간이 정상이라고 BE 가 못 박아 두었다
 * (*"체인이 정하는 값이라 인덱서가 반영할 때까지 `null` 이다"*).
 *
 * ## 🔴 두 열은 `flex-wrap` 으로 흐른다. 미디어 쿼리가 아니다 (S15P21A503-907)
 *
 * 브라우저 확장 패널이 열리면 뷰포트가 900~1100px 로 줄어드는데, 그것은 창을 줄인 것이
 * 아니라 흔히 쓰는 상태다. `flex-basis` 두 값이 들어갈 자리가 없으면 **저절로 한 줄씩
 * 내려간다** — `lg:` 를 쓰지 않고도 모든 폭에서 연속적으로 대응한다.
 *
 * ⚠️ `design-system.md` 는 *"1280px 미만 비지원"* 이라 적고 있지만 그 문구가 확장 패널을
 * 고려하지 않았다. 문서 갱신은 별도 건이다.
 */
function CardView({ mint }: { mint: NftMint }) {
  const [imageFailed, setImageFailed] = useState(false)
  const pending = mint.status === 'MINTING'
  const imageUrl = mint.imageCid === null ? null : nftImageUrl(mint.imageCid)

  return (
    <div className="flex flex-wrap items-start gap-6">
      {/*
        카드가 주인공이라 이미지 열이 먼저다. `basis` 를 거의 같게 둔 것은 **정사각
        이미지**여서다 — 열이 넓어지면 그만큼 세로로도 길어져, 3:2 로 벌리면 이미지 하나가
        화면을 다 먹는다.
      */}
      <div className={`${CARD} flex-[1_1_340px]`}>
        {imageUrl === null || imageFailed ? (
          <div className="space-y-2 text-center">
            <p className="text-body break-words text-n-500">
              카드 이미지를 불러오지 못했어요.
            </p>
            {imageUrl === null ? null : (
              <>
                <p className="text-body-sm text-n-400">
                  IPFS 게이트웨이가 느릴 수 있어요. 잠시 뒤 새로고침해 주세요.
                </p>
                {/*
                  🔴 **자동 재시도를 넣지 않는다.** 재시도는 **값이 매번 달라지는**
                  쿼리스트링이나 `key` 변경을 부르고, 그것이 CID 기반 캐시를 통째로 버린다
                  (완료 기준 3). 축소본 폭(`?w=`)은 값이 고정이라 해당하지 않는다
                  (S15P21A503-912) — 다만 그것을 재시도에 쓰면 똑같은 사고다.
                  대신 주소를 직접 열 수 있게 한다 — 게이트웨이가 문제인지 아닌지 본인이
                  확인할 수 있다.
                */}
                <a className={TEXT_LINK} href={imageUrl} rel="noreferrer" target="_blank">
                  이미지 주소 직접 열기
                </a>
              </>
            )}
          </div>
        ) : (
          /*
            🔴 **`<img src>` 에 그대로 넣는다.** fetch 로 받아 blob 으로 만들면 브라우저
            캐시 이점이 줄어든다 (`pinata_integration.md` §6, 완료 기준 2).
          */
          <div className="space-y-3">
            <img
              alt="발행한 NFT 카드"
              // `max-w-sm`(384) 를 걷었다 (S15P21A503-907). 열이 이미 이 카드의 폭이라
              // 한 번 더 좁히면 카드 안에 여백만 남는다. radius 는 `md`(16) 위로 올리지
              // 않는다 — 부모 카드(24)보다 작아야 동심원이 유지된다 (design-system §4).
              className="block w-full rounded-md border border-n-100 bg-n-25"
              onError={() => setImageFailed(true)}
              src={imageUrl}
            />
            {/*
              **원본을 새 탭으로 연다.** 다운로드 버튼을 두지 않은 것은 cross-origin 리소스에서
              `<a download>` 이 무시되기 때문이다 — 브라우저가 저장 대신 그냥 이동시킨다.
              강제하려면 fetch → blob → objectURL 을 거쳐야 하는데, **새 탭에서 우클릭 저장이
              되는 것과 결과가 같고** 코드만 는다.

              주소는 IPFS 게이트웨이라 이 링크 자체가 *"체인에 올라간 그 이미지"* 를 보여주는
              증거가 된다.
            */}
            <p className="text-center">
              <a className={TEXT_LINK} href={imageUrl} rel="noreferrer" target="_blank">
                원본 NFT 열기
              </a>
            </p>
          </div>
        )}
      </div>

      <div className="flex-[1_1_300px] space-y-6">
        {/*
          🔴 **나란히가 아니라 위아래로 쌓는다** (S15P21A503-907). 옆이 정사각 이미지라 이
          열은 세로로 길다. `grid-cols-2` 로 두면 두 값이 맨 위에 붙고 아래가 통째로 빈다.

          `dt`/`dd` 규격은 그대로다 — 라벨 `body-sm/n-400`, 숫자 `metric-md/navy/tabular-nums`.
          숫자를 `heading` 으로 키우지 않는다 (design-system §1 · §3).
        */}
        <dl className={`${CARD} space-y-4`}>
          <div>
            <dt className="text-body-sm text-n-400">카드 번호</dt>
            <dd className="mt-1 text-metric-md tabular-nums text-navy">
              {mint.tokenId === null ? (
                <span className="text-body text-n-400">배정 중</span>
              ) : (
                <>
                  <span className="text-body-sm font-normal text-n-500">#</span>
                  {mint.tokenId}
                </>
              )}
            </dd>
          </div>
          {/* 값 사이를 선으로 가른다. 그림자 대신 테두리를 먼저 쓴다 (design-system §5). */}
          <div className="border-t border-n-100 pt-4">
            <dt className="text-body-sm text-n-400">상태</dt>
            <dd className="mt-1 text-body font-medium">{pending ? '발행 중' : '발행 완료'}</dd>
          </div>
        </dl>

        {pending ? (
          /*
            ⚠️ **시간을 단정하지 않는다.** `MINTED` 로 넘어가려면 블록이 확정(`finalized`)돼야
            하는데(S15P21A503-757), Amoy 에서 그 지연이 실측된 적이 없다(-509). "잠시만요" 류로
            적었다가 2분이 걸리면 고장으로 읽힌다. **닫아도 된다**는 것을 말해 주는 편이 낫다.
          */
          <p aria-live="polite" className="text-body-sm break-keep text-n-400">
            체인에 기록되면 카드 번호가 자동으로 붙어요. 이 화면을 닫으셔도 괜찮아요.
          </p>
        ) : null}
      </div>
    </div>
  )
}
