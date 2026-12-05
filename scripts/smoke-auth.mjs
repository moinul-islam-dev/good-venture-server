import "dotenv/config";
import http from "node:http";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { MongoClient, ObjectId } from "mongodb";

process.env.CLIENT_URL = "http://127.0.0.1:8124";
process.env.PORT = "8123";
process.env.VERCEL = "1";

const results = [];

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

async function check(name, fn) {
    try {
        await fn();
        results.push(`PASS  ${name}`);
    } catch (error) {
        results.push(`FAIL  ${name} -> ${error.message}`);
    }
}

const { publicKey, privateKey } = await generateKeyPair("RS256");
const publicJwk = {
    ...(await exportJWK(publicKey)),
    kid: "smoke-key",
    alg: "RS256",
    use: "sig",
};

const jwksServer = http.createServer((req, res) => {
    if (req.url === "/api/auth/jwks") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
    }

    res.writeHead(404);
    res.end();
});

await new Promise((resolve) => jwksServer.listen(8124, resolve));

async function makeToken(email) {
    return new SignJWT({ email, name: "Smoke Test", sub: `smoke-${email}` })
        .setProtectedHeader({ alg: "RS256", kid: "smoke-key" })
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(privateKey);
}

const { default: app } = await import("../index.js");
const server = app.listen(8123);
await new Promise((resolve) => server.once("listening", resolve));

const base = "http://127.0.0.1:8123";

async function api(path, { method = "GET", token, body } = {}) {
    const res = await fetch(`${base}${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });

    const data = await res.json().catch(() => null);
    return { status: res.status, data };
}

const ownerEmail = `smoke-owner-${Date.now()}@example.com`;
const volunteerEmail = `smoke-volunteer-${Date.now()}@example.com`;
const ownerToken = await makeToken(ownerEmail);
const volunteerToken = await makeToken(volunteerEmail);
const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

let createdId = null;

try {
    await check("Create ignores spoofed organizerEmail", async () => {
        const response = await api("/events", {
            method: "POST",
            token: ownerToken,
            body: {
                title: "Smoke Test Event",
                eventType: "Donation",
                eventDate: futureDate,
                location: "Smoke Test Location",
                thumbnailUrl: "https://example.com/smoke.jpg",
                description: "Temporary event created by the smoke test.",
                organizerEmail: volunteerEmail,
            },
        });

        assert(response.status === 201, `expected 201, got ${response.status}`);
        createdId = response.data.insertedId;

        const detail = await api(`/events/${createdId}`);
        assert(detail.status === 200, `detail expected 200, got ${detail.status}`);
        assert(
            detail.data.organizerEmail === ownerEmail,
            `stored organizerEmail was ${detail.data.organizerEmail}`,
        );
    });

    await check("Non-owner cannot update an event", async () => {
        const response = await api(`/events/${createdId}`, {
            method: "PUT",
            token: volunteerToken,
            body: { title: "Hacked title" },
        });
        assert(response.status === 403, `expected 403, got ${response.status}`);
    });

    await check("Non-owner cannot delete an event", async () => {
        const response = await api(`/events/${createdId}`, {
            method: "DELETE",
            token: volunteerToken,
        });
        assert(response.status === 403, `expected 403, got ${response.status}`);
    });

    await check("Owner can update an event", async () => {
        const response = await api(`/events/${createdId}`, {
            method: "PUT",
            token: ownerToken,
            body: { title: "Smoke Test Event Updated" },
        });
        assert(response.status === 200, `expected 200, got ${response.status}`);

        const detail = await api(`/events/${createdId}`);
        assert(
            detail.data.title === "Smoke Test Event Updated",
            "title was not updated",
        );
    });

    await check("IDOR is blocked on /my-events/:email", async () => {
        const response = await api(
            `/my-events/${encodeURIComponent(volunteerEmail)}`,
            { token: ownerToken },
        );
        assert(response.status === 403, `expected 403, got ${response.status}`);

        const own = await api(`/my-events/${encodeURIComponent(ownerEmail)}`, {
            token: ownerToken,
        });
        assert(own.status === 200, `expected 200, got ${own.status}`);
        assert(
            own.data.some((event) => event._id === createdId),
            "created event missing from owner's list",
        );
    });

    await check("IDOR is blocked on /joined-events/:email", async () => {
        const response = await api(
            `/joined-events/${encodeURIComponent(volunteerEmail)}`,
            { token: ownerToken },
        );
        assert(response.status === 403, `expected 403, got ${response.status}`);
    });

    await check("Join uses JWT email, not body email", async () => {
        const response = await api(`/events/${createdId}/join`, {
            method: "POST",
            token: volunteerToken,
            body: { email: ownerEmail },
        });
        assert(response.status === 200, `expected 200, got ${response.status}`);

        const detail = await api(`/events/${createdId}`);
        assert(
            detail.data.members.includes(volunteerEmail),
            "volunteer email was not stored",
        );
        assert(
            !detail.data.members.includes(ownerEmail),
            "spoofed body email was stored",
        );
    });

    await check("Duplicate join is rejected", async () => {
        const response = await api(`/events/${createdId}/join`, {
            method: "POST",
            token: volunteerToken,
        });
        assert(response.status === 400, `expected 400, got ${response.status}`);
    });

    await check("Organizer cannot join their own event", async () => {
        const response = await api(`/events/${createdId}/join`, {
            method: "POST",
            token: ownerToken,
        });
        assert(response.status === 400, `expected 400, got ${response.status}`);
    });

    await check("Joined events are returned for the volunteer", async () => {
        const response = await api(
            `/joined-events/${encodeURIComponent(volunteerEmail)}`,
            { token: volunteerToken },
        );
        assert(response.status === 200, `expected 200, got ${response.status}`);
        assert(
            response.data.some((event) => event._id === createdId),
            "joined event missing from volunteer's list",
        );
    });

    await check("Invalid token is rejected with 401", async () => {
        const response = await api(
            `/my-events/${encodeURIComponent(ownerEmail)}`,
            { token: "not-a-real-token" },
        );
        assert(response.status === 401, `expected 401, got ${response.status}`);
    });

    await check("Owner can delete the event", async () => {
        const response = await api(`/events/${createdId}`, {
            method: "DELETE",
            token: ownerToken,
        });
        assert(response.status === 200, `expected 200, got ${response.status}`);

        const detail = await api(`/events/${createdId}`);
        assert(detail.status === 404, `expected 404, got ${detail.status}`);
        createdId = null;
    });
} finally {
    if (createdId) {
        const client = new MongoClient(process.env.MONGODB_URI);
        await client.connect();
        await client
            .db("good-venture")
            .collection("events")
            .deleteOne({ _id: new ObjectId(createdId) });
        await client.close();
        console.log("Cleaned up the temporary smoke-test event.");
    }

    server.close();
    jwksServer.close();
}

console.log(results.join("\n"));

// The imported app keeps its MongoDB client open, so force a clean exit.
process.exit(results.some((line) => line.startsWith("FAIL")) ? 1 : 0);
