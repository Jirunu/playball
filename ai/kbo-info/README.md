# KBO 기록실 (진행중)

> 원본: [LBang98/kbo-info](https://github.com/LBang98/kbo-info)

## 실행 전 환경변수 설정 (필수)

이 프로젝트는 원래 DB 비밀번호, OAuth 시크릿, API 키가 `application.yml`/
`naver.properties`에 평문으로 하드코딩돼 있었다. 전부 환경변수 참조로
교체했다. `spring-dotenv` 의존성을 추가해뒀으니 프로젝트 루트의 `.env`
파일이 실행 시 자동으로 로드된다.

```bash
cp .env.example .env   # 이미 .env는 만들어져 있음 — 값만 채우면 됨
```

| 환경변수 | 용도 |
|---|---|
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD` | MySQL 접속 정보 |
| `GMS_KEY`, `GMS_BASE_URL`, `GMS_MODEL` | GMS 연동 |
| `NAVER_NEWS_CLIENT_ID`, `NAVER_NEWS_CLIENT_SECRET` | 네이버 뉴스 검색 API |
| `NCP_ACCESS_KEY`, `NCP_SECRET_KEY` | 네이버클라우드 오브젝트 스토리지 |

카카오/네이버 OAuth 로그인 기능은 제거되어 더 이상 필요한 환경변수가 아닙니다.

## 로컬 실행 (Docker)

로컬에 이미 떠 있는 MySQL(포트 3306)에 앱 컨테이너가 `host.docker.internal`로 접속합니다.
`.env`의 `DB_USERNAME`/`DB_PASSWORD` 계정이 해당 MySQL에 미리 만들어져 있어야 합니다.

```bash
docker compose up --build
```

`http://localhost:8000` 에서 확인.

⚠️ 기존에 하드코딩돼 있던 값들은 원작자의 실제 계정 정보로 보이므로
**재사용하지 말고, 각자 새로 발급받은 값을 사용할 것.**

**KBO 기록실**은 KBO 리그의 선수별 상세 통계와 경기 관련 정보를 자동으로 수집하고 제공하는 웹 애플리케이션입니다. Spring과 React를 기반으로 개발되었으며, 크롤링 및 다양한 API를 통해 최신 데이터를 사용자에게 제공합니다.

## 기술 스택

| **Backend**     | **Frontend**    | **Data Handling** | **APIs**           |
|-----------------|-----------------|-------------------|--------------------|
| ![Spring](https://img.shields.io/badge/Spring-6DB33F?style=for-the-badge&logo=spring&logoColor=white) | ![React](https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=white) | ![Axios](https://img.shields.io/badge/Axios-5A29E4?style=for-the-badge&logo=axios&logoColor=white)  | ![Weather API](https://img.shields.io/badge/Weather%20API-00897B?style=for-the-badge&logo=weather&logoColor=white) |
| ![Java](https://img.shields.io/badge/Java-007396?style=for-the-badge&logo=java&logoColor=white)     | ![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=white) | ![Web Crawling](https://img.shields.io/badge/Web%20Crawling-4285F4?style=for-the-badge&logo=web-crawling&logoColor=white) | ![Naver News API](https://img.shields.io/badge/Naver%20News%20API-03C75A?style=for-the-badge&logo=naver&logoColor=white) |


## 주요 기능

### 1. 선수별 데이터 수집 및 갱신
- **크롤링**을 통해 각 선수의 상세 통계 및 기록 데이터를 자동으로 수집하고 정기적으로 갱신하여 최신 정보를 유지합니다.
- 수집된 데이터를 바탕으로 통계 분석을 수행하여 선수들의 기록을 쉽게 확인할 수 있습니다.

### 2. 실시간 날씨 정보 제공
- **날씨 API**를 활용하여 각 경기장별 실시간 날씨 정보를 제공합니다.
- 경기 일정 및 예보를 확인하고 날씨에 따른 경기 변동 사항을 빠르게 파악할 수 있습니다.

### 3. 최신 뉴스 제공
- **Naver News API**를 이용하여 KBO 관련 최신 기사 및 뉴스를 실시간으로 제공합니다.
- 최신 경기 소식, 선수 인터뷰 등을 신속하게 확인할 수 있습니다.
