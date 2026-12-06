# Going live: sign-in, video rendering, Roast and Go deeper

Everything the site does is in the code. To switch it on at **carbons.codes** you need these accounts. Each step says exactly what to paste where. Budget about an hour (plus DNS wait time for the email step).

| What | Service | Cost |
|---|---|---|
| Sign-in (email + password, Google; GitHub optional) | Supabase | Free |
| Sending sign-up / reset emails | An SMTP provider, e.g. Resend | Free tier |
| "Continue with Google" | Google Cloud OAuth client | Free |
| Backend + video rendering | Railway (recommended) or any Docker host with 2 GB RAM | ~$5–10/month |
| Roast + Go deeper (Python agent service) | Render / Railway | Free–$7/month |
| Website | Vercel (already used) | Free |

Payments: every video is a free draft (2 a day). Owners can unlock a draft as 1080p with no watermark for ₹99, or buy packs of 3 (₹249) or 10 (₹599). This stays off until you set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` on the backend (after Razorpay KYC), with the webhook at `https://<your-backend>/api/billing/webhook`. Without the keys, the unlock card shows the early-access link instead. Test with Razorpay test keys first, then make one real ₹99 purchase yourself and refund it.

---

## 1. Supabase (sign-in)

1. [supabase.com](https://supabase.com) → **New project** (a region near your users, e.g. Mumbai).
2. **Project settings → API**: copy the **Project URL** (`https://<ref>.supabase.co`) and the **anon public** key. The anon key is safe in the browser; never use the `service_role` key anywhere in Carbon.
3. **Authentication → URL Configuration**:
   - **Site URL**: `https://carbons.codes`
   - **Redirect URLs** (add each):
     - `https://carbons.codes/**`
     - `https://www.carbons.codes/**`
     - `http://localhost:5173/**` (local testing)
4. **Authentication → Sign In / Providers → Email**:
   - **Enable Email provider**: on.
   - **Confirm email**: on (recommended; stops people making throwaway accounts for free videos). The site already shows "Confirm your email" after sign-up and a "Resend" button.
   - **Minimum password length**: 8 (the site asks for 8).
5. **Emails need an SMTP provider.** Supabase's built-in email only sends to your own team's addresses and a few per hour, so real visitors would never get their confirmation or reset email. Set up custom SMTP before launch:
   - Sign up at [resend.com](https://resend.com) (or Postmark, SendGrid, Brevo) → **Domains → Add domain** `carbons.codes` → add the DNS records it shows at your domain registrar → wait until it says *Verified*.
   - Create an API key.
   - Supabase → **Authentication → Emails → SMTP Settings** → enable custom SMTP: host `smtp.resend.com`, port `465`, user `resend`, password = the API key, sender `no-reply@carbons.codes`, sender name `Carbon`.
   - Optional: **Authentication → Rate Limits** → raise "emails per hour" (e.g. 100).
   - *If you must launch before DNS verifies:* turn **Confirm email** off so people can sign up without an email. Password reset still needs SMTP, so finish this step soon after.
6. **Google** (step 2 below), then come back to **Providers → Google**: on, paste the Client ID and Client Secret, save.
7. **GitHub** (optional): github.com → Settings → Developer settings → OAuth Apps → New. Homepage `https://carbons.codes`, callback URL `https://<ref>.supabase.co/auth/v1/callback`. Paste the Client ID/Secret into **Providers → GitHub**. The sign-in page only shows the Google/GitHub buttons for providers that are switched on in Supabase, so leaving GitHub off is fine.

## 2. Google Cloud (Continue with Google)

1. [console.cloud.google.com](https://console.cloud.google.com) → create a project, e.g. "Carbon".
2. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding):
   - User type **External**; app name **Carbon**; support email = yours.
   - **Authorized domains**: `carbons.codes` and `supabase.co`.
   - Scopes: the defaults (`email`, `profile`, `openid`) are enough.
   - **Audience → Publish app** ("In production"). While it's in "Testing", only the test users you list can sign in.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type **Web application**.
   - **Authorized JavaScript origins**: `https://carbons.codes`, `https://www.carbons.codes`, `http://localhost:5173`.
   - **Authorized redirect URIs**: `https://<ref>.supabase.co/auth/v1/callback` (exactly, with your project ref; Supabase shows it on the Google provider page).
4. Copy the **Client ID** and **Client secret** into Supabase → Providers → Google.

## 3. Backend + renderer (Railway)

Rendering needs headless Chrome and about 2 GB RAM, so Render's free tier won't work. Railway is the simplest option:

1. [railway.app](https://railway.app) → **New project → Deploy from GitHub repo** → pick `krishna-chhabra-cse/Carbon`.
2. Service **Settings**:
   - **Builder**: Dockerfile, path `deploy/backend.Dockerfile` (build context = repo root).
   - **Volume**: mounted at `/data` (keeps accounts, videos and the early-access list across deploys).
   - **Resources**: at least 2 GB RAM.
   - **Networking**: generate a domain, or add `api.carbons.codes`.
3. **Variables** (all of them are explained in `.env.example`):

   ```
   NODE_ENV=production
   DATA_DIR=/data
   FRONTEND_URL=https://carbons.codes
   CORS_ORIGIN=https://carbons.codes,https://www.carbons.codes
   SUPABASE_URL=https://<ref>.supabase.co
   SUPABASE_ANON_KEY=<anon public key>
   ANTHROPIC_API_KEY=<platform.claude.com, with a monthly spend limit set>
   GEMINI_API_KEY=<new, rotated key with billing or quota>
   GITHUB_TOKEN=<github.com/settings/tokens, no scopes needed>
   PYTHON_SERVICE_URL=https://<your agent service>
   CARBON_API_KEY=<long random string, same as on the agent service>
   ```

   Do **not** set `AUTH_DEV_BYPASS` (it is ignored in production anyway). `GITHUB_TOKEN` matters: without it GitHub allows only 60 API calls per hour for the whole server, which a launch day burns through in minutes.

### 3b. Alternative: the backend on your own EC2 server

This is what carbons.codes runs on. It is the cheapest way if you have AWS credits.

1. **Launch** an Ubuntu 24.04 instance, type **t3.medium** (4 GB RAM; t3.small is the minimum), 20 GB disk. Security group: SSH only from your own IP, HTTP (80) and HTTPS (443) from anywhere. Attach an **Elastic IP** so the address never changes.
2. **DNS**: add an `A` record `api` → the Elastic IP (gives `api.carbons.codes`).
3. **Install** (over SSH):

   ```bash
   sudo apt update && sudo apt install -y docker.io git caddy
   sudo usermod -aG docker ubuntu
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo "/swapfile none swap sw 0 0" | sudo tee -a /etc/fstab
   git clone https://github.com/krishna-chhabra-cse/Carbon.git carbon && cd carbon
   sudo docker build -f deploy/backend.Dockerfile -t carbon-backend .
   ```

4. **Settings**: create `~/carbon.env` (`nano ~/carbon.env`) with the variables from step 3 above, one `NAME=value` per line, no quotes. Keep this file private.
5. **Run** the backend and let Caddy add HTTPS:

   ```bash
   sudo mkdir -p /opt/carbon-data
   sudo docker run -d --restart unless-stopped --name carbon --env-file ~/carbon.env \
     --log-opt max-size=10m --log-opt max-file=3 \
     -v /opt/carbon-data:/data -p 127.0.0.1:3002:3002 carbon-backend
   printf 'api.carbons.codes {\n    reverse_proxy localhost:3002\n}\n' | sudo tee /etc/caddy/Caddyfile
   sudo systemctl restart caddy
   ```

6. **Check**: `https://api.carbons.codes/health` shows `"status": "ok"`. Set the website's `VITE_API_URL` to `https://api.carbons.codes` and redeploy it.

**Updating later**: `cd ~/carbon && git pull && sudo docker build -f deploy/backend.Dockerfile -t carbon-backend . && sudo docker rm -f carbon`, then run step 5's `docker run` again, then `sudo docker image prune -f` to free the old image.

**Reading the early-access list**: `sudo docker exec carbon node scripts/early-access.js > early-access.csv`.

### 3c. Keeping the server healthy (do these before launch day)

- **Backups.** Everything the backend stores (video records, the early-access list, roasts) lives in `/opt/carbon-data` on one disk. In the AWS console go to **EC2 → Lifecycle Manager → Create lifecycle policy → EBS snapshot policy**, target the instance's volume, snapshot once a day, keep 7. Accounts themselves are in Supabase, which backs itself up.
- **Disk.** Each video is about 2 MB. Finished videos are deleted after `VIDEO_RETENTION_DAYS` (default 60) and show "This video has been removed". Check `df -h /` now and then, and grow the EBS volume (EC2 → Volumes → Modify) if it passes 70%.
- **Logs.** The `--log-opt` flags in step 5 stop container logs from growing forever.
- **Uptime alerts.** Add free monitors (for example [UptimeRobot](https://uptimerobot.com)) for `https://api.carbons.codes/health` and `https://carbons.codes`, with email alerts.
- **How many videos at once.** One video renders at a time (`RENDER_CONCURRENCY=1`), taking about 1 to 3 minutes. If many people sign up at once they queue (the page shows their position). To serve more at once, use a bigger instance and raise `RENDER_CONCURRENCY`.
- **AI keys.** Set `ANTHROPIC_API_KEY` on the backend for the video writing (Haiku for free drafts and the questions, Sonnet for drafts by people holding unused credits, at most `SONNET_DRAFTS_PER_DAY` (5) a day each; about ₹0.30 and ₹6–8 a video), then run `npm run llm-check` in `apps/Carbon Backend` once to confirm both models answer. Set a monthly spend limit in the Claude Console. `GEMINI_API_KEY` is still used by Roast and Go deeper, and as a backup for storyboards. If no AI key works, videos still render with built-in fallbacks, but the writing is plainer.

## 4. Agent service (Roast + Go deeper)

Deploy `apps/Carbon Agent Service` (Render or Railway, Python, start command `uvicorn main:app --host 0.0.0.0 --port $PORT`). Variables:

```
GEMINI_API_KEY=<key>
CARBON_API_KEY=<the same long random string as the backend>
CORS_ORIGINS=https://carbons.codes
```

Leave `CARBON_AUTH_DISABLED` unset (or `false`). The service then refuses any request without the shared key, so only your backend can use it.

## 5. Frontend (Vercel)

Project → **Settings → Environment Variables** (Production):

```
VITE_API_URL=https://<your backend domain, e.g. api.carbons.codes>
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
```

Redeploy (Vite bakes these in at build time, so a redeploy is needed after any change). `vercel.json` already routes every path to the app.

## 6. Check before you post

- [ ] carbons.codes shows "You shipped it. Now sell it." and the demo plays.
- [ ] **Create account** with a real email → the confirmation email arrives → the link signs you in and lands on /create.
- [ ] Sign out (top right, or the phone menu) → sign back in with the password.
- [ ] **Forgot password?** → the email arrives → the link opens "Choose a new password" → it works.
- [ ] **Continue with Google** signs you in and returns you to /create.
- [ ] Make a video from a repo, e.g. `github.com/fastify/fastify`; it finishes in a few minutes; the MP4 and deck download; the share link opens in a private window.
- [ ] Make a video from a website, e.g. `vite.dev`.
- [ ] A 3rd video in a day is refused with the "You've made today's 2 free videos" card and the early-access form.
- [ ] Roast a repo at /roast without signing in; the share link opens the same roast.
- [ ] "Go deeper into this repo" opens /app and the analysis shows architecture, API explorer and business logic.

## Reading the early-access list

Everyone who joins the list from the site is stored in the backend's database (`early_access` table).

**In your browser (easiest):** set `ADMIN_TOKEN` on the backend to a long random value, restart the backend, then open `https://carbons.codes/admin`, enter the token, and click **Show list**. There's a **Download CSV** button. The page is switched off when `ADMIN_TOKEN` is empty or shorter than 24 characters, and it isn't linked from anywhere on the site. Make a token with:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

On the EC2 server, add it to `~/carbon.env` (`ADMIN_TOKEN=...`) and re-run the `docker run` command from step 5 of the EC2 section. Keep the token private.

**From the command line instead:**

- On the EC2 server (Docker): `sudo docker exec carbon node scripts/early-access.js > early-access.csv`
- On Railway or another host: run `npm run early-access --prefix "apps/Carbon Backend"` in the service's shell.

People who only create an account (without joining the list) are in Supabase under **Authentication → Users**.

## Running everything locally

```bash
npm run dev                                     # frontend :5173, backend :3002, agent :8005
npm test --prefix "apps/Carbon Backend"         # backend tests
npm test --prefix "apps/Carbon Frontend"        # sign-in form helpers
python -m pytest tests                          # agent service tests
npm run studio --prefix "apps/Carbon Video"     # preview/edit the video templates
```

Local sign-in without Supabase: put `AUTH_DEV_BYPASS=true` in `apps/Carbon Backend/.env`, then click **Continue as local dev user** on /login. It only works from your own machine and never with `NODE_ENV=production`; production builds of the site don't show the button. To test real sign-in locally, put your Supabase URL + anon key in `apps/Carbon Frontend/.env.local` (`VITE_SUPABASE_*`) and `apps/Carbon Backend/.env` (`SUPABASE_*`). Making a video always requires signing in; Roast and Go deeper do not.
