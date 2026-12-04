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
        const event = await eventCollection.findOne({
            _id: new ObjectId(req.params.id),
        });
        if (!event) return res.status(404).send({ message: "Event not found" });
        res.send(event);
    } catch (err) {
        res
            .status(500)
            .send({ message: "Failed to fetch event", error: err.message });
    }
});



app.listen(port, () => {
    console.log(`Example app listening on port ${port}`);
});