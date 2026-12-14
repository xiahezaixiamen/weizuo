FROM python:3.13-slim
WORKDIR /app/local
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TOKENIZERS_PARALLELISM=false
COPY requirements.txt embedding.txt ./
COPY wheels/ /wheels/
RUN pip install --no-cache-dir --no-index --find-links=/wheels -r requirements.txt && pip install --no-cache-dir --no-index --no-deps --find-links=/wheels -r embedding.txt
COPY server.py workspace.py memory.py health.py ./
USER 65534:65534
CMD ["python", "server.py"]
