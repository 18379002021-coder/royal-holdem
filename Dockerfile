FROM python:3.13-slim
WORKDIR /app
COPY . /app
ENV PORT=8765
EXPOSE 8765
CMD ["python", "-u", "server.py"]
