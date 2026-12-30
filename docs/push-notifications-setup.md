# MGB Connect Web Push setup

Die Oberfläche und die Datenbankauslöser sind vorbereitet. Für den tatsächlichen Versand müssen die folgenden einmaligen Einrichtungsschritte durchgeführt werden.

## 1. Datenbankmigration ausführen

Zuerst die Datei `supabase/migrations/018_web_push_notifications.sql` vollständig im Supabase SQL Editor ausführen.

Sie legt persönliche Ereignis-Einstellungen, Geräte-Abonnements und eine geschützte Versandwarteschlange an. Außerdem registriert sie Auslöser für neue/zugeteilte Dienste, freigegebene Dienste, Übernahmen, Dienständerungen und veröffentlichte Ankündigungen.

Wichtig: Ein Ereignis wird nur versendet, wenn Push für das Konto aktiviert ist und das Mitglied den jeweiligen Ereignistyp ausdrücklich eingeschaltet hat. Alle Ereignis-Schalter sind anfangs aus.

## 2. VAPID-Schlüssel erzeugen

Mit Node.js im Terminal:

    npx web-push generate-vapid-keys

Den öffentlichen und privaten Schlüssel sicher aufbewahren. Den privaten Schlüssel niemals in GitHub oder in eine `NEXT_PUBLIC_*`-Variable eintragen.

## 3. Öffentlichen Schlüssel in Vercel setzen

Im Vercel-Projekt `mgb-connect` unter Settings → Environment Variables für Preview und Production setzen:

- `NEXT_PUBLIC_VAPID_PUBLIC_KEY` = öffentlicher VAPID-Schlüssel

Danach neu deployen. Der private VAPID-Schlüssel bleibt ausschließlich in Supabase.

## 4. Supabase Edge Function bereitstellen

Falls das Repository lokal noch nicht mit dem Supabase-Projekt verknüpft ist, zunächst `supabase link` mit der Projekt-Referenz ausführen. Anschließend:

    supabase functions deploy push-dispatch --no-verify-jwt
    supabase secrets set VAPID_PUBLIC_KEY=YOUR_PUBLIC_VAPID_KEY
    supabase secrets set VAPID_PRIVATE_KEY=YOUR_PRIVATE_VAPID_KEY
    supabase secrets set VAPID_SUBJECT=mailto:YOUR_ADMIN_EMAIL
    supabase secrets set PUSH_DISPATCH_SECRET=YOUR_LONG_RANDOM_SECRET

`PUSH_DISPATCH_SECRET` muss ein eigener langer Zufallswert sein. Er wird nur für den abgesicherten internen Aufruf des Dispatchers verwendet.

Die Supabase Edge Function benötigt außerdem `SUPABASE_URL` und `SUPABASE_SERVICE_ROLE_KEY`. Supabase stellt diese Projektwerte in der Edge-Function-Umgebung normalerweise bereit. Falls sie in deinem Projekt nicht vorhanden sind, müssen sie dort als Secrets ergänzt werden. Den Service-Role-Key niemals in Vercel als öffentliche Variable oder in GitHub hinterlegen.

## 5. Regelmäßigen Versand aktivieren

In Supabase unter Database → Extensions die Erweiterungen `pg_cron` und `pg_net` aktivieren. `pg_net` sollte im Schema `extensions` installiert sein; es stellt den Aufruf über das Schema `net` bereit.

Die Projekt-URL und den Dispatch-Secret-Wert anschließend sicher in Supabase Vault ablegen. Die beiden Befehle einmalig im SQL Editor ausführen:

    select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'mgb_push_project_url');
    select vault.create_secret('YOUR_LONG_RANDOM_SECRET', 'mgb_push_dispatch_secret');

Danach den Cron-Job einmalig anlegen:

    select cron.schedule(
      'mgb-connect-push-dispatch',
      '* * * * *',
      $$
        select net.http_post(
          url := (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'mgb_push_project_url'
          ) || '/functions/v1/push-dispatch',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-push-dispatch-secret', (
              select decrypted_secret
              from vault.decrypted_secrets
              where name = 'mgb_push_dispatch_secret'
            )
          ),
          body := '{}'::jsonb
        );
      $$
    );

Der Job verarbeitet die Warteschlange minütlich und erstellt fällige Erinnerungen. Der geheime Schlüssel steht damit nicht im SQL-Jobtext oder in einem öffentlichen Repository.

## 6. Testen

1. Vercel-Preview öffnen und in Einstellungen → Push-Benachrichtigungen auf „Benachrichtigungen aktivieren“ klicken.
2. Die Browser-Abfrage erlauben.
3. Mindestens einen Ereignistyp unter „Meine Ereignisse“ einschalten und speichern.
4. Über einen Testdienst prüfen, ob eine Freigabe in der Tauschbörse als Push ankommt.

Der echte Browser-Push benötigt HTTPS, einen unterstützten Browser und eine erteilte Browser-Berechtigung. Auf iPhones muss die Website als Web-App zum Home-Bildschirm hinzugefügt werden; die iOS-Version muss Web Push unterstützen.

Demo-Dienste werden absichtlich nicht in die echte Push-Warteschlange aufgenommen.
