# MGB Connect Web Push setup

Für echte Push-Nachrichten müssen einmalig die folgenden Schritte durchgeführt werden.

## 1. VAPID-Schlüssel erzeugen

Mit Node.js:

    npx web-push generate-vapid-keys

Den öffentlichen und privaten Schlüssel sicher aufbewahren. Den privaten Schlüssel niemals in GitHub oder in eine NEXT_PUBLIC_-Variable eintragen.

## 2. Vercel-Umgebungsvariable

Im Vercel-Projekt mgb-connect unter Settings → Environment Variables für Preview und Production setzen:

- NEXT_PUBLIC_VAPID_PUBLIC_KEY = öffentlicher VAPID-Schlüssel

Danach neu deployen.

## 3. Supabase Edge Function bereitstellen

Im Repository mit der Supabase CLI:

    supabase functions deploy push-dispatch --no-verify-jwt
    supabase secrets set SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
    supabase secrets set SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
    supabase secrets set VAPID_PUBLIC_KEY=YOUR_PUBLIC_VAPID_KEY
    supabase secrets set VAPID_PRIVATE_KEY=YOUR_PRIVATE_VAPID_KEY
    supabase secrets set VAPID_SUBJECT=mailto:YOUR_ADMIN_EMAIL
    supabase secrets set PUSH_DISPATCH_SECRET=YOUR_LONG_RANDOM_SECRET

PUSH_DISPATCH_SECRET muss ein eigener langer Zufallswert sein. Er wird nur für den internen Aufruf des Dispatchers verwendet.

## 4. Regelmäßigen Versand aktivieren

In Supabase zunächst die Erweiterungen pg_cron und pg_net aktivieren. Dann im SQL Editor den folgenden Job einmalig anlegen. Er fragt minütlich die Warteschlange ab und erstellt gleichzeitig fällige Erinnerungen:

    select cron.schedule(
      'mgb-connect-push-dispatch',
      '* * * * *',
      $$
        select net.http_post(
          url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/push-dispatch',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-push-dispatch-secret', 'YOUR_LONG_RANDOM_SECRET'
          ),
          body := '{}'::jsonb
        );
      $$
    );

Beide Platzhalter durch die Werte deines Supabase-Projekts ersetzen. Der Dispatch-Secret-Wert muss identisch mit dem in Schritt 3 sein und gehört nicht in eine öffentliche Datei oder ins GitHub-Repository.

## 5. Migration

Die Migration 018_web_push_notifications.sql muss vor dem ersten Test in Supabase ausgeführt werden. Sie legt persönliche Einstellungen, Geräte-Abonnements, die Versandwarteschlange und die Datenbankauslöser an.

Demo-Dienste werden absichtlich nicht in die echte Push-Warteschlange aufgenommen.
