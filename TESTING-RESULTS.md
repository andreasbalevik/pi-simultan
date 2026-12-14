# Testing results og åpne funn

Samlet oversikt over funn fra live-økter, simultan-logger og friksjonsnotater. Oppdateres løpende — punkter som fikses eller ikke lenger er relevante flyttes eller fjernes i samme endring.

---

## Åpne funn (prioritert)

### 1. Navigering og filtrering mellom parallelle spor *(opprinnelig planlagt for 0.9.0, fortsatt åpent)*
- **Observasjon:** Når flere mål kjører samtidig, blandes leveranser og svar i én lineær chat-strøm (`2026-12-14_090442`, notater 08:28 og 08:35).
- **Foreslått tiltak:** Mulighet til å veksle mellom spor (`Alle | Spor 1 | Spor 2`, f.eks. med Tab eller egen mål-visning) for å se historikk, resultat og ventende handlinger per spor.

### 3. Spørsmål stilt direkte i chat i stedet for dialog
- **Observasjon:** Koordinatoren har ved enkelte tilfeller stilt beslutningsspørsmål i ren chat-tekst i stedet for via dialog (`2026-12-14_090442`, notat 08:30; `2026-12-13_212516`, notat 20:36). Merk: tilsvarende symptom i `2026-12-14_113811` (notater L65, L179, L196) skyldtes en bugg i 0.7.0 der bakgrunnskoordinatoren manglet simultan-verktøy — fikset i 0.7.1.
- **Foreslått tiltak:** Verifiser på nytt etter 0.7.1 før eventuelle instruksjonsendringer.

### 4. Fremdriftsindikasjon på langvarige arbeidere
- **Observasjon:** Når en arbeider bruker lang tid, er det uklart om den nærmer seg ferdig eller står og spinner (`2026-12-14_090442`, notat 08:23).
- **Foreslått tiltak:** Vurdere enkel fremdrifts- eller faseindikator i baren uten å gjeninnføre flimrende aktivitetstekst.

### 5. Stoppede arbeidere i live-baren
- **Observasjon:** Ønske om at manuelt stoppede arbeidere fjernes fra baren umiddelbart i stedet for å bli stående som `■ stopped` (`2026-12-13_230323`, notat 22:39).
- **Foreslått tiltak:** Filtrere ut `status === "stopped"` i `TeamBoard.visibleBarWorkers()`.

### 6. Trege enkeltkall i hovedchatten og bakgrunnskoordinator
- **Observasjon:** Enkelte modellkall i hovedchatten har brukt 52–374 s (`2026-12-14_085914`, `090442`, `105102`), og bakgrunnskoordinatoren brukte 7–99 s per hendelse i `2026-12-14_113811` (99 s-tilfellet gjorde 6 runder med `read`/`grep` for å etterprøve scoutens påstander).
- **Status etter 0.7.0:** Blokkerer ikke lenger brukerinput — alle 9 meldinger i `2026-12-14_113811` fikk første respons innen 1,6–16 s. Overvåk videre etter 0.7.1.

### 7. Arbeider blokkert av innholdsfilter (falsk positiv)
- **Observasjon:** Scout for Goal 4 feilet med 400 `content_filter`/«Jailbreak» (`2026-12-14_113811`, 11:06–11:08) fordi oppgaveteksten listet opp nøkkelord som `password` og `api_key`.
- **Foreslått tiltak:** Formuler sikkerhetssjekker nøytralt («flagg debug- eller WIP-kode»), og vurder tydeligere feilmelding ved `content_filter`.

### 8. Modellen prøver `bash` rett etter `/simultan on` midt i samtale
- **Observasjon:** Når brukeren slo på `/simultan` midt i en samtale etter tidligere `bash`-kall (`2026-12-14_113811`, notat L47), prøvde modellen `bash` én gang til og fikk «Tool bash not found» før den delegerte til scout.
- **Status:** Tilsiktet at `bash`/`edit`/`write` fjernes i simultan-modus (`buildCoordinatorTools`), men gammel samtalehistorikk lurer modellen på første runde etter modusbytte. Lav prioritet.

