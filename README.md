# Klassekartgenerator

En klassekartgenerator for bruk i nettleseren. Appen er statisk og uten
avhengigheter: åpne `index.html` i nettleseren, uten installasjon eller server.

## Rom, regler og plassering

Rom bygges på et rutenett på 10 × 10 med tavle, dør, vinduer og sitteplasser.
Plassene kan tilhøre soner og bord. Elevregler kan være krav eller ønsker, og
kan gjelde én eller flere søkbare elever. Regler kan gjelde rom, sone eller
plass, eller forholdet til en annen elev: samme eller forskjellig rom, bord eller
naboplass. Naboplasser er ruter som ligger rett ved siden av hverandre vannrett
eller loddrett (Manhattan-avstand 1).

Genereringen søker innenfor en begrenset ramme. Den kan derfor unnlate å finne en
gyldig løsning uten at det beviser at oppgaven er umulig. Plasseringer kan også
endres ved å dra og bytte elever. Hvert rom kan skrives ut, også som tomt kart.

## Lagring og personvern

Oppsett kan lagres som øyeblikksbilder, sammenlignes og åpnes igjen.
Sikkerhetskopi kan eksporteres og gjenopprettes, og lagrede data kan slettes.
Eksisterende elevdata migreres fra den eldre løsningen; gammel parhistorikk er
ikke fullstendige øyeblikksbilder.

Data lagres lokalt i nettleserens `localStorage` på enheten. Appen bruker ikke
nettverk eller en delt server, men lokal lagring har verken tilgangskontroll
eller kryptering. En sikkerhetskopi i JSON kan inneholde sensitive elevdata og må
oppbevares sikkert. Sletting av lokale data fjerner ikke kopier som er eksportert
eller lagret andre steder.
