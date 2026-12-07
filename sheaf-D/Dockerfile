# syntax=docker/dockerfile:1
# Builds for linux/amd64 and linux/arm64 (Apple Silicon, Raspberry Pi 4/5 on a 64-bit
# OS, Ampere and Graviton servers). See "Other CPUs" in the README.

# The Word editor: WordCraft (github.com/storytold/wordcraft, MIT OR Apache-2.0) compiled to
# WebAssembly. Keep WORDCRAFT_REV in step with Sheaf/public/wordcraft/REVISION. The output is
# the same on every CPU, so this runs on the build machine's own architecture too. It is the
# slowest stage by far (15 to 25 minutes the first time); Docker caches it after that.
FROM --platform=$BUILDPLATFORM rust:1-bookworm AS wordcraft
ARG WORDCRAFT_REV=07f977372d3767e4abf7f3b0cc77c351289013f2
RUN rustup target add wasm32-unknown-unknown \
 && cargo install trunk --version 0.22.1 --locked
RUN git clone https://github.com/storytold/wordcraft /src \
 && git -C /src checkout "$WORDCRAFT_REV"
WORKDIR /src/apps/wordcraft-web
RUN trunk build --release \
 && cp /src/LICENSE-MIT /src/LICENSE-APACHE /src/NOTICE /src/dist/web/ \
 && echo "$WORDCRAFT_REV" > /src/dist/web/REVISION \
 && rm -f /src/dist/web/.trunk-lock

# Build the web app. Its output is plain HTML, CSS and JS, the same on every CPU, so this
# stage always runs on the build machine's own architecture, even when cross-building.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci --workspace web --include-workspace-root
COPY design design
COPY web web
COPY --from=wordcraft /src/dist/web web/public/wordcraft
RUN npm run build --workspace web

# Runtime: the server plus every tool it shells out to. Every package below exists for
# both amd64 and arm64 in Debian, and pip finds arm64 wheels for the Python libraries.
FROM node:22-bookworm-slim

# Extra Tesseract language packs, space separated. English is always there.
# Example: docker compose build --build-arg OCR_LANGS="deu fra spa"
ARG OCR_LANGS="deu fra spa ita por nld"

# Offline translation (Argos Translate) is optional because each language adds a few hundred
# MB, plus a CPU build of PyTorch. Two-letter codes, space separated. DeepL needs none of this.
# Example: TRANSLATE_LANGS="es fr de" docker compose up -d --build
ARG TRANSLATE_LANGS=""

# LaTeX to PDF uses TeX Live (pdfLaTeX, XeLaTeX, LuaLaTeX and latexmk), about 400 MB.
# Build with LATEX=false to leave it out; the tool then says it isn't available.
ARG LATEX=true
ENV ARGOS_PACKAGES_DIR=/opt/argos/packages \
    ARGOS_DEVICE_TYPE=cpu
COPY server/py/install_argos.py /tmp/install_argos.py

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      qpdf ghostscript poppler-utils \
      ocrmypdf tesseract-ocr tesseract-ocr-eng \
      $(for l in $OCR_LANGS; do echo "tesseract-ocr-$(echo "$l" | tr '_' '-')"; done) \
      libreoffice-writer libreoffice-calc libreoffice-impress libreoffice-draw \
      chromium \
      python3 python3-pip python3-pil libraqm0 \
      fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-cjk \
      fonts-crosextra-carlito fonts-crosextra-caladea \
      tini ca-certificates \
      $(if [ "$LATEX" = "true" ]; then echo texlive-latex-base texlive-latex-recommended texlive-latex-extra \
          texlive-fonts-recommended texlive-xetex texlive-luatex texlive-bibtex-extra texlive-science \
          texlive-lang-greek texlive-lang-cyrillic latexmk lmodern biber fonts-noto-extra; fi) \
 && pip3 install --no-cache-dir --break-system-packages pdf2docx pdfplumber openpyxl deepl \
 && if [ -n "$TRANSLATE_LANGS" ]; then \
      pip3 install --no-cache-dir --break-system-packages torch --index-url https://download.pytorch.org/whl/cpu \
   && pip3 install --no-cache-dir --break-system-packages argostranslate \
   && mkdir -p "$ARGOS_PACKAGES_DIR" \
   && python3 /tmp/install_argos.py $TRANSLATE_LANGS \
   && chmod -R a+rX /opt/argos; \
    fi \
 && rm -f /tmp/install_argos.py \
 && apt-get purge -y python3-pip \
 && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/* /root/.cache

WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace server --include-workspace-root && npm cache clean --force
COPY server server
COPY --from=web /app/web/dist web/dist

# The node image ships an unprivileged "node" user (uid 1000).
RUN mkdir -p /work && chown node:node /work
USER node

ENV NODE_ENV=production \
    PORT=8080 \
    WORK_DIR=/work \
    CHROMIUM_BIN=/usr/bin/chromium \
    HOME=/home/node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["tini", "--"]
CMD ["npm", "run", "start", "--workspace", "server"]
