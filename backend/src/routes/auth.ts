import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../db";
import { env } from "../config";
import { requireAuth, AuthRequest } from "../middleware/auth";

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128)
});

authRouter.post("/register", async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);
    const email = input.email.toLowerCase();
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) return res.status(409).json({ error: "Email is already registered" });
    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { name: input.name, email, passwordHash }, select: { id: true, name: true, email: true } });
      const workspace = await tx.workspace.create({ data: { name: `${input.name}'s workspace`, ownerId: created.id, members: { create: { userId: created.id, role: "OWNER" } } } });
      await tx.auditLog.create({ data: { userId: created.id, workspaceId: workspace.id, action: "workspace.created", details: { workspaceId: workspace.id } } });
      return created;
    });
    const token = jwt.sign({}, env.JWT_SECRET, { subject: user.id, expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"] });
    res.status(201).json({ user, token });
  } catch (error) { next(error); }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const input = z.object({
      email: z.string().email(),
      password: z.string().min(1).max(128)
    }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    const token = jwt.sign({}, env.JWT_SECRET, { subject: user.id, expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"] });
    res.json({ user: { id: user.id, name: user.name, email: user.email }, token });
  } catch (error) { next(error); }
});

authRouter.get("/me", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { id: true, name: true, email: true, createdAt: true }
    });
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json({ user });
  } catch (error) { next(error); }
});

authRouter.patch("/me", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(254) }).parse(req.body);
    const user = await prisma.user.update({ where: { id: req.userId! }, data: { name: input.name, email: input.email.toLowerCase() }, select: { id: true, name: true, email: true, createdAt: true } });
    res.json({ user });
  } catch (error) { next(error); }
});

authRouter.post("/change-password", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(12).max(128) }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.userId! } });
    if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) return res.status(400).json({ error: "Current password is incorrect" });
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(input.newPassword, 12) } });
    res.json({ changed: true });
  } catch (error) { next(error); }
});
