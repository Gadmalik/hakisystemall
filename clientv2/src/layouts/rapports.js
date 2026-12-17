import { useEffect, useMemo, useState } from "react";
import { Header } from "../components/maincomp";
import { EmptyState, Loader } from "../components/minicomp";

const normalizeStatus = (item) =>
  String(
    item.statusatt ||
      item.statusinc ||
      item.suivi_status ||
      item.status ||
      "nouveau",
  )
    .trim()
    .toLowerCase();

const isResolved = (status) =>
  [
    "résolu",
    "resolu",
    "clôturé",
    "cloturé",
    "cloture",
    "fermé",
    "ferme",
  ].includes(status);
const isInProgress = (status) =>
  ["en cours", "accepté", "accepte", "en attente"].includes(status);

const formatDate = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString("fr-FR");
};

export function Rapports() {
  const link = process.env.REACT_APP_LINK || "http://localhost:5001";
  const [user] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("userinfo") || "{}");
    } catch {
      return {};
    }
  });
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let mounted = true;
    const loadCases = async () => {
      setLoading(true);
      setLoadError("");
      const token = localStorage.getItem("sessionToken") || "";
      const headers = { Authorization: `Bearer ${token}` };
      const endpoints = user.organisationid
        ? [`${link}/account/organisations/${user.organisationid}/incidents`]
        : [
            `${link}/account/incidents`,
            `${link}/getincidentsuiviebyuserid/${user.userid}`,
            `${link}/getincidentorientebyuserid/${user.userid}`,
          ];

      try {
        const responses = await Promise.all(
          endpoints.map((endpoint) => fetch(endpoint, { headers })),
        );
        const results = await Promise.all(
          responses.map((response) => response.json()),
        );
        if (!mounted) return;
        const failedResult = results.find((result) => result.success === false);
        if (failedResult)
          throw new Error(
            failedResult.message || "Impossible de charger le rapport.",
          );
        const uniqueCases = new Map();
        results.forEach((result, resultIndex) => {
          if (!Array.isArray(result.data)) return;
          result.data.forEach((item, itemIndex) => {
            const id =
              item.id_incident ||
              item.dossierid ||
              `${resultIndex}-${itemIndex}`;
            uniqueCases.set(String(id), {
              ...item,
              id_incident: item.id_incident || item.dossierid || id,
            });
          });
        });
        setCases(Array.from(uniqueCases.values()));
      } catch (error) {
        if (mounted)
          setLoadError("Les données des rapports n’ont pas pu être chargées.");
      } finally {
        if (mounted) setLoading(false);
      }
    };

    if (user.userid) loadCases();
    else {
      setLoadError("Connectez-vous pour consulter vos rapports.");
      setLoading(false);
    }
    return () => {
      mounted = false;
    };
  }, [link, user.organisationid, user.userid]);

  const summary = useMemo(() => {
    const resolved = cases.filter((item) =>
      isResolved(normalizeStatus(item)),
    ).length;
    const inProgress = cases.filter((item) =>
      isInProgress(normalizeStatus(item)),
    ).length;
    const categories = new Map();
    cases.forEach((item) => {
      const category = item.categorie || item.designation || "Non classé";
      categories.set(category, (categories.get(category) || 0) + 1);
    });
    return {
      resolved,
      inProgress,
      newCases: Math.max(0, cases.length - resolved - inProgress),
      categories: Array.from(categories.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
    };
  }, [cases]);

  const exportCsv = () => {
    const escapeCell = (value) =>
      `"${String(value ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Référence", "Date", "Domaine", "Lieu", "Statut"],
      ...cases.map((item) => [
        item.code_unique || item.id_incident,
        formatDate(item.date_incident || item.dateatt || item.date_create),
        item.categorie || "Non classé",
        item.lieu || "",
        item.statusatt ||
          item.statusinc ||
          item.suivi_status ||
          item.status ||
          "Nouveau",
      ]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(escapeCell).join(";")).join("\n")}`;
    const fileUrl = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = fileUrl;
    anchor.download = "rapport-haki.csv";
    anchor.click();
    URL.revokeObjectURL(fileUrl);
  };

  const total = cases.length;
  const resolvedPercent = total ? (summary.resolved / total) * 100 : 0;
  const progressEnd = total
    ? ((summary.resolved + summary.inProgress) / total) * 100
    : 0;
  const donutStyle = {
    background: total
      ? `conic-gradient(#18866b 0 ${resolvedPercent}%, #e0a12f ${resolvedPercent}% ${progressEnd}%, #dce5eb ${progressEnd}% 100%)`
      : "#e8edf0",
  };

  return (
    <div className="pagestructure reports-page">
      <Header title="Rapports d’activité" retour={true} />
      <div className="reports-content">
        <section className="reports-heading">
          <div>
            <span className="reports-eyebrow">SYNTHÈSE DES DOSSIERS</span>
            <h1>
              {user.organisation_nom ||
                `${user.nom || "Mon compte"} ${user.prenom || ""}`}
            </h1>
            <p>
              {user.organisationid
                ? "Vue consolidée des dossiers de votre organisation."
                : "Vue des dossiers pris en charge ou orientés par votre compte."}
            </p>
          </div>
          <button
            className="btn btn-primary btn-sm reports-export"
            type="button"
            onClick={exportCsv}
            disabled={!cases.length}
          >
            <i className="fa-solid fa-file-arrow-down" aria-hidden="true"></i>{" "}
            Exporter CSV
          </button>
        </section>

        {loading && <Loader />}
        {loadError && (
          <p className="reports-error" role="alert">
            {loadError}
          </p>
        )}

        {!loading && !loadError && (
          <>
            <section
              className="reports-kpis"
              aria-label="Indicateurs des dossiers"
            >
              <article>
                <span>Total des dossiers</span>
                <strong>{total}</strong>
                <small>Dans le périmètre sélectionné</small>
              </article>
              <article>
                <span>En cours</span>
                <strong>{summary.inProgress}</strong>
                <small>Pris en charge</small>
              </article>
              <article>
                <span>Résolus</span>
                <strong>{summary.resolved}</strong>
                <small>Clôturés</small>
              </article>
              <article>
                <span>Nouveaux / autres</span>
                <strong>{summary.newCases}</strong>
                <small>À examiner</small>
              </article>
            </section>

            {total > 0 ? (
              <>
                <section className="reports-charts">
                  <article className="report-panel report-donut-panel">
                    <div className="report-panel-heading">
                      <div>
                        <h2>État des dossiers</h2>
                        <p>Répartition par statut</p>
                      </div>
                      <i
                        className="fa-solid fa-chart-pie"
                        aria-hidden="true"
                      ></i>
                    </div>
                    <div className="report-donut-content">
                      <div
                        className="reports-donut"
                        style={donutStyle}
                        role="img"
                        aria-label={`${total} dossiers répartis par statut`}
                      >
                        <span>
                          <strong>{total}</strong>
                          <small>Dossiers</small>
                        </span>
                      </div>
                      <ul className="report-legend">
                        <li>
                          <i className="legend-resolved"></i>
                          <span>Résolus</span>
                          <strong>{summary.resolved}</strong>
                        </li>
                        <li>
                          <i className="legend-progress"></i>
                          <span>En cours</span>
                          <strong>{summary.inProgress}</strong>
                        </li>
                        <li>
                          <i className="legend-new"></i>
                          <span>Nouveaux / autres</span>
                          <strong>{summary.newCases}</strong>
                        </li>
                      </ul>
                    </div>
                  </article>

                  <article className="report-panel">
                    <div className="report-panel-heading">
                      <div>
                        <h2>Dossiers par domaine</h2>
                        <p>Répartition des catégories</p>
                      </div>
                      <i
                        className="fa-solid fa-chart-column"
                        aria-hidden="true"
                      ></i>
                    </div>
                    <div className="report-bars">
                      {summary.categories.slice(0, 7).map((category) => (
                        <div className="report-bar-row" key={category.label}>
                          <div className="report-bar-label">
                            <span>{category.label}</span>
                            <strong>{category.count}</strong>
                          </div>
                          <div className="report-bar-track">
                            <span
                              style={{
                                width: `${Math.max(4, (category.count / total) * 100)}%`,
                              }}
                            ></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                </section>

                <section className="report-panel report-table-panel">
                  <div className="report-panel-heading">
                    <div>
                      <h2>Détail des dossiers</h2>
                      <p>
                        {total} dossier{total > 1 ? "s" : ""} dans le rapport
                      </p>
                    </div>
                  </div>
                  <div className="reports-table-scroll">
                    <table className="reports-table">
                      <thead>
                        <tr>
                          <th>Référence</th>
                          <th>Date</th>
                          <th>Domaine</th>
                          <th>Lieu</th>
                          <th>Statut</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cases.map((item, index) => {
                          const status =
                            item.statusatt ||
                            item.statusinc ||
                            item.suivi_status ||
                            item.status ||
                            "Nouveau";
                          const resolved = isResolved(normalizeStatus(item));
                          return (
                            <tr key={item.id_incident || index}>
                              <td>
                                <strong>
                                  {item.code_unique || `#${item.id_incident}`}
                                </strong>
                              </td>
                              <td>
                                {formatDate(
                                  item.date_incident ||
                                    item.dateatt ||
                                    item.date_create,
                                )}
                              </td>
                              <td>{item.categorie || "Non classé"}</td>
                              <td>{item.lieu || "-"}</td>
                              <td>
                                <span
                                  className={`report-status ${resolved ? "is-resolved" : isInProgress(normalizeStatus(item)) ? "is-progress" : "is-new"}`}
                                >
                                  {status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            ) : (
              <div className="reports-empty">
                <EmptyState
                  icone="chart-column"
                  title="Aucun dossier à analyser"
                  message="Les dossiers pris en charge ou orientés apparaîtront ici."
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
