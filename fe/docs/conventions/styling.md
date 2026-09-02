# Styling Socket Contract

## Status

Tailwind CSS 4 사용은 확정되었다. 컬러, 타이포그래피, spacing, radius, elevation, breakpoint는 확정되었고 [`design-system.md`](./design-system.md)를 따른다. 공용 UI 컴포넌트 규격, animation, 아이콘 세트는 아직 결정되지 않았다.

이 문서의 **스타일 소켓**은 라이브러리나 특정 컴포넌트를 뜻하지 않는다. 기능의 의미와 동작은 안정적으로 구현하되, 미확정 시각 표현을 좁은 교체 지점에 격리하는 임시 개발 계약이다. 디자인이 확정되면 이 문서를 새 규칙으로 갱신하고 필요한 경우 ADR에 결정 근거를 기록한다.

## What To Build Now

- 시맨틱 HTML, 올바른 heading 순서, label, 키보드 조작, focus 상태와 접근 가능한 이름을 구현한다.
- 성공, 빈 결과, 로딩, 오류, 권한 부족, 인증 만료와 disabled 상태를 텍스트나 아이콘 등 색상 이외의 수단으로도 구분한다.
- 콘텐츠 흐름에 필요한 최소 레이아웃과 작은 화면 대응을 구현한다. 긴 문자열, 확대와 오류 메시지로 레이아웃이 깨지지 않아야 한다.
- Tailwind utility는 컴포넌트의 표시 영역 가까이에 둔다. 화면의 데이터 처리, API 호출, 권한 판단 또는 도메인 계산에 class 문자열을 섞지 않는다.
- 임시 스타일이 필요한 경우 해당 컴포넌트 안에 국소화하고, 임시값임을 알리기 위한 별도 token이나 주석을 대량으로 만들지 않는다.

## Socket Boundaries

시각 표현을 교체할 가능성이 있는 부분은 다음 순서로 경계를 정한다.

1. 한 곳에서만 쓰이면 해당 컴포넌트의 markup과 Tailwind utility 안에 둔다.
2. 동일한 의미와 상호작용이 두 곳 이상에서 실제로 반복되면 작은 UI 컴포넌트로 추출한다.
3. 외부에서 시각 차이를 선택해야 하면 `success`, `warning`, `danger` 같은 의미 기반 variant를 사용한다. `blue`, `roundedLarge`처럼 현재 모양을 API로 만들지 않는다.
4. 외부 레이아웃과 결합해야 하는 leaf UI에만 `className` 확장 지점을 둔다. 내부 자식의 selector나 DOM 순서는 공개 계약으로 간주하지 않는다.

예를 들어 업무 상태는 `status: 'open' | 'closed'`로 유지하고, 그 상태를 어떤 색과 아이콘으로 표현할지는 표시 컴포넌트가 맡는다. API 응답이나 도메인 모델에 Tailwind class를 저장하지 않는다.

## Deferred Decisions

다음 항목은 합의 전까지 확정하거나 공용화하지 않는다.

- Button, Input, Card, Modal 등의 공용 variant API
- animation
- icon set

확정된 토큰은 [`design-system.md`](./design-system.md)를 따른다. 그 문서에 없는 색·크기·간격 값을 임의로 만들지 않는다. 단일 사용처의 임시 utility 조합을 디자인 표준이라고 설명하지 않는다.

> dark mode는 **만들지 않는 것으로 확정**되었다. 미확정 항목이 아니다 — [`design-system.md`](./design-system.md) 참고.

## Review Checklist

- 기능과 상태를 CSS 없이도 의미 있게 이해하고 조작할 수 있는가?
- 업무 로직, API 타입 또는 저장 데이터가 Tailwind class나 임시 색상명에 의존하지 않는가?
- 공용화한 스타일은 실제 반복 사용 또는 명확한 의미 계약이 있는가?
- `className`이나 selector가 불필요하게 컴포넌트 내부 구조를 노출하지 않는가?
- 작은 화면, 긴 텍스트, 확대, focus, disabled 및 비동기 상태를 확인했는가?
- spacing을 8단계 안에서 골랐는가? (Tailwind가 임의 배수를 생성하므로 **설정으로 막히지 않는다**)
- 새로 쓴 색·크기·간격 값이 [`design-system.md`](./design-system.md)에 있는가?
- 이번 변경이 새로운 디자인 결정을 만들었다면 합의와 문서 갱신이 함께 이루어졌는가?

## When Design Is Decided

디자인 결정이 내려지면 결정된 범위만 다음 순서로 반영한다.

1. 토큰과 공용 UI API의 이름을 시각값이 아닌 의미 기준으로 합의한다.
2. 되돌리기 어렵거나 여러 영역에 영향을 주는 결정은 저장소 규칙에 따라 ADR로 남긴다.
3. `src/index.css`와 필요한 공용 컴포넌트에 결정된 토큰을 적용한다.
4. 기존 국소 utility를 한 번에 전면 교체하지 말고, 관련 화면 단위로 마이그레이션하고 검증한다.
5. 이 문서의 미확정 목록과 임시 계약을 실제 결정에 맞게 삭제하거나 갱신한다.