---

## Uavklarte idéer — ikke nok bevis til å vurdere

Idéer som har kommet opp i økter og diskusjoner, men som ikke er implementert. **Status for alle under:** for lite bevis i praksis til å vurdere om de gir netto gevinst eller bare mer kompleksitet. Vurderes på nytt etter live-testing av 0.7.0.

- **Kompakt team-tilstand i hendelsesmeldinger:** Foreslått for å redusere `team_status`-runder etter at `## Live Team State` ble fjernet fra systemprompten i v0.5.0. Uavklart om det fortsatt er merkbart etter 0.7.0.
- **Stramme inn hovedchattens lokale `read`-bruk når arbeidere kjører:** Vurdert etter 16–57 `read`-kall i hovedchatten (`2026-12-13_230323`, `2026-12-14_105102`). Risiko for å gjøre raske 1–2-fils oppslag tregere igjen.
- **Arbeider-konsultasjon med egen oracle utenom assistent/bruker:** Notert i `2026-12-13_221004` (21:41). Mulig overlapp med stille direct-steer check-ins (v0.5.0).
- **Bakoverplanlegging og graf-tre for `goals` (erstatte `/team`):** Diskutert i økt `2026-12-13T19:43:22`. Kan henge sammen med 0.9.0 spor-navigering, men foreløpig uavklart om graf-tre gir verdi over enkel liste.
- **`/simultan-agent`-skill (egen autonom Pi-instans med simultan):** Diskutert i økt `2026-12-13T19:18:22`. Krever først erfaring med hvor selvgående bakgrunnskoordinatoren i 0.7.0 blir.

---

## Purpose-driven agents – målrettede kontroller (14.12)

- **0.8.0, instrukser:** Pi 1.10.0 lastet utvidelsen med alle sju koordinatorverktøy. De tre rolleinstruksene i `src/config.ts` utgjør 4 001 tegn mot 6 179 i 0.7.1, før Pi legger til kontekst. I en isolert Advisor-oppgave med samme modell (`github-copilot/gpt-6.3-astra`, low, uten verktøy) oppdaget begge versjonene at `save("")` lagret data før HTTP 400 selv om testen var grønn. Dette viser én bevart vurdering, ikke bedre treffsikkerhet eller lavere kjøretid.

## Implementert i 0.7.1 — verifisert i kontrollert benchmark (14.12)

### Bakgrunnskoordinatoren manglet alle 7 simultan-verktøy i 0.7.0
- **Observasjon:** I `2026-12-14_113811` kunne ikke bakgrunnskoordinatoren åpne dialoger etter `explore` (notater L65, L179, L196) eller starte arbeidere etter at brukeren valgte alternativ A i beslutningsdialogen (notat L204, «Hvorfor skjedde det ingenting?»).
- **Rotårsak:** `createBackgroundCoordinatorSession()` sendte `tools: ["read", "grep", "find", "ls"]` uten å liste opp `customTools`-navnene. Pi 1.10.0 filtrerer `customTools` mot `options.tools`, så samtlige 7 simultan-verktøy ble strippet bort.
- **Løsning i 0.7.1:** Lister alle `customTools`-navn i `options.tools` (`src/worker-runner.ts`), legger ved `why` + valgt opsjonsbeskrivelse i `decision`-meldinger (`index.ts`), og undertrykker overflødige summary-kort når en beslutning starter/styrer arbeidere (`src/background-coordinator.ts`).

