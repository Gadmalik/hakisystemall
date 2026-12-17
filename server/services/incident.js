import pool from "../db.js";
import { randomInt } from "node:crypto";
import { SendNotification } from "./notification.js";
import { getUtilisateursByDomaines } from "./organisation.js";
import { sendMail } from "./mail.js";
import { NewIncidentAlertMail } from "./mailsModel.js";

export async function AddSignalement(data){
    try{
        const clienturl = process.env.CLIENT_URL || "http://localhost:3000";
        const generateCode = () => {
            const part = () => Array.from({ length: 3 }, () => randomInt(36).toString(36)).join("").toUpperCase();
            return `HSY-${part()}-${part()}`;
        };
        let codeunique = generateCode();
        let verifCode = await getIncidentByCode(codeunique);
        while(verifCode.count > 0){
            codeunique = generateCode();
            verifCode = await getIncidentByCode(codeunique);
        }

        const rawAnnexes = data.annexes || data.annexe;
        const formattedAnnexes = rawAnnexes ? (typeof rawAnnexes === 'string' ? rawAnnexes : JSON.stringify(rawAnnexes)) : null;

        const reponse = await pool.query(
            "INSERT INTO incident(categorieid, lieu, description, date_incident, date_create, userid, status, code_unique, contact, genre, age, annexes, created_at, tranche_age, responsable_informe) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP, $13, $14) RETURNING *",
            [data.categorieid, data.lieu, data.description, data.date, data.date_create, data.userid || null, "actif", codeunique, data.contact || null, data.genre || null, data.trancheage || null, formattedAnnexes, data.trancheAgeDetail || null, data.responsableInforme || null]
        );

        const newIncident = reponse.rows[0];

        try {
            // Notifications push et alertes envoyées aux organisations ayant pour domaine la catégorie du signalement
            const catId = data.categorieid || data.type;
            const utilisateurs = await getUtilisateursByDomaines({ type: catId });

            if (utilisateurs && utilisateurs.data && Array.isArray(utilisateurs.data) && utilisateurs.data.length > 0) {
                const catName = utilisateurs.data[0]?.designation || "signalement";
                const notifiedEmails = new Set();
                const notifiedUserIds = new Set();

                for (const user of utilisateurs.data) {
                    if (user.userid && !notifiedUserIds.has(user.userid)) {
                        notifiedUserIds.add(user.userid);

                        // 1. Notification Push Web
                        const pushTitle = `🚨 Nouveau signalement: ${catName}`;
                        const pushBody = `Un nouveau signalement (#${codeunique}) dans votre domaine d'intervention a été signalé à ${data.lieu || 'lieu non précisé'}.`;
                        const targetUrl = `${clienturl}/home/signalement/${newIncident.id_incident}`;

                        await SendNotification({
                            userid: user.userid,
                            title: pushTitle,
                            body: pushBody,
                            url: targetUrl
                        });

                        // 2. Notification In-App enregistrée en base
                        try {
                            await pool.query(
                                "INSERT INTO notifications (userid, title, body, url, lu, created_at) VALUES ($1, $2, $3, $4, false, CURRENT_TIMESTAMP)",
                                [user.userid, pushTitle, pushBody, targetUrl]
                            );
                        } catch (inAppErr) {
                            // Si la table notifications n'existe pas encore ou erreur légère
                            console.log("In-app notification save note:", inAppErr?.message);
                        }
                    }

                    // 3. Notification Email à chaque utilisateur et organisation
                    const targetEmail = user.email || user.email_org;
                    if (targetEmail && !notifiedEmails.has(targetEmail)) {
                        notifiedEmails.add(targetEmail);
                        try {
                            const recipientLabel = user.organisation_nom 
                                ? (user.nom ? `${user.organisation_nom} (${user.nom} ${user.prenom || ''})` : user.organisation_nom)
                                : (user.nom ? `${user.nom} ${user.prenom || ''}` : "Partenaire HAKI");
                            const emailHtml = NewIncidentAlertMail({
                                nomOrganisation: recipientLabel,
                                codeUnique: newIncident.code_unique,
                                categorie: catName,
                                lieu: data.lieu,
                                dateIncident: data.date,
                                clientUrl: clienturl,
                                id: newIncident.id_incident
                            });
                            await sendMail({
                                to: targetEmail,
                                subject: `[HAKI SYSTEM] Nouveau signalement dans votre domaine : ${catName}`,
                                text: emailHtml
                            });
                        } catch (mailErr) {
                            console.log("Organisation email alert note:", mailErr?.message);
                        }
                    }
                }
            }
        } catch (notifErr) {
            console.log("Notification dispatch note:", notifErr?.message);
        }

        return {data: newIncident, status:"success", code:"success", success: true};
    }catch(error){
        console.log("Error AddSignalement:", error);
        return {message:"Une erreur s'est produite !", status:"error", code:"", error: error, success: false};
    }
}

