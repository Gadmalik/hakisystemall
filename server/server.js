import pool from "./db.js";
import bcrypt from "bcrypt";
import { consumeLoginLink, createLoginLink } from "./services/loginLink.js";
import {
  createAccountSession,
  getAccountSession,
} from "./services/accountSession.js";
import express from "express";
import cors from "cors";
import path from "path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import {
  canAccessIncidentChat,
  enableChatConsent,
  ensureChatTables,
  getChatConsentStatus,
  getUserChatContext,
  getMessages as getChatMessages,
  getTotalUnreadCount as getChatUnreadCount,
  listDiscussions as listChatDiscussions,
  markDiscussionRead as markChatDiscussionRead,
  sendMessage as sendChatMessage,
} from "./services/chat.js";
import {
  addArticle,
  getArticle,
  getDossier,
  getUser,
  setEtatAttribut,
  suivreDossier,
  updateProfile,
  updateUtilisateur,
} from "./queries.js";
import multer from "multer";
import { fileURLToPath } from "url";
import {
  AddUtilisateur,
  AddUtilisateurOrg,
  getUserByCode,
  GetUtilisateur,
  login,
  SetMdpUtilisateur,
  UpdateUtilisateur,
} from "./services/utilisateurs.js";
import {
  ConfirmMail,
  ConfirmOrgMail,
  UserValidationMail,
} from "./services/mailsModel.js";
import { sendMail } from "./services/mail.js";
import {
  AddSignalement,
  getIncidentById,
  getIncidentByUser,
  getIncidentOrienteByOrganisationId,
  getIncidentOrienteByUserId,
  getIncidentSuivieByUserId,
  getIncidentStats,
} from "./services/incident.js";
import { SendNotification, SubscribeUser } from "./services/notification.js";
import {
  actionOrganisations,
  addOrganisation,
  assignerdomaine,
  getOrganisation,
  getOrganisations,
  getTypeOrganisation,
} from "./services/organisation.js";
import {
  addAssignerCategorieUtilisateur,
  addCategorieUtilisateurOrg,
  addCatUtilisateur,
  getcategorieutilisateurOrg,
  getCatUtilisateur,
  getDefaultCategorieUtilisateur,
  getFonctionnalitesByCategorieutilisateurs,
  getUtilisateursByOrganisationId,
  updateCatUtilisateur,
} from "./services/categorieutilisateurs.js";
import {
  addFonctionnalites,
  getFonctionnalites,
  updateFonctionnalites,
} from "./services/fonctionnalites.js";

// recréer __filename et __dirname
const __filename = fileURLToPath(import.meta.url);
const port = process.env.PORT;
const __dirname = path.dirname(__filename);
const organisationDocumentsDir = path.join(
  __dirname,
  "private",
  "organisation-documents",
);
fs.mkdirSync(organisationDocumentsDir, { recursive: true });
const upload = multer({ dest: "uploads" });
const uploadlogo = multer({ dest: "uploads/logo" });
const uploadannexes = multer({ dest: "uploads/annexes" });
const uploadOrganisation = multer({
  storage: multer.diskStorage({
    destination: (_req, file, callback) => {
      const directory =
        file.fieldname === "logo_url"
          ? path.join(__dirname, "uploads", "logo")
          : organisationDocumentsDir;
      fs.mkdirSync(directory, { recursive: true });
      callback(null, directory);
    },
    filename: (_req, file, callback) => {
      const extension = path
        .extname(file.originalname || "")
        .replace(/[^a-zA-Z0-9.]/g, "")
        .slice(0, 12);
      callback(null, `${randomBytes(16).toString("hex")}${extension}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 9 },
  fileFilter: (_req, file, callback) => {
    const allowedTypes =
      file.fieldname === "logo_url"
        ? ["image/jpeg", "image/png", "image/webp"]
        : ["application/pdf", "image/jpeg", "image/png"];
    callback(null, allowedTypes.includes(file.mimetype));
  },
}).fields([
  { name: "logo_url", maxCount: 1 },
  { name: "documents_legaux", maxCount: 8 },
]);
const chatUploadsDir = path.join(__dirname, "uploads", "chat");
fs.mkdirSync(chatUploadsDir, { recursive: true });
const uploadchat = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, chatUploadsDir),
    filename: (_req, file, cb) => {
      const ext = path
        .extname(file.originalname || "")
        .replace(/[^a-zA-Z0-9.]/g, "")
        .slice(0, 12);
      cb(null, `${randomBytes(16).toString("hex")}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
});
const app = express();
app.use(express.json());
app.use(cors());

async function getRequestAccount(req) {
  const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
  return getAccountSession(token);
}

async function verifyAdminCredentials(userid, password) {
  const parsedUserid = Number.parseInt(userid, 10);
  if (
    !Number.isInteger(parsedUserid) ||
    typeof password !== "string" ||
    !password
  ) {
    return false;
  }
  const result = await pool.query(
    `SELECT u.mdp, cu.isadmin
     FROM utilisateurs u
     JOIN categorieutilisateur cu
       ON cu.categorieutilisateurid = u.categorieutilisateurid
     WHERE u.userid = $1`,
    [parsedUserid],
  );
  return Boolean(
    result.rows[0]?.isadmin &&
    result.rows[0]?.mdp &&
    (await bcrypt.compare(password, result.rows[0].mdp)),
  );
}

app.get("/users", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.userid, u.nom, u.prenom, u.username, u.email, u.phone,
              u.type, u.etat, u.date_create, cu.isadmin
       FROM utilisateurs u
       LEFT JOIN categorieutilisateur cu
         ON cu.categorieutilisateurid = u.categorieutilisateurid`,
    );
    res.json({ data: result.rows, status: "success", code: "success" });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
    });
  }
});

app.get("/users/:organisationid", async (req, res) => {
  try {
    const { organisationid } = req.params;
    const result = await getUtilisateursByOrganisationId({ organisationid });
    res.json(result);
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
    });
  }
});

app.delete("/users/:id", async (req, res) => {
  const userid = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(userid) || userid < 1) {
    return res
      .status(400)
      .json({ success: false, message: "Identifiant utilisateur invalide." });
  }
  try {
    if (
      !(await verifyAdminCredentials(
        req.body?.adminUserid,
        req.body?.adminPassword,
      ))
    ) {
      return res.status(403).json({
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }
    const result = await pool.query(
      "DELETE FROM utilisateurs WHERE userid = $1 RETURNING userid, nom, prenom, email",
      [userid],
    );
    if (!result.rowCount) {
      return res
        .status(404)
        .json({ success: false, message: "Utilisateur introuvable." });
    }
    const deletedUser = result.rows[0];
    if (deletedUser.email) {
      const emailResult = await sendMail({
        to: deletedUser.email,
        subject: "[HAKI SYSTEM] Suppression de votre compte",
        text: `<p>Bonjour ${deletedUser.prenom || ""} ${deletedUser.nom || ""},</p><p>Votre compte HAKI SYSTEM a été supprimé par l'administration. Pour toute question ou demande de recours, écrivez à <a href="mailto:infos.taasisi@gmail.com">infos.taasisi@gmail.com</a>.</p>`,
      });
      if (!emailResult.success) {
        console.error(
          "Échec de l'e-mail de suppression de compte :",
          emailResult.message,
        );
      }
    }
    return res.json({ success: true, message: "Compte supprimé." });
  } catch (error) {
    console.error("Erreur lors de la suppression d'un utilisateur :", error);
    if (error.code === "23503") {
      return res.status(409).json({
        success: false,
        message:
          "Ce compte est encore associé à des données et ne peut pas être supprimé.",
      });
    }
    return res
      .status(500)
      .json({ success: false, message: "Impossible de supprimer ce compte." });
  }
});

