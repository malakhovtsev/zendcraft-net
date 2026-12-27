# Local development

The Node version is pinned in [`.nvmrc`](../.nvmrc).

```bash
# API on http://localhost:4000 (set JAVA_SERVER_HOST / JAVA_SERVER_PORT in backend/.env)
cd backend && npm install && npm run dev

# Site on http://localhost:3000 (/api is proxied to the backend)
cd frontend && npm install && npm run dev
```

To run the API from the same image Lambda runs:

```bash
docker build -t zendcraft-api backend
docker run --rm -p 3000:3000 --env-file backend/.env zendcraft-api   # http://localhost:3000/api/servers
```

Backend tests: `cd backend && npx vitest run`. Before working on the repo, read [AGENTS.md](../AGENTS.md).
