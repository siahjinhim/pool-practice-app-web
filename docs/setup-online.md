# Online Hosting & Password Login Setup Guide (Free Tier — Step by Step)

You do **not** need this guide just to use the app on one device — without these settings, the app works completely offline in **local mode** with no login.

Follow these steps to:
1. Put your Pool Practice App online at a permanent `https://...` web address you can open anytime on your phone or computer (**$0/month**).
2. Turn on **Email & Password login** so you (and any invited club members) can sign in on any device and sync your **drill layouts**, **practice history**, and **previously traced tables**.
3. Keep server storage tiny: **no table photos are uploaded to the server** — only the traced ball coordinates and drill drawings (a few hundred bytes each) are saved.

---

## Current Free-Tier Limits (checked before setup)

As of 2026, the **Supabase Free Plan** includes:

- **Database:** 500 MB — because only ball coordinates and drill JSON are saved (~0.5 KB per traced table or drill, zero photos), 500 MB can easily hold **over 500,000 drills and traced tables**!
- **Users:** up to 50,000 monthly active users (plenty for yourself and 30–50+ club members)
- **Data transfer (egress):** 5 GB standard + 5 GB cached per month
- **Active free projects:** up to 2 per account

And **Vercel** or **Cloudflare Pages** (Hobby / Free plan) host the website itself at **$0/month** with automatic HTTPS and automatic updates whenever you push changes to GitHub.

