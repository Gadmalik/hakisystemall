import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Header } from "../components/maincomp";
import { Button, EmptyState, Loader } from "../components/minicomp";

export function MesSignalements() {
    const navigate = useNavigate();
    const link = process.env.REACT_APP_LINK || "http://localhost:5001";
    const [reports, setReports] = useState([]);
    const [unreadByIncident, setUnreadByIncident] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const loadReports = useCallback(async () => {
        const sessionToken = localStorage.getItem("sessionToken");
        if (!sessionToken) {
            setError("Votre session a expiré. Reconnectez-vous pour consulter vos signalements.");
            setLoading(false);
            return;
        }

        try {
            const [response, chatRes] = await Promise.all([
                fetch(`${link}/account/incidents`, {
                    headers: { Authorization: `Bearer ${sessionToken}` },
                }),
                fetch(`${link}/chat/discussions`, {
                    headers: { Authorization: `Bearer ${sessionToken}` },
                }).catch(() => null),
            ]);
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
                setError(result.message || "Impossible de charger vos signalements.");
                return;
            }
            setReports(result.data);
            if (chatRes && chatRes.ok) {
                const chatJson = await chatRes.json();
                if (chatJson?.success && Array.isArray(chatJson.data)) {
                    const map = {};
                    chatJson.data.forEach((d) => {
                        map[d.id_incident] = d.unread_count || 0;
                    });
                    setUnreadByIncident(map);
                }
            }
            setError("");
        } catch {
            setError("Impossible de joindre le serveur pour charger vos signalements.");
        } finally {
            setLoading(false);
        }
    }, [link]);

    useEffect(() => {
        loadReports();
    }, [loadReports]);

    return (
        <div className="pagestructure">
            <Header title="Mes signalements" />
            <div style={{ padding: "20px 24px" }}>
                <div className="flex-between" style={{ gap: "16px", flexWrap: "wrap", marginBottom: "20px" }}>
                    <div>
                        <h2 style={{ margin: "0 0 6px", color: "var(--text-main)" }}>Suivi de mes signalements</h2>
                        <p style={{ margin: 0, color: "var(--text-muted)" }}>
                            Consultez les signalements déposés avec votre compte et les changements de statut.
                        </p>
                    </div>
                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                        <Button
                            label="Mes discussions"
                            variant="secondary"
                            icone="comments"
                            onClick={() => navigate("/home/discussions")}
                        />
                        <Button
                            label="Faire un nouveau signalement"
                            variant="primary"
                            icone="plus"
                            onClick={() => navigate("/signaler")}
                        />
                    </div>
                </div>

                {loading && <Loader />}
                {error && (
                    <div className="alert alert-error" role="alert" style={{ marginBottom: "16px" }}>
                        {error}
                        {error.includes("session a expiré") && (
                            <button
                                type="button"
                                className="btn btn-link"
                                onClick={() => navigate("/")}
                                style={{ marginLeft: "8px" }}
                            >
                                Se reconnecter
                            </button>
                        )}
                    </div>
                )}

                {!loading && !error && reports.length === 0 && (
                    <EmptyState
                        icone="inbox"
                        title="Aucun signalement pour le moment"
                        message="Les signalements que vous déposerez depuis votre compte apparaîtront ici."
                        actionLabel="Faire un signalement"
                        onAction={() => navigate("/signaler")}
                    />
                )}

                {!loading && reports.length > 0 && (
                    <div style={{ display: "grid", gap: "14px" }}>
                        {reports.map((report) => (
                            <article key={report.id_incident} className="card" style={{ margin: 0 }}>
                                <div className="flex-between" style={{ alignItems: "flex-start", gap: "14px", flexWrap: "wrap" }}>
                                    <div>
                                        <strong style={{ color: "var(--primary)", fontFamily: "monospace" }}>
                                            {report.code_unique}
                                        </strong>
                                        <h3 style={{ margin: "6px 0", color: "var(--text-main)" }}>
                                            {report.categorie}
                                        </h3>
                                    </div>
                                    <span className="badge badge-medium">{report.suivi_status}</span>
                                </div>
                                <p style={{ color: "var(--text-muted)", margin: "8px 0 14px", whiteSpace: "pre-wrap" }}>
                                    {report.description}
                                </p>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 22px", fontSize: "0.84rem", color: "var(--text-muted)" }}>
                                    <span><i className="fa-solid fa-location-dot" /> {report.lieu || "Lieu non précisé"}</span>
                                    <span>
                                        Déposé le {report.created_at
                                            ? new Date(report.created_at).toLocaleString("fr-FR")
                                            : "date indisponible"}
                                    </span>
                                    {report.organisation_nom && <span>Structure : {report.organisation_nom}</span>}
                                    {report.tranche_age && <span>Âge concerné : {report.tranche_age}</span>}
                                    {report.responsable_informe && (
                                        <span>
                                            Responsable informé : {report.responsable_informe === "oui"
                                                ? "Oui"
                                                : report.responsable_informe === "non"
                                                    ? "Non"
                                                    : "Je ne sais pas"}
                                        </span>
                                    )}
                                </div>
                                {report.date_statut && (
                                    <p style={{ margin: "10px 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                        Dernière mise à jour : {new Date(report.date_statut).toLocaleString("fr-FR")}
                                    </p>
                                )}
                                <div style={{ marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--border-color)", display: "flex", justifyContent: "flex-end", gap: "10px", flexWrap: "wrap" }}>
                                    <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        onClick={() => navigate(`/home/discussions?incident=${report.id_incident}`)}
                                        style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                                    >
                                        <i className="fa-solid fa-comments" />
                                        <span>Discuter avec l'organisation</span>
                                        {unreadByIncident[report.id_incident] > 0 && (
                                            <span style={{
                                                background: "#ef4444",
                                                color: "#fff",
                                                fontSize: "0.7rem",
                                                fontWeight: 700,
                                                padding: "1px 7px",
                                                borderRadius: "999px",
                                            }}>
                                                {unreadByIncident[report.id_incident]}
                                            </span>
                                        )}
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
