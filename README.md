# GeneLens

A static web app for looking up a gene or variant: germline variants (ClinVar), somatic mutations and fusions
(cBioPortal, MSK-IMPACT cohort), treatment evidence (CIViC), disease and drug links (Open Targets),
recruiting trials (ClinicalTrials.gov), papers (Europe PMC), report annotation and PDF summaries.
There is no build step. It runs entirely in the browser, plus one small Cloudflare Pages Function for ClinVar.

## Files
| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `main.js`, `app.js` | The site |
| `functions/ncbi/[[path]].js` | Cloudflare Pages Function. Forwards ClinVar requests to NCBI and adds the API key on the server |
| `_headers` | Security headers, including a Content Security Policy that lists the data sources the app may call |
| `.dev.vars.example` | Template for local testing. Copy to `.dev.vars` (ignored by git) |

## About API keys
- The app contains **no Higgsfield key and no other secret**. All data comes from public databases.
- The only optional key is an **NCBI API key** (free). It raises the ClinVar limit from 3 to 10 requests per second.
- Never put a key in `index.html`, `app.js` or any other browser file. Keys belong in the Cloudflare environment variable
  `NCBI_API_KEY`, which only the Function can read. The app works without it, only slower.

## Deploy on Cloudflare Pages (with Git)
1. Create a free GitHub account and a new repository. Upload every file in this folder, keeping the `functions` folder.
2. In Cloudflare: **Workers & Pages > Create > Pages > Connect to Git**, then pick the repository.
3. Build settings: **Framework preset: None. Build command: leave empty. Build output directory: `/`** (the project root).
4. Deploy. You get a `https://<name>.pages.dev` address with no login required.
5. Optional, for faster ClinVar: get a key at https://account.ncbi.nlm.nih.gov/settings/ (API Key Management).
   In Cloudflare open the project, then **Settings > Variables and Secrets > Add**, name `NCBI_API_KEY`, type **Secret**,
   add it for Production and Preview, then redeploy.
6. Custom domain: project **Custom domains > Set up a custom domain**.

If you use direct upload instead of Git, deploy with Wrangler (`npx wrangler pages deploy . --project-name genelens`),
because as far as I know the dashboard drag-and-drop does not include Functions. Check Cloudflare's current documentation.

## Test locally
```
cp .dev.vars.example .dev.vars      # optional: paste your NCBI key after the =
npx wrangler pages dev .
```
Open the address it prints. Opening `index.html` by double-click does not work, because the page needs a web server.
Without the Function (for example on another host), the app detects this and calls NCBI directly.

## Data sources and terms
MyGene.info, NCBI ClinVar, cBioPortal (MSK-IMPACT 2017 study), CIViC, Open Targets, ClinicalTrials.gov and Europe PMC.
Check each source's terms and attribution requirements before commercial use. OncoKB and COSMIC are not included
because they need licenses.

## Important
For research and education. It supports, and does not replace, clinical judgment, the full laboratory report and current
guidelines. Do not enter patient names or identifiers.
