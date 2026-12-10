import { useNavigate } from "react-router-dom";
import { Header } from "../components/maincomp";
import { Loader, EmptyState, Badge, Button } from "../components/minicomp";
import { useState, useEffect, useMemo } from "react";

export function AdminUtilisateurs({}) {
    const [users, setUsers] = useState([]);
    const [loaderVisible, setLoaderVisible] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const [activeTab, setActiveTab] = useState("all");
    const [feedbackMsg, setFeedbackMsg] = useState("");
    const [showFeedbackForm, setShowFeedbackForm] = useState(false);
    const [feedbackForm, setFeedbackForm] = useState({ subject: "", message: "" });
    const [sendingFeedback, setSendingFeedback] = useState(false);
    const [admin] = useState(() => JSON.parse(localStorage.getItem("userinfo") || "{}"));
    const [loadError, setLoadError] = useState("");
    const link = process.env.REACT_APP_LINK;

    const loadUsers = async () => {
        setLoaderVisible(true);
        try {
            const res = await fetch(`${link}/users`);
            const data = await res.json();
            if (data.status === "success" && Array.isArray(data.data)) {
                setUsers(data.data);
                setLoadError("");
            } else {
                setLoadError(data.message || "Impossible de charger les comptes.");
            }
        } catch (err) {
            setLoadError("Impossible de joindre le serveur pour charger les comptes.");
        }
        setLoaderVisible(false);
    };

    const toggleUserStatus = async (user, targetState = null) => {
        const nextState = targetState || (user.etat === "actif" ? "inactif" : "actif");
        const actionLabel = nextState === "actif" ? "activer et valider" : nextState === "refuse" ? "rejeter" : "suspendre";
        const answer = nextState === "actif" ? "" : window.prompt("Motif à communiquer à l'utilisateur (facultatif) :");
        if (answer === null) return;
        const messageExplication = answer;
        const adminPassword = window.prompt("Confirmez votre mot de passe administrateur :");
        if (adminPassword === null) return;
        if (!window.confirm(`Voulez-vous ${actionLabel} le compte de "${user.nom} ${user.prenom || ''}" ? Une notification et un e-mail lui seront envoyés.`)) return;

        setLoaderVisible(true);
        try {
            const res = await fetch(`${link}/user/status`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userid: user.userid, etat: nextState, messageExplication, adminUserid: admin.userid, adminPassword })
            });
            const data = await res.json();
            if (data.success || data.status === "success") {
                setFeedbackMsg(nextState === "actif" ? `Compte de ${user.nom} validé avec succès.` : nextState === "refuse" ? `Demande de ${user.nom} rejetée.` : `Compte de ${user.nom} suspendu.`);
                setTimeout(() => setFeedbackMsg(""), 6000);
                await loadUsers();
            } else {
                alert(data.message || "Erreur lors de la mise à jour");
            }
        } catch (err) {
            alert("Erreur réseau lors de la mise à jour du compte.");
        }
        setLoaderVisible(false);
    };

    const deleteUser = async (user) => {
        if (!window.confirm(`Supprimer définitivement le compte de ${user.nom} ${user.prenom || ""} ? Cette action est irréversible.`)) return;
        const adminPassword = window.prompt("Confirmez votre mot de passe administrateur :");
        if (adminPassword === null) return;
        setLoaderVisible(true);
        try {
            const response = await fetch(`${link}/users/${user.userid}`, {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ adminUserid: admin.userid, adminPassword }),
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                alert(result.message || "Impossible de supprimer ce compte.");
            } else {
                setFeedbackMsg(`Compte de ${user.nom} supprimé.`);
                await loadUsers();
            }
        } catch (error) {
            alert("Erreur réseau lors de la suppression du compte.");
        } finally {
            setLoaderVisible(false);
        }
    };

    const sendFeedbackRequest = async (event) => {
        event.preventDefault();
        if (!feedbackForm.subject.trim() || !feedbackForm.message.trim()) return;
        const adminPassword = window.prompt("Confirmez votre mot de passe administrateur pour envoyer cet e-mail collectif :");
        if (adminPassword === null) return;
        setSendingFeedback(true);
        try {
            const response = await fetch(`${link}/admin/request-feedback`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...feedbackForm, adminUserid: admin.userid, adminPassword }),
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                alert(result.message || "L'envoi de la demande d'avis a échoué.");
                return;
            }
            setFeedbackMsg(result.message || `Demande d'avis envoyée à ${result.data.sent} utilisateur(s).`);
            setFeedbackForm({ subject: "", message: "" });
            setShowFeedbackForm(false);
        } catch (error) {
            alert("Erreur réseau lors de l'envoi de la demande d'avis.");
        } finally {
            setSendingFeedback(false);
        }
    };

    useEffect(() => {
        loadUsers();
    }, []);

    const pendingCount = users.filter(u => u.etat === "en attente" || !u.etat).length;

    const filteredUsers = useMemo(() => {
        return users.filter((u) => {
            if (activeTab === "pending" && u.etat !== "en attente" && u.etat) return false;
            if (activeTab === "main" && u.type !== "main") return false;
            if (activeTab === "second" && u.type !== "second") return false;
            if (activeTab === "actif" && u.etat !== "actif") return false;
            if (activeTab === "inactif" && !["inactif", "désactivé", "refuse"].includes(u.etat)) return false;

            if (searchTerm.trim() !== "") {
                const term = searchTerm.toLowerCase();
                const nom = `${u.nom || ""} ${u.prenom || ""}`.toLowerCase();
                const email = (u.email || "").toLowerCase();
                const phone = (u.phone || "").toLowerCase();
                const username = (u.username || "").toLowerCase();
                return nom.includes(term) || email.includes(term) || phone.includes(term) || username.includes(term);
            }
            return true;
        });
    }, [users, activeTab, searchTerm]);

    return (
        <div className="pagestructure">
            <Header title={"Utilisateurs Globaux de la Plateforme"} retour={true} />
            {loaderVisible && <Loader />}

            <div style={{ padding: "15px 20px" }}>
                {loadError && (
                    <div className="alert alert-error" role="alert" style={{ marginBottom: "16px" }}>
                        {loadError}
                    </div>
                )}
                {feedbackMsg && (
                    <div style={{ background: "#dcfce7", color: "#166534", padding: "12px 16px", borderRadius: "8px", border: "1px solid #bbf7d0", marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
                        <i className="fa-solid fa-circle-check"></i>
                        {feedbackMsg}
                    </div>
                )}

                <div className="flex-between" style={{ flexWrap: "wrap", gap: "12px", marginBottom: "16px" }}>
                    <div className="chip-group">
                        <button
                            type="button"
                            className={`chip ${activeTab === "all" ? "active" : ""}`}
                            onClick={() => setActiveTab("all")}
                        >
                            Tous les comptes ({users.length})
                        </button>
                        <button
                            type="button"
                            className={`chip ${activeTab === "pending" ? "active" : ""}`}
                            onClick={() => setActiveTab("pending")}
                            style={{ position: "relative" }}
                        >
                            En attente de validation
                            {pendingCount > 0 && (
                                <span style={{ marginLeft: "6px", background: "#f59e0b", color: "white", padding: "1px 6px", borderRadius: "10px", fontSize: "0.72rem", fontWeight: 700 }}>
                                    {pendingCount}
                                </span>
                            )}
                        </button>
                        <button
                            type="button"
                            className={`chip ${activeTab === "main" ? "active" : ""}`}
                            onClick={() => setActiveTab("main")}
                        >
                            Comptes principaux ({users.filter(u => u.type === "main").length})
                        </button>
                        <button
                            type="button"
                            className={`chip ${activeTab === "second" ? "active" : ""}`}
                            onClick={() => setActiveTab("second")}
                        >
                            Membres structures ({users.filter(u => u.type === "second").length})
                        </button>
                        <button
                            type="button"
                            className={`chip ${activeTab === "actif" ? "active" : ""}`}
                            onClick={() => setActiveTab("actif")}
                        >
                            Actifs ({users.filter(u => u.etat === "actif").length})
                        </button>
                        <button
                            type="button"
                            className={`chip ${activeTab === "inactif" ? "active" : ""}`}
                            onClick={() => setActiveTab("inactif")}
                        >
                            Suspendus / rejetés ({users.filter(u => ["inactif", "désactivé", "refuse"].includes(u.etat)).length})
                        </button>
                    </div>

                    <div style={{ width: "260px" }}>
                        <input
                            type="search"
                            className="form-control"
                            placeholder="Rechercher utilisateur..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            style={{ padding: "8px 14px", fontSize: "0.85rem" }}
                        />
                    </div>
                    <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setShowFeedbackForm(true)}
                    >
                        <i className="fa-solid fa-comment-dots" style={{ marginRight: "6px" }}></i>
                        Demander l'avis des utilisateurs
                    </button>
                </div>

                {showFeedbackForm && (
                    <form
                        className="card"
                        onSubmit={sendFeedbackRequest}
                        style={{ marginBottom: "16px", maxWidth: "720px" }}
                    >
                        <h3>Rédiger une demande d'avis</h3>
                        <label className="form-group">
                            <span>Objet</span>
                            <input
                                className="form-control"
                                required
                                value={feedbackForm.subject}
                                onChange={(event) => setFeedbackForm({ ...feedbackForm, subject: event.target.value })}
                            />
                        </label>
                        <label className="form-group">
                            <span>Message</span>
                            <textarea
                                className="form-control"
                                rows="5"
                                required
                                value={feedbackForm.message}
                                onChange={(event) => setFeedbackForm({ ...feedbackForm, message: event.target.value })}
                            />
                        </label>
                        <p style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>
                            Le message sera envoyé par e-mail aux utilisateurs actifs disposant d’une adresse e-mail.
                        </p>
                        <div style={{ display: "flex", gap: "8px" }}>
                            <button type="submit" className="btn btn-primary btn-sm" disabled={sendingFeedback}>
                                {sendingFeedback ? "Envoi..." : "Envoyer la demande"}
                            </button>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowFeedbackForm(false)}>
                                Annuler
                            </button>
                        </div>
                    </form>
                )}

                <div className="table-responsive-wrapper" style={{ margin: 0, background: "white", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
                    {filteredUsers.length > 0 ? (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Utilisateur</th>
                                    <th>Nom d'utilisateur</th>
                                    <th>Type de compte</th>
                                    <th>Contact</th>
                                    <th>Date d'inscription</th>
                                    <th>Statut</th>
                                    <th style={{ textAlign: "right" }}>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredUsers.map((u) => {
                                    const isActif = u.etat === "actif";
                                    return (
                                        <tr key={u.userid}>
                                            <td>
                                                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                                                    <div style={{
                                                        width: "34px",
                                                        height: "34px",
                                                        borderRadius: "50%",
                                                        background: "#e0e7ff",
                                                        color: "var(--primary)",
                                                        display: "flex",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                        fontWeight: 700,
                                                        fontSize: "0.85rem"
                                                    }}>
                                                        {u.nom ? u.nom.charAt(0).toUpperCase() : "U"}
                                                    </div>
                                                    <strong style={{ color: "var(--text-main)", fontSize: "0.9rem" }}>
                                                        {u.nom} {u.prenom || ""}
                                                    </strong>
                                                </div>
                                            </td>
                                            <td>
                                                <code style={{ background: "#f8fafc", padding: "2px 6px", borderRadius: "4px", fontSize: "0.78rem" }}>
                                                    @{u.username ? u.username.trim() : "user"}
                                                </code>
                                            </td>
                                            <td>
                                                <span style={{
                                                    background: u.type === "main" ? "#e0e7ff" : "#f1f5f9",
                                                    color: u.type === "main" ? "var(--primary)" : "var(--text-muted)",
                                                    padding: "3px 8px",
                                                    borderRadius: "4px",
                                                    fontSize: "0.72rem",
                                                    fontWeight: 600,
                                                    textTransform: "uppercase"
                                                }}>
                                                    {u.type === "main" ? "Principal / Admin" : "Sous-compte"}
                                                </span>
                                            </td>
                                            <td style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                                <div><i className="fa-regular fa-envelope" style={{ marginRight: "4px" }}></i>{u.email || "-"}</div>
                                                <div><i className="fa-solid fa-phone" style={{ marginRight: "4px" }}></i>{u.phone || "-"}</div>
                                            </td>
                                            <td style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                                                {u.date_create ? new Date(u.date_create).toLocaleDateString() : "-"}
                                            </td>
                                            <td>
                                                <span className={`badge badge-${isActif ? "oriented" : "high"}`}>
                                                    {u.etat || "en attente"}
                                                </span>
                                            </td>
                                            <td style={{ textAlign: "right" }}>
                                                <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
                                                    {(!u.etat || u.etat === "en attente") ? (
                                                        <>
                                                            <button
                                                                type="button"
                                                                className="btn btn-sm"
                                                                onClick={() => toggleUserStatus(u, "actif")}
                                                                title="Valider le compte"
                                                                style={{ background: "#16a34a", color: "white", padding: "4px 10px", fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                                                            >
                                                                <i className="fa-solid fa-check"></i> Valider
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn btn-secondary btn-sm"
                                                                onClick={() => toggleUserStatus(u, "refuse")}
                                                                title="Rejeter la demande"
                                                                style={{ padding: "4px 8px", fontSize: "0.75rem", color: "#dc2626" }}
                                                            >
                                                                <i className="fa-solid fa-xmark" style={{ marginRight: "4px" }}></i> Rejeter
                                                            </button>
                                                        </>
                                                    ) : isActif ? (
                                                        <button
                                                            type="button"
                                                            className="btn btn-secondary btn-sm"
                                                            onClick={() => toggleUserStatus(u, "inactif")}
                                                            title="Désactiver le compte"
                                                            style={{ padding: "4px 8px", fontSize: "0.75rem", color: "#dc2626" }}
                                                        >
                                                            <i className="fa-solid fa-ban" style={{ marginRight: "4px" }}></i> Désactiver
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            className="btn btn-secondary btn-sm"
                                                            onClick={() => toggleUserStatus(u, "actif")}
                                                            title="Réactiver le compte"
                                                            style={{ padding: "4px 8px", fontSize: "0.75rem", color: "#16a34a" }}
                                                        >
                                                            <i className="fa-solid fa-check" style={{ marginRight: "4px" }}></i> Activer
                                                        </button>
                                                    )}
                                                    {(u.etat !== "actif" || u.isadmin === true) && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-secondary btn-sm"
                                                            onClick={() => deleteUser(u)}
                                                            title="Supprimer le compte"
                                                            style={{ padding: "4px 8px", fontSize: "0.75rem", color: "#dc2626" }}
                                                        >
                                                            <i className="fa-solid fa-trash" style={{ marginRight: "4px" }}></i> Supprimer
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : (
                        <EmptyState
                            icone="users"
                            title="Aucun utilisateur trouvé"
                            message="Aucun compte ne correspond à votre filtre de recherche."
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
