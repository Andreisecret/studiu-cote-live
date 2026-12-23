# Harta proiectului

[Raportul public](../rezultate/index.html) și [rezultatele agregate](../rezultate/nisa-500.json) se pot consulta fără configurarea furnizorilor. Studiul urmărește contracte 1X2 pe fotbal. Unibet.fr oferă reperul de preț. Simularea cumpără numai pe Polymarket sau Kalshi.

## Puncte de intrare

Folosește Node.js 26 sau mai nou. Căile din acest ghid pornesc de la rădăcina depozitului.

| Ce vrei să faci | Comandă | Ce folosește |
|---|---|---|
| Rulezi testele din [motor/test/](../motor/test/) | `npm test` | Exemple sintetice și, unde există, arhive locale |
| Refaci pagina publică | `npm run dashboard` | [scripturi/dashboard.ts](../scripturi/dashboard.ts) și agregatele din [rezultate/](../rezultate/) |
| Refaci testul la 5, 10 și 20 s | `npm run study:replay` | Loturile, cotele și rezultatele sportive locale |
| Verifici rezultatele publicate | `npm run verify` | [Lotul inițial](../rezultate/nisa-500.json), [ieșirile](../rezultate/direct/) și [grilele inverse](../rezultate/invers/) |
| Refaci PDF-ul | `python scripturi/studiu.py` | [Articolul](../articol/README.md), agregatele și [fonturile locale](REPRODUCERE.md) |
| Refaci raportul scannerului | `npm run scan:report` | Capturile locale din `motor/date/scanner/` |

Pentru comenzile scurte de mai jos, folosește `node motor/src/main.ts <comandă>`. De exemplu, `node motor/src/main.ts report` citește baza SQLite locală. Scripturile din [comenzi-windows/](../comenzi-windows/) schimbă directorul în `motor/` înainte de a porni Node. `Raport-nisa-500.cmd` recalculează testul la 5, 10 și 20 s.

## De la observație la rezultat

1. [main.ts](../motor/src/main.ts) pornește o sesiune. [store.ts](../motor/src/store.ts) păstrează evenimentele, piețele și cotele în `motor/date/cote.sqlite`. Tipurile comune sunt în [types.ts](../motor/src/types.ts). Timpii interni sunt milisecunde UTC.
2. [niche-history.ts](../motor/src/niche-history.ts) selectează lotul exploratoriu de 35 de partide. [niche500.ts](../motor/src/niche500.ts) exclude identificatorii acestora și fixează ordinea lotului nou înainte de evaluare. [niche-finals.ts](../motor/src/niche-finals.ts) asociază rezultatele sportive pe competiție și echipe.
3. [niche-replay.ts](../motor/src/niche-replay.ts) reconstruiește cotele cunoscute la fiecare citire. [outlier.ts](../motor/src/outlier.ts) elimină marja și calculează diferența după costuri. [outlier-engine.ts](../motor/src/outlier-engine.ts) urmărește semnalul, reverificarea și decontarea.
4. [niche500-validate.ts](../motor/src/niche500-validate.ts) recalculează independent prețurile, limitele și rezultatul pentru întârzierile de 5, 10 și 20 s. [niche500-study.ts](../motor/src/niche500-study.ts) grupează pozițiile pe meci și testează sensibilitatea la costuri și lichiditate. [niche500-page.ts](../motor/src/niche500-page.ts) generează pagina locală.
5. [iesire-500ms.ts](../motor/src/iesire-500ms.ts) urmărește fiecare actualizare. [stop-500ms.ts](../motor/src/stop-500ms.ts) și [maker.ts](../motor/src/maker.ts) testează stopurile și ordinele limită pe rezultatul inițial.
6. [nu-intarzieri.ts](../motor/src/nu-intarzieri.ts) reverifică semnalele Polymarket. [nu-replay.ts](../motor/src/nu-replay.ts) și [nu-taker.ts](../motor/src/nu-taker.ts) folosesc observațiile contractului „Nu”. [Ghidul simulărilor](SIMULARI.md) descrie ordinea rulărilor și dependențele.

