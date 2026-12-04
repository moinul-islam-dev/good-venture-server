import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express();
app.use(cors());
app.use(express.json());

const port = process.env.PORT || 8000;

const client = new MongoClient(process.env.MONGODB_URI);
let eventCollection;

// ডাটাবেস কানেকশন ফাংশন
async function connectToMongoDB() {
    try {
        if (!eventCollection) {
            await client.connect();
            console.log("You successfully connected to MongoDB!");
            const db = await client.db("good-venture");
            eventCollection = await db.collection("events");
        }
        return eventCollection;
    } catch (err) {
        console.error("MongoDB Connection Error:", err);
        throw err;
    }
}

// একটি মিডলওয়্যার যা প্রতিটি রিকোয়েস্টের আগে ডাটাবেস কানেক্টেড কিনা নিশ্চিত করে
app.use(async (req, res, next) => {
    try {
        await connectToMongoDB();
        next();
    } catch (error) {
        res.status(500).json({ error: "Database connection failed" });
    }
});


//jwt middleware
const verifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).send({ msg: "Unauthorized!" });
    }

    const token = authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).send({ msg: "Unauthorized!" });
    }

    const JWKS = createRemoteJWKSet(
        new URL(`${process.env.CLIENT_URL}/api/auth/jwks`),
    );

    try {
        const { payload } = await jwtVerify(token, JWKS);

        next();
    } catch (error) {
        return res.status(500).send({ msg: "Server Error!" });
    }
};



app.get("/", (req, res) => {
    res.send("Hello World from PH..");
});

app.post("/events", verifyToken, async (req, res) => {
    const { title, eventType, eventDate, location, thumbnailUrl, description, organizerEmail } = req.body;

    // ১. কোনো ফিল্ড খালি আছে কি না চেক
    if (!title || !eventType || !eventDate || !location || !thumbnailUrl || !description || !organizerEmail) {
        return res.status(400).json({ message: "All fields are required." });
    }

    // ২. আজকের বা অতীতের তারিখ আটকানো (শুধু আগামীকাল বা পরের তারিখ এলাউ করবে)
    const today = new Date().toISOString().split("T")[0];
    if (eventDate <= today) {
        return res.status(400).json({ message: "Event date must be in the future (tomorrow or later)." });
    }

    // সব ঠিক থাকলে ডাটাবেসে সেভ হবে
    const result = await eventCollection.insertOne({
        title,
        eventType,
        eventDate,
        location,
        thumbnailUrl,
        description,
        organizerEmail,
        createdAt: new Date(),
    });

    res.status(201).json(result);
});

app.get("/events", async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 0;
        const isUpcoming = req.query.upcoming === "true";

        const today = new Date().toISOString().split("T")[0];
        const query = isUpcoming ? { eventDate: { $gte: today } } : {};

        // আসন্ন ইভেন্ট হলে সামনের তারিখ আগে দেখাবে (ascending), নাহলে নতুন তৈরি করাগুলো আগে
        const sortOption = isUpcoming ? { eventDate: 1 } : { createdAt: -1 };

        let cursor = eventCollection.find(query).sort(sortOption);

        if (limit > 0) {
            cursor = cursor.limit(limit);
        }

        const events = await cursor.toArray();
        res.send(events);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to fetch events", error: err.message });
    }
});

app.get("/events/:id", async (req, res) => {
    try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid event ID" });
        }

        const event = await eventCollection.findOne({
            _id: new ObjectId(id),
        });

        if (!event) {
            return res.status(404).send({ message: "Event not found" });
        }

        res.send(event);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to fetch event", error: err.message });
    }
});



// ১. লগইন করা ইউজারের নিজের তৈরি করা ইভেন্টগুলো দেখার জন্য
app.get("/my-events/:email", verifyToken, async (req, res) => {
    try {
        const events = await eventCollection
            .find({ organizerEmail: req.params.email })
            .sort({ createdAt: -1 })
            .toArray();
        res.send(events);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to fetch your events", error: err.message });
    }
});