export async function getIncidentStats(req, res, { userid, organisationid }) {
    if (!userid) {
        return res.status(401).json({
            success: false,
            status: "error",
            message: "Session invalide.",
        });
    }

    const scopedCases = `
        WITH scoped_incidents AS (
            SELECT DISTINCT inc.id_incident, inc.categorieid, cat.designation, cat.niveau,
                   ad.status, ad.type
            FROM incident inc
            JOIN categorie_incident cat ON cat.categorie_id = inc.categorieid
            LEFT JOIN LATERAL (
                SELECT a.userid, a.organisationid, a.status, a.type
                FROM attribuerdossier a
                WHERE a.dossierid = inc.id_incident
                  AND a.status NOT IN ('abandonné', 'refusé')
                ORDER BY a.attribuerid DESC
                LIMIT 1
            ) ad ON true
            WHERE inc.userid = $1
               OR ad.userid = $1
               OR ($2::uuid IS NOT NULL AND ad.organisationid = $2::uuid)
        )
    `;

    try {
        const statusRes = await pool.query(
            `${scopedCases}
             SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (
                        WHERE LOWER(COALESCE(type, '')) <> 'orientation'
                          AND LOWER(COALESCE(status, 'nouveau')) NOT IN
                              ('résolu', 'resolu', 'cloturé', 'cloture', 'en cours', 'en attente', 'accepté')
                    )::int AS nouveaux,
                    COUNT(*) FILTER (
                        WHERE LOWER(COALESCE(type, '')) <> 'orientation'
                          AND LOWER(COALESCE(status, '')) IN ('en cours', 'en attente', 'accepté')
                    )::int AS encours,
                    COUNT(*) FILTER (
                        WHERE LOWER(COALESCE(status, '')) IN ('résolu', 'resolu', 'cloturé', 'cloture')
                    )::int AS resolus,
                    COUNT(*) FILTER (WHERE LOWER(COALESCE(type, '')) = 'orientation')::int AS orientes
             FROM scoped_incidents`,
            [userid, organisationid || null],
        );

        const categoryRes = await pool.query(
            `${scopedCases}
             SELECT categorieid AS categorie_id, designation, niveau, COUNT(*)::int AS count
             FROM scoped_incidents
             GROUP BY categorieid, designation, niveau
             ORDER BY count DESC`,
            [userid, organisationid || null],
        );

        const levelRes = await pool.query(
            `${scopedCases}
             SELECT COALESCE(niveau, 'moyen') AS niveau, COUNT(*)::int AS count
             FROM scoped_incidents
             GROUP BY niveau
             ORDER BY count DESC`,
            [userid, organisationid || null],
        );

        res.json({
            success: true,
            status: "success",
            data: {
                ...statusRes.rows[0],
                categories: categoryRes.rows,
                niveaux: levelRes.rows,
            },
        });
    } catch (error) {
        console.log("Error getIncidentStats:", error);
        res.status(500).json({
            success: false,
            status: "error",
            message: "Erreur lors de la récupération des statistiques",
        });
    }
}

export async function getIncidentByUser(data){
    try{
        let additionnal = "";
        if(data.limit && data.limit > 0){
            additionnal = ` limit ${data.limit} `
        }
        const reponse = await pool.query("SELECT *, att.status as statusinc FROM incident inc JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id LEFT JOIN attribuerdossier att ON inc.id_incident = att.dossierid LEFT JOIN utilisateurs usr ON att.userid=usr.userid WHERE inc.userid=$1 AND att.status='en cours'"+additionnal, [data.userid]);
        return {data: reponse.rows, status:"success", code:"success"};
    }catch(error){
        console.log(error);
        return {message:"Une erreur s'est produite !", status:"error", code:"", error: error};
    }
}

export async function getIncidentByCode(code){
    try{
        const reponse = await pool.query("SELECT * FROM incident inc JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id LEFT JOIN utilisateurs usr ON inc.userid=usr.userid WHERE inc.code_unique=$1", [code]);
        return {data: reponse.rows[0], status:"success", code:"success", count: reponse.rows.length};
    }catch(error){
        console.log(error);
        return {message:"Une erreur s'est produite !", status:"error", code:"", error: error};
    }
}

