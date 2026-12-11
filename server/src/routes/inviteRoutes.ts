import { Router } from "express";
import { listMyInvites, acceptInvite, declineInvite } from "../controllers";
import { authenticate } from "../middlewares";

const router = Router();

router.use(authenticate);

/**
 * @route   GET /api/invites
 * @desc    Pending project invites addressed to the signed-in user's email
 * @access  Private
 */
router.get("/", listMyInvites);

/**
 * @route   POST /api/invites/:inviteId/accept
 * @desc    Join the project with the invited role
 * @access  Private (the invitee)
 */
router.post("/:inviteId/accept", acceptInvite);

/**
 * @route   POST /api/invites/:inviteId/decline
 * @access  Private (the invitee)
 */
router.post("/:inviteId/decline", declineInvite);

export default router;
