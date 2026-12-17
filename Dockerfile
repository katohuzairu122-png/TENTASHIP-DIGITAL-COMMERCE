FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app TCDC_ENV=staging
WORKDIR /app
COPY requirements.txt requirements-runtime-rehearsal.txt ./
RUN pip install --no-cache-dir -r requirements-runtime-rehearsal.txt && useradd --system --uid 10001 --create-home tcdc
COPY tcdc/ tcdc/
COPY migrations/ migrations/
COPY postgres_migrations/ postgres_migrations/
COPY docs/IPT01-IMPORT-MANIFEST.json docs/IPT-MIGRATION-EXTENSIONS.json docs/
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["python","-m","tcdc.container_rehearsal"]
