import { createHash, randomBytes } from "node:crypto";
import pool from "../db.js";

const hashToken = (token) => createHash("sha256").update(token).digest("hex");

export async function createAccountSession(userid) {
  const token = randomBytes(32).toString("base64url");
  await pool.query("DELETE FROM account_sessions WHERE expires_at <= CURRENT_TIMESTAMP");
  await pool.query(
    `INSERT INTO account_sessions (userid, token_hash, expires_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '30 days')`,
    [userid, hashToken(token)],
  );
  return token;
}

export async function getAccountSession(token) {
  if (typeof token !== "string" || token.length !== 43) return null;
  const result = await pool.query(
    `SELECT s.userid
     FROM account_sessions s
     JOIN utilisateurs u ON u.userid = s.userid
     WHERE s.token_hash = $1
       AND s.expires_at > CURRENT_TIMESTAMP
       AND u.etat = 'actif'`,
    [hashToken(token)],
  );
  return result.rows[0] || null;
}
