# syntax=docker/dockerfile:1

FROM python:3.12-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium chromium-driver \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && python -m playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

COPY schedule_server.py boxscore_service.py kbo_teamrank.py pregame_preview_service.py ./
COPY static/ static/

# /dataset 을 미리 만들어 app 에게 넘긴다.
#
# kbo_teamrank.py 가 **모듈 최상단에서** DATASET_DIR.mkdir() 를 부른다. 그 경로는
# Path(__file__).parent.parent / "dataset" 이라, 저장소에서는 ai/dataset 이지만
# 이미지에서는 파일이 /app 에 있으므로 **/dataset** 이 된다. 비루트 app 사용자는
# 루트에 디렉터리를 만들 수 없어 import 자체가 PermissionError 로 죽는다.
#
# /teamrank 가 부르는 collect_current_season() 은 이 디렉터리를 쓰지 않는다 — 쓰는 것은
# 일괄 수집 함수뿐이다. 그래서 볼륨을 붙이지 않고 컨테이너 안에 두는 것으로 충분하다.
RUN addgroup --system app \
    && adduser --system --ingroup app --home /app app \
    && mkdir -p /dataset \
    && chown -R app:app /app /ms-playwright /dataset

USER app
EXPOSE 8020

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8020/docs')"]

CMD ["python", "schedule_server.py"]
