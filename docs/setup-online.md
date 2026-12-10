# Online Club Setup Guide (Free Tier — Step by Step)

You do **not** need this guide just to use the app on your own computer or phone — without these settings, the app works completely offline in **local mode** with no login.

Follow these steps when you are ready to share drills with 30–50 members of your pool club using **free Supabase** (accounts, database, image storage) and **free static hosting**.

---

## Current Free-Tier Limits (checked before setup)

As of 2026, the **Supabase Free Plan** includes:

- **Database:** 500 MB (easily enough for tens of thousands of drills and attempt logs)
- **File storage:** 1 GB (compressed drill reference photos are ~80–150 KB each, so 1 GB holds ~6,000+ photos)
- **Users:** up to 50,000 monthly active users (plenty for a 30–50 member club)
- **Data transfer (egress):** 5 GB standard + 5 GB cached per month
- **Active free projects:** up to 2 per account

> **Important: Free projects pause after 7 days of no activity.**
> No data is ever lost when paused. If nobody opens the app for a week and login stops responding:
> 1. Sign in to [https://supabase.com/dashboard](https://supabase.com/dashboard).
> 2. Open your **Pool Practice App** project.
> 3. Click **Restore project** (takes about 1–2 minutes to wake up).

> **Security rule:** Never put your Supabase `service_role` secret key in the website code, `.env` file, or browser. Only use the public **Project URL** and **`anon` (publishable) key**.

---

## Step 1: Create your free Supabase project

1. Go to [https://supabase.com](https://supabase.com) and create a free account (you can sign in with GitHub).
2. Click **New project**.
3. Give it a name such as `pool-practice-club`, pick a strong database password (save it somewhere safe), choose the region closest to your pool club, and select the **Free** plan.
4. Wait ~2 minutes for Supabase to finish setting up the database.

---

## Step 2: Run the database & storage security rules

These two migration files create the tables and enforce all club permissions inside PostgreSQL and Storage (so uninvited users cannot read anything, private drills stay private, and attempt logs stay private).

1. In your Supabase dashboard, click **SQL Editor** in the left menu, then click **New query**.
2. Open [`supabase/migrations/0001_club_schema_and_rls.sql`](../supabase/migrations/0001_club_schema_and_rls.sql) from this repository, copy its entire contents, paste into the SQL Editor, and click **Run**.
3. Open a second **New query**, copy the entire contents of [`supabase/migrations/0002_storage_rules.sql`](../supabase/migrations/0002_storage_rules.sql), paste it in, and click **Run**.
4. Confirm both queries show **Success**.

---

## Step 3: Turn on Google sign-in

1. Go to [https://console.cloud.google.com](https://console.cloud.google.com) and create a free project (e.g. `Pool Practice Club`).
2. In the left menu, open **APIs & Services → OAuth consent screen**:
   - Choose **External** and click **Create**.
   - Fill in App name (`Pool Practice App`), your support email, and developer contact email, then save.
3. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Under **Authorized redirect URIs**, add the callback URL shown in Supabase (**Authentication → Providers → Google**), which looks like:
     `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`
   - Click **Create** and copy the **Client ID** and **Client Secret**.
4. Return to Supabase → **Authentication → Providers → Google**:
   - Turn **Enable Sign in with Google** ON.
   - Paste your Google **Client ID** and **Client Secret** and click **Save**.
5. In Supabase → **Authentication → URL Configuration**:
   - Set **Site URL** to your live website address (e.g. `https://your-site.pages.dev`).
   - Add `http://localhost:5173` and your live website URL under **Redirect URLs**.

---

## Step 4: Make yourself the first Club Admin

Because the club is **invite-only**, add your own Google email address as the first admin before signing in:

1. In Supabase → **SQL Editor → New query**, run this SQL (replacing `your-google-email@gmail.com` with your real Google email in lowercase):

```sql
insert into public.club_invites (email, role)
values ('your-google-email@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';
```

2. The first time you sign in with Google inside the app, the database automatically promotes you to **Club Admin**.

---

## Step 5: Put the app online for free (Cloudflare Pages or Netlify)

Both **Cloudflare Pages** and **Netlify** have generous free static hosting plans with automatic HTTPS and custom domains. Example using **Cloudflare Pages**:

1. Sign in to [https://dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select your GitHub repository (`pool-practice-app-web`).
3. Build settings:
   - **Framework preset:** Vite
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Add two **Environment variables** (copy both from Supabase → **Project Settings → API**):
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase public `anon` key (NEVER `service_role`!)
5. Click **Save and Deploy**. Cloudflare will build the site and give you a live `https://...pages.dev` link.
6. Copy that live URL back into Supabase → **Authentication → URL Configuration** (Step 3.5).

---

## Step 6: Invite your first club member

1. Open your live app, go to the **Club** tab, and click **Sign in with Google** using your admin account.
2. In the **Admin: Manage Club Members** section, type a club member's Google email address and click **Invite member**.
3. Send them your app link! When they click **Sign in with Google**, they will immediately have access as a club member.
4. Anyone who tries to sign in with a Google account that you have **not** invited will be denied access automatically.

### Moving your local drills into your club account

After signing in on the device where you already saved local drills, open the **Club** tab and click **Move my local drills into my account**. All of your local drills will be copied into your account as **private** drills first, and you can switch any drill to **Public (club members only)** whenever you want to share it.
