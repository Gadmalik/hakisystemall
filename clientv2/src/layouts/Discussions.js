import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Header } from "../components/maincomp";
import { ChatPanel } from "../components/ChatPanel";
import { Badge, Loader } from "../components/minicomp";

function formatShortDate(dateInput) {
    if (!dateInput) return "";
    const d = new Date(dateInput);
    const now = new Date();
    const sameDay =
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate();
    if (sameDay) {
        return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
}

export function Discussions() {
    const link = process.env.REACT_APP_LINK || "http://localhost:5001";
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    const initialIncidentId = searchParams.get("incident");
    const [selectedId, setSelectedId] = useState(
        initialIncidentId ? Number.parseInt(initialIncidentId, 10) : null,
    );
    const [mobileShowChat, setMobileShowChat] = useState(Boolean(initialIncidentId));
    const [discussions, setDiscussions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [activeFilter, setActiveFilter] = useState("all");

    const loadDiscussions = useCallback(
        async (silent = false) => {
            const token = localStorage.getItem("sessionToken");
            if (!token) {
                setError("Votre session a expiré. Reconnectez-vous pour accéder aux discussions.");
                setLoading(false);
                return;
            }
            if (!silent) setLoading(true);
            try {
                const res = await fetch(`${link}/chat/discussions`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                const json = await res.json();
                if (!res.ok || !json.success) {
                    if (!silent) setError(json.message || "Impossible de charger les discussions.");
                    return;
                }
                const list = Array.isArray(json.data) ? json.data : [];
                setDiscussions(list);
                setError("");

                // Auto-select first thread on desktop when nothing is selected yet
                setSelectedId((prev) => {
                    if (prev && list.some((d) => Number(d.id_incident) === Number(prev))) {
                        return prev;
                    }
                    if (initialIncidentId) {
                        const parsed = Number.parseInt(initialIncidentId, 10);
                        if (list.some((d) => Number(d.id_incident) === parsed)) return parsed;
                    }
                    if (window.innerWidth >= 768 && list.length > 0) {
                        return list[0].id_incident;
                    }
                    return prev;
                });
            } catch {
                if (!silent) setError("Erreur réseau lors du chargement des discussions.");
            } finally {
                if (!silent) setLoading(false);
            }
        },
        [link, initialIncidentId],
    );

    useEffect(() => {
        loadDiscussions(false);
        const interval = setInterval(() => loadDiscussions(true), 6000);
        const onChatUpdated = () => loadDiscussions(true);
        window.addEventListener("haki-chat-updated", onChatUpdated);
        return () => {
            clearInterval(interval);
            window.removeEventListener("haki-chat-updated", onChatUpdated);
        };
    }, [loadDiscussions]);

    useEffect(() => {
        const paramId = searchParams.get("incident");
        if (paramId) {
            const parsed = Number.parseInt(paramId, 10);
            if (Number.isInteger(parsed)) {
                setSelectedId(parsed);
                setMobileShowChat(true);
            }
        }
    }, [searchParams]);

    const handleSelectDiscussion = (id) => {
        setSelectedId(id);
        setMobileShowChat(true);
        setSearchParams({ incident: String(id) }, { replace: true });
        setDiscussions((prev) =>
            prev.map((d) => (Number(d.id_incident) === Number(id) ? { ...d, unread_count: 0 } : d)),
        );
    };

    const handleBackToList = () => {
        setMobileShowChat(false);
        setSearchParams({}, { replace: true });
    };

    const handleMessagesUpdate = useCallback((incidentInfo, latestMsg) => {
        if (!incidentInfo || !latestMsg) return;
        setDiscussions((prev) => {
            const updated = prev.map((d) => {
                if (Number(d.id_incident) !== Number(incidentInfo.id_incident)) return d;
                return {
                    ...d,
                    last_message_id: latestMsg.id,
                    last_message: latestMsg.message || "",
                    last_message_has_attachment: Boolean(latestMsg.attachment),
                    last_message_sender_role: latestMsg.sender_role,
                    last_message_at: latestMsg.created_at,
                    message_count: (d.message_count || 0) + 1,
                    unread_count: 0,
                };
            });
            return [...updated].sort((a, b) => {
                const ta = new Date(a.last_message_at || a.created_at || 0).getTime();
                const tb = new Date(b.last_message_at || b.created_at || 0).getTime();
                return tb - ta;
            });
        });
    }, []);

    const counts = useMemo(() => {
        let unread = 0;
        let active = 0;
        let resolved = 0;
        for (const d of discussions) {
            if (d.unread_count > 0) unread++;
            const st = (d.attribution_status || "").toLowerCase();
            if (st === "résolu" || st === "resolu" || st === "cloturé") resolved++;
            else active++;
        }
        return { all: discussions.length, unread, active, resolved };
    }, [discussions]);

    const totalUnreadMessages = useMemo(
        () => discussions.reduce((acc, d) => acc + (d.unread_count || 0), 0),
        [discussions],
    );

    const filteredDiscussions = useMemo(() => {
        return discussions.filter((item) => {
            if (activeFilter === "unread" && !(item.unread_count > 0)) return false;
            if (activeFilter === "active") {
                const st = (item.attribution_status || "").toLowerCase();
                if (st === "résolu" || st === "resolu" || st === "cloturé") return false;
            }
            if (activeFilter === "resolved") {
                const st = (item.attribution_status || "").toLowerCase();
                if (st !== "résolu" && st !== "resolu" && st !== "cloturé") return false;
            }
            if (searchTerm.trim()) {
                const q = searchTerm.trim().toLowerCase();
                const hay = [
                    item.code_unique,
                    item.categorie,
                    item.lieu,
                    item.interlocutor_name,
                    item.organisation_nom,
                    item.last_message,
                    item.description,
                ]
                    .filter(Boolean)
                    .join(" ")
                    .toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [discussions, activeFilter, searchTerm]);

    return (
        <div className="discussions-page">

            {loading && <Loader />}

            {error && (
                <div className="alert alert-error" style={{ marginBottom: "12px" }}>
                    <i className="fa-solid fa-triangle-exclamation" />
                    <span>{error}</span>
                    {error.includes("session") && (
                        <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ marginLeft: "auto" }}
                            onClick={() => navigate("/")}
                        >
                            Se connecter
                        </button>
                    )}
                </div>
            )}

            <div className={`discussions-shell ${mobileShowChat && selectedId ? "mobile-chat-open" : ""}`}>
                {/* Colonne gauche : Liste des discussions */}
                <aside className="discussions-list-pane" aria-label="Liste des discussions">
                    <div className="discussions-list-header">
                        <div className="discussions-list-title-row">
                            <h3 className="discussions-list-title">
                                <i className="fa-solid fa-comments" style={{ color: "var(--primary)" }} />
                                Discussions
                                {totalUnreadMessages > 0 && (
                                    <span className="discussions-unread-pill">{totalUnreadMessages}</span>
                                )}
                            </h3>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: "5px 8px" }}
                                onClick={() => loadDiscussions(true)}
                                title="Actualiser les discussions"
                            >
                                <i className="fa-solid fa-rotate" />
                            </button>
                        </div>

                        <div className="discussions-search-wrap">
                            <i className="fa-solid fa-magnifying-glass" />
                            <input
                                type="search"
                                className="discussions-search-input"
                                placeholder="Code HSY..., catégorie, message..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>

                        <div className="discussions-filter-row">
                            <button
                                type="button"
                                className={`discussions-filter-chip ${activeFilter === "all" ? "active" : ""}`}
                                onClick={() => setActiveFilter("all")}
                            >
                                Toutes ({counts.all})
                            </button>
                            <button
                                type="button"
                                className={`discussions-filter-chip ${activeFilter === "unread" ? "active" : ""}`}
                                onClick={() => setActiveFilter("unread")}
                            >
                                Non lues ({counts.unread})
                            </button>
                            <button
                                type="button"
                                className={`discussions-filter-chip ${activeFilter === "active" ? "active" : ""}`}
                                onClick={() => setActiveFilter("active")}
                            >
                                En cours ({counts.active})
                            </button>
                            <button
                                type="button"
                                className={`discussions-filter-chip ${activeFilter === "resolved" ? "active" : ""}`}
                                onClick={() => setActiveFilter("resolved")}
                            >
                                Résolues ({counts.resolved})
                            </button>
                        </div>
                    </div>

                    <div className="discussions-thread-scroll">
                        {filteredDiscussions.length === 0 ? (
                            <div className="chat-empty-state" style={{ padding: "36px 16px" }}>
                                <div className="chat-empty-icon" style={{ width: "54px", height: "54px", fontSize: "1.3rem" }}>
                                    <i className="fa-regular fa-comment-dots" />
                                </div>
                                <strong style={{ color: "var(--text-main)", marginBottom: "4px" }}>
                                    Aucune discussion trouvée
                                </strong>
                                <p style={{ fontSize: "0.82rem", margin: 0 }}>
                                    {discussions.length === 0
                                        ? "Vos discussions liées aux signalements apparaîtront ici."
                                        : "Aucun échange ne correspond à vos filtres."}
                                </p>
                            </div>
                        ) : (
                            filteredDiscussions.map((item) => {
                                const isActive = Number(selectedId) === Number(item.id_incident);
                                const hasUnread = item.unread_count > 0;
                                const previewText = item.last_message
                                    ? item.last_message
                                    : item.last_message_has_attachment
                                        ? "📎 Pièce jointe"
                                        : item.description || "Aucun message pour le moment — démarrer l'échange";

                                return (
                                    <button
                                        key={item.id_incident}
                                        type="button"
                                        onClick={() => handleSelectDiscussion(item.id_incident)}
                                        className={`discussion-item ${isActive ? "active" : ""} ${hasUnread ? "unread" : ""}`}
                                    >
                                        <div className={`discussion-avatar ${item.viewer_role === "deposant" ? "intervenant" : "deposant"}`}>
                                            <i className={`fa-solid ${item.viewer_role === "deposant" ? "fa-building-shield" : "fa-user-shield"}`} />
                                            {hasUnread && <span className="discussion-unread-dot" />}
                                        </div>

                                        <div className="discussion-item-body">
                                            <div className="discussion-item-top">
                                                <span className="discussion-item-name">{item.interlocutor_name}</span>
                                                <span className="discussion-item-time">
                                                    {formatShortDate(item.last_message_at || item.created_at)}
                                                </span>
                                            </div>

                                            <div className="discussion-item-meta">
                                                <span className="discussion-code-tag">{item.code_unique}</span>
                                                <span className="discussion-cat-tag">{item.categorie}</span>
                                                <Badge
                                                    label={item.attribution_status || "Nouveau"}
                                                    type={item.attribution_status || "new"}
                                                />
                                            </div>

                                            <div className="discussion-item-bottom">
                                                <span className="discussion-preview">
                                                    {item.last_message_sender_role && (
                                                        <strong style={{ marginRight: "4px" }}>
                                                            {item.last_message_sender_role === item.viewer_role ? "Vous :" : ""}
                                                        </strong>
                                                    )}
                                                    {previewText}
                                                </span>
                                                {hasUnread && (
                                                    <span className="discussion-count-badge">
                                                        {item.unread_count > 99 ? "99+" : item.unread_count}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </aside>

                {/* Colonne droite : Zone de conversation */}
                <section className="discussions-chat-pane" aria-label="Conversation active">
                    <ChatPanel
                        incidentId={selectedId}
                        onBack={handleBackToList}
                        onMessagesUpdate={handleMessagesUpdate}
                    />
                </section>
            </div>
        </div>
    );
}
