FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# Used only without MONGO_URI
ENV INDEX_STORAGE_DIR=/data/indexes

RUN useradd --create-home appuser && mkdir -p /data && chown -R appuser /data
USER appuser

EXPOSE 8000
# PORT is set by hosts such as Render; 8000 otherwise
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
