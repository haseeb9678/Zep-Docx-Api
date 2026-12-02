
export const getHomeTemplate = (
    isDevelopment: boolean
): string => {
    return `
    <!DOCTYPE html>
    <html lang="en">

    <head>
        <meta charset="UTF-8" />

        <meta name="viewport"
              content="width=device-width, initial-scale=1.0" />

        <meta name="theme-color" content="#080d19" />

        <meta name="description"
              content="Zep Docx API — Electronic Signature Platform" />

        <title>Zep Docx | API Gateway</title>

        <style>
            :root {
                --background: #080d19;
                --surface: #101827;
                --surface-hover: #152033;

                --primary: #2563eb;
                --primary-light: #60a5fa;

                --text: #f8fafc;
                --text-secondary: #94a3b8;
                --text-muted: #64748b;

                --border: rgba(148, 163, 184, 0.13);
                --success: #22c55e;
            }

            * {
                margin: 0;
                padding: 0;
                box-sizing: border-box;
            }

            html {
                scroll-behavior: smooth;
            }

            body {
                min-height: 100vh;
                background: var(--background);
                color: var(--text);

                font-family: -apple-system, BlinkMacSystemFont,
                    "Segoe UI", sans-serif;

                -webkit-font-smoothing: antialiased;

                background-image:
                    radial-gradient(
                        ellipse at 50% 15%,
                        rgba(37, 99, 235, 0.13),
                        transparent 55%
                    ),
                    linear-gradient(
                        rgba(148, 163, 184, 0.025) 1px,
                        transparent 1px
                    ),
                    linear-gradient(
                        90deg,
                        rgba(148, 163, 184, 0.025) 1px,
                        transparent 1px
                    );

                background-size: auto, 45px 45px, 45px 45px;
            }

            a {
                color: inherit;
                text-decoration: none;
            }

            .container {
                width: 100%;
                max-width: 1120px;
                margin: 0 auto;
                padding: 0 28px;
            }

            /* Navigation */

            .navbar {
                border-bottom: 1px solid var(--border);
                background: rgba(8, 13, 25, 0.75);
                backdrop-filter: blur(18px);
            }

            .nav-content {
                min-height: 80px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 16px;
            }

            .brand {
                display: flex;
                align-items: center;
                gap: 12px;
            }

            .brand-logo {
                width: 44px;
                height: 44px;
                border-radius: 13px;

                display: flex;
                align-items: center;
                justify-content: center;

                background: linear-gradient(
                    135deg,
                    #3b82f6,
                    #1d4ed8
                );

                font-size: 25px;
                font-weight: 900;
                letter-spacing: -2px;

                box-shadow: 0 6px 24px
                    rgba(37, 99, 235, 0.25);
            }

            .brand-name {
                font-size: 21px;
                font-weight: 750;
                letter-spacing: -0.7px;
            }

            .brand-label {
                font-size: 10px;
                font-weight: 600;
                color: var(--text-muted);
                letter-spacing: 1.5px;
                margin-top: 3px;
            }

            /* Status indicator */

            .status-badge {
                display: inline-flex;
                align-items: center;
                gap: 8px;

                padding: 8px 14px;
                border-radius: 100px;

                border: 1px solid rgba(34, 197, 94, 0.2);
                background: rgba(34, 197, 94, 0.07);

                color: #86efac;
                font-size: 12px;
                font-weight: 600;
                white-space: nowrap;
            }

            .status-dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: var(--success);

                box-shadow: 0 0 10px
                    rgba(34, 197, 94, 0.6);

                animation: pulse 2s infinite;
            }

            @keyframes pulse {
                0%, 100% {
                    opacity: 1;
                }

                50% {
                    opacity: 0.45;
                }
            }

            /* Hero section */

            .hero {
                text-align: center;
                padding: 95px 0 65px;
                animation: fade-in 0.7s ease-out;
            }

            .hero-label {
                display: inline-flex;
                align-items: center;
                gap: 8px;

                padding: 9px 17px;
                border-radius: 100px;

                background: rgba(37, 99, 235, 0.08);
                border: 1px solid rgba(96, 165, 250, 0.2);

                color: #93c5fd;
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 1.6px;
                text-transform: uppercase;
            }

            .hero h1 {
                margin: 26px auto 22px;
                max-width: 850px;

                font-size: clamp(38px, 6vw, 72px);
                font-weight: 800;
                line-height: 1.1;
                letter-spacing: -3px;
            }

            .gradient-text {
                background: linear-gradient(
                    100deg,
                    #60a5fa,
                    #818cf8,
                    #38bdf8
                );

                -webkit-background-clip: text;
                background-clip: text;
                -webkit-text-fill-color: transparent;
            }

            .hero-description {
                max-width: 620px;
                margin: 0 auto;

                color: var(--text-secondary);
                font-size: 16px;
                line-height: 1.9;
            }

            .hero-actions {
                display: flex;
                justify-content: center;
                align-items: center;
                flex-wrap: wrap;
                gap: 12px;
                margin-top: 32px;
            }

            /* Buttons */

            .button {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 10px;

                padding: 14px 23px;
                border-radius: 10px;

                font-size: 14px;
                font-weight: 600;

                transition:
                    background 0.2s ease,
                    transform 0.2s ease,
                    box-shadow 0.2s ease;
            }

            .button:hover {
                transform: translateY(-3px);
            }

            .button-primary {
                background: var(--primary);
                color: white;

                box-shadow: 0 8px 25px
                    rgba(37, 99, 235, 0.22);
            }

            .button-primary:hover {
                background: #1d4ed8;
            }

            .button-secondary {
                border: 1px solid var(--border);
                background: rgba(148, 163, 184, 0.04);
                color: #e2e8f0;
            }

            .button-secondary:hover {
                background: var(--surface-hover);
            }

            a:focus-visible {
                outline: 2px solid var(--primary-light);
                outline-offset: 5px;
            }

            /* API cards */

            .section-heading {
                margin-bottom: 22px;
            }

            .section-heading h2 {
                font-size: 23px;
                font-weight: 700;
                letter-spacing: -0.7px;
            }

            .section-heading p {
                color: var(--text-muted);
                font-size: 14px;
                margin-top: 7px;
            }

            .cards-grid {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 18px;
            }

            .card {
                display: flex;
                flex-direction: column;

                position: relative;
                overflow: hidden;

                background: linear-gradient(
                    145deg,
                    rgba(16, 24, 39, 0.95),
                    rgba(13, 20, 34, 0.95)
                );

                border: 1px solid var(--border);
                border-radius: 18px;
                padding: 26px;

                transition:
                    transform 0.25s ease,
                    border-color 0.25s ease,
                    box-shadow 0.25s ease;
            }

            .card:hover {
                transform: translateY(-5px);
                border-color: rgba(96, 165, 250, 0.35);
                box-shadow: 0 15px 40px
                    rgba(0, 0, 0, 0.18);
            }

            .card-icon {
                width: 48px;
                height: 48px;

                display: flex;
                align-items: center;
                justify-content: center;

                border-radius: 12px;
                margin-bottom: 20px;
            }

            .card-icon svg {
                width: 25px;
                height: 25px;
            }

            .icon-blue {
                background: rgba(59, 130, 246, 0.12);
                color: #60a5fa;
            }

            .icon-purple {
                background: rgba(217, 70, 239, 0.1);
                color: #e879f9;
            }

            .icon-green {
                background: rgba(34, 197, 94, 0.1);
                color: #4ade80;
            }

            .card h3 {
                font-size: 19px;
                font-weight: 700;
                margin-bottom: 10px;
                letter-spacing: -0.4px;
            }

            .card p {
                color: var(--text-secondary);
                font-size: 13px;
                line-height: 1.8;
                margin-bottom: 22px;
            }

            .endpoint {
                display: flex;
                align-items: center;
                gap: 10px;

                padding: 11px 12px;
                border-radius: 8px;

                background: rgba(0, 0, 0, 0.2);
                border: 1px solid var(--border);

                font-family: "Cascadia Code", Consolas, monospace;
                font-size: 12px;

                margin-top: auto;
            }

            .method {
                font-size: 10px;
                font-weight: 700;
                padding: 4px 7px;
                border-radius: 4px;
            }

            .method-get {
                background: rgba(34, 197, 94, 0.12);
                color: #4ade80;
            }

            .method-post {
                background: rgba(59, 130, 246, 0.12);
                color: #60a5fa;
            }

            .card-link {
                display: inline-flex;
                align-items: center;
                gap: 7px;

                color: var(--primary-light);
                font-size: 13px;
                font-weight: 600;

                margin-top: 20px;
            }

            .card-link:hover {
                text-decoration: underline;
            }

            /* Technology section */

            .technology-section {
                padding: 60px 0;
                text-align: center;
            }

            .technology-heading {
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 2px;
                color: var(--text-muted);
                text-transform: uppercase;
                margin-bottom: 22px;
            }

            .technology-list {
                display: flex;
                justify-content: center;
                flex-wrap: wrap;
                gap: 10px;
            }

            .technology {
                padding: 10px 17px;

                border: 1px solid var(--border);
                border-radius: 9px;

                background: rgba(148, 163, 184, 0.035);
                font-size: 13px;
                font-weight: 600;

                transition:
                    border-color 0.2s ease,
                    transform 0.2s ease;
            }

            .technology:hover {
                border-color: var(--primary-light);
                transform: translateY(-2px);
            }

            .node { color: #86efac; }
            .express { color: #e2e8f0; }
            .typescript { color: #60a5fa; }
            .graphql { color: #e879f9; }
            .postgresql { color: #93c5fd; }
            .prisma { color: #cbd5e1; }
            .zod { color: #818cf8; }

            /* Information banner */

            .info-banner {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 20px;

                padding: 25px 28px;
                margin-bottom: 45px;

                background: linear-gradient(
                    120deg,
                    rgba(37, 99, 235, 0.08),
                    rgba(99, 102, 241, 0.04)
                );

                border: 1px solid rgba(96, 165, 250, 0.16);
                border-radius: 15px;
            }

            .info-banner h3 {
                font-size: 16px;
                margin-bottom: 7px;
            }

            .info-banner p {
                font-size: 13px;
                line-height: 1.7;
                color: var(--text-secondary);
            }

            .environment {
                display: inline-flex;
                align-items: center;
                gap: 8px;

                padding: 8px 13px;
                border-radius: 7px;

                background: rgba(148, 163, 184, 0.06);
                border: 1px solid var(--border);

                color: #cbd5e1;
                font-family: Consolas, monospace;
                font-size: 12px;
            }

            /* Footer */

            .footer {
                border-top: 1px solid var(--border);
            }

            .footer-content {
                min-height: 85px;

                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 15px;

                color: var(--text-muted);
                font-size: 12px;
            }

            .footer-links {
                display: flex;
                align-items: center;
                gap: 18px;
            }

            .footer-links a:hover {
                color: var(--primary-light);
            }

            @keyframes fade-in {
                from {
                    opacity: 0;
                    transform: translateY(15px);
                }

                to {
                    opacity: 1;
                    transform: translateY(0);
                }
            }

            /* Responsive design */

            @media (max-width: 850px) {
                .cards-grid {
                    grid-template-columns: repeat(2, 1fr);
                }

                .hero {
                    padding: 75px 0 50px;
                }
            }

            @media (max-width: 580px) {
                .container {
                    padding: 0 20px;
                }

                .nav-content {
                    min-height: 72px;
                }

                .brand-logo {
                    width: 38px;
                    height: 38px;
                }

                .brand-name {
                    font-size: 18px;
                }

                .hero {
                    padding: 60px 0 45px;
                }

                .hero h1 {
                    letter-spacing: -1.8px;
                }

                .hero-label {
                    font-size: 9px;
                    letter-spacing: 1px;
                }

                .hero-description {
                    font-size: 14px;
                }

                .cards-grid {
                    grid-template-columns: 1fr;
                }

                .hero-actions {
                    flex-direction: column;
                }

                .hero-actions .button {
                    width: 100%;
                }

                .technology-section {
                    padding: 40px 0;
                }

                .footer-content {
                    flex-direction: column;
                    justify-content: center;
                    text-align: center;
                    padding: 24px 0;
                }
            }

            @media (prefers-reduced-motion: reduce) {
                *,
                *::before,
                *::after {
                    animation: none !important;
                    transition: none !important;
                    scroll-behavior: auto !important;
                }
            }
        </style>
    </head>

    <body>

        <!-- Navigation -->

        <header class="navbar">
            <div class="container nav-content">

                <a href="/" class="brand">
                    <div class="brand-logo">Z.</div>

                    <div>
                        <div class="brand-name">Zep Docx</div>
                        <div class="brand-label">DEVELOPER API</div>
                    </div>
                </a>

                <div class="status-badge">
                    <span class="status-dot"></span>
                    API Online
                </div>

            </div>
        </header>

        <main class="container">

            <!-- Hero -->

            <section class="hero">

                <div class="hero-label">
                    Electronic Signature Platform
                </div>

                <h1>
                    Powering the future of
                    <br />
                    <span class="gradient-text">
                        digital agreements.
                    </span>
                </h1>

                <p class="hero-description">
                    A secure, scalable and cloud-ready backend
                    infrastructure designed for modern electronic
                    signature workflows and seamless document management.
                </p>

                <div class="hero-actions">

                    <a href="#api-services"
                       class="button button-primary">
                        Explore API
                        <span aria-hidden="true">↗</span>
                    </a>

                    <a href="/health"
                       class="button button-secondary">
                        System Health
                        <span aria-hidden="true">↗</span>
                    </a>

                </div>

            </section>

            <!-- API services -->

            <section id="api-services">

                <div class="section-heading">
                    <h2>API Services</h2>
                    <p>
                        Explore the available backend interfaces.
                    </p>
                </div>

                <div class="cards-grid">

                    <!-- REST API -->

                    <article class="card">

                        <div class="card-icon icon-blue">
                            <svg viewBox="0 0 24 24"
                                 fill="none"
                                 stroke="currentColor"
                                 stroke-width="1.7"
                                 stroke-linecap="round"
                                 stroke-linejoin="round"
                                 aria-hidden="true">

                                <path d="m8 6-6 6 6 6"/>
                                <path d="m16 6 6 6-6 6"/>
                                <path d="m14 4-4 16"/>

                            </svg>
                        </div>

                        <h3>REST API</h3>

                        <p>
                            Standardized HTTP endpoints with consistent
                            responses and centralized error handling.
                        </p>

                        <div class="endpoint">
                            <span class="method method-get">
                                GET
                            </span>
                            <span>/health</span>
                        </div>

                        <a href="/health" class="card-link">
                            View API Response ↗
                        </a>

                    </article>

                    <!-- GraphQL -->

                    <article class="card">

                        <div class="card-icon icon-purple">

                            <svg viewBox="0 0 24 24"
                                 fill="none"
                                 stroke="currentColor"
                                 stroke-width="1.6"
                                 stroke-linejoin="round"
                                 aria-hidden="true">

                                <path d="M12 2 21 7v10l-9 5-9-5V7z"/>
                                <path d="M12 2 3 17h18z"/>
                                <path d="M3 7 12 22 21 7"/>

                            </svg>

                        </div>

                        <h3>GraphQL API</h3>

                        <p>
                            Flexible and efficient data retrieval
                            through a strongly typed GraphQL schema.
                        </p>

                        <div class="endpoint">
                            <span class="method method-post">
                                POST
                            </span>
                            <span>/graphql</span>
                        </div>

                        <div class="card-link">
                            Apollo Server · GraphQL
                        </div>

                    </article>

                    <!-- Health monitoring -->

                    <article class="card">

                        <div class="card-icon icon-green">

                            <svg viewBox="0 0 24 24"
                                 fill="none"
                                 stroke="currentColor"
                                 stroke-width="1.8"
                                 stroke-linecap="round"
                                 stroke-linejoin="round"
                                 aria-hidden="true">

                                <path d="M2 12h5l3-8 4 16 3-8h5"/>

                            </svg>

                        </div>

                        <h3>System Health</h3>

                        <p>
                            Access application uptime and availability
                            information through the health endpoint.
                        </p>

                        <div class="endpoint">
                            <span class="method method-get">
                                GET
                            </span>
                            <span>/health</span>
                        </div>

                        ${isDevelopment
            ? `
                                <a href="/health/dashboard"
                                   class="card-link">
                                    Monitoring Dashboard ↗
                                </a>
                                `
            : `
                                <a href="/health"
                                   class="card-link">
                                    Check System Health ↗
                                </a>
                                `
        }

                    </article>

                </div>

            </section>

            <!-- Technologies -->

            <section class="technology-section">

                <div class="technology-heading">
                    Built with modern technologies
                </div>

                <div class="technology-list">
                    <span class="technology node">
                        Node.js
                    </span>

                    <span class="technology express">
                        Express.js
                    </span>

                    <span class="technology typescript">
                        TypeScript
                    </span>

                    <span class="technology graphql">
                        GraphQL
                    </span>

                    <span class="technology postgresql">
                        PostgreSQL
                    </span>

                    <span class="technology prisma">
                        Prisma
                    </span>

                    <span class="technology zod">
                        Zod
                    </span>
                </div>

            </section>

            <!-- Architecture information -->

            <section class="info-banner">

                <div>
                    <h3>Designed for scalability.</h3>

                    <p>
                        Modular architecture. Secure API design.
                        AWS-ready infrastructure.
                    </p>
                </div>

                <span class="environment">
                    ${isDevelopment
            ? "Development Environment"
            : "API Service"
        }
                </span>

            </section>

        </main>

        <!-- Footer -->

        <footer class="footer">

            <div class="container footer-content">

                <span>
                    &copy; ${new Date().getUTCFullYear()} Zep Docx.
                    All rights reserved.
                </span>

                <div class="footer-links">

                    <a href="/health">
                        Health Status
                    </a>

                    <span>API v1.0.0</span>

                </div>

            </div>

        </footer>

    </body>
    </html>
    `;
};
