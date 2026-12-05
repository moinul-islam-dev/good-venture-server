// One-off cleanup for filler and duplicate events.
//
// Usage:
//   node scripts/cleanup-events.mjs          # dry run (prints what would be removed)
//   node scripts/cleanup-events.mjs --apply  # actually delete the matches
//
// The default is intentionally destructive-free: nothing is deleted without --apply.

import "dotenv/config";
import { MongoClient } from "mongodb";

const APPLY = process.argv.includes("--apply");

const uri = process.env.MONGODB_URI;

if (!uri) {
  console.error("MONGODB_URI is not set. Add it to server/.env.");
  process.exit(1);
}

const FILLER_TITLE = "accusamus et alias c";
const FILLER_DESCRIPTION_MARKERS = [
  "aliquam accusamus",
  "suscipit accusantium",
];

const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

function isFiller(event) {
  const title = normalize(event.title);
  const description = normalize(event.description);

  if (title === FILLER_TITLE) return true;
  if (title.startsWith("accusamus et alias")) return true;

  return FILLER_DESCRIPTION_MARKERS.some((marker) =>
    description.includes(marker)
  );
}

// Two events are considered duplicates when their identifying fields match.
// We keep the copy with the most members, then the oldest one.
function duplicateKey(event) {
  return [
    normalize(event.title),
    normalize(event.eventDate),
    normalize(event.location),
    normalize(event.eventType),
  ].join(" | ");
}

function memberCount(event) {
  return Array.isArray(event.members) ? event.members.length : 0;
}

function createdAtValue(event) {
  const time = event.createdAt ? new Date(event.createdAt).getTime() : 0;
  return Number.isNaN(time) ? 0 : time;
}

const client = new MongoClient(uri);

try {
  await client.connect();
  const events = await client
    .db("good-venture")
    .collection("events")
    .find({})
    .sort({ createdAt: 1 })
    .toArray();

  console.log(`Connected. Found ${events.length} event(s).\n`);

  const toDelete = new Map(); // _id string -> { event, reason }

  // 1. Filler events
  for (const event of events) {
    if (isFiller(event)) {
      toDelete.set(String(event._id), { event, reason: "filler" });
    }
  }

  // 2. Duplicate events
  const groups = new Map();
  for (const event of events) {
    const key = duplicateKey(event);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;

    const sorted = [...group].sort((a, b) => {
      const memberDiff = memberCount(b) - memberCount(a);
      if (memberDiff !== 0) return memberDiff;
      return createdAtValue(a) - createdAtValue(b);
    });

    const [keep, ...remove] = sorted;
    console.log(`Duplicate group: ${keep.title}`);
    console.log(
      `  keep   _id=${keep._id} members=${memberCount(keep)} date=${keep.eventDate} location=${keep.location}`
    );

    for (const event of remove) {
      console.log(
        `  remove _id=${event._id} members=${memberCount(event)} date=${event.eventDate} location=${event.location}`
      );
      toDelete.set(String(event._id), { event, reason: "duplicate" });
    }
    console.log("");
  }

  if (toDelete.size === 0) {
    console.log("No filler or duplicate events found. Nothing to do.");
    process.exit(0);
  }

  console.log("Events selected for deletion:\n");
  for (const { event, reason } of toDelete.values()) {
    console.log(
      `[${reason}] _id=${event._id}\n  title=${event.title}\n  date=${event.eventDate}\n  location=${event.location}\n  organizer=${event.organizerEmail}\n  members=${memberCount(event)}\n`
    );
  }

  if (!APPLY) {
    console.log(
      `Dry run complete. ${toDelete.size} event(s) would be deleted. Re-run with --apply to delete them.`
    );
    process.exit(0);
  }

  const ids = [...toDelete.keys()].map((id) => toDelete.get(id).event._id);
  const result = await client
    .db("good-venture")
    .collection("events")
    .deleteMany({ _id: { $in: ids } });

  console.log(`Deleted ${result.deletedCount} event(s).`);
} catch (err) {
  console.error("Cleanup failed:", err);
  process.exitCode = 1;
} finally {
  await client.close();
}
