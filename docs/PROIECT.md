# Harta proiectului

[Raportul public](../results/index.html) și [rezultatele agregate](../results/nisa-500.json) se pot consulta fără configurarea furnizorilor. Studiul urmărește contracte 1X2 pe fotbal. Unibet.fr oferă reperul de preț. Simularea cumpără numai pe Polymarket sau Kalshi.

## Puncte de intrare

Folosește Node.js 26 sau mai nou. Căile din acest ghid pornesc de la rădăcina depozitului.

| Ce vrei să faci | Comandă | Ce folosește |
|---|---|---|
| Rulezi testele din [engine/test/](../engine/test/) | `npm test` | Exemple sintetice și, unde există, arhive locale |
| Refaci pagina publică | `npm run dashboard` | [scripts/dashboard.ts](../scripts/dashboard.ts) și agregatele din [results/](../results/) |
| Refaci analiza completă | `npm run study:replay` | Loturile, cotele și rezultatele sportive locale |
| Refaci raportul scannerului | `npm run scan:report` | Capturile locale din `engine/date/scanner/` |

Pentru comenzile scurte de mai jos, folosește `node engine/src/main.ts <comandă>`. De exemplu, `node engine/src/main.ts report` citește baza SQLite locală. Scripturile din [windows/](../windows/) schimbă directorul în `engine/` înainte de a porni Node. `Raport-nisa-500.cmd` recalculează studiul complet.

## De la observație la rezultat

1. [main.ts](../engine/src/main.ts) pornește o sesiune. [store.ts](../engine/src/store.ts) păstrează evenimentele, piețele și cotele în `engine/date/cote.sqlite`. Tipurile comune sunt în [types.ts](../engine/src/types.ts). Timpii interni sunt milisecunde UTC.
2. [niche-history.ts](../engine/src/niche-history.ts) selectează lotul exploratoriu de 35 de partide. [niche500.ts](../engine/src/niche500.ts) exclude identificatorii acestora și fixează ordinea lotului nou înainte de evaluare. [niche-finals.ts](../engine/src/niche-finals.ts) asociază rezultatele sportive pe competiție și echipe.
3. [niche-replay.ts](../engine/src/niche-replay.ts) reconstruiește cotele cunoscute la fiecare citire. [outlier.ts](../engine/src/outlier.ts) elimină marja și calculează diferența după costuri. [outlier-engine.ts](../engine/src/outlier-engine.ts) urmărește semnalul, reverificarea și decontarea.
4. [niche500-validate.ts](../engine/src/niche500-validate.ts) recalculează independent prețurile, limitele și rezultatul pentru întârzierile de 5, 10 și 20 s. [niche500-study.ts](../engine/src/niche500-study.ts) grupează pozițiile pe meci și testează sensibilitatea la costuri și lichiditate. [niche500-page.ts](../engine/src/niche500-page.ts) generează pagina locală.

**La interpretare**, păstrează separat grila de 40 s pentru detectare și întârzierile simulate pentru intrare. La fiecare întârziere se cere o nouă cotație a bursei după semnal. Reperul Unibet poate fi încă valabil fără o nouă publicare. Monitorul principal din experimentul inițial cerea actualizări din ambele surse.

Prețul istoric este inversul cotei zecimale. Limita monetară filtrează intrările la semnal și la reverificare. Ea nu confirmă cantitatea executabilă. Pozițiile din același meci sunt corelate. Păstrează separat lotul principal, selecțiile cu acoperire live și scenariile alternative.

## Colectare și scanner

- `configure` pregătește configurarea privată. [config.json](../engine/config.json) controlează colectarea generală, iar [scanner.json](../engine/scanner.json) stabilește ciclul și bugetul scannerului. Cheile și bazele locale rămân în afara depozitului.
- `once` execută un ciclu. `start` pornește colectarea configurată. [football.ts](../engine/src/football.ts), [oddspapi.ts](../engine/src/oddspapi.ts) și [theodds.ts](../engine/src/theodds.ts) gestionează sursele. [books.ts](../engine/src/books.ts) separă mărcile și teritoriile.
- `niche-history 35` și `niche500-fetch 500` sunt operații de colectare, în această ordine. Au nevoie de catalogul OddsPapi local, de acces la furnizor și de cote de utilizare disponibile. Ferestrele calendaristice sunt fixate în cod.
- [scanner.ts](../engine/src/scanner.ts) gestionează `scan`, `scan-live`, `scan-niche` și `scan-follow`. Ultima comandă reia ligile unde scannerul a observat deja acoperire comună. Aceste comenzi pot consuma credite API. `scan-report` și `niche-replay` folosesc date locale.

## Experimente anterioare

Aceste fluxuri au protocoale și universuri diferite. Arhivele brute și jurnalele individuale necesare recalculării lor nu sunt incluse în pachetul public.

| Flux | Module și comenzi |
|---|---|
| Analiză generală | [analysis.ts](../engine/src/analysis.ts) și [stats.ts](../engine/src/stats.ts) compară pariurile de valoare, arbitrajul și tranzacționarea. `report` separă fazele, sursele și scenariile. |
| Reacția cotelor | `sample` colectează, `study` reia regulile din [strategy.ts](../engine/src/strategy.ts). `bulk` extinde lotul, iar `experiment` compară regulile franceze din [fr-trials.ts](../engine/src/fr-trials.ts). |
| Revenire după scădere | `reversion-fetch` colectează lotul, `reversion` rulează [reversion-study.ts](../engine/src/reversion-study.ts). [reversion-stats.ts](../engine/src/reversion-stats.ts) separă deținerea până la final de acoperirea prin selecția opusă. |
| Diferențe de preț | `node engine/src/outlier-history.ts` folosește consensul. Adaugă `--unibet` pentru a izola referința franceză. Acest test istoric privește piețe cu două rezultate. |
| Carnete de ordine | [depth.ts](../engine/src/depth.ts) reconstruiește carnetul. [order-tests.ts](../engine/src/order-tests.ts) compară patru reguli și păstrează limitele rezultatului când ieșirea lipsește. |
| Arhive de fotbal | [football-timing.ts](../engine/src/football-timing.ts) verifică reperele temporale. [long-history.ts](../engine/src/long-history.ts) folosește căi relative la directorul curent. Rulează `node src/long-history.ts` din `engine/`. |

Pentru o regulă nouă, adaugă un test în [engine/test/](../engine/test/) care modifică numai datele ulterioare semnalului. Verifică dacă momentul și selecția rămân neschimbate. Separă prețul indisponibil, limita insuficientă și decontarea necunoscută în jurnal.
