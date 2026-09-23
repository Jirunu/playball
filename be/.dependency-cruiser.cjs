module.exports = {
    forbidden: [
        {
            name: 'no-cross-module-import',
            comment: '모듈 간 직접 import 금지 — ID로 참조',
            severity: 'error',
            from: { path: '^src/modules/([^/]+)/' },
            // $1 은 from.path 의 캡처 그룹을 치환한다. \\1 로 쓰면 to 정규식 안의
            // 역참조로 해석돼 그룹이 없어 항상 통과 — 같은 모듈 내부 import 까지 잡힌다.
            to: { path: '^src/modules/(?!$1)[^/]+/' },
        },
        {
            name: 'modules-cannot-touch-indexer',
            comment: '온체인 유래 데이터의 쓰기 주체는 인덱서뿐',
            severity: 'error',
            from: { path: '^src/modules/' },
            to: { path: '^src/indexer/' },
        },
        {
            // 잔액 네 칸을 쓰는 코드는 src/balance 하나뿐이어야 하는데, modules·indexer·relayer
            // 가 전부 그것을 부른다. 반대 방향 import 가 하나라도 생기면 그 위치가 도메인에
            // 묶여 어느 한쪽에서 못 부르게 된다 — 그래서 leaf 로 못 박는다.
            // (컬럼 사용 자체는 import 가 아니라서 여기서 못 본다. 전수 검색으로 확인한다.)
            name: 'balance-must-stay-leaf',
            comment: '잔액 모듈은 도메인 코드를 import 하지 않는다',
            severity: 'error',
            from: { path: '^src/balance/' },
            to: { path: '^src/(modules|indexer|relayer|clients)/' },
        },
        {
            // `balance` 와 같은 처지다 — modules·indexer·relayer 가 전부 알림을 남긴다.
            // 특히 충전 실패(S15P21A503-872)의 적재 지점이 modules/point-transactions 라,
            // 이 함수가 modules/ 안에 있으면 no-cross-module-import 에 걸려 그 티켓이
            // 시작부터 막힌다. 그래서 leaf 로 못 박는다.
            name: 'notifications-must-stay-leaf',
            comment: '알림 적재 모듈은 도메인 코드를 import 하지 않는다',
            severity: 'error',
            from: { path: '^src/notifications/' },
            to: { path: '^src/(modules|indexer|relayer|clients)/' },
        },
        {
            name: 'ports-only-no-adapter-import',
            comment: '어댑터 구현체 직접 import 금지 — DI 토큰으로만 주입',
            severity: 'error',
            from: { path: '^src/(modules|indexer)/' },
            to: { path: '^src/clients/.+/adapters/' },
        },
    ],
    options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true },
};