import { createHash, randomBytes } from "node:crypto";
import pool from "../db.js";

const hashToken = (token) =>
  createHash("sha256").update(token).digest("hex");

export async function createLoginLink(userid, clientUrl = process.env.CLIENT_URL) {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    `INSERT INTO account_login_tokens (userid, token_hash, expires_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '24 hours')`,
    [userid, hashToken(token)],
  );
  return `${clientUrl || "http://localhost:3000"}/access/${token}`;
}

export async function consumeLoginLink(token) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT t.userid
       FROM account_login_tokens t
       JOIN utilisateurs u ON u.userid = t.userid
       WHERE t.token_hash = $1
         AND t.used_at IS NULL
         AND t.expires_at > CURRENT_TIMESTAMP
         AND u.etat = 'actif'
       FOR UPDATE OF t`,
      [hashToken(token)],
    );
    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return null;
    }

    await client.query(
      "UPDATE account_login_tokens SET used_at = CURRENT_TIMESTAMP WHERE token_hash = $1",
      [hashToken(token)],
    );
    const userResult = await client.query(
      `SELECT u.userid, u.nom, u.prenom, u.username, u.email, u.phone, u.adresse,
              u.etat, u.type, u.categorieutilisateurid, u.config,
              cu.designation AS role, cu.isadmin,
              org.organisationid, org.designation AS organisation_nom,
              org.status AS ogstatus
       FROM utilisateurs u
       LEFT JOIN categorieutilisateur cu ON cu.categorieutilisateurid = u.categorieutilisateurid
       LEFT JOIN organisation org ON org.userid = u.userid
       WHERE u.userid = $1`,
      [result.rows[0].userid],
    );
    await client.query("COMMIT");
    return userResult.rows[0] || null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
