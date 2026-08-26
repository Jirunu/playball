module.exports = {
    forbidden: [
        {
            name: 'no-cross-module-import',
            comment: '모듈 간 직접 import 금지 — ID로 참조',
            severity: 'error',
            from: { path: '^src/modules/([^/]+)/' },
            to: { path: '^src/modules/(?!\\1)[^/]+/' },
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