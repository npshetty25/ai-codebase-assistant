import { Router } from "express";
import authRoutes from "./authRoutes";
import projectRoutes from "./projectRoutes";
import uploadRoutes from "./uploadRoutes";
import chatRoutes from "./chatRoutes";
import aiRoutes from "./aiRoutes";
import inviteRoutes from "./inviteRoutes";

const router = Router();

router.use("/auth", authRoutes);
router.use("/projects", projectRoutes);
router.use("/upload", uploadRoutes);
router.use("/chat", chatRoutes);
router.use("/ask", aiRoutes);
router.use("/invites", inviteRoutes);

export default router;
