import pool from "../db.js";
import { SendNotification } from "./notification.js";

let tablesEnsured = false;

/**
 * Ensure chat tables and indexes exist in PostgreSQL.
 */
export async function ensureChatTables() {
  if (tablesEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS signalement_messages (
      id BIGSERIAL PRIMARY KEY,
      incidentid INTEGER NOT NULL REFERENCES incident(id_incident) ON DELETE CASCADE,
      sender_role VARCHAR(30) NOT NULL CHECK (sender_role IN ('deposant', 'intervenant')),
      sender_userid INTEGER REFERENCES utilisateurs(userid) ON DELETE SET NULL,
      sender_organisationid UUID REFERENCES organisation(organisationid) ON DELETE SET NULL,
      sender_label VARCHAR(255),
      message TEXT NOT NULL DEFAULT '',
      attachment JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_signalement_messages_incident_id
    ON signalement_messages (incidentid, id)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS signalement_chat_reads (
      id BIGSERIAL PRIMARY KEY,
      incidentid INTEGER NOT NULL REFERENCES incident(id_incident) ON DELETE CASCADE,
      viewer_key VARCHAR(120) NOT NULL,
      last_read_message_id BIGINT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (incidentid, viewer_key)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS signalement_chat_consents (
      incidentid INTEGER PRIMARY KEY REFERENCES incident(id_incident) ON DELETE CASCADE,
      enabled_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  tablesEnsured = true;
}

/**
 * Resolve a logged-in user's role, organisation, domains, and intervenant permissions.
 */
export async function getUserChatContext(userid) {
  const parsedId = Number.parseInt(userid, 10);
  if (!Number.isInteger(parsedId)) return null;

  const userRes = await pool.query(
    `SELECT u.userid, u.nom, u.prenom, u.username, u.type, u.etat, u.categorieutilisateurid,
            cu.designation AS cat_designation, cu.isadmin, cu.organisation AS is_org_cat, cu.isdefault,
            cuo.organisationid AS second_org_id,
            org_own.organisationid AS own_org_id,
            COALESCE(org_own.designation, org_sec.designation) AS organisation_nom
     FROM utilisateurs u
     LEFT JOIN categorieutilisateur cu ON u.type != 'second' AND u.categorieutilisateurid = cu.categorieutilisateurid
     LEFT JOIN categorieutilisateurorg cuo ON u.type = 'second' AND u.categorieutilisateurid = cuo.categorieutilisateurorgid
     LEFT JOIN organisation org_own ON org_own.userid = u.userid
     LEFT JOIN organisation org_sec ON org_sec.organisationid = cuo.organisationid
     WHERE u.userid = $1 AND u.etat = 'actif'`,
    [parsedId],
  );

  const row = userRes.rows[0];
  if (!row) return null;

  let organisationid = row.own_org_id || row.second_org_id || null;
  let organisation_nom = row.organisation_nom || null;

  if (!organisationid) {
    const assignOrgRes = await pool.query(
      `SELECT acuo.organisationid, org.designation AS organisation_nom
       FROM assignercategorieutilisateurorg acuo
       JOIN organisation org ON org.organisationid = acuo.organisationid
       WHERE acuo.userid = $1 AND acuo.status = 'actif'
       LIMIT 1`,
      [parsedId],
    );
    if (assignOrgRes.rows[0]) {
      organisationid = assignOrgRes.rows[0].organisationid;
      organisation_nom = assignOrgRes.rows[0].organisation_nom;
    }
  }

  const domainRes = await pool.query(
    `SELECT DISTINCT categorie_id
     FROM assignerdomaine
     WHERE status = 'actif'
       AND (userid = $1 OR ($2::uuid IS NOT NULL AND organisationid = $2::uuid))`,
    [parsedId, organisationid],
  );
  const domainIds = domainRes.rows
    .map((r) => Number.parseInt(r.categorie_id, 10))
    .filter(Number.isInteger);

  const fonctRes = await pool.query(
    `SELECT f.route
     FROM assignerfonctionnalites af
     JOIN fonctionnalites f ON f.fonctionnaliteid = af.fonctionnaliteid
     WHERE af.categorieutilisateurid = $1
       AND af.compte = $2
       AND af.status = 'actif'
       AND f.status = true`,
    [row.categorieutilisateurid, row.type === "second" ? "second" : "main"],
  );
  const routes = fonctRes.rows.map((r) => r.route);
  const hasCaseAccess = routes.some((r) =>
    ["/signalement", "/cassuivie", "/orientation", "/casorientes"].includes(r),
  );

  const isAdmin = Boolean(row.isadmin) || row.type === "admin";
  const isIntervenant = Boolean(
    isAdmin ||
    organisationid ||
    row.is_org_cat ||
    row.type === "second" ||
    domainIds.length > 0 ||
    hasCaseAccess ||
    (row.categorieutilisateurid && !row.isdefault),
  );

  const fullName =
    [row.nom, row.prenom].filter(Boolean).join(" ").trim() ||
    row.username ||
    "Gestionnaire";

  return {
    userid: row.userid,
    nom: row.nom,
    prenom: row.prenom,
    fullName,
    type: row.type,
    isAdmin,
    isIntervenant,
    organisationid,
    organisation_nom,
    domainIds,
  };
}

/**
 * Load an incident along with its category and latest active attribution.
 */
async function getIncidentWithAttribution(incidentIdOrCode, byCode = false) {
  const whereClause = byCode
    ? "UPPER(inc.code_unique) = UPPER($1)"
    : "inc.id_incident = $1";
  const res = await pool.query(
    `SELECT inc.id_incident, inc.code_unique, inc.categorieid, inc.lieu, inc.description,
            inc.date_incident, inc.created_at, inc.date_create, inc.status AS incident_status,
            inc.userid AS owner_userid, inc.anonyme, inc.contact,
            cat.designation AS categorie, cat.niveau,
            ad.attribuerid, ad.userid AS handler_userid, ad.organisationid AS handler_org_id,
            ad.status AS attribution_status, ad.type AS attribution_type,
            org.designation AS organisation_nom, org.userid AS org_owner_userid,
            u_handler.nom AS handler_nom, u_handler.prenom AS handler_prenom,
            COALESCE(cuo_h.organisationid, org_h_own.organisationid) AS handler_resolved_org_id
     FROM incident inc
     JOIN categorie_incident cat ON cat.categorie_id = inc.categorieid
     LEFT JOIN LATERAL (
       SELECT *
       FROM attribuerdossier a
       WHERE a.dossierid = inc.id_incident
         AND a.status NOT IN ('abandonné', 'refusé')
       ORDER BY a.attribuerid DESC
       LIMIT 1
     ) ad ON true
     LEFT JOIN organisation org ON org.organisationid = ad.organisationid
     LEFT JOIN utilisateurs u_handler ON u_handler.userid = ad.userid
     LEFT JOIN categorieutilisateurorg cuo_h ON u_handler.type = 'second' AND u_handler.categorieutilisateurid = cuo_h.categorieutilisateurorgid
     LEFT JOIN organisation org_h_own ON org_h_own.userid = u_handler.userid
     WHERE ${whereClause}
     LIMIT 1`,
    [incidentIdOrCode],
  );
  return res.rows[0] || null;
}

function isChatEligible(incident) {
  const status = String(incident?.attribution_status || "")
    .trim()
    .toLowerCase();
  return (
    Boolean(incident?.attribuerid) &&
    ["accepté", "accepte", "en cours"].includes(status)
  );
}

export async function getChatConsentStatus({ incidentid, code }) {
  await ensureChatTables();
  const incident = await getIncidentWithAttribution(code?.trim(), true);
  const codeMatches = Boolean(
    incident &&
    typeof code === "string" &&
    incident.code_unique?.toUpperCase() === code.trim().toUpperCase(),
  );
  if (!codeMatches || Number(incident.id_incident) !== Number(incidentid)) {
    return { success: false, status: 404, message: "Signalement introuvable." };
  }

  const eligible = isChatEligible(incident);
  if (!eligible) {
    return { success: true, eligible: false, enabled: false };
  }

  const consent = await pool.query(
    "SELECT 1 FROM signalement_chat_consents WHERE incidentid = $1",
    [incident.id_incident],
  );
  return { success: true, eligible: true, enabled: consent.rowCount > 0 };
}

export async function enableChatConsent({ incidentid, code }) {
  const status = await getChatConsentStatus({ incidentid, code });
  if (!status.success) return status;
  if (!status.eligible) {
    return {
      success: false,
      status: 403,
      message:
        "La discussion sera disponible après la prise en charge du dossier.",
    };
  }

  await pool.query(
    `INSERT INTO signalement_chat_consents (incidentid)
     VALUES ($1) ON CONFLICT (incidentid) DO NOTHING`,
    [incidentid],
  );
  return { success: true, enabled: true };
}

/**
 * Determine whether the caller (logged-in account and/or tracking code) can access a signalement chat.
 */
export async function canAccessIncidentChat({ incidentid, code, account }) {
  await ensureChatTables();

  let incident = null;
  const parsedIncidentId = Number.parseInt(incidentid, 10);
  if (Number.isInteger(parsedIncidentId)) {
    incident = await getIncidentWithAttribution(parsedIncidentId, false);
  } else if (typeof code === "string" && code.trim()) {
    incident = await getIncidentWithAttribution(code.trim(), true);
  }

  if (!incident) {
    return { allowed: false, status: 404, message: "Signalement introuvable." };
  }

  const normalizedCode =
    typeof code === "string" ? code.trim().toUpperCase() : "";
  const codeMatches = Boolean(
    normalizedCode &&
    incident.code_unique &&
    incident.code_unique.toUpperCase() === normalizedCode,
  );

  if (!isChatEligible(incident)) {
    return {
      allowed: false,
      status: 403,
      message:
        "La discussion sera disponible après la prise en charge du dossier.",
    };
  }

  const consentRes = await pool.query(
    "SELECT 1 FROM signalement_chat_consents WHERE incidentid = $1",
    [incident.id_incident],
  );
  if (consentRes.rowCount === 0) {
    return {
      allowed: false,
      status: 403,
      message: "Le déposant doit d'abord activer la discussion.",
    };
  }

  // Authenticated access is limited to the case owner or the assigned handler.
  if (account?.userid) {
    const userCtx = await getUserChatContext(account.userid);
    if (!userCtx) {
      return {
        allowed: false,
        status: 401,
        message: "Compte utilisateur introuvable ou inactif.",
      };
    }

    const isOwner =
      incident.owner_userid &&
      Number(incident.owner_userid) === Number(userCtx.userid);
    const activeHandlerOrgId =
      incident.handler_org_id || incident.handler_resolved_org_id || null;
    const isAssignedUser =
      incident.handler_userid &&
      Number(incident.handler_userid) === Number(userCtx.userid);
    const isAssignedOrgMember = Boolean(
      userCtx.organisationid &&
      activeHandlerOrgId &&
      String(userCtx.organisationid) === String(activeHandlerOrgId),
    );

    if (userCtx.isAdmin && !isOwner) {
      return {
        allowed: false,
        status: 403,
        message:
          "Les discussions privées ne sont pas accessibles à l'administration.",
      };
    }

    // If user is the assigned handler or member of the assigned org, treat as intervenant
    if ((isAssignedUser || isAssignedOrgMember) && !isOwner) {
      return {
        allowed: true,
        role: "intervenant",
        viewerKey: `user:${userCtx.userid}`,
        incident,
        userContext: userCtx,
      };
    }

    // If user submitted this signalement (and isn't taking it as staff), they act as deposant
    if (isOwner) {
      return {
        allowed: true,
        role: "deposant",
        viewerKey: `user:${userCtx.userid}`,
        incident,
        userContext: userCtx,
      };
    }

    return {
      allowed: false,
      status: 403,
      message: "Vous n'êtes pas autorisé(e) à accéder à cette discussion.",
    };
  }

  // Anonymous tracking access requires the secret code and explicit consent.
  if (codeMatches) {
    return {
      allowed: true,
      role: "deposant",
      viewerKey: `code:${incident.code_unique.toUpperCase()}`,
      incident,
      userContext: null,
    };
  }

  return {
    allowed: false,
    status: 401,
    message:
      "Authentification ou code de suivi valide requis pour accéder à la discussion.",
  };
}

/**
 * List all discussions accessible to the authenticated user.
 */
export async function listDiscussions({
  account,
  filter = "all",
  search = "",
}) {
  await ensureChatTables();
  if (!account?.userid) {
    return { success: false, status: 401, message: "Session invalide." };
  }

  const userCtx = await getUserChatContext(account.userid);
  if (!userCtx) {
    return {
      success: false,
      status: 401,
      message: "Utilisateur introuvable ou inactif.",
    };
  }

  const viewerKey = `user:${userCtx.userid}`;
  const params = [userCtx.userid, viewerKey, userCtx.organisationid];
  const participantCondition = userCtx.isAdmin
    ? "inc.userid = $1"
    : `(
        inc.userid = $1
        OR ad.userid = $1
        OR ($3::uuid IS NOT NULL AND (
          ad.organisationid = $3::uuid
          OR COALESCE(cuo_h.organisationid, org_h_own.organisationid) = $3::uuid
        ))
      )`;
  const accessCondition = `
    ad.attribuerid IS NOT NULL
    AND LOWER(ad.status) IN ('accepté', 'accepte', 'en cours')
    AND EXISTS (
      SELECT 1 FROM signalement_chat_consents cc
      WHERE cc.incidentid = inc.id_incident
    )
    AND ${participantCondition}`;

  const query = `
    SELECT
      inc.id_incident,
      inc.code_unique,
      inc.categorieid,
      inc.lieu,
      inc.description,
      inc.date_incident,
      inc.created_at,
      inc.date_create,
      inc.status AS incident_status,
      inc.userid AS owner_userid,
      inc.anonyme,
      cat.designation AS categorie,
      cat.niveau,
      u_owner.nom AS owner_nom,
      u_owner.prenom AS owner_prenom,
      ad.attribuerid,
      ad.userid AS handler_userid,
      ad.organisationid AS handler_org_id,
      ad.status AS attribution_status,
      ad.type AS attribution_type,
      org.designation AS organisation_nom,
      u_handler.nom AS handler_nom,
      u_handler.prenom AS handler_prenom,
      COALESCE(cuo_h.organisationid, org_h_own.organisationid) AS handler_resolved_org_id,
      lm.id AS last_message_id,
      lm.message AS last_message,
      lm.sender_role AS last_message_sender_role,
      lm.sender_label AS last_message_sender_label,
      lm.attachment AS last_message_attachment,
      lm.created_at AS last_message_at,
      COALESCE(stats.message_count, 0)::int AS message_count,
      COALESCE(unread.unread_count, 0)::int AS unread_count
    FROM incident inc
    JOIN categorie_incident cat ON cat.categorie_id = inc.categorieid
    LEFT JOIN utilisateurs u_owner ON u_owner.userid = inc.userid
    LEFT JOIN LATERAL (
      SELECT *
      FROM attribuerdossier a
      WHERE a.dossierid = inc.id_incident
        AND a.status NOT IN ('abandonné', 'refusé')
      ORDER BY a.attribuerid DESC
      LIMIT 1
    ) ad ON true
    LEFT JOIN organisation org ON org.organisationid = ad.organisationid
    LEFT JOIN utilisateurs u_handler ON u_handler.userid = ad.userid
    LEFT JOIN categorieutilisateurorg cuo_h ON u_handler.type = 'second' AND u_handler.categorieutilisateurid = cuo_h.categorieutilisateurorgid
    LEFT JOIN organisation org_h_own ON org_h_own.userid = u_handler.userid
    LEFT JOIN LATERAL (
      SELECT id, message, sender_role, sender_label, attachment, created_at
      FROM signalement_messages m
      WHERE m.incidentid = inc.id_incident
      ORDER BY m.id DESC
      LIMIT 1
    ) lm ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS message_count
      FROM signalement_messages m
      WHERE m.incidentid = inc.id_incident
    ) stats ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS unread_count
      FROM signalement_messages m
      LEFT JOIN signalement_chat_reads r
        ON r.incidentid = inc.id_incident AND r.viewer_key = $2
      WHERE m.incidentid = inc.id_incident
        AND m.id > COALESCE(r.last_read_message_id, 0)
        AND m.sender_userid IS DISTINCT FROM $1
    ) unread ON true
    WHERE ${accessCondition}
    ORDER BY COALESCE(lm.created_at, inc.created_at) DESC NULLS LAST, inc.id_incident DESC
  `;

  const result = await pool.query(query, params);

  let items = result.rows.map((row) => {
    const activeHandlerOrgId =
      row.handler_org_id || row.handler_resolved_org_id || null;
    const isAssignedToUserOrOrg =
      (row.handler_userid &&
        Number(row.handler_userid) === Number(userCtx.userid)) ||
      (userCtx.organisationid &&
        activeHandlerOrgId &&
        String(userCtx.organisationid) === String(activeHandlerOrgId));
    const isOwner =
      row.owner_userid && Number(row.owner_userid) === Number(userCtx.userid);

    const viewer_role =
      isAssignedToUserOrOrg && !isOwner ? "intervenant" : "deposant";

    const handlerName = [row.handler_nom, row.handler_prenom]
      .filter(Boolean)
      .join(" ")
      .trim();
    const ownerName = !row.anonyme
      ? [row.owner_nom, row.owner_prenom].filter(Boolean).join(" ").trim()
      : "";

    let interlocutor_name = "";
    let interlocutor_subtitle = "";

    if (viewer_role === "deposant") {
      if (row.organisation_nom) {
        interlocutor_name = row.organisation_nom;
        interlocutor_subtitle = handlerName
          ? `Gestionnaire : ${handlerName}`
          : "Organisation en charge";
      } else if (handlerName) {
        interlocutor_name = handlerName;
        interlocutor_subtitle = "Gestionnaire assigné";
      } else {
        interlocutor_name = "Équipe d'assistance HAKI";
        interlocutor_subtitle = "En attente de prise en charge";
      }
    } else {
      interlocutor_name = ownerName || `Déposant • ${row.code_unique}`;
      interlocutor_subtitle = row.anonyme
        ? "Signalement anonyme"
        : row.owner_userid
          ? "Déposant identifié"
          : "Suivi par code confidentiel";
    }

    return {
      id_incident: row.id_incident,
      code_unique: row.code_unique,
      categorieid: row.categorieid,
      categorie: row.categorie,
      niveau: row.niveau,
      lieu: row.lieu,
      description: row.description,
      created_at: row.created_at || row.date_create,
      attribution_status: row.attribution_status || "Nouveau",
      attribution_type: row.attribution_type || null,
      organisation_nom: row.organisation_nom || null,
      gestionnaire_nom: handlerName || null,
      viewer_role,
      interlocutor_name,
      interlocutor_subtitle,
      last_message_id: row.last_message_id ? Number(row.last_message_id) : null,
      last_message: row.last_message || "",
      last_message_sender_role: row.last_message_sender_role || null,
      last_message_sender_label: row.last_message_sender_label || null,
      last_message_has_attachment: Boolean(row.last_message_attachment),
      last_message_at: row.last_message_at || null,
      message_count: row.message_count,
      unread_count: row.unread_count,
    };
  });

  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    items = items.filter((item) =>
      [
        item.code_unique,
        item.categorie,
        item.lieu,
        item.interlocutor_name,
        item.organisation_nom,
        item.last_message,
        item.description,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q)),
    );
  }

  if (filter === "unread") {
    items = items.filter((item) => item.unread_count > 0);
  } else if (filter === "active") {
    items = items.filter((item) => {
      const st = (item.attribution_status || "").toLowerCase();
      return (
        st === "en cours" ||
        st === "accepté" ||
        st === "en attente" ||
        st === "nouveau"
      );
    });
  } else if (filter === "resolved") {
    items = items.filter((item) => {
      const st = (item.attribution_status || "").toLowerCase();
      return st === "résolu" || st === "resolu" || st === "cloturé";
    });
  }

  const totalUnread = items.reduce(
    (acc, item) => acc + (item.unread_count || 0),
    0,
  );

  return {
    success: true,
    status: "success",
    data: items,
    totalUnread,
    viewerContext: {
      userid: userCtx.userid,
      fullName: userCtx.fullName,
      organisation_nom: userCtx.organisation_nom,
      isIntervenant: userCtx.isIntervenant,
      isAdmin: userCtx.isAdmin,
    },
  };
}

/**
 * Get unread count across all accessible discussions for sidebar/header badges.
 */
export async function getTotalUnreadCount({ account }) {
  const res = await listDiscussions({ account, filter: "all" });
  if (!res.success) return res;
  return {
    success: true,
    status: "success",
    unreadCount: res.totalUnread || 0,
  };
}

/**
 * Fetch messages for a signalement chat.
 */
export async function getMessages({ incidentid, code, account, afterId = 0 }) {
  const access = await canAccessIncidentChat({ incidentid, code, account });
  if (!access.allowed) {
    return { success: false, status: access.status, message: access.message };
  }

  const { incident, role, viewerKey, userContext } = access;
  const parsedAfter = Number.parseInt(afterId, 10);
  const afterClause =
    Number.isInteger(parsedAfter) && parsedAfter > 0 ? "AND m.id > $2" : "";
  const queryParams =
    Number.isInteger(parsedAfter) && parsedAfter > 0
      ? [incident.id_incident, parsedAfter]
      : [incident.id_incident];

  const msgRes = await pool.query(
    `SELECT m.id, m.incidentid, m.sender_role, m.sender_userid, m.sender_organisationid,
            m.sender_label, m.message, m.attachment, m.created_at,
            org.designation AS org_designation
     FROM signalement_messages m
     LEFT JOIN organisation org ON org.organisationid = m.sender_organisationid
     WHERE m.incidentid = $1 ${afterClause}
     ORDER BY m.id ASC`,
    queryParams,
  );

  const messages = msgRes.rows.map((m) => {
    const isMine =
      role === "deposant"
        ? m.sender_role === "deposant"
        : Boolean(
            account?.userid &&
            m.sender_userid &&
            Number(m.sender_userid) === Number(account.userid),
          );
    return {
      id: Number(m.id),
      incidentid: m.incidentid,
      sender_role: m.sender_role,
      sender_userid: m.sender_userid,
      sender_organisationid: m.sender_organisationid,
      sender_label:
        m.sender_label ||
        (m.sender_role === "deposant"
          ? "Déposant / Victime"
          : m.org_designation || "Gestionnaire"),
      organisation_nom: m.org_designation || null,
      message: m.message,
      attachment: m.attachment
        ? {
            ...m.attachment,
            url: m.attachment.url?.replace(
              /^\/uploads\/chat\//,
              "/chat/attachments/",
            ),
          }
        : null,
      created_at: m.created_at,
      is_mine: Boolean(isMine),
    };
  });

  // Compute unread before marking or return read state
  const readRes = await pool.query(
    `SELECT last_read_message_id FROM signalement_chat_reads WHERE incidentid = $1 AND viewer_key = $2`,
    [incident.id_incident, viewerKey],
  );
  const lastReadId = Number(readRes.rows[0]?.last_read_message_id || 0);

  const handlerName = [incident.handler_nom, incident.handler_prenom]
    .filter(Boolean)
    .join(" ")
    .trim();

  return {
    success: true,
    status: "success",
    data: {
      incident: {
        id_incident: incident.id_incident,
        code_unique: incident.code_unique,
        categorie: incident.categorie,
        niveau: incident.niveau,
        lieu: incident.lieu,
        description: incident.description,
        created_at: incident.created_at || incident.date_create,
        attribution_status: incident.attribution_status || "Nouveau",
        organisation_nom: incident.organisation_nom || null,
        gestionnaire_nom: handlerName || null,
      },
      viewer_role: role,
      viewer_name: userContext?.fullName || "Déposant",
      last_read_message_id: lastReadId,
      messages,
    },
  };
}

/**
 * Mark a discussion as read up to the latest message ID.
 */
export async function markDiscussionRead({
  incidentid,
  code,
  account,
  lastMessageId,
}) {
  const access = await canAccessIncidentChat({ incidentid, code, account });
  if (!access.allowed) {
    return { success: false, status: access.status, message: access.message };
  }

  let targetId = Number.parseInt(lastMessageId, 10);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    const maxRes = await pool.query(
      "SELECT COALESCE(MAX(id), 0) AS max_id FROM signalement_messages WHERE incidentid = $1",
      [access.incident.id_incident],
    );
    targetId = Number(maxRes.rows[0]?.max_id || 0);
  }

  await pool.query(
    `INSERT INTO signalement_chat_reads (incidentid, viewer_key, last_read_message_id, updated_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (incidentid, viewer_key)
     DO UPDATE SET
       last_read_message_id = GREATEST(signalement_chat_reads.last_read_message_id, EXCLUDED.last_read_message_id),
       updated_at = CURRENT_TIMESTAMP`,
    [access.incident.id_incident, access.viewerKey, targetId],
  );

  return { success: true, status: "success", last_read_message_id: targetId };
}

/**
 * Send notifications (In-App + Web Push) to the other party when a chat message is posted.
 */
async function dispatchChatNotifications({
  incident,
  senderRole,
  senderUserId,
  senderLabel,
  messageText,
  hasAttachment,
}) {
  const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
  const preview = messageText
    ? messageText.length > 90
      ? `${messageText.slice(0, 87)}...`
      : messageText
    : hasAttachment
      ? "📎 Pièce jointe envoyée"
      : "Nouveau message";

  const recipientUserIds = new Set();

  if (senderRole === "deposant") {
    // Notify assigned handler and/or assigned organisation members
    if (incident.handler_userid) {
      recipientUserIds.add(Number(incident.handler_userid));
    }
    if (incident.org_owner_userid) {
      recipientUserIds.add(Number(incident.org_owner_userid));
    }
    if (incident.handler_org_id) {
      const orgUsersRes = await pool.query(
        `SELECT DISTINCT u.userid
         FROM utilisateurs u
         LEFT JOIN categorieutilisateurorg cuo ON u.type = 'second' AND u.categorieutilisateurid = cuo.categorieutilisateurorgid
         LEFT JOIN assignercategorieutilisateurorg acuo ON u.userid = acuo.userid AND acuo.status = 'actif'
         LEFT JOIN organisation org ON org.userid = u.userid
         WHERE u.etat = 'actif'
           AND (cuo.organisationid = $1 OR acuo.organisationid = $1 OR org.organisationid = $1)`,
        [incident.handler_org_id],
      );
      orgUsersRes.rows.forEach((r) => recipientUserIds.add(Number(r.userid)));
    }
  } else {
    // Intervenant -> notify the deposant if they have an account
    if (incident.owner_userid) {
      recipientUserIds.add(Number(incident.owner_userid));
    }
  }

  if (senderUserId) {
    recipientUserIds.delete(Number(senderUserId));
  }

  if (recipientUserIds.size === 0) return;

  const title = `💬 Message sur ${incident.code_unique}`;
  const body = `${senderLabel} : ${preview}`;
  const targetUrl = `${clientUrl}/home/discussions?incident=${incident.id_incident}`;

  await Promise.all(
    Array.from(recipientUserIds).map(async (uid) => {
      try {
        await pool.query(
          "INSERT INTO notifications (userid, title, body, url, lu, created_at) VALUES ($1, $2, $3, $4, false, CURRENT_TIMESTAMP)",
          [uid, title, body, targetUrl],
        );
      } catch (err) {
        console.log("Chat in-app notification note:", err?.message);
      }
      try {
        await SendNotification({ userid: uid, title, body, url: targetUrl });
      } catch (err) {
        console.log("Chat push notification note:", err?.message);
      }
    }),
  );
}

/**
 * Post a new message (with optional file attachment) in a signalement discussion.
 */
export async function sendMessage({
  incidentid,
  code,
  account,
  message = "",
  file = null,
}) {
  const access = await canAccessIncidentChat({ incidentid, code, account });
  if (!access.allowed) {
    return { success: false, status: access.status, message: access.message };
  }

  const cleanMessage = typeof message === "string" ? message.trim() : "";
  if (!cleanMessage && !file) {
    return {
      success: false,
      status: 400,
      message: "Veuillez saisir un message ou joindre un fichier.",
    };
  }

  const { incident, role, viewerKey, userContext } = access;

  let attachment = null;
  if (file) {
    const sizeLabel =
      file.size >= 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`;
    attachment = {
      url: `/chat/attachments/${file.filename}`,
      filename: file.originalname,
      mimetype: file.mimetype,
      size: sizeLabel,
    };
  }

  let senderLabel = "Victime / Déposant";
  let senderOrgId = null;

  if (role === "deposant") {
    senderLabel =
      !incident.anonyme && userContext?.fullName
        ? userContext.fullName
        : `Déposant (${incident.code_unique})`;
  } else {
    senderOrgId = userContext?.organisationid || null;
    if (userContext?.organisation_nom && userContext?.fullName) {
      senderLabel = `${userContext.fullName} • ${userContext.organisation_nom}`;
    } else if (userContext?.organisation_nom) {
      senderLabel = userContext.organisation_nom;
    } else if (userContext?.fullName) {
      senderLabel = userContext.fullName;
    } else {
      senderLabel = "Organisation / Gestionnaire";
    }
  }

  const insertRes = await pool.query(
    `INSERT INTO signalement_messages
      (incidentid, sender_role, sender_userid, sender_organisationid, sender_label, message, attachment)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      incident.id_incident,
      role,
      userContext?.userid || null,
      senderOrgId,
      senderLabel,
      cleanMessage,
      attachment ? JSON.stringify(attachment) : null,
    ],
  );

  const saved = insertRes.rows[0];

  // Mark as read for sender
  await pool.query(
    `INSERT INTO signalement_chat_reads (incidentid, viewer_key, last_read_message_id, updated_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (incidentid, viewer_key)
     DO UPDATE SET
       last_read_message_id = GREATEST(signalement_chat_reads.last_read_message_id, EXCLUDED.last_read_message_id),
       updated_at = CURRENT_TIMESTAMP`,
    [incident.id_incident, viewerKey, saved.id],
  );

  // Dispatch In-App + Web Push notifications asynchronously (don't fail send on push error)
  dispatchChatNotifications({
    incident,
    senderRole: role,
    senderUserId: userContext?.userid || null,
    senderLabel,
    messageText: cleanMessage,
    hasAttachment: Boolean(attachment),
  }).catch((err) =>
    console.log("Chat notification dispatch error:", err?.message),
  );

  return {
    success: true,
    status: "success",
    data: {
      id: Number(saved.id),
      incidentid: saved.incidentid,
      sender_role: saved.sender_role,
      sender_userid: saved.sender_userid,
      sender_organisationid: saved.sender_organisationid,
      sender_label: saved.sender_label,
      organisation_nom: userContext?.organisation_nom || null,
      message: saved.message,
      attachment: saved.attachment || attachment || null,
      created_at: saved.created_at,
      is_mine: true,
    },
  };
}
