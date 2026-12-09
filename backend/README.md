# CipherChat API

The FastAPI backend handles accounts, contacts, one-to-one and group messaging, stories, and call signalling. MongoDB Atlas stores the application data. API documentation is available at `http://localhost:8000/docs`.

## Local development

Run these commands from the backend directory. Keep the existing `.env` if it already has the Atlas URI, database name, and JWT signing key. Otherwise, copy `.env.example` to `.env` and fill in the missing values.

```powershell
uv sync
uv run uvicorn backend.main:app --host localhost --port 8000 --reload --ws-max-size 65536
```

The API checks Atlas connectivity and initializes its indexes on startup. The database account needs permissions to read and write data and create indexes. From the frontend directory, run:

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

Use `http://localhost:3000` for the browser. Keep the frontend URL and API URL on the same site so the browser accepts the session cookies. Configure `FRONTEND_URL` with the exact frontend origin when using a different host or port. A deployed frontend defaults to same-origin `/api` requests, including the WebSocket upgrade. Set `VITE_API_URL` if FastAPI is served at a separate same-site origin. For HTTPS deployments, set `COOKIE_SECURE=true` and expose the API over HTTPS.

The browser uses `/api/ws` for chat events. FastAPI authenticates the browser connection, forwards send, typing, and receipt events over the private TCP connection, and pushes the returned events to the authorized participants. Keep the API at one worker while gateway subscriptions live in the same process.

Network Monitor shows gateway connection counts, application frame totals and bytes, and recent activity for the signed-in account. Its latency check sends a correlated application ping on the current WebSocket. Logs keep event names and diagnostic metadata in memory. They contain no chat content or signalling payloads and clear when the gateway restarts.

## Profile and chat media

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the backend environment. Profile photos accept JPEG, PNG, and WebP up to 5 MB. Each chat message can include one image, video, or document and an optional caption. Images and documents are limited to 10 MB and videos to 25 MB. Supported chat formats are JPEG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, DOCX, XLSX, PPTX, and UTF-8 TXT.

The backend uploads chat files as authenticated Cloudinary assets. Conversation membership is checked before delivery or download. MongoDB stores the attachment metadata and Cloudinary identifiers. A retry reuses the original upload and message identifiers.

## Groups, stories and calls

Groups support up to 50 participants, with owner and admin permissions enforced server-side. An invitation expires after seven days and creating a new link replaces it. A message can have one reaction per member. Sending a different emoji replaces that member's reaction.

The group creation page accepts a name, topic, description, and posting permissions. The optional group photo and banner use the existing Cloudinary credentials. Both accept JPEG, PNG, or WebP up to 5 MB. The photo is cropped to 512 × 512 and the banner to 1280 × 480. Group admins can replace either image from group info.

Stories can contain text, photos, or videos. By default they are visible to the author's saved contacts. The author can also keep a story private. The API excludes expired stories immediately, MongoDB expires their records after 24 hours, and the backend removes their Cloudinary files.

One-to-one voice and video calls use WebRTC and the authenticated messaging socket for signalling. Browsers need microphone or camera permission. The default STUN server helps peers discover a connection. Configure `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` for users whose networks require relaying.

## Account email

When both `MAIL_RELAY_URL` and `MAIL_RELAY_KEY` are configured, signup sends a six-digit verification code valid for ten minutes. A code can be used once, permits five guesses, and can be replaced after one minute. The relay receives an HTTPS POST with a bearer authorization header and a JSON body containing `to`, `subject`, and `text`. It should return a 2xx response after accepting the email. Password recovery sends a separate one-time reset link.
