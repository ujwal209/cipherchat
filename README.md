# CipherChat

CipherChat is a browser-based messaging app with one-to-one chats, groups, stories, and voice and video calling. The frontend uses TanStack Start and pnpm. The FastAPI backend uses uv, MongoDB Atlas, and Cloudinary for media.

## Run locally

Copy `backend/.env.example` to `backend/.env` and provide the required values. See the [backend setup guide](backend/README.md) for the database, email, and media configuration.

Start the API from `backend`:

```sh
uv sync
uv run uvicorn backend.main:app --host localhost --port 8000 --reload --ws-max-size 65536
```

Start the web app from `frontend` in a separate terminal:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [CipherChat](http://localhost:3000) or the [API docs](http://localhost:8000/docs).

## Deploy to Render and Vercel

Use the stable Vercel production URL for the browser and the Render service URL for the API. The default `.vercel.app` and `.onrender.com` domains work together. Vercel rewrites browser requests under `/api` to Render, keeping session cookies on the frontend origin. Live chat opens a separate, authenticated `wss://` connection to Render.

### Render backend

1. For a new service, import the repository as a Blueprint using [render.yaml](render.yaml). The Blueprint starts a single Free web service. For an existing service, set its root directory to `backend` and copy the build command, start command, health check path, and runtime settings from the Blueprint. Keep one instance and one worker because chat subscriptions and call signalling are held in process.
2. In Render, set `FRONTEND_URL` to the exact Vercel production origin, such as `https://your-project.vercel.app`. Set `MONGODB_URI` and `DB_NAME` to your Atlas connection details. Keep `COOKIE_SECURE=true`. The Blueprint generates `JWT_SECRET`. For a manually configured service, use a persistent random signing secret of at least 32 bytes.
3. Add `MAIL_RELAY_URL` and `MAIL_RELAY_KEY` for verification codes and password recovery. Add `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` for profiles, group artwork, stories, and attachments. The [backend setup guide](backend/README.md) describes the mail relay and TURN settings.
4. Add the service's outbound IP ranges to the Atlas network access list, then confirm the Render URL returns `{"status":"ok"}` at `/api/health`. [Render outbound IPs](https://render.com/docs/outbound-ip-addresses)

The Free instance can take about a minute to respond after idling. [Render Free instances](https://render.com/docs/free)

### Vercel frontend

1. Import the same GitHub repository, set the root directory to `frontend`, and select TanStack Start with Node.js 24.x. Leave the build and output directory settings on their framework defaults. [Vercel TanStack Start guide](https://vercel.com/kb/guide/deploy-a-tanstack-start-app-to-vercel)
2. Set `ENABLE_EXPERIMENTAL_COREPACK=1` and leave the Install Command on its default so Corepack selects the pinned `pnpm` version. Vercel builds use `https://cipherchat-qkjh.onrender.com` by default. If you use a different Render service, set `RENDER_API_ORIGIN` to its HTTPS origin without an `/api` suffix. [Vercel package manager settings](https://vercel.com/docs/builds/configure-a-build#corepack)

3. Confirm `/api/health` works at the Vercel URL too. Use that same production URL for signup and sign-in. To exercise messaging, open Network Monitor after signing in and check that the WebSocket reaches the ready state and returns a latency sample.

The existing Render service at `cipherchat-qkjh.onrender.com` accepts any frontend domain using the same-origin API rewrite. That lets preview domains request a one-time WebSocket ticket. Direct cross-origin cookie requests still use the configured allowlist. `FRONTEND_URL` sets the origin for password reset links.

The landing and authentication photography is original [generated imagery](docs/imagery.md).
