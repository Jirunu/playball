# 실시간 중계 기능 — FE/BE 연동 가이드

이 문서는 `ai/kbo-web-prototype`의 실시간 중계 기능을 실제 서비스(`fe/`, `be/`)에
연동할 때 필요한 작업을 정리한다. 구현 순서가 아니라 **판단이 필요한 지점 + 무엇을
어디로 옮길지**에 초점을 둔다.

## 0. 먼저 정정 — 이거 목데이터 전용이 아니다

`lib/kbo/api.ts`가 `https://api-gw.sports.naver.com`(네이버 스포츠, 비공식 공개 API)을
직접 호출해서 **실제 KBO 경기 일정과 실시간 텍스트 중계를 가져온다.** 목업(`demo/mock.ts`)은
라이브 경기가 없는 시간대에도 화면을 시연할 수 있게 만든 데모용 폴백일 뿐이고, 실제
데이터 경로는 이미 동작한다 (`app/page.tsx`에서 select에 실제 경기 목록이 뜨고, 선택하면
`app/api/relay/[gameId]/route.ts`가 네이버 API를 그대로 중계함).

**즉 "연동"은 새 데이터 파이프라인을 만드는 게 아니라, 이미 동작하는 이 서버사이드 fetch+정규화
로직을 BE로 옮기는 작업에 가깝다.**

## 1. 판단이 필요한 것 — 코딩 전에 결정

### 1-1. 네이버 비공식 API를 실제 서비스에서 써도 되는가 — ✅ 결정됨: 그대로 쓴다

`lib/kbo/api.ts` 주석에 "개인 프로젝트/프로토타입" 전제가 명시돼 있다
(`UA = "kbo-web-prototype/0.1 (+personal project; prototype)"`). 비공식 API라 아래
리스크는 남아 있다:

- API가 예고 없이 바뀌거나 막힐 수 있음 (실제로 `fetchSchedule`의 주석에 "date= 단일
  파라미터는 무공지 폐기됨"이라는 이력이 있음 — 한 번 겪은 일)
- 약관/rate limit 관련 공식 입장이 없음

**결정**: 위 리스크를 감수하고 **이 API를 그대로 쓰기로 확정**했다. 정식
유료 데이터 공급자 전환은 하지 않는다. BE 이식 시(3번) API 응답이 바뀌거나 막히는
경우에 대비한 에러 처리·로깅 정도는 넣어두는 게 안전하다 (지금 `HttpError`가 이미
상태코드·본문 일부를 포함해 던지므로 그 정보를 로그에 남기면 충분해 보임).

### 1-2. 어디서 네이버 API를 호출할 것인가

`lib/kbo/api.ts`에 `import "server-only"`와 "브라우저에서 직접 호출하면 CORS로 막히므로
반드시 서버에서만 import"라는 주석이 있다 — **브라우저(FE)가 직접 호출할 수 없다.**
그래서 서버 쪽 프록시가 필요한데, 후보는:

- **BE(NestJS)에 새 모듈로 이식** (권장) — `be/src/modules/`에 있는 다른 모듈들과 같은
  패턴으로 관리되고, 인증·레이트리밋 등 BE의 기존 공통 인프라를 그대로 쓸 수 있음
- FE의 서버 사이드 레이어(예: Vite SSR/BFF)에 두기 — 지금 FE 스택(Vite)이 이런 용도로
  쓰이고 있는지 확인 필요, 없으면 새로 만들어야 함

이 문서 이후 내용은 **BE로 이식하는 것을 전제**로 작성했다 (프로젝트가 BE/FE 역할을
명확히 분리하는 구조라 자연스러운 선택).

## 2. 지금 코드 구조 (정리 완료, 이 문서 작성 시점 기준)

```
ai/kbo-web-prototype/
├── app/                      # Next.js 데모 하네스 — 포팅 대상 아님
│   ├── page.tsx              # 데모 페이지 (select로 실제 경기/목업 전환)
│   └── api/
│       ├── schedule/route.ts       # 실제 네이버 일정 API 프록시
│       └── relay/[gameId]/route.ts # 실제 중계 API 프록시 + 목업 3종 분기
├── components/               # 포팅 대상 아님 — FE가 디자인을 새로 함(2026-09-07 결정).
│   ├── LiveScoreboard.tsx    # 화면 구성·데이터 필드 참고용으로만 봄
│   ├── InningPlayByPlay.tsx
│   ├── LineupTable.tsx
│   ├── Boxscore.tsx
│   ├── StrikeZoneChart.tsx
│   ├── WinRateBar.tsx
│   └── *.module.css
├── demo/                     # 포팅 대상 아님 — 데모/시연 전용
│   ├── mock.ts               # 라이브 경기 없을 때 보여줄 목업 3종
│   └── MockPlaybackControls.tsx
└── lib/kbo/                  # 핵심 — api.ts는 BE로, 나머지는 FE로 포팅
    ├── api.ts                # ⭐ 네이버 fetch + 정규화 로직 — BE 이식 대상
    ├── types.ts              # 타입 정의 — FE/BE 양쪽에 필요 (공유 또는 각자 복제)
    ├── teamColors.ts         # 팀 컬러 매핑 — FE 포팅
    ├── highlights.ts         # 하이라이트 판정 로직 — FE 포팅
    └── playerPhoto.ts        # 선수 사진 URL 헬퍼 — FE 포팅
```

`app/`과 `demo/`는 데모 하네스라서 실제 서비스로 포팅되지 않는다. **`lib/kbo/api.ts`(BE
이식 대상)와 `lib/kbo/types.ts`(응답 데이터 형태 참고)만 실질적인 이식 대상이다.**
`components/`는 UI를 그대로 옮기지 않는다 — FE가 디자인을 새로 하기로 했다
(2026-09-07 결정). 다만 어떤 필드를 화면에 쓰는지(이닝별 중계, 스트라이크존, 라인업 등)
파악할 때 참고 자료로는 유효하다.

## 3. BE 작업

1. `docs/api_convention.md`(§1)에 맞춰 엔드포인트 설계 — `api/v1` prefix, kebab-case 복수형
   리소스명, 동사 URL 금지 원칙을 따르면:
   - `GET /api/v1/live-games?date=YYYY-MM-DD` ← `fetchSchedule`
   - `GET /api/v1/live-games/{gameId}/relay` ← `fetchRelay` + `normalize`
2. `lib/kbo/api.ts`의 로직을 새 BE 모듈(예: `be/src/modules/live-games/`)로 이식:
   - `fetchSchedule`, `fetchRelay`, `normalize`와 그 하위 헬퍼 함수들 그대로 포팅 가능
     (순수 함수라 프레임워크 의존 없음)
   - **인메모리 캐시(`jsonCache`, `CACHE_TTL_MS = 3000`)는 프로토타입 스코프용**이라는
     주석이 이미 있음 — BE가 여러 인스턴스로 스케일아웃되면 인스턴스별로 따로 캐시되므로,
     운영에선 Redis 등 공유 캐시로 교체 검토 필요
3. `lib/kbo/types.ts`의 타입 정의를 BE DTO로 변환
4. 비공식 API를 그대로 쓰기로 했으니(1-1), 응답 실패·형식 변경에 대비한 에러 로깅을
   넣어둔다 (`HttpError`가 상태코드·본문 일부를 이미 갖고 있으니 그대로 로그에 남기면 됨).
   향후 데이터 소스를 교체해야 할 상황이 오더라도 `fetchSchedule`/`fetchRelay`가 이미
   함수 단위로 분리돼 있어 교체 자체는 어렵지 않음

## 4. FE 작업 — 디자인은 새로 함 (2026-09-07 결정, 프로토타입 UI 포팅 안 함)

FE는 `components/*.tsx`의 UI를 그대로 가져다 쓰지 않고 **디자인을 처음부터 새로 만든다.**
그래도 이식되는 건 "데이터가 어떤 형태로 오는가"이지, 화면 자체는 아니다.

1. `fe/AGENTS.md` 컨벤션대로 `fe/src/app/api/`에 BE 엔드포인트(3번)를 호출하는 클라이언트
   함수 추가 (컴포넌트에서 직접 `fetch` 금지)
2. `fe/src/features/`에 새 feature 폴더 생성 (예: `live-broadcast/`), **새 디자인으로
   컴포넌트를 처음부터 작성**
3. `lib/kbo/types.ts`를 **응답 데이터 계약 참고 자료**로만 사용 — `NormalizedGame`,
   `InningPlayGroup`, `LineupSlot` 등의 필드 구성을 보고 새 디자인에 어떤 데이터가
   필요한지 파악하되, 타입/컴포넌트 파일 자체를 복사하지는 않는다
4. `teamColors.ts`(팀 컬러 매핑), `playerPhoto.ts`(선수 사진 URL 헬퍼), `highlights.ts`
   (하이라이트 판정 로직)는 **새 디자인에서도 필요하면** 그대로 포팅 가능 — 이 셋은
   화면 로직이 아니라 데이터 가공 로직이라 디자인 변경과 무관
5. 폴링(주기적으로 BE 엔드포인트를 호출해 갱신)은 새로 짤 것 — 프로토타입의 폴링 간격
   (`CACHE_TTL_MS = 3000`, 3초)은 참고치로만 사용

## 5. 검증

- [ ] BE 새 엔드포인트가 실제 네이버 API를 거쳐 정규화된 응답을 반환하는지 확인
- [ ] FE에서 실제 라이브 경기 중일 때 스코어보드가 폴링으로 갱신되는지 확인
- [ ] 라이브 경기가 없는 시간대 처리 방식 결정 (프로토타입의 목업 폴백을 실제 서비스에도
      쓸지, 아니면 "진행 중인 경기 없음" 안내로 대체할지 — 목업을 실제 서비스에 노출하는
      건 사용자 혼동을 일으킬 수 있어 재검토 권장)
- [ ] BE 캐시 전략이 다중 인스턴스 환경에서도 유효한지 확인

## 하지 않은 것 (이 문서 작성 시점)

- FE(`fe/`), BE(`be/`) 실제 코드는 건드리지 않았다 — 이번 작업은 `ai/kbo-web-prototype`
  내부 구조 정리(포팅 경계를 명확히 하기 위한 `demo/` 폴더 분리)까지만 진행했다.
- 1-1(비공식 API 사용 여부)은 결정 완료(그대로 사용). 1-2(BE vs 다른 프록시)는 아직
  팀 논의가 필요해 보여 이 문서에 결정 없이 선택지만 남겼다.