La interpretare, păstrează separat grila de 40 s pentru detectare și întârzierile simulate pentru intrare. La fiecare întârziere se cere o nouă cotație a bursei după semnal. Reperul Unibet poate fi încă valabil fără o nouă publicare. Monitorul principal din experimentul inițial cerea actualizări din ambele surse.

Prețul istoric este inversul cotei zecimale. Limita monetară filtrează intrările la semnal și la reverificare. Ea nu confirmă cantitatea executabilă. Pozițiile din același meci sunt corelate. Păstrează separat lotul principal, selecțiile cu acoperire live și scenariile alternative.

## Colectare și scanner

- `configure` pregătește configurarea privată. [config.json](../motor/config.json) controlează colectarea generală, iar [scanner.json](../motor/scanner.json) stabilește ciclul și bugetul scannerului. Cheile și bazele locale rămân în afara depozitului.
- `once` execută un ciclu. `start` pornește colectarea configurată. [football.ts](../motor/src/football.ts), [oddspapi.ts](../motor/src/oddspapi.ts) și [theodds.ts](../motor/src/theodds.ts) gestionează sursele. [books.ts](../motor/src/books.ts) separă mărcile și teritoriile.
- `niche-history 35` și `niche500-fetch 500` sunt operații de colectare, în această ordine. Au nevoie de catalogul OddsPapi local, de acces la furnizor și de cote de utilizare disponibile. Ferestrele calendaristice sunt fixate în cod.
- [scanner.ts](../motor/src/scanner.ts) gestionează `scan`, `scan-live`, `scan-niche` și `scan-follow`. Ultima comandă reia ligile unde scannerul a observat deja acoperire comună. Aceste comenzi pot consuma credite API. `scan-report` și `niche-replay` folosesc date locale.

## Experimente anterioare

Aceste fluxuri au protocoale și universuri diferite. Arhivele brute și jurnalele individuale necesare recalculării lor nu sunt incluse în pachetul public.

| Flux | Module și comenzi |
|---|---|
| Analiză generală | [analysis.ts](../motor/src/analysis.ts) și [stats.ts](../motor/src/stats.ts) compară pariurile de valoare, arbitrajul și tranzacționarea. `report` separă fazele, sursele și scenariile. |
| Reacția cotelor | `sample` colectează, `study` reia regulile din [strategy.ts](../motor/src/strategy.ts). `bulk` extinde lotul, iar `experiment` compară regulile franceze din [fr-trials.ts](../motor/src/fr-trials.ts). |
| Revenire după scădere | `reversion-fetch` colectează lotul, `reversion` rulează [reversion-study.ts](../motor/src/reversion-study.ts). [reversion-stats.ts](../motor/src/reversion-stats.ts) separă deținerea până la final de acoperirea prin selecția opusă. |
| Diferențe de preț | `node motor/src/outlier-history.ts` folosește consensul. Adaugă `--unibet` pentru a izola referința franceză. Acest test istoric privește piețe cu două rezultate. |
| Carnete de ordine | [depth.ts](../motor/src/depth.ts) reconstruiește carnetul. [order-tests.ts](../motor/src/order-tests.ts) compară patru reguli și păstrează limitele rezultatului când ieșirea lipsește. |
| Arhive de fotbal | [football-timing.ts](../motor/src/football-timing.ts) verifică reperele temporale. [long-history.ts](../motor/src/long-history.ts) folosește căi relative la directorul curent. Rulează `node src/long-history.ts` din `motor/`. |

Pentru o regulă nouă, adaugă un test în [motor/test/](../motor/test/) care modifică numai datele ulterioare semnalului. Verifică dacă momentul și selecția rămân neschimbate. Separă prețul indisponibil, limita insuficientă și decontarea necunoscută în jurnal.
