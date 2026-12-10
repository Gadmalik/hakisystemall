import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "./minicomp";

export function playNotificationChime() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.23);
    } catch {
        // Ignore if browser blocks audio before user interaction
    }
}

function formatDayLabel(dateInput) {
    if (!dateInput) return "";
    const d = new Date(dateInput);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    const sameDay = (a, b) =>
        a.getFullYear() === b.getFullYear() &&
        a.getMonth() === b.getMonth() &&
        a.getDate() === b.getDate();

    if (sameDay(d, today)) return "Aujourd'hui";
    if (sameDay(d, yesterday)) return "Hier";
    return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function formatTime(dateInput) {
    if (!dateInput) return "";
    return new Date(dateInput).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export function ChatPanel({
    incidentId,
    trackingCode = "",
    embedded = false,
    onBack = null,
    onMessagesUpdate = null,
    showOpenDossierLink = true,
}) {
    const link = process.env.REACT_APP_LINK || "http://localhost:5001";
    const navigate = useNavigate();

    const [loading, setLoading] = useState(true);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    const [incidentInfo, setIncidentInfo] = useState(null);
    const [viewerRole, setViewerRole] = useState("deposant");
    const [messages, setMessages] = useState([]);
    const [draft, setDraft] = useState("");
    const [pendingFile, setPendingFile] = useState(null);
    const [lightboxUrl, setLightboxUrl] = useState("");
    const [showScrollBtn, setShowScrollBtn] = useState(false);

    const scrollContainerRef = useRef(null);
    const bottomAnchorRef = useRef(null);
    const fileInputRef = useRef(null);
    const textareaRef = useRef(null);
    const lastIdRef = useRef(0);
    const initialLoadRef = useRef(true);

    const targetRef = incidentId || trackingCode;

    const buildHeaders = useCallback(() => {
        const token = localStorage.getItem("sessionToken");
        const headers = {};
        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }
        return headers;
    }, []);

    const isNearBottom = useCallback(() => {
        const el = scrollContainerRef.current;
        if (!el) return true;
        return el.scrollHeight - el.scrollTop - el.clientHeight < 110;
    }, []);

    const scrollToBottom = useCallback((smooth = true) => {
        bottomAnchorRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
        setShowScrollBtn(false);
    }, []);

    const markAsRead = useCallback(
        async (targetMessageId) => {
            if (!targetRef || !targetMessageId) return;
            try {
                await fetch(`${link}/chat/incidents/${encodeURIComponent(targetRef)}/read`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        ...buildHeaders(),
                    },
                    body: JSON.stringify({
                        code: trackingCode || undefined,
                        lastMessageId: targetMessageId,
                    }),
                });
                window.dispatchEvent(new CustomEvent("haki-chat-updated"));
            } catch {
                // Silent fail on read receipt
            }
        },
        [link, targetRef, trackingCode, buildHeaders],
    );

    const fetchMessages = useCallback(
        async (incremental = false) => {
            if (!targetRef) return;
            if (!incremental) {
                setLoading(true);
                setError("");
            }
            try {
                const params = new URLSearchParams();
                if (trackingCode) params.set("code", trackingCode);
                if (incremental && lastIdRef.current > 0) {
                    params.set("afterId", String(lastIdRef.current));
                }
                const query = params.toString() ? `?${params.toString()}` : "";
                const res = await fetch(
                    `${link}/chat/incidents/${encodeURIComponent(targetRef)}/messages${query}`,
                    { headers: buildHeaders() },
                );
                const json = await res.json();
                if (!res.ok || !json.success) {
                    if (!incremental) {
                        setError(json.message || "Impossible de charger la discussion.");
                    }
                    return;
                }

                const data = json.data;
                setIncidentInfo(data.incident);
                setViewerRole(data.viewer_role);

                const fetched = Array.isArray(data.messages) ? data.messages : [];
                if (incremental) {
                    if (fetched.length > 0) {
                        const wasNearBottom = isNearBottom();
                        setMessages((prev) => {
                            const existingIds = new Set(prev.map((m) => m.id));
                            const uniqueNew = fetched.filter((m) => !existingIds.has(m.id));
                            if (uniqueNew.length === 0) return prev;
                            const hasIncoming = uniqueNew.some((m) => !m.is_mine);
                            if (hasIncoming) {
                                playNotificationChime();
                            }
                            const next = [...prev, ...uniqueNew];
                            lastIdRef.current = next[next.length - 1].id;
                            return next;
                        });
                        const newestId = fetched[fetched.length - 1].id;
                        markAsRead(newestId);
                        if (onMessagesUpdate) onMessagesUpdate(data.incident, fetched[fetched.length - 1]);
                        if (wasNearBottom) {
                            setTimeout(() => scrollToBottom(true), 60);
                        } else {
                            setShowScrollBtn(true);
                        }
                    }
                } else {
                    setMessages(fetched);
                    const newestId = fetched.length > 0 ? fetched[fetched.length - 1].id : 0;
                    lastIdRef.current = newestId;
                    if (newestId > 0) {
                        markAsRead(newestId);
                    }
                    setTimeout(() => scrollToBottom(false), 40);
                }
            } catch (err) {
                if (!incremental) {
                    setError("Erreur de connexion au service de messagerie.");
                }
            } finally {
                if (!incremental) {
                    setLoading(false);
                    initialLoadRef.current = false;
                }
            }
        },
        [targetRef, trackingCode, link, buildHeaders, isNearBottom, markAsRead, onMessagesUpdate, scrollToBottom],
    );

    useEffect(() => {
        lastIdRef.current = 0;
        initialLoadRef.current = true;
        setMessages([]);
        setDraft("");
        setPendingFile(null);
        if (targetRef) {
            fetchMessages(false);
        }
    }, [targetRef, fetchMessages]);

    useEffect(() => {
        if (!targetRef) return;
        const interval = setInterval(() => {
            if (!initialLoadRef.current) {
                fetchMessages(true);
            }
        }, 4000);
        return () => clearInterval(interval);
    }, [targetRef, fetchMessages]);

    const handleScroll = () => {
        if (isNearBottom()) {
            setShowScrollBtn(false);
        }
    };

    const handleFileSelect = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            setError("Le fichier dépasse la taille maximale de 10 Mo.");
            return;
        }
        setError("");
        setPendingFile(file);
        e.target.value = "";
    };

    const handleSend = async (e) => {
        if (e) e.preventDefault();
        if (sending || (!draft.trim() && !pendingFile) || !targetRef) return;

        setSending(true);
        setError("");
        try {
            const formData = new FormData();
            formData.append("message", draft.trim());
            if (trackingCode) formData.append("code", trackingCode);
            if (pendingFile) formData.append("attachment", pendingFile);

            const res = await fetch(
                `${link}/chat/incidents/${encodeURIComponent(targetRef)}/messages`,
                {
                    method: "POST",
                    headers: buildHeaders(),
                    body: formData,
                },
            );
            const json = await res.json();
            if (!res.ok || !json.success) {
                setError(json.message || "Impossible d'envoyer le message.");
                return;
            }

            const sentMsg = json.data;
            setMessages((prev) => {
                if (prev.some((m) => m.id === sentMsg.id)) return prev;
                return [...prev, sentMsg];
            });
            lastIdRef.current = Math.max(lastIdRef.current, sentMsg.id);
            setDraft("");
            setPendingFile(null);
            if (textareaRef.current) {
                textareaRef.current.style.height = "auto";
            }
            if (onMessagesUpdate) onMessagesUpdate(incidentInfo, sentMsg);
            window.dispatchEvent(new CustomEvent("haki-chat-updated"));
            setTimeout(() => scrollToBottom(true), 40);
        } catch {
            setError("Erreur réseau lors de l'envoi du message.");
        } finally {
            setSending(false);
        }
    };

    const handleKeyDown = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleTextareaInput = (e) => {
        setDraft(e.target.value);
        e.target.style.height = "auto";
        e.target.style.height = `${Math.min(e.target.scrollHeight, 110)}px`;
    };

    const groupedMessages = useMemo(() => {
        const items = [];
        let currentDay = "";
        for (const msg of messages) {
            const day = formatDayLabel(msg.created_at);
            if (day && day !== currentDay) {
                currentDay = day;
                items.push({ type: "date", key: `date-${day}-${msg.id}`, label: day });
            }
            items.push({ type: "msg", key: `msg-${msg.id}`, msg });
        }
        return items;
    }, [messages]);

    if (!targetRef) {
        return (
            <div className="chat-empty-state">
                <div className="chat-empty-icon">
                    <i className="fa-regular fa-comments" />
                </div>
                <h3 style={{ margin: "0 0 6px", color: "var(--text-main)" }}>Sélectionnez une discussion</h3>
                <p style={{ margin: 0, maxWidth: "360px", fontSize: "0.88rem" }}>
                    Choisissez un signalement dans la liste pour échanger directement avec le déposant ou l'organisation en charge.
                </p>
            </div>
        );
    }

    const counterpartTitle =
        viewerRole === "deposant"
            ? incidentInfo?.organisation_nom || incidentInfo?.gestionnaire_nom || "Équipe d'assistance HAKI"
            : `Déposant • ${incidentInfo?.code_unique || ""}`;

    const counterpartSubtitle =
        viewerRole === "deposant"
            ? incidentInfo?.gestionnaire_nom
                ? `Suivi par ${incidentInfo.gestionnaire_nom}`
                : incidentInfo?.organisation_nom
                    ? "Organisation en charge du dossier"
                    : "Les gestionnaires compétents recevront votre message"
            : `${incidentInfo?.categorie || "Signalement"}${incidentInfo?.lieu ? ` • ${incidentInfo.lieu}` : ""}`;

    return (
        <div className={`chat-panel ${embedded ? "embedded" : ""}`}>
            {/* Header */}
            <div className="chat-panel-header">
                <div className="chat-panel-header-left">
                    {onBack && (
                        <button
                            type="button"
                            className="chat-back-btn"
                            onClick={onBack}
                            title="Retour à la liste des discussions"
                            aria-label="Retour à la liste des discussions"
                        >
                            <i className="fa-solid fa-arrow-left" />
                        </button>
                    )}
                    <div className={`discussion-avatar ${viewerRole === "deposant" ? "intervenant" : "deposant"}`}>
                        <i className={`fa-solid ${viewerRole === "deposant" ? "fa-building-shield" : "fa-user-shield"}`} />
                    </div>
                    <div className="chat-panel-title-wrap">
                        <div className="chat-panel-title">
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {counterpartTitle}
                            </span>
                            {incidentInfo?.code_unique && (
                                <span className="discussion-code-tag">{incidentInfo.code_unique}</span>
                            )}
                            {incidentInfo?.attribution_status && (
                                <Badge label={incidentInfo.attribution_status} type={incidentInfo.attribution_status} />
                            )}
                        </div>
                        <div className="chat-panel-subtitle">{counterpartSubtitle}</div>
                    </div>
                </div>

                <div className="chat-panel-actions">
                    {showOpenDossierLink && incidentInfo?.id_incident && viewerRole === "intervenant" && (
                        <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => navigate(`/home/signalement/${incidentInfo.id_incident}`)}
                            title="Voir le dossier complet"
                        >
                            <i className="fa-solid fa-folder-open" style={{ marginRight: "6px" }} />
                            <span className="hide-xs">Dossier</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Security notice */}
            <div className="chat-security-banner">
                <span>
                    <i className="fa-solid fa-lock" />
                    Échange sécurisé et confidentiel lié au signalement {incidentInfo?.code_unique || ""}
                </span>
                <span style={{ fontSize: "0.72rem", opacity: 0.85 }}>
                    <i className="fa-solid fa-bell" /> Notifications actives
                </span>
            </div>

            {/* Thread messages */}
            <div
                ref={scrollContainerRef}
                className="chat-thread-body"
                onScroll={handleScroll}
            >
                {loading ? (
                    <div className="chat-empty-state">
                        <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: "1.6rem", color: "var(--primary)", marginBottom: "10px" }} />
                        <span>Chargement des messages…</span>
                    </div>
                ) : error && messages.length === 0 ? (
                    <div className="chat-empty-state">
                        <div className="alert alert-error" style={{ maxWidth: "420px" }}>
                            <i className="fa-solid fa-triangle-exclamation" />
                            <span>{error}</span>
                        </div>
                    </div>
                ) : messages.length === 0 ? (
                    <div className="chat-empty-state">
                        <div className="chat-empty-icon">
                            <i className="fa-regular fa-paper-plane" />
                        </div>
                        <h4 style={{ margin: "0 0 6px", color: "var(--text-main)" }}>Démarrez la conversation</h4>
                        <p style={{ margin: 0, maxWidth: "360px", fontSize: "0.86rem" }}>
                            {viewerRole === "deposant"
                                ? "Posez une question, apportez une précision ou transmettez un document complémentaire à l'équipe en charge."
                                : "Envoyez un message au déposant pour accuser réception, demander une précision ou le rassurer sur le suivi."}
                        </p>
                    </div>
                ) : (
                    groupedMessages.map((entry) => {
                        if (entry.type === "date") {
                            return (
                                <div key={entry.key} className="chat-date-divider">
                                    <span>{entry.label}</span>
                                </div>
                            );
                        }
                        const m = entry.msg;
                        const isImage = m.attachment?.mimetype?.startsWith("image/");
                        const attachmentFullUrl = m.attachment?.url?.startsWith("http")
                            ? m.attachment.url
                            : `${link}${m.attachment?.url || ""}`;

                        return (
                            <div key={entry.key} className={`chat-msg-row ${m.is_mine ? "mine" : "theirs"}`}>
                                <div className="chat-msg-sender">
                                    <span>{m.is_mine ? "Vous" : m.sender_label}</span>
                                    <span className={`chat-role-pill ${m.sender_role}`}>
                                        {m.sender_role === "deposant" ? "Déposant" : "Organisation"}
                                    </span>
                                </div>
                                <div className="chat-bubble">
                                    {m.message && <div>{m.message}</div>}
                                    {m.attachment && isImage && (
                                        <img
                                            src={attachmentFullUrl}
                                            alt={m.attachment.filename || "Image jointe"}
                                            className="chat-attachment-img"
                                            onClick={() => setLightboxUrl(attachmentFullUrl)}
                                        />
                                    )}
                                    {m.attachment && !isImage && (
                                        <a
                                            href={attachmentFullUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="chat-attachment-file"
                                        >
                                            <i className="fa-solid fa-file-arrow-down" />
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                    {m.attachment.filename || "Pièce jointe"}
                                                </div>
                                                {m.attachment.size && (
                                                    <div style={{ fontSize: "0.7rem", opacity: 0.8 }}>{m.attachment.size}</div>
                                                )}
                                            </div>
                                        </a>
                                    )}
                                </div>
                                <div className="chat-msg-meta">
                                    <span>{formatTime(m.created_at)}</span>
                                    {m.is_mine && <i className="fa-solid fa-check-double" style={{ color: "var(--primary)" }} />}
                                </div>
                            </div>
                        );
                    })
                )}

                {showScrollBtn && (
                    <button
                        type="button"
                        className="chat-scroll-bottom-btn"
                        onClick={() => scrollToBottom(true)}
                    >
                        <i className="fa-solid fa-arrow-down" />
                        Nouveaux messages
                    </button>
                )}

                <div ref={bottomAnchorRef} />
            </div>

            {/* Composer */}
            <form className="chat-composer" onSubmit={handleSend}>
                {error && messages.length > 0 && (
                    <div style={{ color: "#dc2626", fontSize: "0.78rem", marginBottom: "6px", display: "flex", alignItems: "center", gap: "6px" }}>
                        <i className="fa-solid fa-circle-exclamation" />
                        <span>{error}</span>
                    </div>
                )}

                {pendingFile && (
                    <div className="chat-pending-attachment">
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                            <i className="fa-solid fa-paperclip" style={{ color: "var(--primary)" }} />
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 }}>
                                {pendingFile.name}
                            </span>
                            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                                ({Math.max(1, Math.round(pendingFile.size / 1024))} Ko)
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setPendingFile(null)}
                            style={{ background: "none", border: "none", color: "#dc2626", cursor: "pointer" }}
                            title="Retirer le fichier"
                        >
                            <i className="fa-solid fa-xmark" />
                        </button>
                    </div>
                )}

                <div className="chat-composer-row">
                    <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        accept="image/*,application/pdf,audio/*,.doc,.docx,.txt"
                        onChange={handleFileSelect}
                    />
                    <button
                        type="button"
                        className="chat-composer-icon-btn"
                        onClick={() => fileInputRef.current?.click()}
                        title="Joindre un fichier (image, PDF, audio)"
                    >
                        <i className="fa-solid fa-paperclip" />
                    </button>

                    <textarea
                        ref={textareaRef}
                        rows={1}
                        className="chat-composer-textarea"
                        placeholder="Écrivez votre message en toute confidentialité…"
                        value={draft}
                        onChange={handleTextareaInput}
                        onKeyDown={handleKeyDown}
                    />

                    <button
                        type="submit"
                        disabled={sending || (!draft.trim() && !pendingFile)}
                        className={`chat-composer-send-btn ${draft.trim() || pendingFile ? "ready" : ""}`}
                        title="Envoyer"
                    >
                        <i className={`fa-solid ${sending ? "fa-spinner fa-spin" : "fa-paper-plane"}`} />
                    </button>
                </div>
            </form>

            {lightboxUrl && (
                <div className="chat-lightbox" onClick={() => setLightboxUrl("")}>
                    <img src={lightboxUrl} alt="Aperçu" onClick={(e) => e.stopPropagation()} />
                </div>
            )}
        </div>
    );
}
