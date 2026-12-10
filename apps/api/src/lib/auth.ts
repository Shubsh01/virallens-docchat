import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { query } from "../db/pool.js";
import { HttpError } from "./http.js";

export const SESSION_COOKIE = "session";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare module "express-serve-static-core" {
  interface Request {
    userId?: string;
  }
}

export function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: "7d" });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) throw new HttpError(401, "Not signed in");
  let sub: string;
  try {
    sub = (jwt.verify(token, config.jwtSecret) as { sub: string }).sub;
  } catch {
    throw new HttpError(401, "Session expired");
  }
  const { rowCount } = await query("SELECT 1 FROM users WHERE id = $1", [sub]);
  if (!rowCount) throw new HttpError(401, "Account no longer exists");
  req.userId = sub;
  next();
}

export function userId(req: Request): string {
  if (!req.userId) throw new HttpError(401, "Not signed in");
  return req.userId;
}
