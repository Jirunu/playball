# syntax=docker/dockerfile:1

FROM python:3.12-slim AS runtime

WORKDIR /app

COPY requirements.txt ./
# CPU 전용 torch — EC2엔 GPU가 없어서, sentence-transformers가 기본으로 끌어오는
# CUDA 포함 휠 대신 훨씬 가벼운 CPU 전용 휠을 먼저 깐다. embeddings.py가
# torch.cuda.is_available()로 자동 CPU 폴백하므로 동작엔 문제없다.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt

# 모델 가중치(KURE-v1, ~2.3GB)를 빌드 타임에 미리 받아 이미지에 굽는다 — 컨테이너
# 기동마다 HuggingFace에서 새로 받지 않게. 색인(bulk 임베딩)은 GPU 서버가 이미 끝내
# pgvector에 써두므로, 이 컨테이너는 질문 하나씩 임베딩하는 검색 전용 역할만 한다.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('nlpai-lab/KURE-v1')"

COPY *.py ./
COPY static/ static/

RUN addgroup --system app \
    && adduser --system --ingroup app --home /app app \
    && chown -R app:app /app
USER app

EXPOSE 8010

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/')"]

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8010"]
