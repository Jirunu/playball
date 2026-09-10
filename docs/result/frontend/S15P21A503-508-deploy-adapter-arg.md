# S15P21A503-508 — 배포 번들이 로드 중 죽는 문제 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-508](https://ssafy.atlassian.net/browse/S15P21A503-508) |
| 브랜치 | `fix/S15P21A503-508-deploy-adapter-arg` |
| 계획서 | [S15P21A503-508-deploy-adapter-arg.md](../../plan/frontend/S15P21A503-508-deploy-adapter-arg.md) |
| 결과 | `fe/Dockerfile` 에 어댑터 ARG 한 줄을 더해 **배포 번들이 뜨게 했다.** 배포 CD 와 같은 명령으로 이미지를 빌드해 확인했다 |

---

## 0. 개념 — 왜 env 하나가 빠지면 화면이 통째로 죽는가

프론트의 어댑터 선택은 **모듈이 로드될 때** 결정된다.

```ts
// fe/src/features/raffle-events/adapters/raffleEventsAdapter.ts
const adapterName: unknown = import.meta.env.VITE_RAFFLE_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(`VITE_RAFFLE_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". …`)
}
```

던지는 것이 **의도**다 — 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
나오는" 상황을 한나절 헤맨다. 그런데 이 모듈을 `app/routes.tsx` 가 import 하므로, 값이 없으면
**라우트 트리 전체가 로드되지 못하고 화면이 빈 채로 남는다.**

그리고 Vite 는 `import.meta.env` 를 **빌드 시점에 문자열로 인라인**한다. 그래서 컨테이너에
환경변수를 넣어 준다고 고쳐지지 않는다 — **이미 번들에 `undefined` 가 박혀 있다.**

## 1. 무엇이 잘못돼 있었나

`fe/.env.example` 과 `fe/Dockerfile` 의 목록이 어긋나 있었다.

| | `VITE_RAFFLE_EVENTS_ADAPTER` |
|---|---|
| `fe/.env.example` | ✅ 있음 |
| `fe/Dockerfile` ARG | ❌ **없음** |

`fe/Dockerfile` 주석은 이미 이 위험을 정확히 경고하고 있었다.

> *"Keep this list in sync with `fe/.env.example`. The adapter selectors throw on an unknown
> value, so a missing ARG here does not degrade gracefully: the variable is inlined as
> `undefined` and the deployed bundle fails while loading, leaving a blank page. Runtime
> environment variables cannot fix it after the build."*

즉 **경고문은 있었고 목록 동기화만 빠졌다.** 응모 어댑터 계열(S15P21A503-374)이 들어올 때
`.env.example` 만 갱신됐다.

## 2. 발견 경로 — 로컬에서 같은 사고를 먼저 맞았다

S15P21A503-434 를 실서버로 검증하려고 `develop` 을 최신화했더니 **화면이 통째로 백지가 됐다.**

```text
Uncaught Error: VITE_RAFFLE_EVENTS_ADAPTER 값이 올바르지 않습니다: "undefined"
  at adminRaffleEventsAdapter.ts:11
```

로컬 원인은 내 `fe/.env` 에 그 키가 없어서였다(`.env` 는 gitignore 라 `.env.example` 이
갱신돼도 각자 파일은 그대로다). 한 줄 더해 해결했지만, **그 시점에 Dockerfile 을 열어 보니
같은 키가 거기에도 없었다** — 배포는 `.env` 로 고칠 수 없으므로 그쪽이 진짜 결함이다.

## 3. 구조 — 무엇을 건드렸나

```text
fe/Dockerfile
├─ ARG VITE_RAFFLE_EVENTS_ADAPTER=http     🆕 (다른 어댑터와 같은 기본값)
└─ ENV … VITE_RAFFLE_EVENTS_ADAPTER=${…}   🆕 (빌드 단계로 전달)
```

두 줄이다. 기본값을 `http` 로 둔 것은 나머지 어댑터와 같다 — 배포본은 실서버에 붙는 것이
정상 상태다.

## 4. 검증

### 4-1. 목록이 어긋나지 않는다

```bash
comm -23 <(grep -oE "^VITE_[A-Z_]*" fe/.env.example | sort -u) \
         <(grep -oE "ARG VITE_[A-Z_]*" fe/Dockerfile | sed 's/ARG //' | sort -u)
