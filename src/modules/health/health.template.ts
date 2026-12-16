import type { ServerMetrics } from "./health.metrics.js";

// Format uptime
const formatUptime = (seconds: number): string => {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    return `${days}d ${hours}h ${minutes}m ${secs}s`;
};

// Escape dynamic HTML values
const escapeHtml = (value: unknown): string =>
    String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");

// Determine resource indicator color
const getColor = (usage: number): string => {
    if (usage >= 90) return "danger";
    if (usage >= 75) return "warning";

    return "healthy";
};

// Reusable resource metric card
const metricCard = (
    title: string,
    value: string,
    description: string,
    usage: number
): string => {
    const width = Math.min(
        100,
        Math.max(0, usage)
    );

    return `
        <article class="card">
            <div class="card-heading">
                <span>${escapeHtml(title)}</span>
                <span class="indicator ${getColor(usage)}"></span>
            </div>

            <div class="metric-value">
                ${escapeHtml(value)}
            </div>

            <div class="progress">
                <div
                    class="progress-fill purple"
                    style="width: ${width}%"
                ></div>
            </div>

            <p class="description">
                ${escapeHtml(description)}
            </p>
        </article>
    `;
};

const historyChart = (
    history: ServerMetrics["history"],
    metric: "rss" | "cpuUsage",
    title: string,
    unit: string,
    scaleStep: number
): string => {
    if (!history.length) {
        return '<p class="chart-empty description">Waiting for the first sample.</p>';
    }

    const peak = Math.max(...history.map(sample => sample[metric]));
    const scale = Math.max(scaleStep, Math.ceil(peak / scaleStep) * scaleStep);
    const bars = history.map(sample => {
        const value = sample[metric];
        const tooltip = `${sample.timestamp.slice(11, 19)} UTC · ${value}${unit}`;
        const height = (value / scale) * 100;
        return `<div class="chart-column" title="${escapeHtml(tooltip)}">
            <div class="chart-bar" style="height: ${height}%"></div>
        </div>`;
    }).join("");

    return `
        <figure class="history-chart" role="img"
                aria-label="${escapeHtml(`${title} across ${history.length} samples. Peak ${peak}${unit}.`)}">
            <div class="chart-scale" aria-hidden="true"><span>${scale}${unit}</span><span>0</span></div>
            <div class="chart-plot" aria-hidden="true">${bars}</div>
            <figcaption class="chart-caption" aria-hidden="true">
                <span>Older</span><span>Latest</span>
            </figcaption>
        </figure>
    `;
};

