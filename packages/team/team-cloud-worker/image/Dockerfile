FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates python3-venv python3-docx python3-openpyxl python3-pil python3-xlsxwriter libreoffice-writer libreoffice-calc \
    libreoffice-impress poppler-utils fonts-dejavu-core fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv --system-site-packages /opt/dsh/venv \
    && /opt/dsh/venv/bin/pip install --disable-pip-version-check --no-cache-dir python-pptx==1.0.2
COPY worker.py /opt/dsh/worker.py
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/opt/dsh/venv/bin/python3", "-I", "-B", "/opt/dsh/worker.py"]
