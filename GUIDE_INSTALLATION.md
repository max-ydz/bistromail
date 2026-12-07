# Guide d'installation et de déploiement — BistroMail

Ce guide explique pas à pas comment configurer **BistroMail** (Supabase, Google Cloud OAuth, Google Gemini API) pour l'utiliser en local puis le déployer en ligne sur **Vercel**.

---

## 1. Créer le projet Supabase (base de données, vecteurs et stockage PDF)

1. Rendez-vous sur [supabase.com](https://supabase.com) et créez un nouveau projet (région conseillée : **West EU / Paris ou Frankfurt**).
2. Ouvrez **SQL Editor** dans le menu de gauche, cliquez sur **New query**, copiez-collez l'intégralité du fichier `supabase/migrations/001_init.sql`, puis cliquez sur **Run**.
3. Vérifiez que tout s'est bien créé :
   - Dans **Table Editor**, vous devez voir les tables `user_connections`, `emails`, `attachments`, `invoices`, `invoice_line_items`, `document_chunks`, `conversations`, `messages`.
   - Dans **Storage**, vous devez voir le bucket privé **`attachments`**.
4. Récupérez vos clés dans **Project Settings -> API** :
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon` / `publishable` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` / `secret` key → `SUPABASE_SERVICE_ROLE_KEY`

---

## 2. Configurer Google Cloud Console (accès Gmail en lecture seule)

1. Allez sur [console.cloud.google.com](https://console.cloud.google.com) et créez un projet (ex : `BistroMail`).
2. Dans **APIs & Services -> Library**, recherchez **Gmail API** et cliquez sur **Enable**.
3. Configurez l'écran de consentement dans **Google Auth Platform / OAuth consent screen** :
   - Type d'utilisateur : **External** (obligatoire pour un compte `@gmail.com` personnel).
   - Nom de l'application : `BistroMail`.
   - Scopes (portées) : ajoutez `https://www.googleapis.com/auth/gmail.readonly` (lecture seule uniquement).
   - **Audience / Test users** : laissez l'application en mode **Testing** (aucune validation payante par Google n'est nécessaire) et ajoutez l'adresse `@gmail.com` de votre mère (et la vôtre si vous administrez) dans **Test users**.
4. Dans **Clients / Credentials -> Create Credentials -> OAuth client ID** :
   - Type d'application : **Web application**.
   - **Authorized redirect URIs** : ajoutez l'URL de callback de Supabase trouvée dans **Supabase -> Authentication -> Providers -> Google** (de la forme `https://<votre-projet>.supabase.co/auth/v1/callback`).
   - Récupérez `Client ID` → `GOOGLE_CLIENT_ID` et `Client Secret` → `GOOGLE_CLIENT_SECRET`.
5. Activez Google dans **Supabase -> Authentication -> Providers -> Google** :
   - Collez `Client ID` et `Client Secret`.
   - Dans **Supabase -> Authentication -> URL Configuration** :
     - **Site URL** : `http://localhost:3000` (puis votre URL Vercel en production).
     - **Redirect URLs** : ajoutez `http://localhost:3000/auth/callback` et `https://<votre-app>.vercel.app/auth/callback`.

> **Note importante sur le mode Testing Google :**
> Pour un compte `@gmail.com` personnel en mode Testing, Google expire le jeton d'accès automatique tous les **7 jours**. Lorsque cela arrive, BistroMail affiche simplement un bandeau rouge en haut de la page avec un bouton **"Reconnecter Google"** en 1 clic — aucune donnée ou facture déjà indexée n'est perdue.

---

## 3. Créer la clé Google Gemini API

1. Rendez-vous sur [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Créez une clé API → `GEMINI_API_KEY`.
3. Activez la facturation (Pay-as-you-go) sur le projet si le volume de PDF/images dépasse le quota gratuit (coût estimé pour un restaurant : quelques euros par mois).

---

## 4. Lancer l'application en local

```bash
cp .env.example .env.local
```

Remplissez `.env.local` avec vos clés, notamment :
- `ALLOWED_EMAILS=adresse.maman@gmail.com,votre.adresse@gmail.com`
- `SYNC_LOOKBACK_DAYS=90` (les 3 derniers mois)
- `CRON_SECRET` (une chaîne aléatoire longue, par ex. générée avec `openssl rand -hex 24`)

Puis démarrez le serveur :

```bash
npm install
npm run dev
```

Ouvrez [http://localhost:3000](http://localhost:3000), connectez-vous avec le compte Gmail autorisé, puis cliquez sur **Synchroniser** dans la barre du haut pour lancer la première indexation des mails et PDF des 3 derniers mois.

---

## 5. Déployer en ligne sur Vercel (téléphone, tablette, ordinateur)

1. Poussez ce dossier sur un dépôt GitHub privé.
2. Importez le dépôt sur [vercel.com](https://vercel.com).
3. Ajoutez toutes les variables de `.env.local` dans **Vercel -> Settings -> Environment Variables**, en remplaçant `NEXT_PUBLIC_APP_URL` par l'URL Vercel (`https://votre-app.vercel.app`).
4. Déployez : le fichier `vercel.json` configure automatiquement une synchronisation horaire via `/api/cron/sync` (sécurisée par `CRON_SECRET`).
5. N'oubliez pas d'ajouter `https://votre-app.vercel.app/auth/callback` dans **Supabase -> Authentication -> URL Configuration -> Redirect URLs**.