export const getHealthTemplate = (
    metrics: ServerMetrics
): string => {
    const {
        runtime,
        cpuUsage,
        processMemory,
        history,
        sampleIntervalSeconds,
    } = metrics;

    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />

    <meta name="viewport"
          content="width=device-width, initial-scale=1.0" />

    <meta http-equiv="refresh" content="10" />

    <title>Zep Docx | Server Process</title>

    <style>
        :root {
            color-scheme: dark;

            --background: #080d18;
            --surface: #101827;
            --surface-hover: #141e30;
            --border: #243047;

            --primary: #60a5fa;
            --text: #f1f5f9;
            --muted: #94a3b8;

            --green: #34d399;
            --yellow: #fbbf24;
            --red: #f87171;
        }

        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            min-height: 100vh;
            font-family: Inter, system-ui, -apple-system,
                         BlinkMacSystemFont, sans-serif;
            background:
                radial-gradient(
                    ellipse at top right,
                    #17255455,
                    transparent 45%
                ),
                var(--background);
            color: var(--text);
        }

        .container {
            max-width: 1440px;
            margin: auto;
            padding: 32px;
        }

        .navbar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 20px;
            padding-bottom: 24px;
            border-bottom: 1px solid var(--border);
        }

        .brand {
            display: flex;
            align-items: center;
            gap: 14px;
        }

        .logo {
            width: 44px;
            height: 44px;
            border-radius: 13px;
            background: linear-gradient(
                135deg,
                #2563eb,
                #60a5fa
            );
            display: grid;
            place-items: center;
            font-size: 25px;
            font-weight: 800;
            color: white;
            box-shadow: 0 0 24px #2563eb30;
        }

        .brand-name {
            font-size: 19px;
            font-weight: 750;
        }

        .brand-description {
            font-size: 12px;
            color: var(--muted);
            margin-top: 3px;
        }

        .status-badge {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            background: #10b98112;
            color: var(--green);
            border: 1px solid #10b98130;
            padding: 9px 15px;
            border-radius: 30px;
            font-size: 12px;
            font-weight: 600;
        }

        .status-dot {
            width: 8px;
            height: 8px;
            background: var(--green);
            border-radius: 50%;
            box-shadow: 0 0 12px #34d39980;
        }

        .hero {
            padding: 38px 0 28px;
        }

        h1 {
            font-size: clamp(28px, 4vw, 42px);
            letter-spacing: -1.5px;
            margin: 10px 0;
        }

        .hero p {
            color: var(--muted);
            font-size: 14px;
            line-height: 1.7;
        }

        .grid-two {
            display: grid;
            grid-template-columns: repeat(
                2, minmax(0, 1fr)
            );
            gap: 18px;
        }

        .card {
            background: linear-gradient(
                145deg,
                #141e30,
                var(--surface)
            );
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 24px;
            min-width: 0;
            transition: border-color .2s,
                        transform .2s;
        }

        .card:hover {
            border-color: #3b82f680;
            transform: translateY(-2px);
        }

        .card-heading {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            color: var(--muted);
            font-size: 11px;
            font-weight: 700;
            letter-spacing: .7px;
            text-transform: uppercase;
        }

        .metric-value {
            font-size: clamp(24px, 2.6vw, 34px);
            font-weight: 700;
            letter-spacing: -1px;
            margin: 20px 0 12px;
            font-variant-numeric: tabular-nums;
            overflow-wrap: anywhere;
        }

        .description {
            font-size: 12px;
            color: var(--muted);
            line-height: 1.6;
        }

        .indicator {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            flex-shrink: 0;
        }

        .healthy {
            background: var(--green);
        }

        .warning {
            background: var(--yellow);
        }

        .danger {
            background: var(--red);
        }

        .progress {
            height: 7px;
            border-radius: 10px;
            background: #253147;
            overflow: hidden;
            margin: 16px 0 12px;
        }

        .progress-fill {
            height: 100%;
            border-radius: 10px;
        }

        .purple {
            background: linear-gradient(
                90deg, #7c3aed, #c084fc
            );
        }

        .history-chart {
            display: grid;
            grid-template-columns: max-content minmax(0, 1fr);
            gap: 8px 12px;
            margin-top: 20px;
        }

        .chart-plot, .chart-empty {
            height: 112px;
        }

        .chart-plot {
            display: flex;
            align-items: stretch;
            gap: clamp(2px, .5vw, 6px);
            border-bottom: 1px solid var(--border);
            background: repeating-linear-gradient(
                to top, transparent 0 calc(25% - 1px),
                var(--border) calc(25% - 1px) 25%
            );
        }

        .chart-column {
            flex: 1;
            min-width: 0;
            display: flex;
            align-items: end;
        }

        .chart-bar {
            width: 100%;
            background: var(--chart-color, var(--primary));
            border-radius: 4px 4px 0 0;
        }

        .chart-column:hover .chart-bar {
            filter: brightness(1.3);
        }

        .cpu-card {
            --chart-color: var(--green);
        }

        .chart-scale, .chart-caption {
            display: flex;
            justify-content: space-between;
            color: var(--muted);
            font-size: 11px;
            font-variant-numeric: tabular-nums;
        }

        .chart-scale {
            flex-direction: column;
            align-items: flex-end;
        }

        .chart-caption {
            grid-column: 2;
        }

        .chart-empty {
            display: grid;
            place-items: center;
            margin-top: 20px;
            border-bottom: 1px solid var(--border);
        }

        .section-title {
            font-size: 17px;
            font-weight: 650;
            margin: 32px 0 16px;
        }

        .info-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 16px;
            padding: 15px 0;
            border-bottom: 1px solid var(--border);
            font-size: 13px;
        }

        .info-row:last-child {
            border-bottom: none;
            padding-bottom: 0;
        }

        .info-label {
            color: var(--muted);
        }

        .info-value {
            font-weight: 600;
            text-align: right;
            overflow-wrap: anywhere;
        }

        .section-heading {
            font-size: 15px;
            margin-bottom: 8px;
        }

        .endpoint {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 14px 0;
            border-bottom: 1px solid var(--border);
        }

        .endpoint:last-child {
            border: none;
        }

        .method {
            font-size: 10px;
            font-weight: 750;
            padding: 5px 9px;
            border-radius: 6px;
            background: #10b98115;
            color: var(--green);
        }

        .method-post {
            background: #3b82f615;
            color: var(--primary);
        }

        .endpoint a {
            color: var(--text);
            text-decoration: none;
            font-size: 13px;
        }

        .endpoint a:hover {
            color: var(--primary);
        }

        .endpoint-label {
            margin-left: auto;
            font-size: 11px;
            color: var(--muted);
        }

        .footer {
            display: flex;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 12px;
            margin-top: 36px;
            padding: 24px 0 8px;
            border-top: 1px solid var(--border);
            color: var(--muted);
            font-size: 12px;
        }

        @media (max-width: 640px) {
            .container {
                padding: 18px;
            }

            .grid-two {
                grid-template-columns: 1fr;
            }

            .card {
                padding: 20px;
            }

            .brand-description {
                display: none;
            }

            .status-badge {
                font-size: 10px;
                padding: 8px 10px;
            }

            .hero {
                padding: 28px 0 22px;
            }
        }

        @media (prefers-reduced-motion: reduce) {
            * {
                transition: none !important;
            }
        }
    </style>
</head>