// ২. ইভেন্ট আপডেট করার জন্য
app.put("/events/:id", verifyToken, async (req, res) => {
    try {
        const eventId = req.params.id;
        const {
            title,
            eventType,
            eventDate,
            location,
            thumbnailUrl,
            description,
            organizerEmail,
        } = req.body;

        if (!ObjectId.isValid(eventId)) {
            return res.status(400).send({ message: "Invalid event ID" });
        }

        const existingEvent = await eventCollection.findOne({
            _id: new ObjectId(eventId),
        });

        if (!existingEvent) {
            return res.status(404).send({ message: "Event not found" });
        }

        // শুধু ইভেন্টের আসল অর্গানাইজারই আপডেট করতে পারবে
        if (organizerEmail && existingEvent.organizerEmail !== organizerEmail) {
            return res
                .status(403)
                .send({ message: "You are not authorized to update this event" });
        }

        // ভবিষ্যতের তারিখ চেক (যদি eventDate পাঠানো হয়)
        if (eventDate) {
            const today = new Date().toISOString().split("T")[0];
            if (eventDate <= today) {
                return res.status(400).send({
                    message: "Event date must be in the future (tomorrow or later).",
                });
            }
        }

        // শুধু অনুমোদিত ফিল্ডগুলোই আপডেট হবে (_id বা organizerEmail পরিবর্তন হবে না)
        const updatedFields = {
            ...(title && { title }),
            ...(eventType && { eventType }),
            ...(eventDate && { eventDate }),
            ...(location && { location }),
            ...(thumbnailUrl && { thumbnailUrl }),
            ...(description && { description }),
            updatedAt: new Date(),
        };

        const result = await eventCollection.updateOne(
            { _id: new ObjectId(eventId) },
            { $set: updatedFields },
        );

        res.send(result);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to update event", error: err.message });
    }
});

// ৩. ইভেন্ট ডিলিট করার জন্য
app.delete("/events/:id", verifyToken, async (req, res) => {
    try {
        const eventId = req.params.id;
        const { email } = req.query;

        if (!ObjectId.isValid(eventId)) {
            return res.status(400).send({ message: "Invalid event ID" });
        }

        const existingEvent = await eventCollection.findOne({
            _id: new ObjectId(eventId),
        });

        if (!existingEvent) {
            return res.status(404).send({ message: "Event not found" });
        }

        if (email && existingEvent.organizerEmail !== email) {
            return res
                .status(403)
                .send({ message: "You are not authorized to delete this event" });
        }

        const result = await eventCollection.deleteOne({
            _id: new ObjectId(eventId),
        });

        res.send(result);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to delete event", error: err.message });
    }
});

// ৪. কোনো ইভেন্টে জয়েন করার জন্য
app.post("/events/:id/join", verifyToken, async (req, res) => {
    try {
        const { email } = req.body;
        const eventId = req.params.id;

        if (!email) {
            return res.status(400).send({ message: "Email is required" });
        }

        if (!ObjectId.isValid(eventId)) {
            return res.status(400).send({ message: "Invalid event ID" });
        }

        const event = await eventCollection.findOne({
            _id: new ObjectId(eventId),
        });

        if (!event) {
            return res.status(404).send({ message: "Event not found" });
        }

        if (event.organizerEmail === email) {
            return res
                .status(400)
                .send({ message: "You are the organizer of this event" });
        }

        if (event.members && event.members.includes(email)) {
            return res
                .status(400)
                .send({ message: "You have already joined this event" });
        }

        const result = await eventCollection.updateOne(
            { _id: new ObjectId(eventId) },
            { $addToSet: { members: email } },
        );

        res.send({ success: true, message: "Joined event successfully", result });
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to join event", error: err.message });
    }
});

// ৫. ইউজার যেসব ইভেন্টে জয়েন করেছে সেগুলো দেখার জন্য
app.get("/joined-events/:email", verifyToken, async (req, res) => {
    try {
        const events = await eventCollection
            .find({ members: req.params.email })
            .sort({ eventDate: 1 })
            .toArray();
        res.send(events);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to fetch joined events", error: err.message });
    }
});

// ---------------- Vercel এর জন্য এক্সপোর্ট ----------------
// লোকাল মেশিনে চালানোর জন্য app.listen, তবে Vercel-এ এটি স্কিপ হবে
if (process.env.NODE_ENV !== "production") {
    app.listen(port, () => {
        console.log(`amar server chole ${port}`);
    });
}

// Vercel-কে সার্ভার রিকোয়েস্ট হ্যান্ডেল করার জন্য app এক্সপোর্ট করা আবশ্যক
export default app;