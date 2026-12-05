# Good Venture — Social Event Management API

Backend REST API for **Good Venture**, a community-driven platform where people create, join, and manage social service events such as winter clothes distribution, blanket drives, tree plantation, cleanup campaigns, food distribution, and donation camps.

The frontend is a separate Next.js application. This repository contains the Express + MongoDB API.

## Live API

- **API base URL:** `https://your-server.onrender.com` (replace with your deployed Render URL)
- **Frontend live site:** `https://your-client.vercel.app` (replace with your deployed Vercel URL)

## Features

- Public event listing with upcoming-only filtering and MongoDB `.limit()` support.
- Public event details endpoint used by the event details page.
- JWT-protected event creation for logged-in users.
- Owner-only event update and delete operations.
- Join-event endpoint that stores the authenticated volunteer's email in the event.
- Joined-events endpoint sorted by event date.
- Organizer dashboard endpoint that returns only the logged-in user's events.
- Server-side validation for required fields, event types, future dates, and thumbnail URLs.
- Centralized JSON error handling and 404 responses.
- MongoDB indexes for event date, organizer email, and members.
- One-off cleanup script for filler/duplicate events.

## Tech Stack

- **Runtime:** Node.js (ES Modules)
- **Framework:** Express.js 5
- **Database:** MongoDB
- **Authentication:** Better Auth JWT verification through a remote JWKS endpoint using `jose`
- **Middleware:** `cors`, `express.json`, `dotenv`
- **Deployment:** Render (API) and Vercel (client)

## Project Structure

```text
server/
├── index.js                  # Express app and all API routes
├── scripts/
│   ├── cleanup-events.mjs    # Dry-run-first filler/duplicate cleanup
│   └── smoke-auth.mjs        # Authenticated ownership/IDOR integration test
├── package.json
├── .env                      # Local secrets (not committed)
├── .gitignore
└── README.md
```

## Environment Variables

Create a `.env` file in the server root:

```env
PORT=8000
MONGODB_URI=your_mongodb_connection_string
CLIENT_URL=http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `PORT` | Local/Render port. Defaults to `8000`. |
| `MONGODB_URI` | MongoDB Atlas connection string. |
| `CLIENT_URL` | Deployed/local frontend URL. The API fetches `CLIENT_URL/api/auth/jwks` to verify JWTs. |

> `CLIENT_URL` must be the frontend origin that hosts Better Auth. A trailing slash is stripped automatically.

## Local Development

```bash
npm install
npm run dev
```

The API starts on `http://localhost:8000`.

Production start:

```bash
npm start
```

Syntax check:

```bash
npm test
```

## API Reference

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Public | Health message. |
| `GET` | `/events` | Public | List events. Supports `?upcoming=true` and `?limit=6`. |
| `GET` | `/events/:id` | Public | Get one event by MongoDB `_id`. |
| `POST` | `/events` | JWT | Create an event. Organizer email comes from the JWT. |
| `GET` | `/my-events/:email` | JWT | List events created by the logged-in user. The email must match the JWT. |
| `PUT` | `/events/:id` | JWT | Update an event. Only the organizer can update it. |
| `DELETE` | `/events/:id` | JWT | Delete an event. Only the organizer can delete it. |
| `POST` | `/events/:id/join` | JWT | Join an event. The volunteer email comes from the JWT. |
| `GET` | `/joined-events/:email` | JWT | List events joined by the logged-in user, sorted by event date. The email must match the JWT. |

### Event shape

```json
{
  "_id": "MongoDB ObjectId",
  "title": "Winter Blanket Distribution",
  "eventType": "Winter Relief",
  "eventDate": "2027-01-10",
  "location": "Kurigram Government College Ground",
  "thumbnailUrl": "https://images.unsplash.com/...",
  "description": "Distributing blankets to families in need.",
  "organizerEmail": "organizer@example.com",
  "members": ["volunteer@example.com"],
  "createdAt": "2026-12-04T15:30:25.328Z"
}
```

### Allowed event types

- `Cleanup Drive`
- `Tree Plantation`
- `Donation`
- `Food Distribution`
- `Winter Relief`

These values match the dropdown in the client's Create Event and Update Event forms.

## Authentication and Authorization

The client obtains a JWT from Better Auth using `authClient.token()` and sends it as:

```http
Authorization: Bearer <token>
```

The API verifies the token against the frontend's JWKS endpoint, extracts `payload.email`, and attaches it to `req.user`.

Important rules enforced on the server:

- `organizerEmail` is never read from the request body.
- `email` is never read from the request body or query string for ownership decisions.
- `PUT /events/:id` and `DELETE /events/:id` always compare the event owner with the JWT email.
- `GET /my-events/:email` and `GET /joined-events/:email` return `403` when the URL email differs from the JWT email.
- `POST /events/:id/join` joins the authenticated user, not an email supplied by the client.
- Invalid or expired tokens return `401`, not `500`.

## Validation Rules

- All event fields are required and trimmed.
- Event type must be one of the allowed dropdown values.
- Event date must be a valid `YYYY-MM-DD` date in the future.
- Thumbnail URL must be a valid `http(s)` URL.
- Update requests must contain at least one valid field.
- Joining a past event is rejected.
- Organizers cannot join their own event.
- Duplicate joins are rejected.

## Database Cleanup Script

The repository includes a dry-run-first cleanup script for filler text and duplicate events:

```bash
node scripts/cleanup-events.mjs          # preview only
node scripts/cleanup-events.mjs --apply  # delete matches
```

It removes events containing the known Lorem/filler text and duplicate groups, keeping the copy with the most members and then the oldest copy.

## Verification

Syntax check:

```bash
npm test
```

Authenticated integration smoke test:

```bash
npm run test:auth
```

The smoke test starts the API on port `8123` with a temporary local JWKS on port `8124`, signs test JWTs, and verifies:

- creation ignores a spoofed `organizerEmail`;
- a non-owner receives `403` for update and delete;
- the owner can update and delete;
- `/my-events/:email` and `/joined-events/:email` block IDOR attempts;
- joining stores the JWT email, not a spoofed body email;
- duplicate joins and organizer self-joins are rejected;
- invalid tokens receive `401`.

It creates one temporary event in the `good-venture` database and deletes it before exiting, including a direct database cleanup if the API delete fails. Run it against a development database, not production data you care about.

## Deployment

### Render

1. Create a new **Web Service** from the server repository.
2. Build command: `npm install`
3. Start command: `npm start`
4. Add `MONGODB_URI` and `CLIENT_URL` environment variables.
5. Deploy and copy the public API URL into the client's `NEXT_PUBLIC_SERVER_BASE_URL`.

### Vercel

`index.js` exports the Express app as the default export. Vercel can run it as a serverless function. The `app.listen` call is skipped automatically when `VERCEL` is set, so the same file works on both platforms.

## Related Repository

- **Frontend:** [Good Venture Client](https://github.com/your-username/good-venture-client)

## Notes

- The database name is `good-venture` and the collection is `events`.
- The API does not send emails, verify emails, or implement password reset; authentication is handled by Better Auth on the client.
- This project was built for a full-stack web development assignment.