### Tre benchmark-funn fikset og verifisert i 0.7.1 (vs. v0.6.0 og v0.4.1 på `gpt-6-luna` max)
- **Go-splitting og prematur advisor:** Når Go ble godkjent mens en `explore`-scout fortsatt kjørte, splittet `ensureGoal` de parallelle arbeiderne i separate mål og `startGoalCheck` startet `advisor` på uferdig repo. Fikset i `index.ts` (`handleGoDecision`) og `src/team-board.ts` (`startGoalCheck`).
- **Falsk fil-attribusjon ved parallell kjøring:** `diffGitDirtyFiles` tilskrev søsken-arbeideres nye filer til alle parallelle arbeidere (arvet fra `v0.4.0`). Fikset med `usedBash`-sjekk og `filterSiblingGitEdits` (`src/worker-runner.ts`, `src/team-board.ts`) — verifisert 0 feilattribuerte filer over 6 parallelle arbeidere.
- **Bakgrunnskoordinator-kontekst og kortlengde:** Lagt til rullerende direktørkontekst (`getDirectorContext`), hevet bakgrunnskoordinator til `thinkingLevel: "medium"`, strammet oppsummeringslengde og avgrenset `advisor` mot scope-creep (`src/background-coordinator.ts`, `src/config.ts`, `index.ts`).
- **Målt effekt etter fiks (Test 1 Nyhetsbyrå MVP, `gpt-6-luna` max):** `0.7.1` gikk fra 272 s / 5/6 / 3 654 tegn i 6 kort til **147,8 s / 27/27 (100 %) / 1,20M tokens / 631 tegn i 2 kort / 0 s kø på T3** (mot `v0.6.0`: 578,2 s / 27/27 / 3,23M tokens / 27,3 s kø på T3). Test 2: **38,7 s / 78,5k tokens / 1 kort på 499 tegn** (mot `v0.4.1`: 48,5 s / 118,0k; `v0.6.0`: 104,2 s / 195,5k).
- **Ytterligere 4 funn fikset før 0.7.1-slipp:** (1) `getDirectorContext` begrenses til skrivebeskyttede stopp-/steer-fakta slik at bakgrunnskoordinatoren aldri agerer på hovedchattens brukermeldinger; (2) `dispatch_worker` bruker nå `yieldToWorkers: true` som standard (opt-out); (3) `enqueueDecisionDialog` utleder `goalId` ved ett åpent mål, dedupliserer per `goalId` og viser spor i dialoghodet (`src/dialog.ts`); (4) `recordFileTouch` varsler kun ved reell skrivekonflikt, ikke ved ren lesing av søskenfiler.

---

## Verifisert i live-økt 14.12 (`2026-12-14_113811`, 0.7.0) — holdes som er

### Input-feltet holdes ledig (hovedmålet i 0.7.0)
- **Bevis:** 9 brukermeldinger ble alle besvart innen 1,6–16 s. Ingen kø, ingen venting på bakgrunnsarbeid.
- **Bakgrunnsarbeid utenfor hovedchatten:** 5 `handoff` + 1 `decision` gikk gjennom bakgrunnskoordinatoren (`bg_coordinator_event_start/done`). Null bakgrunnshendelser trigget en tur i hovedsesjonen.
- **Volum:** 72 `coordinator_message` mot 9 brukermeldinger i denne økten, mot 190 mot 16 i `2026-12-14_105102` før 0.7.0.
- **Dialoger:** Beslutningsdialogen ble vist og besvart normalt (10:55:48 → 10:56:07).

---

## Verifisert fungerer (eldre)

- **Bakgrunnshendelser løser ikke lenger kø (0.7.0):** Før 0.7.0 havnet brukermeldinger i kø (opptil 89 s i `2026-12-14_090442`) fordi `handoff`, `question`, `decision`, `go-adjust` og `checkin` kjørte LLM-turer i hovedsesjonen (`triggerTurn: true`). Nå går de til `BackgroundCoordinator` (`src/background-coordinator.ts`) med `summary`-kort og `{ triggerTurn: false, deliverAs: "nextTurn" }` til hovedchatten.

- **Stille bakgrunns-check-ins (v0.5.0):** 51 av 51 check-ins i `2026-12-14_090442` (49) og `2026-12-14_105102` (2) ble håndtert uten å vekke hovedchatten.
