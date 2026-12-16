import mongoose, { Document, Schema, Types } from "mongoose";
import { MEMBER_ROLES, MemberRole } from "./Project";

export type InviteStatus = "pending" | "accepted" | "declined" | "revoked";

/** How long an invite can be accepted. Inviting the same address again renews it. */
export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** When a new or renewed invite stops being valid. */
export const inviteExpiry = (from = Date.now()) => new Date(from + INVITE_TTL_MS);

/**
 * Filter for invites that can still be accepted. Invites created before
 * expiresAt existed expire INVITE_TTL_MS after they were created.
 */
export function activeInviteFilter(now = new Date()) {
  return {
    status: "pending" as const,
    $or: [
      { expiresAt: { $gt: now } },
      { expiresAt: { $exists: false }, createdAt: { $gt: new Date(now.getTime() - INVITE_TTL_MS) } },
    ],
  };
}

/**
 * An invitation to join a project, addressed to an email address.
 * There is no email delivery: the invite shows up in the app for whoever
 * signs in with that address (now or after registering later).
 */
export interface IProjectInvite extends Document {
  project: Types.ObjectId;
  email: string;
  role: MemberRole;
  invitedBy: Types.ObjectId;
  status: InviteStatus;
  respondedAt?: Date;
  /** After this the invite can't be accepted (still "pending" in the database) */
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const projectInviteSchema = new Schema<IProjectInvite>(
  {
    project: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    role: { type: String, enum: MEMBER_ROLES, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "revoked"],
      default: "pending",
    },
    respondedAt: { type: Date },
    expiresAt: { type: Date, default: () => inviteExpiry() },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        const obj = ret as Record<string, unknown>;
        delete obj.__v;
        return obj;
      },
    },
  }
);

// "My invites" lookups
projectInviteSchema.index({ email: 1, status: 1 });
// At most one pending invite per project and address
projectInviteSchema.index(
  { project: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } }
);

export const ProjectInvite = mongoose.model<IProjectInvite>("ProjectInvite", projectInviteSchema);
