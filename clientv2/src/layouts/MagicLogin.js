import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Logo } from "../components/minicomp";

export function MagicLogin() {
    const { token } = useParams();
    const navigate = useNavigate();
    const link = process.env.REACT_APP_LINK || "http://localhost:5001";
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);

    const openAccount = async () => {
        setLoading(true);
        setError("");
        try {
            const response = await fetch(`${link}/auth/login-link`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                setError(result.message || "Ce lien de connexion n'est pas valide.");
                return;
            }
            localStorage.setItem("userinfo", JSON.stringify(result.data));
            localStorage.setItem("user", JSON.stringify(result.data));
            localStorage.setItem("sessionToken", result.sessionToken);
            navigate(result.data.isadmin ? "/admin" : "/home/dashboard", { replace: true });
        } catch {
            setError("Impossible de joindre le serveur. Réessayez depuis votre e-mail.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <main className="auth-container" style={{ justifyContent: "center", alignItems: "center", padding: "24px" }}>
            <section className="card" style={{ width: "100%", maxWidth: "480px", textAlign: "center" }}>
                <Logo size={48} />
                <h1>Connexion sécurisée</h1>
                {error ? (
                    <>
                        <p role="alert">{error}</p>
                        <button type="button" className="btn btn-primary" onClick={() => navigate("/", { replace: true })}>
                            Aller à la connexion
                        </button>
                    </>
                ) : (
                    <>
                        <p>Ce lien sécurisé vous connectera directement à votre compte HAKI SYSTEM.</p>
                        <button type="button" className="btn btn-primary" onClick={openAccount} disabled={loading}>
                            {loading ? "Connexion…" : "Ouvrir mon compte"}
                        </button>
                    </>
                )}
            </section>
        </main>
    );
}