app.get("/login", async (req, res) => {
  try {
    const { identifiant, mdp } = req.query;
    const result = await login({ identifiant, mdp });
    if (result.success && result.status === "success" && result.data?.userid) {
      const sessionToken = await createAccountSession(result.data.userid);
      const safeUser = { ...result.data };
      delete safeUser.mdp;
      return res.json({ ...result, data: safeUser, sessionToken });
    }
    return res.json(result);
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
    });
  }
});

app.post("/auth/login-link", async (req, res) => {
  const { token } = req.body;
  if (typeof token !== "string" || token.length < 40) {
    return res.status(400).json({
      success: false,
      message: "Lien de connexion invalide ou expiré.",
    });
  }
  try {
    const user = await consumeLoginLink(token);
    if (!user) {
      return res.status(400).json({
        success: false,
        message: "Ce lien de connexion est invalide, expiré ou déjà utilisé.",
      });
    }
    const sessionToken = await createAccountSession(user.userid);
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: user, sessionToken });
  } catch (error) {
    console.error("Erreur lors de l'utilisation du lien de connexion :", error);
    return res.status(500).json({
      success: false,
      message: "Impossible d'ouvrir la session depuis ce lien.",
    });
  }
});

app.post("/user", async (req, res) => {
  try {
    const {
      nom,
      prenom,
      phone,
      email,
      username,
      categorie,
      categorieutilisateurid,
      mdp,
      adresse = "",
    } = req.body;
    const malik = "";
    const date = new Date();
    const date_create = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const code = Math.floor(100000 + Math.random() * 900000);
    const textmail = ConfirmMail(`${nom} ${prenom}`, code);
    const result = await AddUtilisateur({
      nom,
      prenom,
      phone,
      email,
      username,
      categorieutilisateurid: categorieutilisateurid || categorie,
      mdp,
      adresse,
      date_create,
      code,
    });
    if (result.success && Object.keys(result.data).length < 1) {
      const sendmail = await sendMail({
        to: email,
        subject: "Confirmation de votre compte",
        text: textmail,
      });
      console.log(sendmail);
      if (!sendmail.success) {
        res.json({
          message: "Une erreur s'est produite !",
          status: "error",
          code: "",
          error: sendmail.error,
        });
      }
    }
    // if (result.success && result.data?.userid && email) {
    //   const loginLink = await createLoginLink(result.data.userid);
    //   await sendMail({
    //     to: email,
    //     subject: "Votre accès direct à HAKI SYSTEM",
    //     text: UserValidationMail({
    //       nom,
    //       prenom,
    //       email,
    //       clientUrl: process.env.CLIENT_URL,
    //       loginLink,
    //       etat: "actif",
    //     }),
    //   });
    // }
    if (
      result.success &&
      result.data?.userid &&
      result.data?.etat === "actif"
    ) {
      result.sessionToken = await createAccountSession(result.data.userid);
    }
    res.json(result);
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.post("/user/:organisationid", async (req, res) => {
  try {
    const { organisationid } = req.params;
    const organisation = await getOrganisation({ organisationid });

    if (organisation.success) {
      const {
        nom,
        prenom,
        phone,
        email,
        username,
        categorie,
        adresse = "",
      } = req.body;
      console.log(req.body);
      const date = new Date();
      const date_create = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
      const code = Math.floor(100000 + Math.random() * 900000);
      const textmail = ConfirmOrgMail(
        `${nom} ${prenom}`,
        email,
        code,
        organisation.data.designation,
      );
      const result = await AddUtilisateurOrg({
        nom,
        prenom,
        phone,
        email,
        username,
        categorie,
        adresse,
        date_create,
        code,
      });
      if (result.status) {
        const sendmail = await sendMail({
          to: email,
          subject: "Invitation - " + organisation.data.designation,
          text: textmail,
        });
        if (!sendmail.success) {
          res.json({
            message: "Une erreur s'est produite !",
            status: "error",
            code: "",
            error: sendmail.error,
          });
        }
      }
      res.json(result);
    } else {
      res.json({
        message: "Organisation non trouvée!",
        status: "error",
        code: "",
        error: "organisation not found",
        success: false,
      });
    }
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.put("/user/mdp", async (req, res) => {
  try {
    const { userid, mdp } = req.body;
    const result = await SetMdpUtilisateur({ userid, mdp });
    const activatedUser = result?.data?.user || result?.data;
    if (
      result?.success &&
      activatedUser?.userid &&
      (activatedUser?.etat === "actif" || activatedUser?.type === "second")
    ) {
      result.sessionToken = await createAccountSession(activatedUser.userid);
    }
    res.json(result);
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.put("/user/code", async (req, res) => {
  try {
    const { code, email } = req.body;
    const result = await getUserByCode({ code, email });
    res.json(result);
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.get(
  "/getfonctionnalitebycategorieutilisateur/:categorieutilisateurid/:type",
  async (req, res) => getFonctionnalitesByCategorieutilisateurs(req, res),
);

app.get("/user/:id", async (req, res) => GetUtilisateur(req, res));

app.get("/categorieutilisateur", async (req, res) =>
  getCatUtilisateur(req, res),
);

app.get("/getdefaultcategorieutilisateur", async (req, res) =>
  getDefaultCategorieUtilisateur(req, res),
);

app.post("/categorieutilisateur", async (req, res) =>
  addCatUtilisateur(req, res),
);

app.put("/categorieutilisateur", async (req, res) =>
  updateCatUtilisateur(req, res),
);

app.get(
  "/getincidentorientebyorganisationid/:organisationid/:userid",
  async (req, res) => getIncidentOrienteByOrganisationId(req, res),
);

app.get("/getincidentorientebyuserid/:userid", async (req, res) =>
  getIncidentOrienteByUserId(req, res),
);

app.get("/getincidentsuiviebyuserid/:userid", async (req, res) =>
  getIncidentSuivieByUserId(req, res),
);

app.get("/categorie_incident", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM categorie_incident");
    res.json({ data: result.rows, status: "success", code: "success" });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});
app.post("/add_categorie", async (req, res) => {
  try {
    const { designation, niveau } = req.body;
    if (!designation || !designation.trim()) {
      return res.json({
        status: "error",
        success: false,
        code: "invalid_input",
        message: "La désignation est requise !",
      });
    }
    const date = new Date();
    const date_create = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const verif = await pool.query(
      "SELECT * FROM categorie_incident WHERE LOWER(TRIM(designation))=LOWER(TRIM($1))",
      [designation.trim()],
    );
    if (verif.rowCount > 0) {
      res.json({
        status: "error",
        success: false,
        code: "designation_used",
        message: "Cette catégorie d'incident existe déjà !",
      });
      return;
    }
    const add = await pool.query(
      "INSERT INTO categorie_incident(designation, date, etat, niveau) VALUES($1, $2, $3, $4) RETURNING *",
      [designation.trim(), date_create, "actif", niveau || "moyen"],
    );
    res.json({
      data: add.rows[0],
      status: "success",
      success: true,
      message: "Catégorie ajoutée avec succès",
    });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      success: false,
      code: "",
      error: error,
    });
  }
});

app.post("/categorie_incident", async (req, res) => {
  try {
    const { designation, niveau } = req.body;
    if (!designation || !designation.trim()) {
      return res.status(400).json({
        status: "error",
        success: false,
        message: "La désignation est requise",
      });
    }
    const date = new Date();
    const date_create = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const verif = await pool.query(
      "SELECT * FROM categorie_incident WHERE LOWER(TRIM(designation))=LOWER(TRIM($1))",
      [designation.trim()],
    );
    if (verif.rowCount > 0) {
      return res.json({
        status: "error",
        success: false,
        code: "designation_used",
        message: "Cette catégorie d'incident existe déjà !",
      });
    }
    const add = await pool.query(
      "INSERT INTO categorie_incident(designation, date, etat, niveau) VALUES($1, $2, $3, $4) RETURNING *",
      [designation.trim(), date_create, "actif", niveau || "moyen"],
    );
    res.json({
      data: add.rows[0],
      status: "success",
      success: true,
      message: "Catégorie ajoutée avec succès",
    });
  } catch (error) {
    console.log("Error in POST /categorie_incident:", error);
    res.status(500).json({
      message: "Une erreur s'est produite !",
      status: "error",
      success: false,
      code: "",
      error: error.message,
    });
  }
});

app.get("/get_categorie", async (req, res) => {
  try {
    const types = await pool.query(
      "SELECT * FROM categorie_incident WHERE etat='actif'",
    );
    res.json({ status: "success", data: types.rows });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "error",
      error,
    });
  }
});

app.get("/typeorganisation", async (req, res) => {
  try {
    const reponse = await getTypeOrganisation();
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "error",
      error,
    });
  }
});

app.post("/organisation/add", uploadOrganisation, async (req, res) => {
  try {
    const logoFile = req.files?.logo_url?.[0];
    const legalDocuments = req.files?.documents_legaux || [];
    if (!logoFile || legalDocuments.length === 0) {
      return res.status(400).json({
        success: false,
        status: "error",
        message: "Un logo et au moins un document légal sont requis.",
      });
    }
    const logo_url = `/logo/${logoFile.filename}`;
    const {
      designation,
      sigle,
      typeorganisationid,
      pays,
      province,
      ville,
      adresse_org,
      phone_org,
      email_org,
      site_web,
      reseaux_sociaux,
      userid,
    } = req.body;
    const reponse = await addOrganisation({
      designation,
      sigle,
      typeorganisationid,
      pays,
      province,
      ville,
      adresse_org,
      phone_org,
      email_org,
      site_web,
      reseaux_sociaux,
      logo_url,
      documents: legalDocuments,
      userid,
    });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.get("/organisations", async (req, res) => {
  try {
    const reponse = await getOrganisations();
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "error",
      error,
    });
  }
});

app.get("/organisation-document/:documentid", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account)
      return res
        .status(401)
        .json({ success: false, message: "Connexion requise." });

    const admin = await pool.query(
      `SELECT cu.isadmin
       FROM utilisateurs u
       JOIN categorieutilisateur cu ON cu.categorieutilisateurid = u.categorieutilisateurid
       WHERE u.userid = $1`,
      [account.userid],
    );
    if (!admin.rows[0]?.isadmin) {
      return res
        .status(403)
        .json({ success: false, message: "Accès réservé à l'administration." });
    }

    const result = await pool.query(
      "SELECT original_name, stored_filename FROM organisation_documents WHERE documentid = $1",
      [req.params.documentid],
    );
    if (!result.rowCount)
      return res
        .status(404)
        .json({ success: false, message: "Document introuvable." });

    const document = result.rows[0];
    return res.download(
      path.join(organisationDocumentsDir, document.stored_filename),
      document.original_name,
    );
  } catch (error) {
    console.error("Échec de lecture d'un document légal :", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de consulter ce document.",
    });
  }
});

app.post("/organisation/:action", async (req, res) => {
  try {
    const { action } = req.params;
    if (
      !(await verifyAdminCredentials(
        req.body?.adminUserid,
        req.body?.adminPassword,
      ))
    ) {
      return res.status(403).json({
        status: "error",
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }
    const reponse = await actionOrganisations({ action, ...req.body });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.delete("/organisation/:id", async (req, res) => {
  const { id } = req.params;
  try {
    if (
      !(await verifyAdminCredentials(
        req.body?.adminUserid,
        req.body?.adminPassword,
      ))
    ) {
      return res.status(403).json({
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }
    const result = await pool.query(
      "DELETE FROM organisation WHERE organisationid = $1 RETURNING designation, email_org",
      [id],
    );
    if (!result.rowCount) {
      return res
        .status(404)
        .json({ success: false, message: "Organisation introuvable." });
    }
    const deletedOrganisation = result.rows[0];
    if (deletedOrganisation.email_org) {
      const emailResult = await sendMail({
        to: deletedOrganisation.email_org,
        subject: `[HAKI SYSTEM] Suppression de ${deletedOrganisation.designation}`,
        text: `<p>L'organisation <strong>${deletedOrganisation.designation}</strong> a été supprimée de HAKI SYSTEM par l'administration.</p><p>Pour toute question ou demande de recours, écrivez à <a href="mailto:infos.taasisi@gmail.com">infos.taasisi@gmail.com</a>.</p>`,
      });
      if (!emailResult.success) {
        console.error(
          "Échec de l'e-mail de suppression d'organisation :",
          emailResult.message,
        );
      }
    }
    return res.json({ success: true, message: "Organisation supprimée." });
  } catch (error) {
    console.error("Erreur lors de la suppression d'une organisation :", error);
    if (error.code === "23503") {
      return res.status(409).json({
        success: false,
        message:
          "Cette organisation est encore liée à des comptes ou à des dossiers et ne peut pas être supprimée.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Impossible de supprimer cette organisation.",
    });
  }
});

app.post("/categorieutilisateurorg", async (req, res) => {
  try {
    const { libelle, description, organisationid, userid, fonctionnalites } =
      req.body;
    const reponse = await addCategorieUtilisateurOrg({
      libelle,
      description,
      organisationid,
      userid,
      fonctionnalites,
    });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.get("/getcategorieutilisateurorg/:organisationid", async (req, res) => {
  try {
    const { organisationid } = req.params;
    const reponse = await getcategorieutilisateurOrg({ organisationid });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.post("/assignerdomaine", async (req, res) => assignerdomaine(req, res));

async function createIncidentFromRequest(req, res, userid = null) {
  try {
    const date_create = new Date().toISOString().split("T")[0];
    const {
      categorieid,
      lieu,
      description,
      date,
      contact,
      genre,
      trancheage,
      trancheAgeDetail,
      responsableInforme,
      iscontact,
    } = req.body;
    const validAgeBands = new Set([
      "0-5",
      "6-11",
      "12-14",
      "15-17",
      "18-25",
      "26-35",
      "36-50",
      "51+",
    ]);
    if (!["oui", "non", "inconnu"].includes(responsableInforme)) {
      return res.status(400).json({
        success: false,
        message:
          "Veuillez indiquer si le responsable est au courant, ou sélectionner « Je ne sais pas ».",
      });
    }
    if (trancheAgeDetail && !validAgeBands.has(trancheAgeDetail)) {
      return res.status(400).json({
        success: false,
        message: "La tranche d'âge sélectionnée n'est pas valide.",
      });
    }
    if (trancheage && !["1", "2", "3", "4", "5"].includes(trancheage)) {
      return res.status(400).json({
        success: false,
        message: "La tranche d'âge sélectionnée n'est pas valide.",
      });
    }
    const annexes = req.files
      ? req.files.map((file) => ({
          path: file.path,
          filename: file.originalname,
          size: `${(file.size / (1024 * 1024)).toFixed(2)} MB`,
          mimetype: file.mimetype,
          url: `/uploads/annexes/${file.filename}`,
        }))
      : [];
    const reponse = await AddSignalement({
      categorieid: parseInt(categorieid, 10),
      date,
      lieu,
      description,
      date_create,
      userid,
      contact,
      genre,
      trancheage: trancheage ? parseInt(trancheage, 10) : null,
      trancheAgeDetail,
      responsableInforme,
      iscontact: iscontact === "true" || iscontact === true,
      annexes,
    });
    return res.json(reponse);
  } catch (error) {
    console.log("Error in /incident:", error);
    res.status(500).json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
}

app.post("/incident", uploadannexes.array("annexe", 5), async (req, res) =>
  createIncidentFromRequest(req, res),
);

app.post(
  "/account/incidents",
  uploadannexes.array("annexe", 5),
  async (req, res) => {
    try {
      const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
      const session = await getAccountSession(token);
      if (!session) {
        return res.status(401).json({
          success: false,
          message:
            "Votre session a expiré. Reconnectez-vous pour déposer un signalement depuis votre compte.",
        });
      }
      return createIncidentFromRequest(req, res, session.userid);
    } catch (error) {
      console.error(
        "Erreur lors de la vérification de la session du déposant :",
        error,
      );
      return res.status(500).json({
        success: false,
        message: "Impossible de vérifier votre compte.",
      });
    }
  },
);

app.get("/account/incidents", async (req, res) => {
  try {
    const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
    const session = await getAccountSession(token);
    if (!session) {
      return res.status(401).json({
        success: false,
        message:
          "Votre session a expiré. Reconnectez-vous pour consulter vos signalements.",
      });
    }
    const result = await pool.query(
      `SELECT inc.id_incident, inc.code_unique, inc.created_at, inc.date_incident,
              inc.lieu, inc.description, inc.age, inc.tranche_age,
              inc.responsable_informe, cat.designation AS categorie,
              COALESCE(latest.status, CASE WHEN inc.status = 'actif' THEN 'En attente' ELSE inc.status END) AS suivi_status,
              latest.date AS date_statut, latest.organisation_nom
       FROM incident inc
       JOIN categorie_incident cat ON cat.categorie_id = inc.categorieid
       LEFT JOIN LATERAL (
         SELECT ad.status, ad.date, org.designation AS organisation_nom
         FROM attribuerdossier ad
         LEFT JOIN organisation org ON org.organisationid = ad.organisationid
         WHERE ad.dossierid = inc.id_incident
         ORDER BY ad.attribuerid DESC
         LIMIT 1
       ) latest ON true
       WHERE inc.userid = $1
       ORDER BY inc.created_at DESC NULLS LAST, inc.id_incident DESC`,
      [session.userid],
    );
    return res.json({ success: true, status: "success", data: result.rows });
  } catch (error) {
    console.error(
      "Erreur lors du chargement des signalements du déposant :",
      error,
    );
    return res.status(500).json({
      success: false,
      message: "Impossible de charger vos signalements.",
    });
  }
});

app.post("/incident/claim", async (req, res) => {
  app.get(
    "/account/organisations/:organisationid/incidents",
    async (req, res) => {
      try {
        const account = await getRequestAccount(req);
        if (!account)
          return res
            .status(401)
            .json({ success: false, message: "Votre session a expiré." });

        const membership = await pool.query(
          `SELECT EXISTS (
         SELECT 1 FROM organisation
         WHERE organisationid = $1 AND userid = $2
         UNION ALL
         SELECT 1 FROM assignercategorieutilisateurorg
         WHERE organisationid = $1 AND userid = $2 AND status = 'actif'
       ) AS is_member`,
          [req.params.organisationid, account.userid],
        );
        if (!membership.rows[0]?.is_member) {
          return res.status(403).json({
            success: false,
            message: "Accès réservé aux membres de cette organisation.",
          });
        }

        const result = await pool.query(
          `WITH latest_assignment AS (
         SELECT DISTINCT ON (dossierid)
                dossierid, organisationid, status, date
         FROM attribuerdossier
         ORDER BY dossierid, attribuerid DESC
       )
       SELECT inc.id_incident, inc.code_unique, inc.date_incident, inc.created_at,
              inc.lieu, cat.designation AS categorie,
              latest.status AS statusatt, latest.date AS dateatt
       FROM latest_assignment latest
       JOIN incident inc ON inc.id_incident = latest.dossierid
       JOIN categorie_incident cat ON cat.categorie_id = inc.categorieid
       WHERE latest.organisationid = $1
         AND COALESCE(latest.status, '') NOT IN ('abandonné', 'refusé')
       ORDER BY inc.created_at DESC NULLS LAST, inc.id_incident DESC`,
          [req.params.organisationid],
        );
        return res.json({
          success: true,
          status: "success",
          data: result.rows,
        });
      } catch (error) {
        console.error("Échec du rapport organisationnel :", error);
        return res.status(500).json({
          success: false,
          message: "Impossible de charger le rapport organisationnel.",
        });
      }
    },
  );
  const { incidentid, code_unique, userid } = req.body;
  const parsedIncidentId = Number.parseInt(incidentid, 10);
  const parsedUserId = Number.parseInt(userid, 10);
  if (
    !Number.isInteger(parsedIncidentId) ||
    !Number.isInteger(parsedUserId) ||
    typeof code_unique !== "string" ||
    !code_unique.trim()
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Les informations du signalement et du compte sont obligatoires.",
    });
  }
  try {
    const result = await pool.query(
      "UPDATE incident SET userid = $1 WHERE id_incident = $2 AND code_unique = $3 AND userid IS NULL RETURNING id_incident",
      [parsedUserId, parsedIncidentId, code_unique.trim()],
    );
    if (!result.rowCount) {
      return res.status(409).json({
        success: false,
        message:
          "Ce signalement ne peut pas être rattaché à ce compte. Vérifiez le code ou connectez-vous au compte auquel il est déjà associé.",
      });
    }
    return res.json({
      success: true,
      message: "Signalement rattaché au compte.",
    });
  } catch (error) {
    console.error("Erreur lors du rattachement d'un signalement :", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de rattacher le signalement au compte.",
    });
  }
});

const getScopedIncidentStats = async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        status: "error",
        message: "Reconnectez-vous pour consulter vos statistiques.",
      });
    }
    const userContext = await getUserChatContext(account.userid);
    if (!userContext) {
      return res.status(401).json({
        success: false,
        status: "error",
        message: "Utilisateur introuvable ou inactif.",
      });
    }
    return getIncidentStats(req, res, {
      userid: userContext.userid,
      organisationid: userContext.organisationid,
    });
  } catch (error) {
    console.error("Error resolving dashboard statistics scope:", error);
    return res.status(500).json({
      success: false,
      status: "error",
      message: "Erreur lors de la récupération des statistiques.",
    });
  }
};

app.get("/incident/stats", getScopedIncidentStats);
app.get("/incident_stats", getScopedIncidentStats);

app.get("/incident/:userid", async (req, res) => {
  try {
    const { userid } = req.params;
    const reponse = await getIncidentByUser({ userid });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.get("/signalement/:signalementid", async (req, res) =>
  getIncidentById(req, res),
);
app.get("/signalement/:signalementid/:cond", async (req, res) =>
  getIncidentById(req, res),
);

app.post("/notification/subscribe", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour activer les notifications.",
      });
    }
    const { subscription } = req.body;
    const reponse = await SubscribeUser({
      subscription,
      userid: account.userid,
    });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.post("/notification/send", async (req, res) => {
  try {
    const { userid, title, body, url } = req.body;
    const reponse = await SendNotification({ userid, title, body, url });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error: error,
    });
  }
});

app.get("/getincident", async (req, res) => {
  try {
    const { limit, userid, status, categorieid, niveau, search, all, libre } =
      req.query;
    const libreFilter =
      libre || (status === "libre" || status === "libres" ? "true" : undefined);

    if (libreFilter === "true") {
      const account = await getRequestAccount(req);
      if (!account) {
        return res.status(401).json({
          success: false,
          message: "Reconnectez-vous pour consulter les signalements libres.",
        });
      }
      const userContext = await getUserChatContext(account.userid);
      if (!userContext) {
        return res.status(401).json({
          success: false,
          message: "Utilisateur introuvable ou inactif.",
        });
      }
      const datas = await getDossier({
        limit,
        categorieid,
        niveau,
        search,
        libre: "true",
        domainIds: userContext.domainIds,
      });
      return res.json({ ...datas });
    }

    const datas = await getDossier({
      userid,
      limit,
      status,
      categorieid,
      niveau,
      search,
      libre: libreFilter,
      all: all || (!userid ? "true" : undefined),
    });
    res.json({ ...datas });
  } catch (error) {
    console.log("Error in /getincident:", error);
    res.status(500).json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error,
    });
  }
});

app.post("/suivredossier", async (req, res) => {
  const {
    userid,
    dossierid,
    organisationid,
    commentiare,
    type,
    status,
    orientationid,
  } = req.body;
  const reponse = await suivreDossier({
    userid,
    dossierid,
    organisationid,
    commentiare,
    type,
    status,
    orientationid,
  });
  res.json({ ...reponse });
});

app.post("/set_etat_attribut", async (req, res) => {
  const { attribuerid, status } = req.body;
  const reponse = await setEtatAttribut({ attribuerid, status });
  res.json({ ...reponse });
});

app.post("/add_article", upload.single("file"), async (req, res) => {
  try {
    const { titre, contenu, userid } = req.body;
    const piecesJointe = req.file.filename;
    const typepiece = req.file.mimetype;
    const reponse = await addArticle({
      titre,
      contenu,
      piecesJointe,
      typepiece,
      userid,
    });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error,
    });
  }
});

app.get("/getarticle", async (req, res) => {
  try {
    const datas = await getArticle({
      articleid: req.query.articleid,
      filter: req.query.filter,
    });
    res.json({ ...datas });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error,
    });
  }
});

app.get("/getuser", async (req, res) => {
  try {
    const datas = await getUser({ username: req.query.username });
    res.json({ ...datas });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error,
    });
  }
});