```

차집합이 **비었다.** `.env.example` 의 모든 `VITE_` 키가 Dockerfile 에 있다.

### 4-2. 배포와 같은 조건으로 빌드해 띄웠다

**`--build-arg` 를 넘기지 않았다** — 배포 CD(`infra/jenkins/run-local-cd.sh`)가 넘기지 않으므로
같은 조건으로 재현해야 의미가 있다.

```bash
docker build -f fe/Dockerfile --target runtime -t pred-block-fe:local-verify .
docker run -d --name fe-verify -p 8080:80 pred-block-fe:local-verify
```

| 확인 | 결과 |
|---|---|
| `GET /` | **200** |
| 번들 | `/assets/index-DhbWt08a.js` 로드됨 |
| 헤더 | `예측 시스템 · 예측 · 응모 · 로그인 · 회원가입` |
| 본문 | `예측 시스템 / KBO 경기 결과를 예측하고 참가하는 블록체인 기반 플랫폼입니다.` |
| **콘솔 오류** | **0건** |

고치기 전이라면 같은 명령으로 빌드한 번들이 `Uncaught Error` 로 죽어 **본문이 빈 채로**
남았을 자리다.

### 4-3. 정적 검사

이 티켓은 **TypeScript·소스 변경이 없다**(Dockerfile 두 줄). `typecheck`·`lint` 실행 대상이
아니지만, 같은 브랜치의 이미지 빌드가 `pnpm --filter fe build` 를 포함하므로 **빌드가 통과한
것으로 대신 확인됐다.**

## 5. 아직 안 끝난 것 / 남은 위험

* 🔴 **`infra/jenkins/run-local-cd.sh` 가 `--build-arg` 를 하나도 넘기지 않는다.** 그래서
  `/etc/pred-block/*.env` 에 `VITE_*` 값을 적어도 번들에 반영되지 않는다. Vite 가 빌드 시점에
  인라인하므로 런타임 env 로는 고칠 수 없다. **인프라 파일이라 별도 티켓·담당자가 필요하다**
* **`VITE_CHAIN_ID` 기본값이 `31337` 이다.** 배포 백엔드가 Polygon Amoy(80002)를 보고 있으면
  지갑 검사가 네트워크 불일치로 막는다. 어디에 맞출지는 **배포 환경이 확정된 뒤** 정할 일이라
  이 티켓에서 바꾸지 않았다
* **다음에 또 빠질 수 있다.** 지금은 사람이 두 목록을 맞춰야 하고, 어긋나도 빌드가 통과한다.
  §4-1 의 대조를 CI 검사로 넣으면 막을 수 있다 — 별도 판단이 필요하다
* **배포된 화면을 직접 보지 못했다.** 외부 접속 주소가 저장소에 없다. `infra/CI-CD.md` 기준
  dev 는 호스트 Nginx `8001`, prod 는 `8000` 이고 호스트 주소는 서버 설정에만 있다.
  로컬에서 배포 이미지를 빌드해 확인한 것까지가 이 티켓의 검증 범위다
* `VITE_API_BASE_URL` 이 빈 값인 것은 **결함이 아니다.** 호스트 Nginx 가 `/api/v1/` 를
  백엔드로 넘기므로 같은 오리진 요청이 맞다. 컨테이너만 단독으로 띄우면 405 가 나오지만
  배포 환경에서는 문제가 되지 않는다 (검증 중 한 번 결함으로 오판했다가 문서를 읽고 정정했다)
