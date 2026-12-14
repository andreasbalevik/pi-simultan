# Visjon og mål: pi-simultan

## Problemet vi løser
Når Pi jobber med en oppgave, blir du stående og vente. Nye tanker må i kø, og når Pi først får dem med seg, har arbeidet ofte kommet for langt til at det er lett å justere kursen.

## Hva vi vil oppnå (overordnet mål)
Du skal alltid være i kommando og aldri vente på at én oppgave blir ferdig før du sender inn neste.

- **Input-feltet er som regel fritt:** Bakgrunnsarbeid, oppfølging og overleveringer skal ikke låse chatten eller sette meldingene dine i kø. Du skal når som helst kunne sparre, tydeliggjøre hva du ønsker, eller sette i gang og styre nye spor.
- **Synlige, adskilte spor:** Du skal alltid se hvilke ulike spor/mål du jobber med samtidig, og status på hvert av dem.
- **Beslutninger bundet til riktig arbeider:** Alt du må ta stilling til skal være tydelig knyttet til akkurat den arbeideren og det sporet som jobber med saken — slik at du aldri svarer på feil oppgave ved et uhell.
- **Koordinator og assistent tar unna støyen:** Rutinespørsmål, sjekker og detaljer som ikke trenger din vurdering håndteres under panseret, slik at bare reelle valg og avklaringer løftes opp til deg.

## Slik skal det føles å bruke
- **Enkelt og lettvektig:** En liten plugin som gjør mye, uten tunge prosesser, støy eller unødvendige valg. Ting skal bare fungere ut av boksen, og kunne slås av og på uten omstart.
- **Kun tre tydelige roller:** `scout` (effektiv og rask), `worker` (balansert gjennomfører) og `advisor` (grundig og kritisk).
- **Dynamisk etter omfang:** Små, tydelige oppgaver skal flyte rett gjennom uten seremoni. Større eller uklare mål skal utforskes først, og løfte en tydelig beslutning til deg før noe faktisk endres.
- **Koordinator som sparringspartner og proxy:** Ikke alt skal delegeres med én gang. Koordinatoren hjelper deg å avklare hva du vil, gir balansert pushback når bevisene tyder på en enklere vei, og tilpasser arbeidsformen til oppgaven.
- **Samarbeid, ikke siloer:** De som jobber samtidig skal ha oversikt over helheten og hverandre, så parallelle oppgaver drar i samme retning.
- **Tydelige avklaringer uten avbrytelser:** Når en arbeider lurer på noe viktig eller et mål er klart for gjennomføring, får du en egen, tydelig dialog rettet mot akkurat den saken — aldri blandet i chatten, og aldri så den avbryter deg midt i en setning.
- **Ryddig avslutning:** Når et mål er i mål, får du en kort og ærlig oppsummering av hva som faktisk ble levert, hva som er verifisert, og hva som eventuelt gjenstår.

## Hvordan vi velger roller og fagstøtte

[Purpose-driven agents](README.md#purpose-driven-agents) beskriver arbeidsformen. Koordinatoren ivaretar brukerens mål, også når hver agent har løst sin egen oppgave. Ved parallelle endringer må noen kontrollere samspillet. En Worker kan integrere delene, og en Advisor kan etterprøve resultatet. Vi trenger først en ny rolle hvis gjentatte problemer krever et eget ansvar, andre fullmakter eller andre verktøy.

Vi bruker prinsippene som hjelp til å utforme korte instrukser, ikke som en leseliste for hver agent. Tre spørsmål er særlig nyttige når løsningen virker opplagt:

- Hva observerte vi, og hva antok vi om årsaken?
- Hva forteller uventet motstand om løsningen eller garantien vi må bevare?
- Hvem får mer arbeid eller risiko hvis vi forenkler her?

La en skill dekke et konkret kunnskapshull. Vi hentet råd om delt kode og regresjonstester fra `balevikit-developer` og `balevikit-junit` i `copilot-skill`, men lot språkspesifikke eksempler og regler som rollene allerede dekker, ligge. Før vi utvider fagstøtten, skal vi undersøke om agenten bruker den og om resultatet blir bedre. Se [måleplan og åpne funn](TESTING-RESULTS.md).

## Hovedprinsipp for videre arbeid
Aldri bli et byråkratisk hinder. Velg alltid den enkleste løsningen som gir overblikk, fart og kvalitet — og bevis verdien i praksis før vi legger på flere funksjoner.