app.put("/user/status", async (req, res) => {
  console.log("test");
  try {
    const {
      userid,
      etat,
      messageExplication = "",
      adminUserid,
      adminPassword,
    } = req.body;
    if (!userid || !["actif", "inactif", "refuse"].includes(etat)) {
      return res.status(400).json({
        success: false,
        message: "Un utilisateur et un statut valide sont requis.",
      });
    }
    if (!(await verifyAdminCredentials(adminUserid, adminPassword))) {
      return res.status(403).json({
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }

    const updateResult = await pool.query(
      "UPDATE utilisateurs SET etat = $1 WHERE userid = $2 RETURNING userid, nom, prenom, email, etat",
      [etat, parseInt(userid, 10)],
    );

    if (updateResult.rowCount === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Utilisateur introuvable." });
    }

    const user = updateResult.rows[0];
    if (etat === "actif") {
      // verify if the user is linked to an organisation and update the organisation status if necessary

      await pool.query(
        "UPDATE organisation SET status = 'actif' WHERE userid = $1",
        [user.userid],
      );
    }
    const title =
      etat === "actif"
        ? "Compte HAKI System validé"
        : etat === "refuse"
          ? "Demande de compte rejetée"
          : "Compte HAKI System suspendu";
    const body =
      etat === "actif"
        ? "Votre compte a été validé par l'administration."
        : `Votre compte a été ${etat === "refuse" ? "rejeté" : "suspendu"} par l'administration.${messageExplication ? ` Motif : ${messageExplication}` : ""}`;
    const targetUrl = etat === "actif" ? "/home/dashboard" : "/waiting";
    try {
      await SendNotification({
        userid: user.userid,
        title,
        body,
        url: targetUrl,
      });
    } catch (pushErr) {
      console.error(
        "Échec de la notification push de statut :",
        pushErr?.message,
      );
    }
    try {
      await pool.query(
        "INSERT INTO notifications (userid, title, body, url, lu, created_at) VALUES ($1, $2, $3, $4, false, CURRENT_TIMESTAMP)",
        [user.userid, title, body, targetUrl],
      );
    } catch (notificationError) {
      console.error(
        "Échec de l'enregistrement de la notification :",
        notificationError?.message,
      );
    }
    if (user.email) {
      try {
        const loginLink =
          etat === "actif" ? await createLoginLink(user.userid) : null;
        const emailHtml = UserValidationMail({
          nom: user.nom,
          prenom: user.prenom,
          email: user.email,
          clientUrl: process.env.CLIENT_URL,
          loginLink,
          etat,
          messageExplication,
        });
        const mailResult = await sendMail({
          to: user.email,
          subject:
            etat === "actif"
              ? "[HAKI SYSTEM] Votre compte a été validé"
              : etat === "refuse"
                ? "[HAKI SYSTEM] Votre demande de compte a été rejetée"
                : "[HAKI SYSTEM] Votre compte a été suspendu",
          text: emailHtml,
        });
        if (!mailResult.success) {
          console.error(
            "Échec de l'envoi de l'e-mail de statut :",
            mailResult.message,
          );
        }
      } catch (mailError) {
        console.error(
          "Échec de la préparation de l'e-mail de statut :",
          mailError,
        );
      }
    }

    res.json({
      success: true,
      status: "success",
      message: "Statut du compte mis à jour et utilisateur notifié.",
      data: user,
    });
  } catch (error) {
    console.error("Erreur dans /user/status :", error);
    res.status(500).json({
      success: false,
      message: "Impossible de mettre à jour le statut du compte.",
    });
  }
});

app.post("/admin/request-feedback", async (req, res) => {
  const { subject, message, adminUserid, adminPassword } = req.body;
  if (
    typeof subject !== "string" ||
    !subject.trim() ||
    subject.trim().length > 180 ||
    /[\r\n]/.test(subject) ||
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 10000
  ) {
    return res.status(400).json({
      success: false,
      message: "L'objet et le message sont obligatoires.",
    });
  }
  try {
    if (!(await verifyAdminCredentials(adminUserid, adminPassword))) {
      return res.status(403).json({
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }
    const recipients = await pool.query(
      "SELECT DISTINCT LOWER(TRIM(email)) AS email FROM utilisateurs WHERE etat = 'actif' AND email IS NOT NULL AND TRIM(email) <> ''",
    );
    const escapeHtml = (value) =>
      value.replace(
        /[&<>"']/g,
        (character) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[character],
      );
    const html = `<div style="font-family:Arial,sans-serif;line-height:1.6"><p>${escapeHtml(message.trim()).replace(/\r?\n/g, "<br>")}</p><p>HAKI SYSTEM — Taasisi Opérations</p></div>`;
    let sent = 0;
    let simulated = 0;
    const failures = [];
    for (const recipient of recipients.rows) {
      const result = await sendMail({
        to: recipient.email,
        subject: subject.trim(),
        text: html,
      });
      if (result.success) {
        sent += 1;
        if (result.simulated) simulated += 1;
      } else failures.push(recipient.email);
    }
    if (failures.length) {
      return res.status(502).json({
        success: false,
        message: `Envoi partiel : ${sent} e-mail(s) envoyé(s), ${failures.length} échec(s).`,
        data: { sent, failed: failures.length },
      });
    }
    return res.json({
      success: true,
      message: simulated
        ? `Demande traitée : ${sent - simulated} e-mail(s) envoyé(s), ${simulated} e-mail(s) simulé(s) en mode développement.`
        : "Demande d'avis envoyée.",
      data: { sent, simulated },
    });
  } catch (error) {
    console.error("Erreur lors de l'envoi de la demande d'avis :", error);
    return res.status(500).json({
      success: false,
      message: "Impossible d'envoyer la demande d'avis.",
    });
  }
});

app.post("/updateprofile", async (req, res) => {
  try {
    if (req.body.userid && req.body.etat) {
      const { userid, etat, adminUserid, adminPassword } = req.body;
      if (!(await verifyAdminCredentials(adminUserid, adminPassword))) {
        return res.status(403).json({
          success: false,
          message: "Confirmation administrateur invalide.",
        });
      }
      const updateResult = await pool.query(
        "UPDATE utilisateurs SET etat = $1 WHERE userid = $2 RETURNING *",
        [etat, parseInt(userid, 10)],
      );
      if (updateResult.rowCount === 0) {
        return res.json({ success: false, message: "Utilisateur non trouvé" });
      }
      const u = updateResult.rows[0];
      if (etat === "actif") {
        try {
          await pool.query(
            "UPDATE organisation SET status = 'actif' WHERE userid = $1",
            [u.userid],
          );
          await SendNotification({
            userid: u.userid,
            title: "✅ Compte validé !",
            body: "Votre compte a été validé par l'administrateur.",
            url: "/home/dashboard",
          });
          await pool.query(
            "INSERT INTO notifications (userid, title, body, url, lu, created_at) VALUES ($1, $2, $3, $4, false, CURRENT_TIMESTAMP)",
            [
              u.userid,
              "✅ Compte validé !",
              "Votre compte a été approuvé par l'administration.",
              "/home/dashboard",
            ],
          );
          if (u.email) {
            const emailHtml = UserValidationMail({
              nom: u.nom,
              prenom: u.prenom,
              email: u.email,
              etat: "actif",
            });
            await sendMail({
              to: u.email,
              subject: "[HAKI SYSTEM] Compte validé",
              text: emailHtml,
            });
          }
        } catch (e) {
          console.log("updateprofile activation note:", e?.message);
        }
      }
      return res.json({ success: true, status: "success", data: u });
    }
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour modifier votre mot de passe.",
      });
    }
    const { username, noms, adresse, phone, email, password, oldPassword } =
      req.body;
    const reponse = await updateProfile({
      userid: account.userid,
      username,
      noms,
      adresse,
      phone,
      email,
      password,
      oldPassword,
    });
    res.json({ ...reponse });
  } catch (error) {
    console.log(error);
    res.json({
      message: "Une erreur s'est produite !",
      status: "error",
      code: "",
      error,
    });
  }
});

app.put("/updateprofile", async (req, res, next) =>
  UpdateUtilisateur(req, res, next),
);

app.post("/fonctionnalite", (req, res, next) =>
  addFonctionnalites(req, res, next),
);
app.get("/fonctionnalites", (req, res, next) =>
  getFonctionnalites(req, res, next),
);
app.put("/fonctionnalite", (req, res, next) =>
  updateFonctionnalites(req, res, next),
);

// ---------------- Notifications In-App & Push Test ----------------
app.get("/notifications/:userid", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour consulter vos notifications.",
      });
    }
    const { userid } = req.params;
    if (Number.parseInt(userid, 10) !== account.userid) {
      return res.status(403).json({
        success: false,
        message: "Vous ne pouvez consulter que vos propres notifications.",
      });
    }
    const result = await pool.query(
      "SELECT * FROM notifications WHERE userid = $1 ORDER BY id DESC LIMIT 30",
      [parseInt(userid, 10)],
    );
    res.json({ status: "success", success: true, data: result.rows });
  } catch (error) {
    console.log("Error in /notifications/:userid:", error);
    res.status(500).json({
      status: "error",
      success: false,
      message: "Impossible de charger les notifications.",
    });
  }
});