export async function getIncidentById(req, res){
    try{
        const {signalementid, cond} = req.params;
        let condition = "";
        let paramValue = signalementid;
        
        if (cond === "code" || (!cond && isNaN(Number(signalementid)))) {
            condition = " WHERE inc.code_unique = $1";
        } else if (cond === "none" || !cond || !isNaN(Number(signalementid))) {
            condition = " WHERE inc.id_incident = $1";
            paramValue = parseInt(signalementid, 10);
        } else {
            condition = " WHERE inc.code_unique = $1";
        }

        const queryStr = `
            SELECT 
                inc.*, 
                attd.attribuerid, 
                attd.status AS statusatt, 
                attd.type AS type_attribut, 
                attd.commentaire AS commentaire_attribut, 
                attd.organisationid AS organisationid_attribut, 
                attd.date AS date_attribut, 
                attd.userid AS attribuer_userid, 
                cat.designation AS categorie, 
                cat.niveau, 
                usr.nom AS nom_createur, 
                usr.prenom AS prenom_createur, 
                org.designation AS organisation_nom, 
                usratt.nom AS nom_gestionnaire, 
                usratt.prenom AS prenom_gestionnaire 
            FROM incident inc 
            JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id 
            LEFT JOIN utilisateurs usr ON inc.userid = usr.userid 
            LEFT JOIN attribuerdossier attd ON (
                inc.id_incident = attd.dossierid 
                AND attd.status != 'abandonné' 
                AND attd.status != 'refusé'
            ) 
            LEFT JOIN organisation org ON attd.organisationid = org.organisationid 
            LEFT JOIN utilisateurs usratt ON attd.userid = usratt.userid 
            ${condition} 
            ORDER BY attd.attribuerid DESC LIMIT 1
        `;

        const reponse = await pool.query(queryStr, [paramValue]);
        let row = reponse.rows[0];
        if (row && row.annexes && typeof row.annexes === 'string') {
            try {
                row.annexes = JSON.parse(row.annexes);
            } catch (e) {}
        }
        res.json({data: row, status:"success", code:"success", success: true});
    }catch(error){
        console.log("Error getIncidentById:", error);
        res.status(500).json({message:"Une erreur s'est produite !", status:"error", code:"", error: error, success: false});
    }
}

export async function getIncidentOrienteByOrganisationId(req, res){
    try{
        const reponse = await pool.query("SELECT *, usr.nom AS nom, usr.prenom AS prenom, usratt.nom AS nomatt, usratt.prenom AS prenomatt, attd.status as statusatt, inc.status as status, attd.userid AS userid, cat.designation AS categorie, attd.date AS dateatt FROM incident inc JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id LEFT JOIN utilisateurs usr ON inc.userid=usr.userid LEFT JOIN attribuerdossier attd ON (inc.id_incident = attd.dossierid AND attd.status!='abandonné' AND attd.status!='refusé') LEFT JOIN utilisateurs usratt ON attd.userid=usratt.userid WHERE attd.organisationid=$1 AND attd.type='orientation'", [req.params.organisationid]);
        res.json({data: reponse.rows, status:"success", code:"success"});
    }catch(error){
        console.log(error);
        res.json({message:"Une erreur s'est produite !", status:"error", code:"", error: error});
    }
}

export async function getIncidentOrienteByUserId(req, res){
    try{
        const reponse = await pool.query("SELECT *, org.designation AS organisation, usr.nom AS nom, usr.prenom AS prenom, usratt.nom AS nomatt, usratt.prenom AS prenomatt, attd.status as statusatt, inc.status as status, attd.userid AS userid, cat.designation AS categorie, attd.date AS dateatt FROM incident inc JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id LEFT JOIN utilisateurs usr ON inc.userid=usr.userid LEFT JOIN attribuerdossier attd ON inc.id_incident = attd.dossierid LEFT JOIN utilisateurs usratt ON attd.userid=usratt.userid LEFT JOIN organisation org ON attd.organisationid=org.organisationid WHERE attd.userid=$1 AND attd.type='orientation'", [req.params.userid]);
        res.json({data: reponse.rows, status:"success", code:"success"});
    }catch(error){
        console.log(error);
        res.json({message:"Une erreur s'est produite !", status:"error", code:"", error: error});
    }
}

export async function getIncidentSuivieByUserId(req, res){
    try{
        const reponse = await pool.query("SELECT *, org.designation AS organisation, usr.nom AS nom, usr.prenom AS prenom, usratt.nom AS nomatt, usratt.prenom AS prenomatt, attd.status as statusatt, inc.status as status, attd.userid AS userid, cat.designation AS categorie, attd.date AS dateatt FROM incident inc JOIN categorie_incident cat ON inc.categorieid = cat.categorie_id LEFT JOIN utilisateurs usr ON inc.userid=usr.userid LEFT JOIN attribuerdossier attd ON (inc.id_incident = attd.dossierid AND attd.status!='abandonné' AND attd.status!='refusé') LEFT JOIN utilisateurs usratt ON attd.userid=usratt.userid LEFT JOIN organisation org ON attd.organisationid=org.organisationid WHERE attd.userid=$1 AND attd.type='prise'", [req.params.userid]);
        res.json({data: reponse.rows, status:"success", code:"success"});
    }catch(error){
        console.log(error);
        res.json({message:"Une erreur s'est produite !", status:"error", code:"", error: error});
    }
}