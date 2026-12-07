# Dr.-Asmita-Dental-website
A modern, responsive dental clinic website designed to showcase dental services, clinic information, and appointment booking.

## Deploying the website on Vercel

The Vercel build publishes the static clinic pages and assets from `dist/`.
After pushing the project to GitHub, import the repository in Vercel and use
the repository root as the project root. `vercel.json` configures the build.

The MySQL-backed login, appointment booking, and admin APIs currently run in
the local Node server; they are not included in this static Vercel deployment.
They need a hosted MySQL database and Vercel-compatible API functions before
those features can work on the deployed site.