app.post("/notifications/mark-read", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour modifier vos notifications.",
      });
    }
    const { notificationid } = req.body;
    if (notificationid) {
      await pool.query(
        "UPDATE notifications SET lu = true WHERE id = $1 AND userid = $2",
        [notificationid, account.userid],
      );
    } else {
      await pool.query("UPDATE notifications SET lu = true WHERE userid = $1", [
        account.userid,
      ]);
    }
    res.json({
      status: "success",
      success: true,
      message: "Notifications marquées comme lues",
    });
  } catch (error) {
    console.log("Error in /notifications/mark-read:", error);
    res
      .status(500)
      .json({ status: "error", success: false, message: error.message });
  }
});

app.post("/notification/test-push", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour tester les notifications.",
      });
    }
    const userid = account.userid;
    const clienturl = process.env.CLIENT_URL || "http://localhost:3000";
    await SendNotification({
      userid: parseInt(userid, 10),
      title: "🔔 Test de notification Push",
      body: "Les notifications push HAKI SYSTEM sont correctement configurées et fonctionnelles !",
      url: `${clienturl}/home/dashboard`,
    });
    // Ajouter aussi en in-app
    try {
      await pool.query(
        "INSERT INTO notifications (userid, title, body, url, lu, created_at) VALUES ($1, $2, $3, $4, false, CURRENT_TIMESTAMP)",
        [
          userid,
          "🔔 Test de notification Push",
          "Les notifications push HAKI SYSTEM sont correctement configurées !",
          `${clienturl}/home/dashboard`,
        ],
      );
    } catch (e) {}
    res.json({
      status: "success",
      success: true,
      message: "Notification de test envoyée avec succès !",
    });
  } catch (error) {
    console.log("Error in /notification/test-push:", error);
    res
      .status(500)
      .json({ status: "error", success: false, message: error.message });
  }
});

