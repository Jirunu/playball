# S15P21A503-882 결과 — 배포 번들이 비어 나가던 키 누락을 메운다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-882](https://ssafy.atlassian.net/browse/S15P21A503-882) |
| 브랜치 | `bugfix/S15P21A503-882-raffle-entries-build-arg` |
| 계획서 | **없다** — 긴급 수정이고 고칠 자리가 가드 출력으로 확정돼 있었다 |
| 결과 | `VITE_RAFFLE_ENTRIES_ADAPTER` 를 배포 세 자리에 넣었다. **392KB 죽은 번들 → 856KB 정상** |

---

## 0. 개념 정리 — 왜 빌드가 성공하는데 화면이 안 뜨나

어댑터 선택자는 **모듈 최상단**에서 값을 검사하고 틀리면 던진다.

```ts
const adapterName: unknown = import.meta.env.VITE_RAFFLE_ENTRIES_ADAPTER
if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(`VITE_RAFFLE_ENTRIES_ADAPTER 값이 올바르지 않습니다: …`)
}
```

Vite 는 `import.meta.env.VITE_*` 를 **빌드 시점에 인라인**한다. 키가 없으면 `undefined` 가
박히고 조건이 **정적으로 참**이 되어, rollup 이 그 뒤를 도달 불가로 보고 **앱 트리를 통째로
지운다.** 빌드는 오류 없이 성공하고 번들만 껍데기가 된다 (`S15P21A503-747` 과 같은 사고).

## 1. 무엇이 어디서 빠졌나

`-748` 가드가 정본으로 삼는 목록은 다섯이고, **정확히 같아야** 한다.

| 목록 | 상태 |
|---|---|
| `fe/src` 의 `import.meta.env.VITE_*` (정본) | ✅ `raffleEntriesAdapter.ts:7` |
| `fe/.env.example` | ✅ |
| `infra/compose/fe.build.args` | ❌ |
| `fe/Dockerfile` 의 `ARG` | ❌ |
| `fe/Dockerfile` 의 `ENV` 좌변 | ❌ |

### 🔴 CI 와 CD 가 둘 다 죽는다

```
CI (run-ci.sh)      fe.build.args 만 export        → 키 없음 → undefined
CD (run-local-cd.sh) --build-arg 로 전달, 없으면
                     Dockerfile ARG 기본값          → ARG 도 없음 → undefined
```

한쪽만 고쳐서는 안 되는 이유다.

## 2. 실측 대조

배포 인자(`fe.build.args`)를 주입해 같은 조건으로 두 번 빌드했다.

| | 번들 크기 | 음성 표지 `값이 올바르지 않습니다` | 판정 |
|---|---|---|---|
| **수정 전 (develop)** | **392K** | **있음** | 🔴 죽은 번들 |
| 수정 후 | **856K** | 없음 | ✅ 정상 |

음성 표지는 `-748` 이 고른 판정 기준이다 — 값이 올바르면 조건이 정적으로 거짓이 되어 문구까지
제거되고, 틀리면 그 문구만 남는다.

## 3. 코드

**2파일, 3줄 + 주석.**

```
infra/compose/fe.build.args   VITE_RAFFLE_ENTRIES_ADAPTER=http
fe/Dockerfile   ARG           ARG VITE_RAFFLE_ENTRIES_ADAPTER=http
fe/Dockerfile   ENV           VITE_RAFFLE_ENTRIES_ADAPTER=${VITE_RAFFLE_ENTRIES_ADAPTER} \
```

값은 `http` 다 (사용자 결정 2026-09-22). `VITE_NFT_MINTS_ADAPTER` 선례와 같다 —
`.env.example` 은 `mock`, **배포는 `http`**. `fe/.env.example` 은 그대로 뒀다.

`fe.build.args` 주석에 **어댑터를 추가할 때 손댈 다섯 자리**를 적었다. 이번 사고의 원인이
"세 곳을 몰랐다" 이므로, 다음 사람이 목록을 읽을 수 있어야 한다.

## 4. 검증 결과

- [x] `bash infra/jenkins/run-ci.sh fe-build-args` — 수정 전 세 자리 지목 → **수정 후 통과**
- [x] 배포 인자로 FE 빌드 — **856K**, 음성 표지 없음
- [x] 대조군(수정 전) 빌드 — **392K**, 음성 표지 있음
- [x] `fe/Dockerfile` 의 `ENV` 이음줄(`\`) 유지 확인 — 깨지면 뒤 항목이 통째로 누락된다
- [ ] 린트·타입체크 — **대상 아님** (TS 변경이 없다. 설정 파일 두 개다)

## 5. 남은 위험 · 보고

1. 🔴 **이미 배포된 번들이 죽어 있을 수 있다.** `-857` 이 14:10 에 develop 으로 들어갔으므로
   그 뒤 FE CD 가 돌았다면 dev 화면이 비어 있다. 확인:
   `docker exec pred-block-dev-frontend-1 sh -c 'du -sh /usr/share/nginx/html/assets'`
2. **가드는 CI 에서만 돈다.** `-857` 의 MR CI 가 이 실패를 잡았어야 하는데 머지됐다 —
   **FE CI 가 그 MR 에서 실행됐는지 확인이 필요하다.** 안 돌았다면 가드가 아니라 파이프라인
   문제이고 별도 티켓감이다
3. **`fe/.env.example` 은 `mock` 이다.** 로컬에서 실서버를 붙이려면 각자 `fe/.env` 에서 바꾼다
4. **브라우저로 응모 화면을 열어보지 않았다.** 번들이 살아났다는 것까지만 확인했다
