import { useEffect, useMemo, useState } from "react";
import { Header } from "../components/maincomp";

export function Articles() {
    const link = process.env.REACT_APP_LINK;
    const [articles, setArticles] = useState([]);
    const [selectedArticle, setSelectedArticle] = useState(null);
    const [search, setSearch] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const loadArticles = async () => {
            try {
                const response = await fetch(`${link}/getarticle`);
                const result = await response.json();
                if (!response.ok || result.status === "error") {
                    throw new Error(result.message || "Impossible de charger les articles.");
                }
                setArticles(Array.isArray(result.data) ? result.data : []);
            } catch (loadError) {
                setError(loadError.message || "Impossible de charger les articles.");
            } finally {
                setLoading(false);
            }
        };
        loadArticles();
    }, [link]);

    const filteredArticles = useMemo(() => {
        const term = search.trim().toLocaleLowerCase();
        if (!term) return articles;
        return articles.filter((article) =>
            `${article.titre || ""} ${article.contenu || ""} ${article.noms || ""}`
                .toLocaleLowerCase()
                .includes(term),
        );
    }, [articles, search]);

    const plainText = (content = "") =>
        content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

    return (
        <div className="pagestructure">
            <Header title="Articles" retour={true} />
            <main style={{ padding: "20px 24px", maxWidth: "1100px", width: "100%", margin: "0 auto" }}>
                {selectedArticle ? (
                    <article className="card">
                        <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setSelectedArticle(null)}
                            style={{ marginBottom: "18px" }}
                        >
                            <i className="fa-solid fa-arrow-left" style={{ marginRight: "6px" }}></i>
                            Tous les articles
                        </button>
                        <h1>{selectedArticle.titre}</h1>
                        <p style={{ color: "var(--text-muted)" }}>
                            {[selectedArticle.nom, selectedArticle.prenom].filter(Boolean).join(" ") || "Équipe HAKI"}
                            {selectedArticle.date_create
                                ? ` · ${new Date(selectedArticle.date_create).toLocaleDateString("fr-FR")}`
                                : ""}
                        </p>
                        {selectedArticle.typepiece?.includes("image") && selectedArticle.piecesjointes && (
                            <img
                                src={`${link}/uploads/${encodeURIComponent(selectedArticle.piecesjointes)}`}
                                alt={selectedArticle.titre || "Illustration de l’article"}
                                style={{ maxWidth: "100%", maxHeight: "420px", objectFit: "cover", borderRadius: "12px" }}
                            />
                        )}
                        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.8, marginTop: "20px" }}>
                            {plainText(selectedArticle.contenu)}
                        </div>
                    </article>
                ) : (
                    <>
                        <div style={{ marginBottom: "20px" }}>
                            <h1 style={{ marginBottom: "6px" }}>Articles & ressources</h1>
                            <p style={{ color: "var(--text-muted)" }}>
                                Conseils, informations et ressources pour mieux connaître vos droits et les services de HAKI.
                            </p>
                        </div>
                        <input
                            type="search"
                            className="form-control"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Rechercher un article..."
                            aria-label="Rechercher un article"
                            style={{ maxWidth: "440px", marginBottom: "20px" }}
                        />
                        {loading ? (
                            <p role="status">Chargement des articles…</p>
                        ) : error ? (
                            <div role="alert" className="alert alert-error">{error}</div>
                        ) : filteredArticles.length ? (
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "16px" }}>
                                {filteredArticles.map((article) => (
                                    <article className="card" key={article.articleid}>
                                        {article.typepiece?.includes("image") && article.piecesjointes && (
                                            <img
                                                src={`${link}/uploads/${encodeURIComponent(article.piecesjointes)}`}
                                                alt=""
                                                style={{ width: "100%", height: "170px", objectFit: "cover", borderRadius: "8px" }}
                                            />
                                        )}
                                        <h2 style={{ fontSize: "1.1rem", marginTop: "12px" }}>{article.titre}</h2>
                                        <p style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
                                            {[article.nom, article.prenom].filter(Boolean).join(" ") || "Équipe HAKI"}
                                            {article.date_create
                                                ? ` · ${new Date(article.date_create).toLocaleDateString("fr-FR")}`
                                                : ""}
                                        </p>
                                        <p>{plainText(article.contenu).slice(0, 220)}{plainText(article.contenu).length > 220 ? "…" : ""}</p>
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm"
                                            onClick={() => setSelectedArticle(article)}
                                        >
                                            Lire l’article
                                        </button>
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <p>Aucun article ne correspond à votre recherche.</p>
                        )}
                    </>
                )}
            </main>
        </div>
    );
}