// ---------------- Centre des Mails & Modèles ----------------
app.get("/mail/config", async (req, res) => {
  const hasApiKey = !!process.env.RESEND_API_KEY;
  res.json({
    success: true,
    status: "success",
    data: {
      configured: hasApiKey,
      mode: hasApiKey
        ? "production (Resend API)"
        : "simulation (mode développement)",
      fromEmail:
        process.env.NO_REPLAY_MAIL || "HAKI SYSTEM <no-reply@hakisystem.net>",
      supportedTemplates: [
        {
          id: "confirm",
          name: "Confirmation de compte",
          description:
            "Code de vérification à 6 chiffres envoyé lors de l'inscription",
        },
        {
          id: "confirm_org",
          name: "Invitation Organisation",
          description: "Lien d'invitation pour rejoindre une structure",
        },
        {
          id: "alert_domaine",
          name: "Alerte nouveau signalement (Domaine)",
          description:
            "Notifie automatiquement les organisations dont le domaine correspond au signalement",
        },
        {
          id: "status_org",
          name: "Statut Organisation",
          description:
            "Mise à jour du statut d'une organisation (validée, suspendue)",
        },
      ],
    },
  });
});

app.post("/mail/test", async (req, res) => {
  try {
    const { to, template, nom, organisation, code } = req.body;
    if (!to) {
      return res
        .status(400)
        .json({ success: false, message: "Adresse email requise" });
    }
    let htmlContent = "";
    let subject = "Test HAKI SYSTEM";

    if (template === "confirm_org") {
      subject = `Invitation à rejoindre ${organisation || "l'Organisation"}`;
      htmlContent = ConfirmOrgMail(
        nom || "Partenaire",
        to,
        code || "123456",
        organisation || "Organisation Test",
      );
    } else if (template === "alert_domaine") {
      subject = "[Alerte] Nouveau signalement dans votre domaine";
      htmlContent = ConfirmMail(
        nom || "Responsable de veille",
        code || "HSY-TEST",
      );
    } else if (template === "status_org") {
      subject = "Mise à jour de votre statut organisation";
      htmlContent = ConfirmMail(nom || "Directeur", "ACTIF");
    } else {
      subject = "Code de confirmation de compte";
      htmlContent = ConfirmMail(nom || "Utilisateur Test", code || "789123");
    }

    const result = await sendMail({ to, subject, text: htmlContent });
    res.json({
      ...result,
      message: result.simulated
        ? "Email simulé dans la console (en dev)"
        : "Email envoyé avec succès !",
    });
  } catch (error) {
    console.log("Error in /mail/test:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ---------------- Gestion des Catégories d'incidents / Domaines ----------------
app.put("/categorie_incident/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { designation, niveau, etat } = req.body;
    const result = await pool.query(
      "UPDATE categorie_incident SET designation = COALESCE($1, designation), niveau = COALESCE($2, niveau), etat = COALESCE($3, etat) WHERE categorie_id = $4 RETURNING *",
      [designation, niveau, etat, parseInt(id, 10)],
    );
    res.json({
      success: true,
      status: "success",
      message: "Catégorie mise à jour avec succès",
      data: result.rows[0],
    });
  } catch (error) {
    console.log("Error in PUT /categorie_incident/:id:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post("/categorie_incident/:id/toggle", async (req, res) => {
  try {
    const { id } = req.params;
    const current = await pool.query(
      "SELECT etat FROM categorie_incident WHERE categorie_id = $1",
      [parseInt(id, 10)],
    );
    const newEtat = current.rows[0]?.etat === "actif" ? "inactif" : "actif";
    const result = await pool.query(
      "UPDATE categorie_incident SET etat = $1 WHERE categorie_id = $2 RETURNING *",
      [newEtat, parseInt(id, 10)],
    );
    res.json({
      success: true,
      status: "success",
      message: `Catégorie ${newEtat === "actif" ? "activée" : "désactivée"}`,
      data: result.rows[0],
    });
  } catch (error) {
    console.log("Error in toggle /categorie_incident:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.delete("/categorie_incident/:id", async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) {
    return res
      .status(400)
      .json({ success: false, message: "Identifiant de catégorie invalide." });
  }
  try {
    if (
      !(await verifyAdminCredentials(
        req.body?.adminUserid,
        req.body?.adminPassword,
      ))
    ) {
      return res.status(403).json({
        success: false,
        message: "Confirmation administrateur invalide.",
      });
    }
    const result = await pool.query(
      "DELETE FROM categorie_incident WHERE categorie_id = $1 RETURNING categorie_id",
      [id],
    );
    if (!result.rowCount) {
      return res
        .status(404)
        .json({ success: false, message: "Catégorie introuvable." });
    }
    return res.json({ success: true, message: "Catégorie supprimée." });
  } catch (error) {
    console.error("Erreur lors de la suppression d'une catégorie :", error);
    if (error.code === "23503") {
      return res.status(409).json({
        success: false,
        message:
          "Cette catégorie est utilisée par des signalements ou des organisations et ne peut pas être supprimée.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Impossible de supprimer cette catégorie.",
    });
  }
});

// ---------------- Admin Global Stats ----------------
app.get("/admin/stats", async (req, res) => {
  try {
    const orgRes = await pool.query(`
            SELECT 
                COUNT(*) AS total,
                COUNT(CASE WHEN status = 'actif' THEN 1 END) AS actives,
                COUNT(CASE WHEN status = 'en attente' OR status IS NULL THEN 1 END) AS en_attente,
                COUNT(CASE WHEN status = 'refuse' OR status = 'désactivé' THEN 1 END) AS suspendues
            FROM organisation
        `);

    const userRes = await pool.query(`
            SELECT 
                COUNT(*) AS total,
                COUNT(CASE WHEN etat = 'actif' THEN 1 END) AS actifs,
                COUNT(CASE WHEN etat = 'en attente' THEN 1 END) AS en_attente,
                COUNT(CASE WHEN type = 'main' THEN 1 END) AS admin_principaux,
                COUNT(CASE WHEN type = 'second' THEN 1 END) AS membres_org
            FROM utilisateurs
        `);

    const incidentRes = await pool.query(`
            SELECT 
                COUNT(*) AS total,
                COUNT(CASE WHEN NOT EXISTS (SELECT 1 FROM attribuerdossier ad WHERE ad.dossierid = inc.id_incident AND ad.status NOT IN ('refusé','abandonné')) THEN 1 END) AS libres,
                COUNT(CASE WHEN EXISTS (SELECT 1 FROM attribuerdossier ad WHERE ad.dossierid = inc.id_incident AND ad.status IN ('en cours','accepté')) THEN 1 END) AS en_cours,
                COUNT(CASE WHEN EXISTS (SELECT 1 FROM attribuerdossier ad WHERE ad.dossierid = inc.id_incident AND ad.status IN ('résolu','cloturé')) THEN 1 END) AS resolus
            FROM incident inc
        `);

    const catRes = await pool.query(`
            SELECT cat.categorie_id, cat.designation, cat.niveau, cat.etat, COUNT(inc.id_incident) AS incidents_count
            FROM categorie_incident cat
            LEFT JOIN incident inc ON cat.categorie_id = inc.categorieid
            GROUP BY cat.categorie_id, cat.designation, cat.niveau, cat.etat
            ORDER BY incidents_count DESC
        `);

    res.json({
      success: true,
      status: "success",
      data: {
        organisations: orgRes.rows[0],
        utilisateurs: userRes.rows[0],
        incidents: incidentRes.rows[0],
        categories: catRes.rows,
      },
    });
  } catch (error) {
    console.log("Error in /admin/stats:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get("/chat/attachments/:filename", async (req, res) => {
  try {
    const { filename } = req.params;
    const incidentid = req.query.incidentid;
    if (!/^[a-f0-9]{32}(?:\.[a-z0-9]{1,12})?$/i.test(filename)) {
      return res.status(404).end();
    }

    const account = await getRequestAccount(req);
    const access = await canAccessIncidentChat({
      incidentid,
      code: req.query.code,
      account,
    });
    if (!access.allowed) {
      return res.status(access.status || 403).json({
        success: false,
        message: access.message,
      });
    }

    const attachmentRes = await pool.query(
      `SELECT 1 FROM signalement_messages
       WHERE incidentid = $1
         AND attachment->>'url' = ANY($2::text[])`,
      [
        access.incident.id_incident,
        [`/chat/attachments/${filename}`, `/uploads/chat/${filename}`],
      ],
    );
    if (attachmentRes.rowCount === 0) {
      return res.status(404).end();
    }

    return res.sendFile(path.join(chatUploadsDir, filename), (error) => {
      if (error && !res.headersSent) res.status(404).end();
    });
  } catch (error) {
    console.error("Error in GET /chat/attachments/:filename:", error);
    return res.status(500).end();
  }
});

app.use("/uploads/chat", (_req, res) => res.status(404).end());
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// ---------------- Messagerie / Chat Signalement ----------------
app.get("/chat/discussions", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Reconnectez-vous pour accéder à vos discussions.",
      });
    }
    const { filter, search } = req.query;
    const result = await listChatDiscussions({ account, filter, search });
    if (!result.success) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in GET /chat/discussions:", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de charger la liste des discussions.",
    });
  }
});

app.get("/chat/unread-count", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    if (!account) {
      return res
        .status(401)
        .json({ success: false, message: "Session invalide." });
    }
    const result = await getChatUnreadCount({ account });
    if (!result.success) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in GET /chat/unread-count:", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de compter les messages non lus.",
    });
  }
});

