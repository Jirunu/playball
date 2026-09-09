import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'

/**
 * 아직 만들지 않은 화면의 자리표시 (S15P21A503-396).
 *
 * 헤더에 `응모`·`응모 관리` 링크를 먼저 올렸다. 화면은 2.x 가 만들지만, 진입점을 지금 잡아
 * 두면 그 작업자가 자기 화면으로 가는 길을 새로 만들지 않아도 된다.
 *
 * **404 를 쓰지 않는 이유**: 없는 주소가 아니라 아직 안 열린 자리다. 404 는 사용자가 주소를
 * 잘못 쳤다는 뜻이라 여기서는 거짓말이 된다.
 *
 * 이 컴포넌트는 **채워지면 지운다.** 남은 자리표시가 있는지는 이 파일을 참조하는 곳으로
 * 찾으면 된다.
 */
export default function ComingSoon({ title }: { title: string }) {
  return (
    <section aria-labelledby="coming-soon-heading" className="max-w-read space-y-4">
      <h1 className="text-h1" id="coming-soon-heading">
        {title}
      </h1>
      <p className="text-body text-n-400">준비 중이며 곧 열립니다.</p>
      <Link
        className="inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        to={ROUTE_PATHS.events}
      >
        예측 이벤트 보러가기
      </Link>
    </section>
  )
}
