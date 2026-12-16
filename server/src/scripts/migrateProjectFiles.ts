/**
 * One-time migration for databases created by older versions:
 * - move file contents stored inline in `projects.files` into `projectfiles`
 * - rebuild indexes (the old text index broke saving projects whose
 *   language is e.g. "javascript")
 *
 * Run with:  npm run migrate:files
 * Safe to run more than once.
 */
import mongoose from "mongoose";
import { connectDB } from "../config";
import { Project, ProjectFile } from "../models";
import { contentHash } from "../utils";

async function main() {
  await connectDB();
  const projects = mongoose.connection.collection("projects");

  const cursor = projects.find({ "files.0": { $exists: true } }, { projection: { files: 1, name: 1 } });
  let migratedProjects = 0;
  let migratedFiles = 0;

  for await (const doc of cursor) {
    const files = (doc.files ?? []) as Array<Record<string, any>>;
    if (files.length) {
      await ProjectFile.bulkWrite(
        files.map((f) => ({
          updateOne: {
            filter: { project: doc._id, path: f.path },
            update: {
              $setOnInsert: {
                project: doc._id,
                filename: f.filename ?? String(f.path).split("/").pop(),
                path: f.path,
                content: f.content ?? "",
                language: f.language ?? "plaintext",
                sizeBytes: f.sizeBytes ?? 0,
                contentHash: contentHash(f.content ?? ""),
              },
            },
            upsert: true,
          },
        }))
      );
      migratedFiles += files.length;
    }
    await projects.updateOne({ _id: doc._id }, { $unset: { files: "" } });
    migratedProjects += 1;
    console.log(`✔ ${doc.name}: ${files.length} files`);
  }

  console.log(`Moved ${migratedFiles} files from ${migratedProjects} projects.`);

  // Drop text indexes that still use the default "language" override.
  // syncIndexes() treats them as equivalent to the new one and keeps them.
  for (const idx of await projects.indexes()) {
    if (idx.key?._fts && idx.language_override !== "textSearchLanguage" && idx.name) {
      await projects.dropIndex(idx.name);
      console.log(`Dropped old text index ${idx.name}.`);
    }
  }

  const dropped = await Project.syncIndexes();
  await ProjectFile.syncIndexes();
  console.log(`Indexes synced${dropped.length ? ` (dropped: ${dropped.join(", ")})` : ""}.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("Migration failed:", err);
  await mongoose.disconnect();
  process.exit(1);
});