app.get("/chat/incidents/:incidentid/consent", async (req, res) => {
  try {
    const result = await getChatConsentStatus({
      incidentid: req.params.incidentid,
      code: req.query.code,
    });
    if (!result.success) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in GET /chat/incidents/:incidentid/consent:", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de vérifier l'accès à la discussion.",
    });
  }
});

app.post("/chat/incidents/:incidentid/consent", async (req, res) => {
  try {
    const result = await enableChatConsent({
      incidentid: req.params.incidentid,
      code: req.body?.code,
    });
    if (!result.success) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in POST /chat/incidents/:incidentid/consent:", error);
    return res.status(500).json({
      success: false,
      message: "Impossible d'activer la discussion.",
    });
  }
});

app.get("/chat/incidents/:incidentid/messages", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    const { incidentid } = req.params;
    const { code, afterId } = req.query;
    const result = await getChatMessages({
      incidentid,
      code,
      account,
      afterId,
    });
    if (!result.success) {
      return res.status(result.status || 403).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in GET /chat/incidents/:incidentid/messages:", error);
    return res
      .status(500)
      .json({ success: false, message: "Impossible de charger les messages." });
  }
});

app.post(
  "/chat/incidents/:incidentid/messages",
  uploadchat.single("attachment"),
  async (req, res) => {
    try {
      const account = await getRequestAccount(req);
      const { incidentid } = req.params;
      const code = req.body?.code || req.query?.code;
      const message = req.body?.message || "";
      const result = await sendChatMessage({
        incidentid,
        code,
        account,
        message,
        file: req.file || null,
      });
      if (!result.success) {
        return res.status(result.status || 400).json(result);
      }
      return res.json(result);
    } catch (error) {
      console.error(
        "Error in POST /chat/incidents/:incidentid/messages:",
        error,
      );
      return res
        .status(500)
        .json({ success: false, message: "Impossible d'envoyer le message." });
    }
  },
);

