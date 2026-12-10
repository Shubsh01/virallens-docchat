import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../db/pool.js";
import { clearSession, requireAuth, setSession, userId } from "../lib/auth.js";
import { HttpError } from "../lib/http.js";

export const authRouter = Router();

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false });

const credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

authRouter.post("/signup", limiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await query<{ id: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id",
    [email, hash],
  );
  if (!rows[0]) throw new HttpError(409, "An account with this email already exists");
  setSession(res, rows[0].id);
  res.status(201).json({ user: { id: rows[0].id, email } });
});

authRouter.post("/login", limiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await query<{ id: string; password_hash: string }>("SELECT id, password_hash FROM users WHERE email = $1", [email]);
  // Compare against a dummy hash when the user doesn't exist to keep timing similar.
  const ok = await bcrypt.compare(password, rows[0]?.password_hash ?? "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5lJ3l1Jx0p8oU1o3r6Y8m7Xn1zS0vS2");
  if (!rows[0] || !ok) throw new HttpError(401, "Wrong email or password");
  setSession(res, rows[0].id);
  res.json({ user: { id: rows[0].id, email } });
});

authRouter.post("/logout", (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await query<{ id: string; email: string }>("SELECT id, email FROM users WHERE id = $1", [userId(req)]);
  res.json({ user: rows[0] });
});

/** Deletes the account and, by cascade, every document, chunk, page and chat. */
authRouter.delete("/account", requireAuth, async (req, res) => {
  await query("DELETE FROM users WHERE id = $1", [userId(req)]);
  clearSession(res);
  res.json({ ok: true });
});
