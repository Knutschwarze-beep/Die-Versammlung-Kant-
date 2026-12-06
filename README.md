# Die Versammlung – Web-App (ohne Konten)

Jede Person spielt auf dem eigenen Handy, die Spielleitung steuert alles vom Laptop oder Handy.
Kein Konto, keine Installation für die Spielenden, kein Internet nötig.

## Starten (Spielleitung, einmalig vorbereiten)
1. Node.js (Version 18 oder neuer) installieren: https://nodejs.org
2. Ordner entpacken, dann `start.bat` (Windows) oder `./start.sh` (Mac/Linux) doppelklicken bzw. ausführen. Alternativ: `node server.js`
3. Im Terminal erscheint z. B. `Im selben WLAN: http://192.168.1.23:3000/`
4. Auf dem Laptop `http://localhost:3000/` öffnen und „Neues Spiel anlegen“ wählen.

## Netzwerk im Museum
Laptop und Handys müssen im selben Netz sein. Kein Museums-WLAN nötig: Handy-Hotspot einschalten
und den Laptop damit verbinden. Die Spielenden verbinden sich mit demselben Hotspot oder dem Museums-WLAN, falls dort
Geräte untereinander erreichbar sind (manche Gäste-WLANs sperren das). Alternative: den Ordner kostenlos bei einem
Node-Hoster laufen lassen (Befehl `node server.js`, Port aus Variable `PORT`).

## Ablauf
1. Spielleitung legt ein Spiel an, Raumcode und QR-Code erscheinen. Die Gruppe scannt den QR-Code und gibt einen Namen ein.
2. Version (60–220 min) wählen, Notstand an oder aus, „Rollen verteilen und starten“. Rollen, Schulen und Tische werden nach der Gruppentabelle automatisch zugeteilt (ab 6 Personen).
3. Pro Schritt: Spielleitung drückt „Nächster Schritt“. Handys zeigen automatisch Tisch, Station, Leitfrage, Antrag, Argumente.
4. Tischrunden: Stempel per Tipp. Mit 3 Stempeln erscheint die Kant-Argumentkarte.
5. Marken (Delegierte, je 2) und geheime Abstimmung am Handy. Die Spielleitung sieht nur, wer schon abgestimmt hat.
6. Ergebnis: Mehrheiten, Schulsieg und Überzeugungssieg. Bei Stimmengleichheit entscheidet die Spielleitung per Knopf.
7. „Beamer-Ansicht“ (Link in der Spielleitung) zeigt Raumcode, Timer, Tische und Ergebnis für die Leinwand.

## Hinweise
- Wer das Handy neu lädt, steigt automatisch wieder ein (Sitzung im Browser gespeichert). Spielstände überleben einen Neustart des Servers (`rooms.json`).
- Philosophen stimmen mit, vergeben aber keine Marken (nur Delegierte, je 2).
- Rednerpreis (Z7), Gerichtsverfahren (Z5) und die Plenarsaal-Platzzuteilung sind noch nicht in der App; weiter per Zettel bzw. mündlich.
- Neue Debattenthemen: in `content.json` unter `topics` einen weiteren Eintrag mit zwei Beschlüssen und den Positionen der vier Schulen ergänzen (Schema wie der vorhandene Eintrag; `votes` = Ja/Nein der Schule). Die App listet Themen automatisch.
- Die Abstimmung ist anonym: Der Server speichert nur Summen, getrennt davon, wer schon abgestimmt hat.

## Als Website online stellen (Render, kostenlos)
1. Auf github.com ein neues, leeres Repository anlegen (z. B. `versammlung`) und den Inhalt dieses Ordners hochladen („uploading an existing file“).
2. Auf render.com mit GitHub anmelden, „New“ → „Web Service“, das Repository wählen.
3. Runtime: Node, Build Command leer lassen oder `echo ok`, Start Command: `node server.js`, Plan: Free. „Create Web Service“.
4. Nach ca. 2 Minuten gibt es eine Adresse wie `https://versammlung.onrender.com`. Dort „Neues Spiel anlegen“.
Hinweis: Der kostenlose Tarif schläft nach 15 Minuten ohne Aufrufe ein. Vor dem Termin die Adresse einmal öffnen (dauert ca. 1 Minute), dann läuft alles. Spielstände gehen bei einem Neustart des Dienstes verloren.