<body>
    <main class="container">

        <header class="navbar">
            <div class="brand">
                <div class="logo">Z.</div>

                <div>
                    <div class="brand-name">Zep Docx</div>

                    <div class="brand-description">
                        Server Health
                    </div>
                </div>
            </div>

            <div class="status-badge">
                <span class="status-dot"></span>
                Server Running
            </div>
        </header>

        <section class="hero">
            <h1>Server Process</h1>
            <p>Zep Docx API · PID ${runtime.pid} · Sampled every ${sampleIntervalSeconds} seconds</p>
        </section>

        <section class="grid-two" aria-label="Process resource usage">
            <article class="card">
                <h2 class="card-heading">Process RAM</h2>
                <div class="metric-value">${processMemory.rss} MiB</div>
                <p class="description">Resident set size (RSS) of the API process</p>
                ${historyChart(history, "rss", "Process RAM", " MiB", 32)}
            </article>

            <article class="card cpu-card">
                <h2 class="card-heading">Process CPU</h2>
                <div class="metric-value">${cpuUsage === null ? "Sampling…" : `${cpuUsage}%`}</div>
                <p class="description">100% equals one fully used logical core</p>
                ${historyChart(history, "cpuUsage", "Process CPU", "%", 1)}
            </article>
        </section>

        <h2 class="section-title">Heap and Uptime</h2>

        <section class="grid-two">
            ${metricCard(
        "Heap Utilization",
        `${processMemory.heapUsage}%`,
        `${processMemory.heapUsed} MiB of ${processMemory.heapTotal} MiB allocated`,
        processMemory.heapUsage
    )}

            <article class="card">
                <div class="card-heading">
                    Process Uptime
                    <span class="indicator healthy"></span>
                </div>

                <div class="metric-value">
                    ${formatUptime(runtime.uptime)}
                </div>

                <p class="description">
                    Time since server initialization
                </p>
            </article>

        </section>

        <h2 class="section-title">
            Process Information
        </h2>

        <section class="grid-two">

            <article class="card">
                <h3 class="section-heading">
                    Runtime Environment
                </h3>

                <div class="info-row">
                    <span class="info-label">Node.js</span>
                    <span class="info-value">
                        ${escapeHtml(runtime.nodeVersion)}
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Environment</span>
                    <span class="info-value">
                        ${escapeHtml(runtime.environment)}
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Platform</span>
                    <span class="info-value">
                        ${escapeHtml(runtime.platform)}
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Architecture</span>
                    <span class="info-value">
                        ${escapeHtml(runtime.architecture)}
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Server Port</span>
                    <span class="info-value">
                        ${runtime.port}
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Framework</span>
                    <span class="info-value">Express 5</span>
                </div>
            </article>

            <article class="card">
                <h3 class="section-heading">
                    Memory Breakdown
                </h3>

                <div class="info-row">
                    <span class="info-label">RSS</span>
                    <span class="info-value">
                        ${processMemory.rss} MiB
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Heap Total</span>
                    <span class="info-value">
                        ${processMemory.heapTotal} MiB
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Heap Used</span>
                    <span class="info-value">
                        ${processMemory.heapUsed} MiB
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">External Memory</span>
                    <span class="info-value">
                        ${processMemory.external} MiB
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Array Buffers</span>
                    <span class="info-value">
                        ${processMemory.arrayBuffers} MiB
                    </span>
                </div>
            </article>

        </section>

        <h2 class="section-title">
            API Infrastructure
        </h2>

        <section class="grid-two">

            <article class="card">
                <h3 class="section-heading">
                    Available Endpoints
                </h3>

                <div class="endpoint">
                    <span class="method">GET</span>
                    <a href="/health">/health</a>
                    <span class="endpoint-label">Health Check</span>
                </div>

                <div class="endpoint">
                    <span class="method">GET</span>
                    <a href="/health/dashboard">
                        /health/dashboard
                    </a>
                    <span class="endpoint-label">Monitoring</span>
                </div>

                <div class="endpoint">
                    <span class="method method-post">POST</span>
                    <code>/graphql</code>
                    <span class="endpoint-label">GraphQL API</span>
                </div>
            </article>

            <article class="card">
                <h3 class="section-heading">
                    Technology Stack
                </h3>

                <div class="info-row">
                    <span class="info-label">Backend</span>
                    <span class="info-value">
                        Node.js + Express
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">API</span>
                    <span class="info-value">
                        REST + GraphQL
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">Database Engine</span>
                    <span class="info-value">
                        PostgreSQL
                    </span>
                </div>

                <div class="info-row">
                    <span class="info-label">ORM</span>
                    <span class="info-value">Prisma</span>
                </div>
            </article>

        </section>

        <footer class="footer">
            <span>
                Zep Docx · Server Health
            </span>

            <span>
                Auto-refresh: 10 seconds
            </span>

            <span>
                Updated: ${escapeHtml(runtime.timestamp)}
            </span>
        </footer>

    </main>
</body>
</html>
    `;
};
