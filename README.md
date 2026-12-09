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

The landing and authentication photography is original [generated imagery](docs/imagery.md).