> **Important: Supabase free projects pause after 7 days of zero activity.**
> No data is ever lost when paused. If nobody opens the app for a week and login stops responding:
> 1. Sign in to [https://supabase.com/dashboard](https://supabase.com/dashboard).
> 2. Open your **Pool Practice App** project.
> 3. Click **Restore project** (takes ~1–2 minutes to wake up).

> **Security rule:** Never put your Supabase `service_role` secret key in the website code, `.env` file, or hosting settings. Only use the public **Project URL** and **`anon` (publishable) key**.

---

## Step 1: Create your free Supabase project (Database + Password Login)

1. Go to [https://supabase.com](https://supabase.com) and click **Start your project** (you can sign in with your GitHub account).
2. Click **New project**.
3. Fill in:
   - **Name:** `pool-practice-app`
   - **Database Password:** pick a strong password and save it somewhere safe
   - **Region:** pick the region closest to you
   - **Pricing Plan:** **Free**
4. Click **Create new project** and wait ~2 minutes until it is ready.

---

## Step 2: Run the database setup SQL (2 files)

These two SQL files create your tables (`club_invites`, `club_members`, `drills`, `drill_attempts`, `saved_layouts`) and turn on strict Row-Level Security so each person can only see their own private drills, attempt logs, and traced tables.

1. In your Supabase dashboard, click **SQL Editor** in the left menu, then click **New query**.
2. Open [`supabase/migrations/0001_club_schema_and_rls.sql`](../supabase/migrations/0001_club_schema_and_rls.sql), copy the **entire** file, paste it into the SQL Editor, and click **Run**.
3. Open another **New query**, open [`supabase/migrations/0003_saved_layouts_and_traced_tables.sql`](../supabase/migrations/0003_saved_layouts_and_traced_tables.sql), copy the **entire** file, paste it in, and click **Run**.
4. Confirm both show **Success**.

*(You do **not** need `0002_storage_rules.sql` because the app saves only traced coordinates and drill drawings — no images are stored on Supabase Storage.)*

---

## Step 3: Check Email & Password login settings

Email & Password login is enabled by default in Supabase! Make one quick setting so users can sign up with a password immediately without waiting for a confirmation email:

1. In Supabase, go to **Authentication → Providers → Email**.
2. Make sure **Enable Email provider** is **ON**.
3. *(Recommended for a small club)* Turn **Confirm email** **OFF** and click **Save** so invited members can pick a password and log in immediately. *(Leave it ON if you prefer users to verify their email inbox first — note Supabase's built-in email sender is limited to a few emails per hour on the free plan.)*

*(Google sign-in is optional — you can skip Google Cloud Console completely and just use Email + Password.)*

---

## Step 4: Make yourself the first Admin (Invite-Only Protection)

Because the app is **invite-only** (random people on the internet cannot sign up and fill your database), add your own email address as the first Admin:

1. In Supabase → **SQL Editor → New query**, paste and run this SQL — replacing `you@example.com` with your real email address in **lowercase**:

```sql
insert into public.club_invites (email, role)
values ('you@example.com', 'admin')
on conflict (email) do update set role = 'admin';
```

2. Later, once you log in on your website, you can invite friends/club members right inside the app's **Club** tab — no more SQL needed!

---

## Step 5: Copy your 2 public Supabase keys

1. In Supabase, open **Project Settings** (gear icon at the bottom-left) → **API** (or **Data API** / **API Keys**).
2. Keep these two values handy for Step 6:
   - **Project URL** — looks like `https://abcdefghijklmno.supabase.co`
   - **Publishable / `anon` public key** — the long key labelled `anon` / `publishable` (**NEVER** copy `service_role` / `secret`).

---

## Step 6: Host the website for free (Vercel — easiest, ~2 minutes)

*(You can also use **Cloudflare Pages** with the exact same build command `npm run build`, output folder `dist`, and environment variables.)*

1. Go to [https://vercel.com](https://vercel.com) and sign in with your **GitHub** account (Free Hobby plan — no credit card required).
2. Click **Add New… → Project**.
3. Find your GitHub repository **`pool-practice-app-web`** and click **Import**.
4. Confirm the build settings (Vercel usually auto-detects Vite):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
5. Expand **Environment Variables** and add these two variables:
   - Name: `VITE_SUPABASE_URL` → Value: your Supabase **Project URL**
   - Name: `VITE_SUPABASE_ANON_KEY` → Value: your Supabase **`anon` / publishable key**
6. Click **Deploy** and wait ~1 minute.
7. Vercel will give you your permanent website link, e.g. `https://pool-practice-app-web.vercel.app`.

### Connect your live URL back to Supabase

1. Go back to Supabase → **Authentication → URL Configuration**.
2. Set **Site URL** to your new live Vercel URL (e.g. `https://pool-practice-app-web.vercel.app`).
3. Under **Redirect URLs**, add both:
   - `https://pool-practice-app-web.vercel.app`
   - `http://localhost:5173`
4. Click **Save**.

---

## Step 7: Create your password account & install on your phone

1. Open your live website URL on your phone or computer.
2. Tap the **Club** tab → switch to **Create account**.
3. Enter the **exact email** you added in Step 4, choose a password (8+ characters), and click **Create account**.
4. You are now signed in as **Admin**!
   - Any table you trace in **Trace Photo** (`Place balls` or `Place & Suggest Shot`) is automatically saved (coordinates only!) to your account under **Shot Helper → Saved / Traced** so you can re-practice it on any device.
   - Any drill you save or attempt you log syncs automatically across your phone and laptop.
   - If you already saved local drills or traced tables before signing in, click **Move my local drills & traced tables into my account** in the **Club** tab.
5. **To invite a friend or club member:** in the **Club** tab under **Admin: Manage Club Members**, enter their email and click **Invite member**. Send them your website link — they open the **Club** tab, tap **Create account**, enter that email + their own password, and they're in!
6. **Install on your phone home screen:**
   - **iPhone (Safari):** Tap the **Share** button → **Add to Home Screen**.
   - **Android (Chrome):** Tap the **⋮ menu** → **Add to Home screen** / **Install app**.

---

## Optional: Hosting on Cloudflare Pages instead of Vercel

1. Sign in to [https://dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select `pool-practice-app-web`.
3. Set **Framework preset:** `Vite`, **Build command:** `npm run build`, **Build output directory:** `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Environment variables**.
5. Click **Save and Deploy**, then add your `https://...pages.dev` URL in Supabase → **Authentication → URL Configuration**.
