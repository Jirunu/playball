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
            name: 'ports-only-no-adapter-import',
            comment: '어댑터 구현체 직접 import 금지 — DI 토큰으로만 주입',
            severity: 'error',
            from: { path: '^src/(modules|indexer)/' },
            to: { path: '^src/clients/.+/adapters/' },
        },
    ],
    options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true },
};