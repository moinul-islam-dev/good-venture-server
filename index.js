import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express();
const port = process.env.PORT || 8000;

const MONGODB_URI = process.env.MONGODB_URI;
const CLIENT_URL = process.env.CLIENT_URL;

if (!MONGODB_URI) {
    throw new Error("MONGODB_URI is not set. Add it to server/.env.");
}

if (!CLIENT_URL) {
    throw new Error("CLIENT_URL is not set. Add it to server/.env.");
}

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const client = new MongoClient(MONGODB_URI);
let eventCollection;

const EVENT_TYPES = new Set([
    "Cleanup Drive",
    "Tree Plantation",
    "Donation",
    "Food Distribution",
    "Winter Relief",
]);

const todayString = () => new Date().toISOString().slice(0, 10);

function cleanString(value) {
    return typeof value === "string" ? value.trim() : "";
}

function normalizeEmail(value) {
    return cleanString(value).toLowerCase();
}

function isValidDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00.000Z`);

    return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
    );
}

function isFutureDate(value) {
    return isValidDateString(value) && value > todayString();
}

function isValidHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

async function connectToMongoDB() {
    if (!eventCollection) {
        await client.connect();
        console.log("You successfully connected to MongoDB!");

        const db = client.db("good-venture");
        eventCollection = db.collection("events");

        try {
            await Promise.all([
                eventCollection.createIndex({ eventDate: 1 }),
                eventCollection.createIndex({ organizerEmail: 1 }),
                eventCollection.createIndex({ members: 1 }),
            ]);
        } catch (error) {
            console.warn("Could not create indexes:", error.message);
        }
    }

    return eventCollection;
}

// Make sure MongoDB is connected before handling any request.
app.use(async (req, res, next) => {
    try {
        await connectToMongoDB();
        next();
    } catch (error) {
        console.error("MongoDB connection error:", error);
        res.status(500).json({ message: "Database connection failed" });
    }
});

// Create the JWKS once, not on every request.
const JWKS = createRemoteJWKSet(
    new URL(`${CLIENT_URL.replace(/\/+$/, "")}/api/auth/jwks`),
);

const verifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";

    if (!token) {
        return res.status(401).json({ message: "Unauthorized" });
    }

    try {
        const { payload } = await jwtVerify(token, JWKS);
        const email = normalizeEmail(payload.email);

        if (!email) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        // The verified JWT is the only source of user identity.
        req.user = { ...payload, email };
        next();
    } catch {
        // Expired, invalid, or forged token.
        return res.status(401).json({ message: "Invalid or expired token" });
    }
};

app.get("/", (req, res) => {
    res.send("Good Venture event API is running.");
});

// ---------------------------------------------------------------
// Create an event (private)
// ---------------------------------------------------------------
app.post("/events", verifyToken, async (req, res) => {
    try {
        const body = req.body || {};
        const title = cleanString(body.title);
        const eventType = cleanString(body.eventType);
        const eventDate = cleanString(body.eventDate);
        const location = cleanString(body.location);
        const thumbnailUrl = cleanString(body.thumbnailUrl);
        const description = cleanString(body.description);

        if (
            !title ||
            !eventType ||
            !eventDate ||
            !location ||
            !thumbnailUrl ||
            !description
        ) {
            return res.status(400).json({ message: "All fields are required." });
        }

        if (!EVENT_TYPES.has(eventType)) {
            return res.status(400).json({
                message: `Event type must be one of: ${[...EVENT_TYPES].join(", ")}.`,
            });
        }

        if (!isFutureDate(eventDate)) {
            return res.status(400).json({
                message:
                    "Event date must be a valid future date (tomorrow or later).",
            });
        }

        if (!isValidHttpUrl(thumbnailUrl)) {
            return res.status(400).json({
                message: "Thumbnail URL must be a valid http(s) URL.",
            });
        }

        const result = await eventCollection.insertOne({
            title,
            eventType,
            eventDate,
            location,
            thumbnailUrl,
            description,
            // Never trust organizerEmail from the request body.
            organizerEmail: req.user.email,
            members: [],
            createdAt: new Date(),
        });

        res.status(201).json(result);
    } catch (error) {
        console.error("Failed to create event:", error);
        res.status(500).json({ message: "Failed to create event" });
    }
});

// ---------------------------------------------------------------
// List events (public)
// ?upcoming=true -> only events whose date has not passed
// ?limit=6      -> used by the home page's recent events section
// ---------------------------------------------------------------
app.get("/events", async (req, res) => {
    try {
        const parsedLimit = Number.parseInt(req.query.limit, 10);
        const limit =
            Number.isFinite(parsedLimit) && parsedLimit > 0
                ? Math.min(parsedLimit, 100)
                : 0;
        const isUpcoming = req.query.upcoming === "true";

        const today = todayString();
        const query = isUpcoming ? { eventDate: { $gte: today } } : {};
        const sortOption = isUpcoming
            ? { eventDate: 1 }
            : { createdAt: -1 };

        // Public list responses do not need the members' email addresses.
        let cursor = eventCollection
            .find(query, { projection: { members: 0 } })
            .sort(sortOption);

        if (limit > 0) {
            cursor = cursor.limit(limit);
        }

        const events = await cursor.toArray();
        res.json(events);
    } catch (error) {
        console.error("Failed to fetch events:", error);
        res.status(500).json({ message: "Failed to fetch events" });
    }
});

// ---------------------------------------------------------------
// Get a single event (public)
// ---------------------------------------------------------------
app.get("/events/:id", async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid event ID" });
        }

        const event = await eventCollection.findOne({
            _id: new ObjectId(req.params.id),
        });

        if (!event) {
            return res.status(404).json({ message: "Event not found" });
        }

        res.json(event);
    } catch (error) {
        console.error("Failed to fetch event:", error);
        res.status(500).json({ message: "Failed to fetch event" });
    }
});

// ---------------------------------------------------------------
// Events created by the logged-in user (private)
// ---------------------------------------------------------------
app.get("/my-events/:email", verifyToken, async (req, res) => {
    try {
        if (normalizeEmail(req.params.email) !== req.user.email) {
            return res.status(403).json({
                message: "You can only view your own events",
            });
        }

        const events = await eventCollection
            .find({ organizerEmail: req.user.email })
            .sort({ createdAt: -1 })
            .toArray();

        res.json(events);
    } catch (error) {
        console.error("Failed to fetch user events:", error);
        res.status(500).json({ message: "Failed to fetch your events" });
    }
});

// ---------------------------------------------------------------
// Update an event (private, owner only)
// ---------------------------------------------------------------
app.put("/events/:id", verifyToken, async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid event ID" });
        }

        const existingEvent = await eventCollection.findOne({
            _id: new ObjectId(req.params.id),
        });

        if (!existingEvent) {
            return res.status(404).json({ message: "Event not found" });
        }

        if (normalizeEmail(existingEvent.organizerEmail) !== req.user.email) {
            return res.status(403).json({
                message: "You are not authorized to update this event",
            });
        }

        const body = req.body || {};
        const updatedFields = {};

        if (body.title !== undefined) {
            const title = cleanString(body.title);
            if (!title) {
                return res.status(400).json({ message: "Title cannot be empty." });
            }
            updatedFields.title = title;
        }

        if (body.eventType !== undefined) {
            const eventType = cleanString(body.eventType);
            if (!EVENT_TYPES.has(eventType)) {
                return res.status(400).json({
                    message: `Event type must be one of: ${[...EVENT_TYPES].join(", ")}.`,
                });
            }
            updatedFields.eventType = eventType;
        }

        if (body.eventDate !== undefined) {
            const eventDate = cleanString(body.eventDate);
            if (!isFutureDate(eventDate)) {
                return res.status(400).json({
                    message:
                        "Event date must be a valid future date (tomorrow or later).",
                });
            }
            updatedFields.eventDate = eventDate;
        }

        if (body.location !== undefined) {
            const location = cleanString(body.location);
            if (!location) {
                return res.status(400).json({
                    message: "Location cannot be empty.",
                });
            }
            updatedFields.location = location;
        }

        if (body.thumbnailUrl !== undefined) {
            const thumbnailUrl = cleanString(body.thumbnailUrl);
            if (!isValidHttpUrl(thumbnailUrl)) {
                return res.status(400).json({
                    message: "Thumbnail URL must be a valid http(s) URL.",
                });
            }
            updatedFields.thumbnailUrl = thumbnailUrl;
        }

        if (body.description !== undefined) {
            const description = cleanString(body.description);
            if (!description) {
                return res.status(400).json({
                    message: "Description cannot be empty.",
                });
            }
            updatedFields.description = description;
        }

        if (Object.keys(updatedFields).length === 0) {
            return res.status(400).json({
                message: "No valid fields were provided for update.",
            });
        }

        updatedFields.updatedAt = new Date();

        const result = await eventCollection.updateOne(
            { _id: new ObjectId(req.params.id) },
            { $set: updatedFields },
        );

        res.json(result);
    } catch (error) {
        console.error("Failed to update event:", error);
        res.status(500).json({ message: "Failed to update event" });
    }
});

// ---------------------------------------------------------------
// Delete an event (private, owner only)
// ---------------------------------------------------------------
app.delete("/events/:id", verifyToken, async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid event ID" });
        }

        const existingEvent = await eventCollection.findOne({
            _id: new ObjectId(req.params.id),
        });

        if (!existingEvent) {
            return res.status(404).json({ message: "Event not found" });
        }

        if (normalizeEmail(existingEvent.organizerEmail) !== req.user.email) {
            return res.status(403).json({
                message: "You are not authorized to delete this event",
            });
        }

        const result = await eventCollection.deleteOne({
            _id: new ObjectId(req.params.id),
        });

        res.json(result);
    } catch (error) {
        console.error("Failed to delete event:", error);
        res.status(500).json({ message: "Failed to delete event" });
    }
});

// ---------------------------------------------------------------
// Join an event (private)
// ---------------------------------------------------------------
app.post("/events/:id/join", verifyToken, async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid event ID" });
        }

        const event = await eventCollection.findOne({
            _id: new ObjectId(req.params.id),
        });

        if (!event) {
            return res.status(404).json({ message: "Event not found" });
        }

        if (!isValidDateString(event.eventDate) || event.eventDate < todayString()) {
            return res.status(400).json({
                message: "This event has already passed",
            });
        }

        if (normalizeEmail(event.organizerEmail) === req.user.email) {
            return res.status(400).json({
                message: "You are the organizer of this event",
            });
        }

        const alreadyJoined = (event.members || []).some(
            (member) => normalizeEmail(member) === req.user.email,
        );

        if (alreadyJoined) {
            return res.status(400).json({
                message: "You have already joined this event",
            });
        }

        const result = await eventCollection.updateOne(
            { _id: new ObjectId(req.params.id) },
            { $addToSet: { members: req.user.email } },
        );

        res.json({
            success: true,
            message: "Joined event successfully",
            result,
        });
    } catch (error) {
        console.error("Failed to join event:", error);
        res.status(500).json({ message: "Failed to join event" });
    }
});

// ---------------------------------------------------------------
// Events joined by the logged-in user (private)
// ---------------------------------------------------------------
app.get("/joined-events/:email", verifyToken, async (req, res) => {
    try {
        if (normalizeEmail(req.params.email) !== req.user.email) {
            return res.status(403).json({
                message: "You can only view your own joined events",
            });
        }

        const events = await eventCollection
            .find({ members: req.user.email })
            .sort({ eventDate: 1 })
            .toArray();

        res.json(events);
    } catch (error) {
        console.error("Failed to fetch joined events:", error);
        res.status(500).json({ message: "Failed to fetch joined events" });
    }
});

// JSON 404 for unknown routes.
app.use((req, res) => {
    res.status(404).json({ message: "Route not found" });
});

// JSON error handler, including malformed request bodies.
app.use((error, req, res, next) => {
    if (error.type === "entity.parse.failed") {
        return res.status(400).json({ message: "Invalid JSON body" });
    }

    console.error("Unhandled error:", error);
    res.status(500).json({ message: "Internal server error" });
});

// Vercel handles the exported app itself. Render and local development
// need an actual listening HTTP server, so only skip listen on Vercel.
if (!process.env.VERCEL) {
    app.listen(port, () => {
        console.log(`Server listening on port ${port}`);
    });
}

export default app;
