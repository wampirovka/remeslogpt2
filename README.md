# Řemeslo

Vývojová verze. **Nenasazovat na internet.**

## První spuštění
Node.js 22+, Git, Docker Desktop.

    npm install
    cp .env.example .env        # doplňte BETTER_AUTH_SECRET
    docker compose up -d
    npm run db:setup
    node --env-file=.env prisma/seed-auth.mjs
    npm run dev

Adresa v BETTER_AUTH_URL musí odpovídat portu, na kterém aplikace běží.

Demo účty (jen vývoj): majitel@demo.cz, zamestnanec@demo.cz, heslo demo-heslo-123