app.post("/chat/incidents/:incidentid/read", async (req, res) => {
  try {
    const account = await getRequestAccount(req);
    const { incidentid } = req.params;
    const code = req.body?.code || req.query?.code;
    const lastMessageId = req.body?.lastMessageId;
    const result = await markChatDiscussionRead({
      incidentid,
      code,
      account,
      lastMessageId,
    });
    if (!result.success) {
      return res.status(result.status || 403).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error("Error in POST /chat/incidents/:incidentid/read:", error);
    return res.status(500).json({
      success: false,
      message: "Impossible de marquer la discussion comme lue.",
    });
  }
});

const startServer = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_login_tokens (
      id BIGSERIAL PRIMARY KEY,
      userid INTEGER NOT NULL REFERENCES utilisateurs(userid) ON DELETE CASCADE,
      token_hash CHAR(64) NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(
    "ALTER TABLE incident ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ",
  );
  await pool.query(
    "ALTER TABLE incident ADD COLUMN IF NOT EXISTS tranche_age TEXT",
  );
  await pool.query(
    "ALTER TABLE incident ADD COLUMN IF NOT EXISTS responsable_informe TEXT",
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_sessions (
      id BIGSERIAL PRIMARY KEY,
      userid INTEGER NOT NULL REFERENCES utilisateurs(userid) ON DELETE CASCADE,
      token_hash CHAR(64) NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.notifications (
      id SERIAL PRIMARY KEY,
      userid INTEGER,
      title VARCHAR(255),
      body TEXT,
      url VARCHAR(255),
      lu BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(
    "ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS body TEXT",
  );
  await pool.query(
    "ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS lu BOOLEAN",
  );
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'message'
      ) THEN
        EXECUTE 'UPDATE public.notifications SET body = message::text WHERE body IS NULL';
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'is_read'
      ) THEN
        EXECUTE 'UPDATE public.notifications SET lu = NOT is_read WHERE lu IS NULL';
      END IF;
    END $$;
  `);
  await pool.query(
    "UPDATE public.notifications SET lu = false WHERE lu IS NULL",
  );
  await pool.query(
    "ALTER TABLE public.notifications ALTER COLUMN lu SET DEFAULT false",
  );
  await pool.query(
    "ALTER TABLE public.notifications ALTER COLUMN lu SET NOT NULL",
  );
  await ensureChatTables();
  app.listen(port, () => {
    console.log("Serveur HAKI démarré sur le port " + port);
  });
};

startServer().catch((error) => {
  console.error("Impossible de démarrer le serveur HAKI :", error);
  process.exitCode = 1;
});
